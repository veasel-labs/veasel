module main

import db.sqlite
import json2
import os
import time
import veb

const default_scheduler_tick_interval = 15 * time.second
const max_scheduler_cron_lookback_seconds = i64(300)
const default_social_missed_window_seconds = i64(3600)
const max_social_dispatch_retries = 3

pub struct SchedulerTickSummary {
pub:
	due_autopilots       int @[json: 'due_autopilots']
	reclaimed_tasks      int @[json: 'reclaimed_tasks']
	dispatched_campaigns int @[json: 'dispatched_campaigns']
	missed_campaigns     int @[json: 'missed_campaigns']
	retried_campaigns    int @[json: 'retried_campaigns']
	ticked_loops         int @[json: 'ticked_loops']
	tick_unix            i64 @[json: 'tick_unix']
}

pub struct SocialDispatchSummary {
pub:
	ok           bool
	paused       bool
	pause_reason string @[json: 'pause_reason'; omitempty]
	tick_unix    i64    @[json: 'tick_unix']
	dry_run      bool   @[json: 'dry_run']
	dispatched   int
	simulated    int
	exported     int
	missed       int
	retried      int
	failed       int
	uncertain    int
	campaign_ids []string @[json: 'campaign_ids']
}

struct AutopilotCronSpec {
	cron_expr string
	timezone  string
}

fn ensure_scheduler_tables_locked(mut db sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS scheduler_cron_fences (
		autopilot_id TEXT NOT NULL,
		slot_unix INTEGER NOT NULL,
		run_id TEXT NOT NULL DEFAULT '',
		dispatched_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (autopilot_id, slot_unix)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS scheduler_cron_fences_dispatched ON scheduler_cron_fences (dispatched_at)')!
}

fn autopilot_cron_specs(def AutopilotDefinition) []AutopilotCronSpec {
	mut specs := []AutopilotCronSpec{}
	mut seen := map[string]bool{}
	if def.trigger_kind == 'cron' && def.cron_expr.trim_space().len > 0 {
		tz := if def.timezone.trim_space().len > 0 { def.timezone.trim_space() } else { 'UTC' }
		key := '${def.cron_expr.trim_space()}|${tz}'
		seen[key] = true
		specs << AutopilotCronSpec{
			cron_expr: def.cron_expr.trim_space()
			timezone:  tz
		}
	}
	for trig in def.triggers {
		if trig.kind == 'cron' && trig.cron_expr.trim_space().len > 0 {
			tz := if trig.timezone.trim_space().len > 0 {
				trig.timezone.trim_space()
			} else if def.timezone.trim_space().len > 0 {
				def.timezone.trim_space()
			} else {
				'UTC'
			}
			key := '${trig.cron_expr.trim_space()}|${tz}'
			if !seen[key] {
				seen[key] = true
				specs << AutopilotCronSpec{
					cron_expr: trig.cron_expr.trim_space()
					timezone:  tz
				}
			}
		}
	}
	return specs
}

fn parse_scheduler_timestamp_unix(raw string) ?i64 {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return none
	}
	if parsed := time.parse_rfc3339(trimmed) {
		return parsed.unix()
	}
	if parsed_iso := time.parse_iso8601(trimmed) {
		return parsed_iso.unix()
	}
	if parsed_sql := time.parse(trimmed) {
		return parsed_sql.unix()
	}
	if trimmed == trimmed.i64().str() {
		return trimmed.i64()
	}
	return none
}

fn latest_due_autopilot_cron_slot_unix(def AutopilotDefinition, now_unix i64) ?i64 {
	specs := autopilot_cron_specs(def)
	if specs.len == 0 || now_unix <= 0 {
		return none
	}
	mut lookback_start := if now_unix > max_scheduler_cron_lookback_seconds {
		now_unix - max_scheduler_cron_lookback_seconds
	} else {
		i64(0)
	}
	if created_unix := parse_scheduler_timestamp_unix(def.created_at) {
		// Only clamp by created_at when running in real wall-clock forward time;
		// deterministic tests using synthetic timestamps before created_at still work.
		if created_unix <= now_unix && created_unix - 1 > lookback_start {
			lookback_start = created_unix - 1
		}
	}
	last_triggered_unix := parse_scheduler_timestamp_unix(def.last_triggered_at) or { i64(0) }
	mut best_slot := i64(0)
	for spec in specs {
		ts := latest_cron_match_in_window(spec.cron_expr, spec.timezone, lookback_start,
			now_unix, def.id) or { continue }
		if ts > best_slot {
			best_slot = ts
		}
	}
	if best_slot <= 0 {
		return none
	}
	if last_triggered_unix > 0 && last_triggered_unix <= now_unix
		&& last_triggered_unix >= best_slot {
		return none
	}
	return best_slot
}

