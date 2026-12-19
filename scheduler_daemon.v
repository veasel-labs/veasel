module main

import db.sqlite
import time

const default_scheduler_tick_interval = 15 * time.second
const max_scheduler_cron_lookback_seconds = i64(300)

pub struct SchedulerTickSummary {
pub:
	due_autopilots  int @[json: 'due_autopilots']
	reclaimed_tasks int @[json: 'reclaimed_tasks']
	tick_unix       i64 @[json: 'tick_unix']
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
		runs, _ := compute_autopilot_next_runs_from(spec.cron_expr, spec.timezone,
			time.unix(lookback_start), 10, def.id) or { continue }
		for run_iso in runs {
			parsed := time.parse_rfc3339(run_iso) or { continue }
			ts := parsed.unix()
			if ts <= now_unix && ts > best_slot {
				best_slot = ts
			}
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

// scheduler_tick_once executes one synchronous scheduler pass at `now_unix`:
//   1. Dispatches enabled cron autopilots whose due timestamp <= now_unix
//      with atomic SQLite idempotency fencing so double-ticks never duplicate runs.
//   2. Reclaims expired work_tasks leases (lease_expires_at <= now_unix) back to open/ready.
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
	summary := SchedulerTickSummary{
		due_autopilots:  due_autopilots
		reclaimed_tasks: reclaimed_tasks
		tick_unix:       effective_now
	}
	mut mu := app.scheduler_mu
	mu.lock()
	app.last_scheduler_tick = summary
	mu.unlock()
	if due_autopilots > 0 || reclaimed_tasks > 0 {
		store.publish_system_event('scheduler.tick', EventData{
			status:  'ok'
			outcome: 'due=${due_autopilots},reclaimed=${reclaimed_tasks}'
		})
	}
	return summary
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
