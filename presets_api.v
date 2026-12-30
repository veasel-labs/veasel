module main

import db.sqlite
import json2
import time
import veb

const max_preset_body_bytes = 64 * 1024

pub struct Preset {
pub:
	id                 string
	name               string
	role               string
	goal               string
	system_prompt      string @[json: 'system_prompt']
	harness            string
	preferred_provider string   @[json: 'preferred_provider']
	preferred_model    string   @[json: 'preferred_model']
	reasoning_effort   string   @[json: 'reasoning_effort']
	cli_flags          []string @[json: 'cli_flags']
	skills             []string
	mcp_servers        []string @[json: 'mcp_servers']
	execution_policy   string   @[json: 'execution_policy']
	avatar_sprite      string   @[json: 'avatar_sprite']
	avatar_accent      string   @[json: 'avatar_accent']
	archived           bool
	updated_at         i64 @[json: 'updated_at']
}

pub struct PresetInput {
pub:
	id                 string @[omitempty]
	name               string
	role               string   @[omitempty]
	goal               string   @[omitempty]
	system_prompt      string   @[json: 'system_prompt'; omitempty]
	harness            string   @[omitempty]
	preferred_provider string   @[json: 'preferred_provider'; omitempty]
	preferred_model    string   @[json: 'preferred_model'; omitempty]
	reasoning_effort   string   @[json: 'reasoning_effort'; omitempty]
	cli_flags          []string @[json: 'cli_flags'; omitempty]
	skills             []string @[omitempty]
	mcp_servers        []string @[json: 'mcp_servers'; omitempty]
	execution_policy   string   @[json: 'execution_policy'; omitempty]
	avatar_sprite      string   @[json: 'avatar_sprite'; omitempty]
	avatar_accent      string   @[json: 'avatar_accent'; omitempty]
	archived           bool     @[omitempty]
}

pub struct PresetListResponse {
pub:
	ok      bool
	presets []Preset
}

pub struct PresetResponse {
pub:
	ok     bool
	preset Preset
}

pub struct PresetSeedResponse {
pub:
	ok      bool
	seeded  int
	presets []Preset
}

fn normalize_clean_slate_slug(raw string) string {
	trimmed := raw.trim_space().to_lower()
	if trimmed.len == 0 {
		return ''
	}
	mut out := []u8{cap: trimmed.len}
	mut prev_dash := false
	for ch in trimmed {
		if (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) {
			out << ch
			prev_dash = false
		} else if (ch == `-` || ch == `_` || ch == ` ` || ch == `.` || ch == `/`) && out.len > 0
			&& !prev_dash {
			out << `-`
			prev_dash = true
		}
	}
	return out.bytestr().trim_right('-')
}

fn clean_string_list(items []string) []string {
	mut out := []string{}
	for item in items {
		trimmed := item.trim_space()
		if trimmed.len > 0 && trimmed !in out {
			out << trimmed
		}
	}
	return out
}

fn decode_json_string_list(raw string) []string {
	if raw.trim_space().len == 0 {
		return []string{}
	}
	return json2.decode[[]string](raw) or { []string{} }
}

fn preset_from_row(row sqlite.Row) Preset {
	return Preset{
		id:                 row.val(0)
		name:               row.val(1)
		role:               row.val(2)
		goal:               row.val(3)
		system_prompt:      row.val(4)
		harness:            row.val(5)
		preferred_provider: row.val(6)
		preferred_model:    row.val(7)
		cli_flags:          decode_json_string_list(row.val(8))
		skills:             decode_json_string_list(row.val(9))
		mcp_servers:        decode_json_string_list(row.val(10))
		execution_policy:   row.val(11)
		avatar_sprite:      row.val(12)
		avatar_accent:      row.val(13)
		archived:           row.val(14) == '1'
		updated_at:         row.val(15).i64()
		reasoning_effort:   row.val(16)
	}
}