fn (mut store Store) claim_scheduler_cron_fence(autopilot_id string, slot_unix i64) !bool {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_scheduler_tables_locked(mut store.db)!
	_ = store.db.exec_param_many('INSERT OR IGNORE INTO scheduler_cron_fences (autopilot_id, slot_unix) VALUES (?, ?)', [
		autopilot_id,
		slot_unix.str(),
	])!
	return store.db.get_affected_rows_count() > 0
}

fn (mut store Store) update_scheduler_cron_fence_run(autopilot_id string, slot_unix i64, run_id string) {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_scheduler_tables_locked(mut store.db) or { return }
	_ = store.db.exec_param_many('UPDATE scheduler_cron_fences SET run_id = ? WHERE autopilot_id = ? AND slot_unix = ?', [
		run_id,
		autopilot_id,
		slot_unix.str(),
	]) or { []sqlite.Row{} }
}

fn parse_work_task_lease_unix(raw string) i64 {
	return parse_scheduler_timestamp_unix(raw) or { i64(0) }
}

fn (mut store Store) reclaim_expired_work_task_leases_at(now_unix i64) !int {
	mut reclaimed_ids := []string{}
	{
		store.mu.lock()
		defer {
			store.mu.unlock()
		}
		if !sqlite_table_exists(store.db, 'work_tasks') {
			return 0
		}
		store.db.exec('BEGIN IMMEDIATE')!
		defer {
			store.db.rollback() or {}
		}
		rows := store.db.exec("SELECT id, lease_expires_at FROM work_tasks WHERE status = 'claimed'")!
		for row in rows {
			task_id := row.val(0)
			lease_raw := row.val(1).trim_space()
			if lease_raw.len == 0 || parse_work_task_lease_unix(lease_raw) <= now_unix {
				reclaimed_ids << task_id
			}
		}
		for task_id in reclaimed_ids {
			_ = store.db.exec_param("UPDATE work_tasks SET status = 'open', owner_session_id = '', owner_worker_id = '', lease_expires_at = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'claimed'",
				task_id)!
		}
		store.db.commit()!
	}
	for task_id in reclaimed_ids {
		store.publish_system_event('task.lease_reclaimed', EventData{
			teamwork_task_id: task_id
			status:           'open'
			outcome:          'lease_expired'
		})
	}
	return reclaimed_ids.len
}

fn social_missed_window_seconds() i64 {
	raw := os.getenv('VEASEL_SOCIAL_MISSED_WINDOW_SECS').trim_space()
	if raw.len > 0 {
		v := raw.i64()
		if v > 0 {
			return v
		}
	}
	return default_social_missed_window_seconds
}

fn is_transient_social_dispatch_error(err_msg string) bool {
	low := err_msg.to_lower()
	// Only retry confirmed pre-commit rejections; never blindly retry ambiguous timeouts/resets.
	return low.contains('transient_http_') || low.contains('transient_connection_refused')
		|| low.contains('http 429') || low.contains('http 500') || low.contains('http 502')
		|| low.contains('http 503') || low.contains('http 504')
		|| low.contains('connection refused')
}

