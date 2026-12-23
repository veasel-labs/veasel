module main

import db.sqlite
import json2
import time
import veb

const max_automation_body_bytes = 64 * 1024

pub struct Automation {
pub:
	id              string
	project_id      string @[json: 'project_id']
	name            string
	schedule        string
	trigger_kind    string @[json: 'trigger_kind']
	mode            string
	permission_mode string @[json: 'permission_mode']
	timezone        string
	prompt          string
	preset_id       string @[json: 'preset_id']
	enabled         bool
	last_run_at     i64 @[json: 'last_run_at']
	updated_at      i64 @[json: 'updated_at']
}

pub struct AutomationInput {
pub:
	id              string @[omitempty]
	project_id      string @[json: 'project_id'; omitempty]
	name            string
	schedule        string @[omitempty]
	trigger_kind    string @[json: 'trigger_kind'; omitempty]
	mode            string @[omitempty]
	permission_mode string @[json: 'permission_mode'; omitempty]
	timezone        string @[omitempty]
	prompt          string @[omitempty]
	preset_id       string @[json: 'preset_id'; omitempty]
	enabled         ?bool  @[omitempty]
}

pub struct AutomationRun {
pub:
	id            string
	automation_id string @[json: 'automation_id']
	project_id    string @[json: 'project_id']
	status        string
	summary       string
	artifact_path string @[json: 'artifact_path']
	started_at    i64    @[json: 'started_at']
	finished_at   i64    @[json: 'finished_at']
}

pub struct AutomationListResponse {
pub:
	ok          bool
	automations []Automation
}

pub struct AutomationResponse {
pub:
	ok         bool
	automation Automation
}

pub struct AutomationRunResponse {
pub:
	ok         bool
	automation Automation
	run        AutomationRun
}

pub struct AutomationRunsResponse {
pub:
	ok   bool
	runs []AutomationRun
}

fn automation_from_row(row sqlite.Row) Automation {
	raw_mode := row.val(10).trim_space()
	raw_perm := row.val(11).trim_space()
	raw_tz := row.val(12).trim_space()
	return Automation{
		id:              row.val(0)
		project_id:      row.val(1)
		name:            row.val(2)
		schedule:        row.val(3)
		trigger_kind:    row.val(4)
		prompt:          row.val(5)
		preset_id:       row.val(6)
		enabled:         row.val(7) == '1'
		last_run_at:     row.val(8).i64()
		updated_at:      row.val(9).i64()
		mode:            if raw_mode.len > 0 { raw_mode } else { 'spawn_session' }
		permission_mode: if raw_perm.len > 0 { raw_perm } else { 'ask' }
		timezone:        if raw_tz.len > 0 { raw_tz } else { 'UTC' }
	}
}

fn (mut store Store) ensure_automations_columns_unlocked() ! {
	add_column_if_missing(store.db, 'automations', 'mode', "TEXT NOT NULL DEFAULT 'spawn_session'")!
	add_column_if_missing(store.db, 'automations', 'permission_mode', "TEXT NOT NULL DEFAULT 'ask'")!
	add_column_if_missing(store.db, 'automations', 'timezone', "TEXT NOT NULL DEFAULT 'UTC'")!
}

fn automation_run_from_row(row sqlite.Row) AutomationRun {
	return AutomationRun{
		id:            row.val(0)
		automation_id: row.val(1)
		project_id:    row.val(2)
		status:        row.val(3)
		summary:       row.val(4)
		artifact_path: row.val(5)
		started_at:    row.val(6).i64()
		finished_at:   row.val(7).i64()
	}
}

fn (mut store Store) list_automations(project_id string) ![]Automation {
	norm_pid := project_id.trim_space().to_lower()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_automations_columns_unlocked()!
	rows := if norm_pid.len > 0 {
		store.db.exec_param('SELECT id, project_id, name, schedule, trigger_kind, prompt, preset_id, enabled, last_run_at, updated_at, mode, permission_mode, timezone FROM automations WHERE project_id = ? ORDER BY name ASC, id ASC',
			norm_pid)!
	} else {
		store.db.exec('SELECT id, project_id, name, schedule, trigger_kind, prompt, preset_id, enabled, last_run_at, updated_at, mode, permission_mode, timezone FROM automations ORDER BY name ASC, id ASC')!
	}
	mut out := []Automation{cap: rows.len}
	for row in rows {
		out << automation_from_row(row)
	}
	return out
}

