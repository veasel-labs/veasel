module main

import db.sqlite
import json2
import os
import time
import uuid
import veb

const default_loop_lease_ttl_seconds = i64(120)
const default_max_sleep_skew_seconds = i64(30)

pub struct LoopWorkspaceLease {
pub:
	lease_id               string @[json: 'lease_id']
	fencing_token          i64    @[json: 'fencing_token']
	host_id                string @[json: 'host_id']
	pid                    int
	proc_start_ticks       string @[json: 'proc_start_ticks']
	acquired_at_wall       i64    @[json: 'acquired_at_wall']
	heartbeat_wall         i64    @[json: 'heartbeat_wall']
	heartbeat_monotonic_ns i64    @[json: 'heartbeat_monotonic_ns']
	expires_at_wall        i64    @[json: 'expires_at_wall']
}

pub struct ContinuousLoopRecord {
pub:
	id                     string
	workspace              string
	name                   string
	cadence                string
	status                 string // idle | running | paused | fenced | missed_window | failed
	fencing_token          i64    @[json: 'fencing_token']
	last_run_wall          i64    @[json: 'last_run_wall']
	next_due_wall          i64    @[json: 'next_due_wall']
	last_heartbeat_wall    i64    @[json: 'last_heartbeat_wall']
	last_heartbeat_mono_ns i64    @[json: 'last_heartbeat_mono_ns']
	missed_windows         int    @[json: 'missed_windows']
	checkpoint_json        string @[json: 'checkpoint_json']
	last_error             string @[json: 'last_error'; omitempty]
	updated_at             string @[json: 'updated_at']
}

pub struct LoopTickOutcome {
pub:
	ok              bool
	loop            ContinuousLoopRecord
	lease           ?LoopWorkspaceLease @[omitempty]
	action          string // executed | fenced | missed_window | paused | skipped_not_due
	missed_detected bool @[json: 'missed_detected']
}

fn current_host_id() string {
	return os.hostname() or { 'localhost' }
}

fn current_proc_identity(pid int) string {
	owner := goal_task_owner_status(pid)
	if owner.identity.len > 0 {
		return owner.identity
	}
	return 'pid:${pid}'
}

fn parse_cadence_seconds(cadence string) !i64 {
	trimmed := cadence.trim_space().to_lower()
	if trimmed.len < 2 {
		return error('invalid cadence: ${cadence}')
	}
	unit := trimmed[trimmed.len - 1]
	val := trimmed[..trimmed.len - 1].i64()
	if val <= 0 {
		return error('invalid cadence number: ${cadence}')
	}
	return match unit {
		`m` { val * 60 }
		`h` { val * 3600 }
		`d` { val * 86400 }
		`w` { val * 7 * 86400 }
		else { error('cadence unit must be m, h, d, or w') }
	}
}

fn loop_lease_dir(workspace string, loop_id string) !string {
	ws := canonical_workspace_root(workspace)!
	if !is_valid_person_slug(loop_id) {
		return error('invalid loop id')
	}
	loops_root := os.join_path(ws, 'loops')
	if os.is_link(loops_root) {
		return error('loops directory must not be a symlink')
	}
	dir := os.join_path(loops_root, loop_id)
	if os.is_link(dir) {
		return error('loop directory must not be a symlink')
	}
	ensure_directory(dir)!
	return dir
}

fn read_loop_workspace_lease(workspace string, loop_id string) ?LoopWorkspaceLease {
	dir := loop_lease_dir(workspace, loop_id) or { return none }
	lease_path := os.join_path(dir, 'lease.json')
	if os.is_link(lease_path) || !os.is_file(lease_path) {
		return none
	}
	raw := os.read_file(lease_path) or { return none }
	return json2.decode[LoopWorkspaceLease](raw) or { return none }
}

fn is_loop_lease_active_at(lease LoopWorkspaceLease, now_wall i64, local_host string) bool {
	if lease.expires_at_wall <= now_wall {
		return false
	}
	if lease.host_id == local_host {
		owner := goal_task_owner_status(lease.pid)
		if !owner.alive {
			return false
		}
		if lease.proc_start_ticks.len > 0 && owner.identity.len > 0
			&& lease.proc_start_ticks != owner.identity {
			return false
		}
	}
	return true
}