fn default_starter_presets() []PresetInput {
	return [
		PresetInput{
			id:               'architect'
			name:             'Staff Architect'
			role:             'architect'
			goal:             'Design clean system boundaries, review tradeoffs, and produce concise implementation plans.'
			system_prompt:    'You are a pragmatic staff software architect. Prioritize simplicity, explicit contracts, and clear ownership boundaries.'
			execution_policy: 'ask'
			skills:           ['deep-review', 'adr']
		},
		PresetInput{
			id:               'implementer'
			name:             'Feature Implementer'
			role:             'implementer'
			goal:             'Ship well-tested, minimal, production-ready code changes.'
			system_prompt:    'You are a focused software engineer. Implement changes cleanly with unit tests and verify builds before finishing.'
			execution_policy: 'auto-edit'
			skills:           ['development-workflow']
		},
		PresetInput{
			id:               'reviewer'
			name:             'Code & Security Reviewer'
			role:             'reviewer'
			goal:             'Audit diffs for correctness, regressions, security hazards, and unnecessary complexity.'
			system_prompt:    'You are a strict evidence-based code and security reviewer. Report concrete findings with file and line references.'
			execution_policy: 'ask'
			skills:           ['deep-review']
		},
		PresetInput{
			id:               'debugger'
			name:             'Systems Debugger'
			role:             'debugger'
			goal:             'Reproduce bugs deterministically, isolate root causes, and add regression tests.'
			system_prompt:    'You are a methodical debugger. Form hypotheses, verify with minimal reproductions, and fix root causes rather than symptoms.'
			execution_policy: 'ask'
		},
		PresetInput{
			id:               'creative-director'
			name:             'Creative Director'
			role:             'creative'
			goal:             'Craft cohesive visual direction, UI polish, and multimedia storyboards.'
			system_prompt:    'You are a detail-oriented creative director focused on typography, layout hierarchy, motion, and accessible visual craft.'
			execution_policy: 'ask'
			skills:           ['frontend-design']
		},
		PresetInput{
			id:               'technical-writer'
			name:             'Technical Writer'
			role:             'writer'
			goal:             'Write crisp documentation, changelogs, and operator guides.'
			system_prompt:    'You are a concise technical writer. Prefer concrete examples, accurate command invocations, and zero filler.'
			execution_policy: 'auto-edit'
		},
	]
}

fn (mut store Store) list_presets(include_archived bool) ![]Preset {
	store.mu.lock()
	defer { store.mu.unlock() }
	query := if include_archived {
		'SELECT id, name, role, goal, system_prompt, harness, preferred_provider, preferred_model, cli_flags_json, skills_json, mcp_servers_json, execution_policy, avatar_sprite, avatar_accent, archived, updated_at, reasoning_effort FROM presets ORDER BY name ASC, id ASC'
	} else {
		'SELECT id, name, role, goal, system_prompt, harness, preferred_provider, preferred_model, cli_flags_json, skills_json, mcp_servers_json, execution_policy, avatar_sprite, avatar_accent, archived, updated_at, reasoning_effort FROM presets WHERE archived = 0 ORDER BY name ASC, id ASC'
	}
	rows := store.db.exec(query)!
	mut out := []Preset{cap: rows.len}
	for row in rows {
		out << preset_from_row(row)
	}
	return out
}