fn (mut store Store) get_automation(id string) !Automation {
	norm := normalize_clean_slate_slug(id)
	if norm.len == 0 {
		return error('automation id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_automations_columns_unlocked()!
	rows := store.db.exec_param('SELECT id, project_id, name, schedule, trigger_kind, prompt, preset_id, enabled, last_run_at, updated_at, mode, permission_mode, timezone FROM automations WHERE id = ?',
		norm)!
	if rows.len != 1 {
		return error('automation not found')
	}
	return automation_from_row(rows[0])
}

fn (mut store Store) upsert_automation(input AutomationInput, force_id string) !Automation {
	name := input.name.trim_space()
	if name.len == 0 {
		return error('automation name is required')
	}
	raw_id := if force_id.trim_space().len > 0 {
		force_id
	} else if input.id.trim_space().len > 0 {
		input.id
	} else {
		name
	}
	id := normalize_clean_slate_slug(raw_id)
	if id.len == 0 {
		return error('automation id must contain alphanumeric characters')
	}
	trigger_kind := if input.trigger_kind.trim_space().len > 0 {
		input.trigger_kind.trim_space().to_lower()
	} else if input.schedule.trim_space().len > 0 {
		'cron'
	} else {
		'manual'
	}
	if trigger_kind !in ['manual', 'cron', 'git', 'ci', 'pr', 'webhook'] {
		return error('invalid trigger_kind "${trigger_kind}"')
	}
	mode := if input.mode.trim_space().len > 0 {
		input.mode.trim_space().to_lower()
	} else {
		'spawn_session'
	}
	if mode !in valid_autopilot_modes {
		return error('mode must be one of: ${valid_autopilot_modes.join(', ')}')
	}
	permission_mode := normalize_autopilot_permission_mode(input.permission_mode)!
	timezone := normalize_autopilot_timezone(input.timezone)!
	enabled := input.enabled or { true }
	enabled_int := if enabled { '1' } else { '0' }
	project_id := input.project_id.trim_space().to_lower()
	preset_id := normalize_clean_slate_slug(input.preset_id)
	schedule := input.schedule.trim_space()
	prompt := input.prompt.trim_space()
	now_unix := time.utc().unix()
	mut prev_last_run := i64(0)
	if existing := store.get_automation(id) {
		prev_last_run = existing.last_run_at
	}
	store.mu.lock()
	store.ensure_automations_columns_unlocked()!
	_ = store.db.exec_param_many('INSERT INTO automations (id, project_id, name, schedule, trigger_kind, prompt, preset_id, enabled, last_run_at, updated_at, mode, permission_mode, timezone)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			project_id = excluded.project_id,
			name = excluded.name,
			schedule = excluded.schedule,
			trigger_kind = excluded.trigger_kind,
			prompt = excluded.prompt,
			preset_id = excluded.preset_id,
			enabled = excluded.enabled,
			updated_at = excluded.updated_at,
			mode = excluded.mode,
			permission_mode = excluded.permission_mode,
			timezone = excluded.timezone',
		[id, project_id, name, schedule, trigger_kind, prompt, preset_id, enabled_int,
			prev_last_run.str(), now_unix.str(), mode, permission_mode, timezone])!
	store.sync_automation_to_autopilot_unlocked(id, project_id, name, schedule, trigger_kind,
		mode, permission_mode, timezone, prompt, preset_id, enabled) or {}
	store.mu.unlock()
	return Automation{
		id:              id
		project_id:      project_id
		name:            name
		schedule:        schedule
		trigger_kind:    trigger_kind
		mode:            mode
		permission_mode: permission_mode
		timezone:        timezone
		prompt:          prompt
		preset_id:       preset_id
		enabled:         enabled
		last_run_at:     prev_last_run
		updated_at:      now_unix
	}
}

fn (mut store Store) delete_automation(id string) !bool {
	norm := normalize_clean_slate_slug(id)
	if norm.len == 0 {
		return error('automation id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param('DELETE FROM automations WHERE id = ?', norm)!
	affected := store.db.get_affected_rows_count() > 0
	if affected {
		store.ensure_autopilot_tables_unlocked() or {}
		_ = store.db.exec_param('DELETE FROM autopilot_runs WHERE autopilot_id = ?', norm) or {
			[]sqlite.Row{}
		}
		_ = store.db.exec_param('DELETE FROM autopilot_definitions WHERE id = ?', norm) or {
			[]sqlite.Row{}
		}
	}
	return affected
}

fn map_automation_trigger_to_autopilot(trigger_kind string) string {
	return match trigger_kind {
		'ci' { 'ci_failure' }
		'pr' { 'pr_comment' }
		'cron', 'webhook', 'git', 'manual' { trigger_kind }
		else { 'manual' }
	}
}

fn (mut store Store) sync_automation_to_autopilot_unlocked(id string, project_id string, name string,
	schedule string, trigger_kind string, mode string, permission_mode string, timezone string,
	prompt string, preset_id string, enabled bool) ! {
	store.ensure_autopilot_tables_unlocked()!
	ap_trigger := map_automation_trigger_to_autopilot(trigger_kind)
	ap_mode := if mode in valid_autopilot_modes { mode } else { 'spawn_session' }
	ap_perm := if permission_mode in ['ask', 'accept-edits', 'plan'] {
		permission_mode
	} else {
		'ask'
	}
	ap_tz := if timezone.trim_space().len > 0 { timezone.trim_space() } else { 'UTC' }
	ap_prompt := if prompt.trim_space().len > 0 { prompt } else { 'Run automation "${name}"' }
	enabled_int := if enabled { '1' } else { '0' }
	now := time.utc().format_rfc3339()
	_ = store.db.exec_param_many('INSERT INTO autopilot_definitions (id, project_id, name, trigger_kind, cron_expr, webhook_secret_hash, mode, permission_mode, prompt, preset_id, max_runs_per_hour, enabled, last_triggered_at, created_at, updated_at, timezone, triggers_json, webhook_filters_json, consecutive_failures, auto_paused_reason)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
		ON CONFLICT(id) DO UPDATE SET
			project_id = excluded.project_id,
			name = excluded.name,
			trigger_kind = excluded.trigger_kind,
			cron_expr = excluded.cron_expr,
			mode = excluded.mode,
			permission_mode = excluded.permission_mode,
			timezone = excluded.timezone,
			prompt = excluded.prompt,
			preset_id = excluded.preset_id,
			enabled = excluded.enabled,
			updated_at = excluded.updated_at',
		[id, project_id, name, ap_trigger, schedule, '', ap_mode, ap_perm, ap_prompt, preset_id,
			default_autopilot_max_runs_per_hour.str(), enabled_int, '', now, now, ap_tz, '[]',
			'{}', ''])!
}

fn (app &App) trigger_automation_run(id string) !(Automation, AutomationRun) {
	mut store := app.store
	auto := store.get_automation(id)!
	store.mu.lock()
	store.sync_automation_to_autopilot_unlocked(auto.id, auto.project_id, auto.name, auto.schedule,
		auto.trigger_kind, auto.mode, auto.permission_mode, auto.timezone, auto.prompt,
		auto.preset_id, auto.enabled) or {}
	store.mu.unlock()
	ap_res := app.execute_autopilot_trigger(auto.id, auto.trigger_kind, '', '')!
	now_unix := time.utc().unix()
	run_id := if ap_res.run.id.len > 0 {
		ap_res.run.id
	} else {
		'run-${auto.id}-${now_unix}-${time.ticks()}'
	}
	summary := if ap_res.spawned_session_id.len > 0 {
		'Triggered automation "${auto.name}" (${auto.trigger_kind}, session=${ap_res.spawned_session_id})'
	} else {
		'Triggered automation "${auto.name}" (${auto.trigger_kind})'
	}
	finished_at := if ap_res.run.status in ['succeeded', 'failed', 'rate_limited', 'needs_you',
		'filtered'] {
		now_unix
	} else {
		i64(0)
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO automation_runs (id, automation_id, project_id, status, summary, artifact_path, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[run_id, auto.id, auto.project_id, ap_res.run.status, summary, '', now_unix.str(),
			finished_at.str()])!
	_ = store.db.exec_param_many('UPDATE automations SET last_run_at = ?, updated_at = ? WHERE id = ?',
		[now_unix.str(), now_unix.str(), auto.id])!
	store.mu.unlock()
	updated_auto := Automation{
		...auto
		last_run_at: now_unix
		updated_at:  now_unix
	}
	run := AutomationRun{
		id:            run_id
		automation_id: auto.id
		project_id:    auto.project_id
		status:        ap_res.run.status
		summary:       summary
		artifact_path: ''
		started_at:    now_unix
		finished_at:   finished_at
	}
	return updated_auto, run
}

fn (mut store Store) trigger_automation_run(id string) !(Automation, AutomationRun) {
	auto := store.get_automation(id)!
	now_unix := time.utc().unix()
	run_id := 'run-${auto.id}-${now_unix}-${time.ticks()}'
	summary := 'Triggered automation "${auto.name}" (${auto.trigger_kind})'
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO automation_runs (id, automation_id, project_id, status, summary, artifact_path, started_at, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[run_id, auto.id, auto.project_id, 'queued', summary, '', now_unix.str(), '0'])!
	_ = store.db.exec_param_many('UPDATE automations SET last_run_at = ?, updated_at = ? WHERE id = ?',
		[now_unix.str(), now_unix.str(), auto.id])!
	store.ensure_autopilot_tables_unlocked() or {}
	now_rfc := time.utc().format_rfc3339()
	_ = store.db.exec_param_many('INSERT OR IGNORE INTO autopilot_runs (id, autopilot_id, trigger_source, status, payload_summary, created_issue_id, session_id, started_at, finished_at, raw_payload) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[run_id, auto.id, auto.trigger_kind, 'queued', summary, '', '', now_rfc, '', '']) or {
		[]sqlite.Row{}
	}
	store.mu.unlock()
	updated_auto := Automation{
		...auto
		last_run_at: now_unix
		updated_at:  now_unix
	}
	run := AutomationRun{
		id:            run_id
		automation_id: auto.id
		project_id:    auto.project_id
		status:        'queued'
		summary:       summary
		artifact_path: ''
		started_at:    now_unix
		finished_at:   0
	}
	return updated_auto, run
}

fn (mut store Store) list_automation_runs(automation_id string, limit int) ![]AutomationRun {
	norm := normalize_clean_slate_slug(automation_id)
	if norm.len == 0 {
		return error('automation id is required')
	}
	cap_limit := if limit > 0 && limit <= 100 { limit } else { 20 }
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT id, automation_id, project_id, status, summary, artifact_path, started_at, finished_at FROM automation_runs WHERE automation_id = ? ORDER BY started_at DESC, id DESC LIMIT ?',
		[norm, cap_limit.str()])!
	mut out := []AutomationRun{cap: rows.len}
	for row in rows {
		out << automation_run_from_row(row)
	}
	return out
}

// --- Automations HTTP Routes ---

@['/v1/automations'; get]
pub fn (app &App) list_automations_route(mut ctx Context) veb.Result {
	project_id := ctx.query['project_id'] or { '' }
	mut store := app.store
	items := store.list_automations(project_id) or {
		return json_server_error(mut ctx, 'Unable to list automations')
	}
	return ctx.json(AutomationListResponse{
		ok:          true
		automations: items
	})
}

@['/v1/automations'; post]
pub fn (app &App) create_automation_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_automation_body_bytes {
		return json_request_error(mut ctx, 'Automation payload exceeds 64 KiB limit')
	}
	input := json2.decode[AutomationInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected automation JSON')
	}
	mut store := app.store
	saved := store.upsert_automation(input, '') or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(AutomationResponse{
		ok:         true
		automation: saved
	})
}

@['/v1/automations/:id'; get]
pub fn (app &App) get_automation_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	item := store.get_automation(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'automation not found'
		})
	}
	return ctx.json(AutomationResponse{
		ok:         true
		automation: item
	})
}