fn acquire_loop_workspace_lease_at(workspace string, loop_id string, ttl_seconds i64, now_wall i64, now_mono_ns i64, host_id string, pid int, proc_identity string) !LoopWorkspaceLease {
	dir := loop_lease_dir(workspace, loop_id)!
	lock_path := os.join_path(dir, 'lease.lock')
	lease_path := os.join_path(dir, 'lease.json')
	create_private_file_exclusive(lock_path, '${pid}:${now_wall}\n') or {
		return error('loop lease lock is currently held')
	}
	defer {
		os.rm(lock_path) or {}
	}
	mut next_token := i64(1)
	if existing := read_loop_workspace_lease(workspace, loop_id) {
		next_token = existing.fencing_token + 1
		if is_loop_lease_active_at(existing, now_wall, host_id)
			&& (existing.host_id != host_id || existing.pid != pid) {
			return error('fenced: loop ${loop_id} lease held by host=${existing.host_id} pid=${existing.pid} (token=${existing.fencing_token})')
		}
	}
	lease := LoopWorkspaceLease{
		lease_id:               uuid.new_v4().str()
		fencing_token:          next_token
		host_id:                host_id
		pid:                    pid
		proc_start_ticks:       proc_identity
		acquired_at_wall:       now_wall
		heartbeat_wall:         now_wall
		heartbeat_monotonic_ns: now_mono_ns
		expires_at_wall:        now_wall + ttl_seconds
	}
	write_private_file_atomic(lease_path, json2.encode(lease) + '\n')!
	return lease
}

fn detect_clock_skew_or_sleep(prev_wall i64, prev_mono_ns i64, now_wall i64, now_mono_ns i64, max_skew_seconds i64) (bool, string) {
	if prev_wall <= 0 || prev_mono_ns <= 0 {
		return false, ''
	}
	if now_wall < prev_wall {
		return true, 'backward NTP clock jump detected (${now_wall} < ${prev_wall})'
	}
	wall_delta := now_wall - prev_wall
	mono_delta := if now_mono_ns >= prev_mono_ns {
		(now_mono_ns - prev_mono_ns) / 1_000_000_000
	} else {
		i64(0)
	}
	skew := wall_delta - mono_delta
	if skew > max_skew_seconds {
		return true, 'forward sleep/suspend skew detected (wall_delta=${wall_delta}s, mono_delta=${mono_delta}s, skew=${skew}s)'
	}
	return false, ''
}

fn continuous_loop_from_row(row sqlite.Row) ContinuousLoopRecord {
	return ContinuousLoopRecord{
		id:                     row.val(0)
		workspace:              row.val(1)
		name:                   row.val(2)
		cadence:                row.val(3)
		status:                 row.val(4)
		fencing_token:          row.val(5).i64()
		last_run_wall:          row.val(6).i64()
		next_due_wall:          row.val(7).i64()
		last_heartbeat_wall:    row.val(8).i64()
		last_heartbeat_mono_ns: row.val(9).i64()
		missed_windows:         row.val(10).int()
		checkpoint_json:        row.val(11)
		last_error:             row.val(12)
		updated_at:             row.val(13)
	}
}

fn (mut store Store) list_continuous_loops() ![]ContinuousLoopRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, workspace, name, cadence, status, fencing_token, last_run_wall, next_due_wall, last_heartbeat_wall, last_heartbeat_mono_ns, missed_windows, checkpoint_json, last_error, updated_at FROM continuous_loops ORDER BY id ASC')!
	return rows.map(continuous_loop_from_row(it))
}

fn (mut store Store) get_continuous_loop(id string) !ContinuousLoopRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, workspace, name, cadence, status, fencing_token, last_run_wall, next_due_wall, last_heartbeat_wall, last_heartbeat_mono_ns, missed_windows, checkpoint_json, last_error, updated_at FROM continuous_loops WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('continuous loop not found')
	}
	return continuous_loop_from_row(rows[0])
}