fn (mut store Store) dispatch_due_social_campaigns_at(workspace string, now_unix i64, dry_run bool) !SocialDispatchSummary {
	effective_now := if now_unix > 0 { now_unix } else { time.utc().unix() }
	pause_st := store.get_social_global_pause() or {
		SocialPauseStatus{
			ok:     true
			paused: false
		}
	}
	if pause_st.paused {
		return SocialDispatchSummary{
			ok:           true
			paused:       true
			pause_reason: pause_st.pause_reason
			tick_unix:    effective_now
			dry_run:      dry_run
		}
	}
	missed_window_secs := social_missed_window_seconds()
	store.mu.lock()
	if !sqlite_table_exists(store.db, 'social_campaigns') {
		store.mu.unlock()
		return SocialDispatchSummary{
			ok:        true
			tick_unix: effective_now
			dry_run:   dry_run
		}
	}
	// Exclude rows that already have a verified external_post_id (e.g. Buffer buffer_queued).
	rows := store.db.exec_param("${social_campaign_select} WHERE status = 'scheduled' AND scheduled_at != '' AND external_post_id = '' AND next_retry_at <= ? ORDER BY scheduled_at ASC, id ASC",
		effective_now.str()) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	candidates := rows.map(social_campaign_row(it))
	mut dispatched := 0
	mut simulated := 0
	mut exported := 0
	mut missed := 0
	mut retried := 0
	mut failed := 0
	mut uncertain := 0
	mut campaign_ids := []string{}
	now_iso := time.unix(effective_now).format_rfc3339()

	for camp in candidates {
		sched_unix := parse_scheduler_timestamp_unix(camp.scheduled_at) or { continue }
		if sched_unix <= 0 || sched_unix > effective_now {
			continue
		}
		// Sleep/clock-skew missed-window guard: never burst-replay stale posts.
		anchor_unix := if camp.next_retry_at > 0 { camp.next_retry_at } else { sched_unix }
		if effective_now - anchor_unix > missed_window_secs {
			store.mu.lock()
			_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'missed_window', error = ?, updated_at = ? WHERE id = ? AND status = 'scheduled' AND external_post_id = ''",
				[
					'Missed scheduled window by ${effective_now - anchor_unix}s (grace=${missed_window_secs}s); skipped burst replay',
					now_iso,
					camp.id,
				]) or {
				store.mu.unlock()
				return err
			}
			changed := store.db.get_affected_rows_count()
			store.mu.unlock()
			if changed == 1 {
				missed++
				campaign_ids << camp.id
				store.publish_system_event('social.campaign_updated', EventData{
					campaign_id: camp.id
					status:      'missed_window'
				})
			}
			continue
		}
		// Respect per-account pause before claiming.
		if camp.account_id.trim_space().len > 0 {
			if acc := store.get_social_account(camp.account_id) {
				if acc.paused {
					continue
				}
			}
		}
		// Atomic duplicate prevention: claim row scheduled -> dispatching and verify changes == 1.
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'dispatching', updated_at = ? WHERE id = ? AND status = 'scheduled' AND external_post_id = ''",
			[now_iso, camp.id]) or {
			store.mu.unlock()
			return err
		}
		claimed := store.db.get_affected_rows_count()
		store.mu.unlock()
		if claimed != 1 {
			continue
		}
		eff_ws := if workspace.trim_space().len > 0 {
			workspace.trim_space()
		} else {
			camp.workspace
		}
		res := store.publish_social_campaign(eff_ws, camp.id, dry_run) or {
			// Preserve TOCTOU invalidation (review_pending), mark stranded publishing rows 'uncertain',
			// or mark dispatching rows failed/retry cleanly.
			if after := store.get_social_campaign(camp.id) {
				if after.status == 'publishing' {
					store.mu.lock()
					_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'uncertain', error = ?, updated_at = ? WHERE id = ? AND status = 'publishing'",
						[
							'Dispatch error during publishing (${err.msg()}); reconcile before retrying',
							now_iso,
							camp.id,
						]) or { []sqlite.Row{} }
					store.mu.unlock()
					uncertain++
				} else if after.status == 'dispatching' {
					if is_transient_social_dispatch_error(err.msg())
						&& camp.retry_count < max_social_dispatch_retries {
						next_retries := camp.retry_count + 1
						next_retry_at := effective_now + (i64(60) << camp.retry_count)
						store.mu.lock()
						_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'scheduled', retry_count = ?, next_retry_at = ?, error = ?, updated_at = ? WHERE id = ? AND status = 'dispatching'",
							[next_retries.str(), next_retry_at.str(), err.msg(), now_iso, camp.id]) or {
							[]sqlite.Row{}
						}
						store.mu.unlock()
						retried++
					} else {
						store.mu.lock()
						_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'failed', error = ?, updated_at = ? WHERE id = ? AND status = 'dispatching'",
							[err.msg(), now_iso, camp.id]) or { []sqlite.Row{} }
						store.mu.unlock()
						failed++
					}
				}
			}
			campaign_ids << camp.id
			continue
		}
		campaign_ids << res.id
		match res.status {
			'published', 'scheduled' {
				dispatched++
			}
			'simulated' {
				simulated++
				dispatched++
			}
			'exported' {
				exported++
				dispatched++
			}
			'uncertain' {
				// NEVER auto-retry uncertain deliveries.
				uncertain++
			}
			'failed' {
				if is_transient_social_dispatch_error(res.error)
					&& camp.retry_count < max_social_dispatch_retries {
					next_retries := camp.retry_count + 1
					next_retry_at := effective_now + (i64(60) << camp.retry_count)
					store.mu.lock()
					_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'scheduled', retry_count = ?, next_retry_at = ?, updated_at = ? WHERE id = ? AND status = 'failed'",
						[next_retries.str(), next_retry_at.str(), now_iso, res.id]) or {
						store.mu.unlock()
						return err
					}
					store.mu.unlock()
					retried++
				} else {
					failed++
				}
			}
			else {}
		}
	}
	return SocialDispatchSummary{
		ok:           true
		paused:       false
		tick_unix:    effective_now
		dry_run:      dry_run
		dispatched:   dispatched
		simulated:    simulated
		exported:     exported
		missed:       missed
		retried:      retried
		failed:       failed
		uncertain:    uncertain
		campaign_ids: campaign_ids
	}
}