fn (mut store Store) get_preset(id string) !Preset {
	norm := normalize_clean_slate_slug(id)
	if norm.len == 0 {
		return error('preset id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, name, role, goal, system_prompt, harness, preferred_provider, preferred_model, cli_flags_json, skills_json, mcp_servers_json, execution_policy, avatar_sprite, avatar_accent, archived, updated_at, reasoning_effort FROM presets WHERE id = ?',
		norm)!
	if rows.len != 1 {
		return error('preset not found')
	}
	return preset_from_row(rows[0])
}

fn (mut store Store) upsert_preset(input PresetInput, force_id string) !Preset {
	name := input.name.trim_space()
	if name.len == 0 {
		return error('preset name is required')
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
		return error('preset id must contain alphanumeric characters')
	}
	policy := if input.execution_policy.trim_space().len > 0 {
		input.execution_policy.trim_space()
	} else {
		'ask'
	}
	reasoning_effort := normalize_reasoning_effort(input.reasoning_effort)!
	cli_flags := clean_string_list(input.cli_flags)
	skills := clean_string_list(input.skills)
	mcp_servers := clean_string_list(input.mcp_servers)
	now_unix := time.utc().unix()
	archived_int := if input.archived { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO presets (id, name, role, goal, system_prompt, harness, preferred_provider, preferred_model, cli_flags_json, skills_json, mcp_servers_json, execution_policy, avatar_sprite, avatar_accent, archived, updated_at, reasoning_effort)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			name = excluded.name,
			role = excluded.role,
			goal = excluded.goal,
			system_prompt = excluded.system_prompt,
			harness = excluded.harness,
			preferred_provider = excluded.preferred_provider,
			preferred_model = excluded.preferred_model,
			cli_flags_json = excluded.cli_flags_json,
			skills_json = excluded.skills_json,
			mcp_servers_json = excluded.mcp_servers_json,
			execution_policy = excluded.execution_policy,
			avatar_sprite = excluded.avatar_sprite,
			avatar_accent = excluded.avatar_accent,
			archived = excluded.archived,
			updated_at = excluded.updated_at,
			reasoning_effort = excluded.reasoning_effort',
		[id, name, input.role.trim_space(), input.goal.trim_space(), input.system_prompt.trim_space(),
			input.harness.trim_space(), input.preferred_provider.trim_space(),
			input.preferred_model.trim_space(), json2.encode(cli_flags), json2.encode(skills),
			json2.encode(mcp_servers), policy, input.avatar_sprite.trim_space(),
			input.avatar_accent.trim_space(), archived_int, now_unix.str(), reasoning_effort])!
	store.mu.unlock()
	return Preset{
		id:                 id
		name:               name
		role:               input.role.trim_space()
		goal:               input.goal.trim_space()
		system_prompt:      input.system_prompt.trim_space()
		harness:            input.harness.trim_space()
		preferred_provider: input.preferred_provider.trim_space()
		preferred_model:    input.preferred_model.trim_space()
		reasoning_effort:   reasoning_effort
		cli_flags:          cli_flags
		skills:             skills
		mcp_servers:        mcp_servers
		execution_policy:   policy
		avatar_sprite:      input.avatar_sprite.trim_space()
		avatar_accent:      input.avatar_accent.trim_space()
		archived:           input.archived
		updated_at:         now_unix
	}
}

fn (mut store Store) delete_preset(id string) !bool {
	norm := normalize_clean_slate_slug(id)
	if norm.len == 0 {
		return error('preset id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param('DELETE FROM presets WHERE id = ?', norm)!
	return store.db.get_affected_rows_count() > 0
}

fn (mut store Store) seed_default_presets() !(int, []Preset) {
	defaults := default_starter_presets()
	mut seeded := 0
	for item in defaults {
		if _ := store.get_preset(item.id) {
			continue
		}
		_ = store.upsert_preset(item, item.id)!
		seeded++
	}
	presets := store.list_presets(false)!
	return seeded, presets
}

// --- Preset HTTP Routes ---

@['/v1/presets'; get]
pub fn (app &App) list_presets_route(mut ctx Context) veb.Result {
	include_archived := (ctx.query['include_archived'] or { '' }) in ['1', 'true']
	mut store := app.store
	presets := store.list_presets(include_archived) or {
		return json_server_error(mut ctx, 'Unable to list presets')
	}
	return ctx.json(PresetListResponse{
		ok:      true
		presets: presets
	})
}

@['/v1/presets'; post]
pub fn (app &App) create_preset_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_preset_body_bytes {
		return json_request_error(mut ctx, 'Preset payload exceeds 64 KiB limit')
	}
	input := json2.decode[PresetInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected preset JSON')
	}
	mut store := app.store
	saved := store.upsert_preset(input, '') or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(PresetResponse{
		ok:     true
		preset: saved
	})
}

@['/v1/presets/seed-defaults'; post]
pub fn (app &App) seed_default_presets_route(mut ctx Context) veb.Result {
	mut store := app.store
	seeded, presets := store.seed_default_presets() or {
		return json_server_error(mut ctx, 'Unable to seed default presets')
	}
	return ctx.json(PresetSeedResponse{
		ok:      true
		seeded:  seeded
		presets: presets
	})
}

@['/v1/presets/:id'; get]
pub fn (app &App) get_preset_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	preset := store.get_preset(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'preset not found'
		})
	}
	return ctx.json(PresetResponse{
		ok:     true
		preset: preset
	})
}

@['/v1/presets/:id'; put]
pub fn (app &App) update_preset_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_preset_body_bytes {
		return json_request_error(mut ctx, 'Preset payload exceeds 64 KiB limit')
	}
	input := json2.decode[PresetInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected preset JSON')
	}
	mut store := app.store
	saved := store.upsert_preset(input, id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PresetResponse{
		ok:     true
		preset: saved
	})
}

@['/v1/presets/:id'; delete]
pub fn (app &App) delete_preset_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	deleted := store.delete_preset(id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'preset not found'
		})
	}
	return ctx.json({
		'ok':      'true'
		'deleted': normalize_clean_slate_slug(id)
	})
}