@['/v1/automations/:id'; put]
pub fn (app &App) update_automation_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_automation_body_bytes {
		return json_request_error(mut ctx, 'Automation payload exceeds 64 KiB limit')
	}
	input := json2.decode[AutomationInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected automation JSON')
	}
	mut store := app.store
	saved := store.upsert_automation(input, id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(AutomationResponse{
		ok:         true
		automation: saved
	})
}

@['/v1/automations/:id'; delete]
pub fn (app &App) delete_automation_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	deleted := store.delete_automation(id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'automation not found'
		})
	}
	return ctx.json({
		'ok':      'true'
		'deleted': normalize_clean_slate_slug(id)
	})
}

@['/v1/automations/:id/run'; post]
pub fn (app &App) run_automation_route(mut ctx Context, id string) veb.Result {
	auto, run := app.trigger_automation_run(id) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
		} else {
			ctx.res.set_status(.bad_request)
		}
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json(AutomationRunResponse{
		ok:         true
		automation: auto
		run:        run
	})
}

@['/v1/automations/:id/runs'; get]
pub fn (app &App) list_automation_runs_route(mut ctx Context, id string) veb.Result {
	limit := (ctx.query['limit'] or { '20' }).int()
	mut store := app.store
	runs := store.list_automation_runs(id, limit) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(AutomationRunsResponse{
		ok:   true
		runs: runs
	})
}