fn (mut store Store) tick_due_continuous_loops_at(now_unix i64, now_mono_ns i64) !int {
	effective_now := if now_unix > 0 { now_unix } else { time.utc().unix() }
	effective_mono := if now_mono_ns > 0 { now_mono_ns } else { i64(time.sys_mono_now()) }
	store.mu.lock()
	if !sqlite_table_exists(store.db, 'continuous_loops') {
		store.mu.unlock()
		return 0
	}
	rows := store.db.exec("SELECT id, workspace, name, cadence, status, fencing_token, last_run_wall, next_due_wall, last_heartbeat_wall, last_heartbeat_mono_ns, missed_windows, checkpoint_json, last_error, updated_at FROM continuous_loops WHERE status IN ('idle', 'running') ORDER BY id ASC") or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	loops := rows.map(continuous_loop_from_row(it))
	mut ticked := 0
	for lp in loops {
		cad_secs := parse_cadence_seconds(lp.cadence) or { continue }
		due := (lp.next_due_wall > 0 && effective_now >= lp.next_due_wall)
			|| (lp.next_due_wall == 0
				&& (lp.last_run_wall == 0 || effective_now - lp.last_run_wall >= cad_secs))
		skewed, _ := detect_clock_skew_or_sleep(lp.last_heartbeat_wall, lp.last_heartbeat_mono_ns,
			effective_now, effective_mono, default_max_sleep_skew_seconds)
		if !due && !skewed {
			continue
		}
		outcome := store.tick_continuous_loop_at(lp.id, '', effective_now, effective_mono, false) or {
			continue
		}
		if outcome.action in ['executed', 'missed_window'] {
			ticked++
		}
	}
	return ticked
}