fn (mut store Store) create_continuous_loop(id string, workspace string, name string, cadence string) !ContinuousLoopRecord {
	if !is_valid_person_slug(id) {
		return error('invalid loop id')
	}
	cad_secs := parse_cadence_seconds(cadence)!
	now_wall := time.utc().unix()
	now_iso := time.utc().format_rfc3339()
	ws := if workspace.trim_space().len > 0 { canonical_workspace_root(workspace)! } else { '' }
	rec := ContinuousLoopRecord{
		id:                     id
		workspace:              ws
		name:                   if name.trim_space().len > 0 { name.trim_space() } else { id }
		cadence:                cadence.trim_space().to_lower()
		status:                 'idle'
		fencing_token:          0
		last_run_wall:          0
		next_due_wall:          now_wall + cad_secs
		last_heartbeat_wall:    now_wall
		last_heartbeat_mono_ns: i64(time.sys_mono_now())
		missed_windows:         0
		checkpoint_json:        '{}'
		updated_at:             now_iso
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO continuous_loops (id, workspace, name, cadence, status, fencing_token, last_run_wall, next_due_wall, last_heartbeat_wall, last_heartbeat_mono_ns, missed_windows, checkpoint_json, last_error, updated_at) VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, ?, 0, ?, ?, ?)',
		[rec.id, rec.workspace, rec.name, rec.cadence, rec.status, rec.next_due_wall.str(),
			rec.last_heartbeat_wall.str(), rec.last_heartbeat_mono_ns.str(), rec.checkpoint_json,
			'', rec.updated_at])!
	store.mu.unlock()
	return rec
}

fn (mut store Store) tick_continuous_loop_at(id string, account_id string, now_wall i64, now_mono_ns i64, force bool) !LoopTickOutcome {
	loop := store.get_continuous_loop(id)!
	if loop.status == 'paused' {
		return LoopTickOutcome{
			ok:     true
			loop:   loop
			action: 'paused'
		}
	}
	// Synchronous global & per-account pause kill-switch check before any step
	store.check_social_dispatch_allowed(account_id) or {
		return LoopTickOutcome{
			ok:     true
			loop:   loop
			action: 'paused'
		}
	}
	cad_secs := parse_cadence_seconds(loop.cadence)!
	skewed, skew_reason := detect_clock_skew_or_sleep(loop.last_heartbeat_wall,
		loop.last_heartbeat_mono_ns, now_wall, now_mono_ns, default_max_sleep_skew_seconds)
	if skewed || (loop.next_due_wall > 0 && now_wall > loop.next_due_wall + cad_secs) {
		// Sleep/NTP skew or overdue window: fence and mark missed_window, never burst-replay!
		next_due := now_wall + cad_secs
		reason := if skewed {
			skew_reason
		} else {
			'missed scheduled window (${loop.next_due_wall} < ${now_wall}) without burst replay'
		}
		now_iso := time.utc().format_rfc3339()
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE continuous_loops SET status = 'missed_window', missed_windows = missed_windows + 1, next_due_wall = ?, last_heartbeat_wall = ?, last_heartbeat_mono_ns = ?, last_error = ?, updated_at = ? WHERE id = ?",
			[next_due.str(), now_wall.str(), now_mono_ns.str(), reason, now_iso, id])!
		store.mu.unlock()
		updated := store.get_continuous_loop(id)!
		store.publish_system_event('loop.updated', EventData{
			loop_id: id
			status:  'missed_window'
		})
		return LoopTickOutcome{
			ok:              true
			loop:            updated
			action:          'missed_window'
			missed_detected: true
		}
	}
	if !force && loop.next_due_wall > 0 && now_wall < loop.next_due_wall {
		return LoopTickOutcome{
			ok:     true
			loop:   loop
			action: 'skipped_not_due'
		}
	}
	mut lease := ?LoopWorkspaceLease(none)
	mut token := loop.fencing_token + 1
	if loop.workspace.len > 0 {
		pid := os.getpid()
		acquired := acquire_loop_workspace_lease_at(loop.workspace, loop.id,
			default_loop_lease_ttl_seconds, now_wall, now_mono_ns, current_host_id(), pid,
			current_proc_identity(pid)) or {
			now_iso := time.utc().format_rfc3339()
			store.mu.lock()
			_ = store.db.exec_param_many("UPDATE continuous_loops SET status = 'fenced', last_error = ?, updated_at = ? WHERE id = ?",
				[err.msg(), now_iso, id])!
			store.mu.unlock()
			updated := store.get_continuous_loop(id)!
			return LoopTickOutcome{
				ok:     false
				loop:   updated
				action: 'fenced'
			}
		}
		lease = acquired
		token = acquired.fencing_token
	}
	next_due := now_wall + cad_secs
	now_iso := time.utc().format_rfc3339()
	checkpoint := json2.encode({
		'last_tick_wall': json2.Any(now_wall)
		'fencing_token':  json2.Any(token)
	})
	next_status := if loop.status == 'running' { 'running' } else { 'idle' }
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE continuous_loops SET status = ?, fencing_token = ?, last_run_wall = ?, next_due_wall = ?, last_heartbeat_wall = ?, last_heartbeat_mono_ns = ?, checkpoint_json = ?, last_error = '', updated_at = ? WHERE id = ?",
		[next_status, token.str(), now_wall.str(), next_due.str(), now_wall.str(), now_mono_ns.str(),
			checkpoint, now_iso, id])!
	store.mu.unlock()
	updated := store.get_continuous_loop(id)!
	store.publish_system_event('loop.updated', EventData{
		loop_id: id
		status:  'executed'
	})
	return LoopTickOutcome{
		ok:     true
		loop:   updated
		lease:  lease
		action: 'executed'
	}
}

fn (mut store Store) set_continuous_loop_paused(id string, paused bool) !ContinuousLoopRecord {
	_ = store.get_continuous_loop(id)!
	next_status := if paused { 'paused' } else { 'idle' }
	now_iso := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE continuous_loops SET status = ?, updated_at = ? WHERE id = ?',
		[next_status, now_iso, id])!
	store.mu.unlock()
	store.publish_system_event('loop.updated', EventData{
		loop_id: id
		status:  next_status
	})
	return store.get_continuous_loop(id)
}

// --- HTTP Routes ---

@['/v1/loops'; get]
pub fn (app &App) list_continuous_loops_route(mut ctx Context) veb.Result {
	mut store := app.store
	loops := store.list_continuous_loops() or {
		return json_server_error(mut ctx, 'Unable to list continuous loops')
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'loops': json2.decode[json2.Any](json2.encode(loops)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/loops'; post]
pub fn (app &App) create_continuous_loop_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected continuous loop JSON')
	}
	id := json_string_field(fields, 'id')
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	name := json_string_field(fields, 'name')
	cadence := json_string_field(fields, 'cadence')
	mut store := app.store
	rec := store.create_continuous_loop(id, ws, name, if cadence.len > 0 {
		cadence
	} else {
		'1h'
	}) or { return json_request_error(mut ctx, err.msg()) }
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':   json2.Any(true)
		'loop': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/loops/:id/tick'; post]
pub fn (app &App) tick_continuous_loop_route(mut ctx Context, id string) veb.Result {
	mut account_id := ''
	mut force := true
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			account_id = json_string_field(fields, 'account_id')
			if f := fields['force'] {
				if f is bool {
					force = f as bool
				}
			}
		}
	}
	mut store := app.store
	outcome := store.tick_continuous_loop_at(id, account_id, time.utc().unix(),
		i64(time.sys_mono_now()), force) or {
		if err.msg() == 'continuous loop not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(outcome)
}

@['/v1/loops/:id/pause'; post]
pub fn (app &App) pause_continuous_loop_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	rec := store.set_continuous_loop_paused(id, true) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json({
		'ok':   json2.Any(true)
		'loop': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/loops/:id/resume'; post]
pub fn (app &App) resume_continuous_loop_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	rec := store.set_continuous_loop_paused(id, false) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json({
		'ok':   json2.Any(true)
		'loop': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/loops/:id/lease'; get]
pub fn (app &App) get_continuous_loop_lease_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	loop := store.get_continuous_loop(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	lease := if loop.workspace.len > 0 {
		read_loop_workspace_lease(loop.workspace, loop.id)
	} else {
		?LoopWorkspaceLease(none)
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'lease': if l := lease {
			json2.decode[json2.Any](json2.encode(l)) or { json2.Any(json2.Null{}) }
		} else {
			json2.Any(json2.Null{})
		}
	})
}