// scheduler_tick_once executes one synchronous scheduler pass at `now_unix`:
//   1. Dispatches enabled cron autopilots whose due timestamp <= now_unix
//      with atomic SQLite idempotency fencing so double-ticks never duplicate runs.
//   2. Reclaims expired work_tasks leases (lease_expires_at <= now_unix) back to open/ready.
//   3. Dispatches due scheduled social campaigns with missed-window guard, atomic claim,
//      bounded retry, and unified pause enforcement.
//   4. Ticks due running continuous loops with atomic lease fencing and sleep-skew protection.
pub fn scheduler_tick_once(mut app App, now_unix i64) SchedulerTickSummary {
	effective_now := if now_unix > 0 { now_unix } else { time.utc().unix() }
	mut store := app.store
	mut due_autopilots := 0

	autopilots := store.list_autopilots('', '', '1') or { []AutopilotDefinition{} }
	for def in autopilots {
		if !def.enabled || def.auto_paused_reason.len > 0 {
			continue
		}
		slot_unix := latest_due_autopilot_cron_slot_unix(def, effective_now) or { continue }
		claimed := store.claim_scheduler_cron_fence(def.id, slot_unix) or { false }
		if !claimed {
			continue
		}
		res := app.execute_autopilot_trigger(def.id, 'cron', '', '') or { continue }
		store.update_scheduler_cron_fence_run(def.id, slot_unix, res.run.id)
		if !res.rate_limited {
			due_autopilots++
			store.publish_system_event('autopilot.cron_dispatched', EventData{
				operation_id: res.run.id
				project_id:   def.project_id
				status:       res.run.status
			})
		}
	}

	reclaimed_tasks := store.reclaim_expired_work_task_leases_at(effective_now) or { 0 }
	social_res := store.dispatch_due_social_campaigns_at('', effective_now, false) or {
		SocialDispatchSummary{}
	}
	ticked_loops := store.tick_due_continuous_loops_at(effective_now, i64(time.sys_mono_now())) or {
		0
	}
	summary := SchedulerTickSummary{
		due_autopilots:       due_autopilots
		reclaimed_tasks:      reclaimed_tasks
		dispatched_campaigns: social_res.dispatched
		missed_campaigns:     social_res.missed
		retried_campaigns:    social_res.retried
		ticked_loops:         ticked_loops
		tick_unix:            effective_now
	}
	mut mu := app.scheduler_mu
	mu.lock()
	app.last_scheduler_tick = summary
	mu.unlock()
	if due_autopilots > 0 || reclaimed_tasks > 0 || social_res.dispatched > 0
		|| social_res.missed > 0 || ticked_loops > 0 {
		store.publish_system_event('scheduler.tick', EventData{
			status:  'ok'
			outcome: 'due=${due_autopilots},reclaimed=${reclaimed_tasks},social=${social_res.dispatched},missed=${social_res.missed},loops=${ticked_loops}'
		})
	}
	return summary
}

@['/v1/social/scheduler/run-due'; post]
pub fn (app &App) run_due_social_scheduler_route(mut ctx Context) veb.Result {
	mut dry_run := false
	mut now_unix := i64(0)
	mut ws := ''
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			if dr := fields['dry_run'] {
				if dr is bool {
					dry_run = dr as bool
				}
			}
			if nu := fields['now_unix'] {
				match nu {
					i64 { now_unix = nu }
					int { now_unix = i64(nu) }
					f64 { now_unix = i64(nu) }
					else {}
				}
			}
			ws = extract_workspace_from_query_or_body(ctx, ctx.req.data)
		}
	}
	mut store := app.store
	res := store.dispatch_due_social_campaigns_at(ws, now_unix, dry_run) or {
		return json_server_error(mut ctx, 'Unable to dispatch due social campaigns: ${err.msg()}')
	}
	return ctx.json(res)
}

fn run_background_scheduler_loop(mut app App, stop_ch chan bool) {
	defer {
		mut mu := app.scheduler_mu
		mu.lock()
		app.scheduler_running = false
		done_ch := app.scheduler_done_ch
		mu.unlock()
		done_ch.try_push(true)
	}
	for {
		select {
			_ := <-stop_ch {
				return
			}
			default_scheduler_tick_interval {
				_ = scheduler_tick_once(mut app, time.utc().unix())
			}
		}
	}
}

pub fn start_background_scheduler(mut app App, stop_ch chan bool) {
	mut mu := app.scheduler_mu
	mu.lock()
	if app.scheduler_running {
		mu.unlock()
		return
	}
	app.scheduler_running = true
	app.scheduler_stop_ch = stop_ch
	app.scheduler_done_ch = chan bool{cap: 1}
	mu.unlock()
	spawn run_background_scheduler_loop(mut app, stop_ch)
}

pub fn stop_background_scheduler(mut app App) {
	mut mu := app.scheduler_mu
	mu.lock()
	if !app.scheduler_running {
		mu.unlock()
		return
	}
	stop_ch := app.scheduler_stop_ch
	done_ch := app.scheduler_done_ch
	mu.unlock()
	stop_ch.try_push(true)
	_ = <-done_ch
}
