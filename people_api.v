module main

import json2
import time
import uuid
import veb

pub struct PeopleResponse {
pub:
	ok     bool
	people []Person
}

pub struct PersonResponse {
pub:
	ok     bool
	person Person
}

pub struct PersonBindingsResponse {
pub:
	ok    bool
	roles []PersonRoleBinding
}

pub struct PersonSessionsResponse {
pub:
	ok       bool
	sessions []PersonSession
}

pub struct PersonSessionResponse {
pub:
	ok      bool
	session PersonSession
}

pub struct PersonStartResponse {
pub:
	ok             bool
	session        PersonSession
	veasel_session Session @[json: 'veasel_session']
}

pub struct PeopleOrgChartResponse {
pub:
	ok               bool
	nodes            []OrgChartNode
	escalation_chain []Person @[json: 'escalation_chain'; omitempty]
	total            int
}

fn extract_workspace_from_query_or_body(ctx &Context, raw_body string) string {
	q_ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if q_ws.len > 0 {
		return q_ws
	}
	if raw_body.trim_space().len > 0 && raw_body.len <= 128 * 1024 {
		if m := json2.decode[map[string]json2.Any](raw_body) {
			if w := m['workspace'] {
				if w is string && w.trim_space().len > 0 {
					return w.trim_space()
				}
			}
			if d := m['directory'] {
				if d is string && d.trim_space().len > 0 {
					return d.trim_space()
				}
			}
		}
	}
	return ''
}

fn decode_person_write_request(ctx &Context) !(string, string, bool) {
	if ctx.req.data.len > 128 * 1024 {
		return error('Person request exceeds 128 KiB limit')
	}
	root := json2.decode[json2.Any](ctx.req.data) or { return error('Expected JSON body') }
	if root !is map[string]json2.Any {
		return error('Expected JSON object')
	}
	m := root as map[string]json2.Any
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return error('workspace is required')
	}
	mut confirm_bypass := false
	if cb := m['confirm_bypass'] {
		if cb !is bool {
			return error('confirm_bypass must be a boolean')
		}
		confirm_bypass = cb as bool
	}
	if p_any := m['person'] {
		if p_any !is map[string]json2.Any {
			return error('person must be a JSON object')
		}
		mut p_map := (p_any as map[string]json2.Any).clone()
		if pcb := p_map['confirm_bypass'] {
			if pcb !is bool {
				return error('confirm_bypass must be a boolean')
			}
			confirm_bypass = confirm_bypass || (pcb as bool)
			p_map.delete('confirm_bypass')
		}
		return ws, json2.encode(p_map), confirm_bypass
	}
	// Also accept flat person JSON when workspace was supplied via query param
	mut clean := m.clone()
	clean.delete('workspace')
	clean.delete('directory')
	clean.delete('confirm_bypass')
	return ws, json2.encode(clean), confirm_bypass
}

@['/v1/people'; get]
pub fn (app &App) list_people(mut ctx Context) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace or directory query parameter is required')
	}
	mut store := app.store
	people := list_workspace_people_with_store(mut store, ws) or {
		if err.msg().contains('does not exist') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PeopleResponse{
		ok:     true
		people: people
	})
}

@['/v1/people'; post]
pub fn (app &App) create_person(mut ctx Context) veb.Result {
	ws, person_raw, confirm_bypass := decode_person_write_request(ctx) or {
		return json_request_error(mut ctx, err.msg())
	}
	person := validate_person_dto_json_raw(person_raw, confirm_bypass) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	saved := save_workspace_person_with_store(mut store, ws, person, true, confirm_bypass) or {
		if err.msg() == 'person already exists' {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}

@['/v1/people/bindings'; get]
pub fn (app &App) get_people_bindings(mut ctx Context) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace or directory query parameter is required')
	}
	roles := load_workspace_person_bindings(ws) or {
		if err.msg().contains('does not exist') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PersonBindingsResponse{
		ok:    true
		roles: roles
	})
}

@['/v1/people/bindings'; put]
pub fn (app &App) put_people_bindings(mut ctx Context) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Bindings request exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object with workspace and roles')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	roles_any := fields['roles'] or { return json_request_error(mut ctx, 'roles is required') }
	if roles_any !is map[string]json2.Any {
		return json_request_error(mut ctx, 'roles must be an object')
	}
	mut roles_map := map[string]string{}
	for k, v in roles_any as map[string]json2.Any {
		if v is string {
			roles_map[k] = v as string
		} else if v is map[string]json2.Any {
			vm := v as map[string]json2.Any
			if pid := vm['person_id'] {
				if pid is string {
					roles_map[k] = pid as string
				}
			}
		}
	}
	saved := save_workspace_person_bindings(ws, roles_map) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PersonBindingsResponse{
		ok:    true
		roles: saved
	})
}

@['/v1/people/import/munder-preview'; post]
pub fn (app &App) preview_munder_import(mut ctx Context) veb.Result {
	if ctx.req.data.len > 128 * 1024 {
		return json_request_error(mut ctx, 'Munder import payload exceeds 128 KiB limit')
	}
	mut raw_payload := ctx.req.data
	if m := json2.decode[map[string]json2.Any](ctx.req.data) {
		if raw_str := m['raw'] {
			if raw_str is string {
				raw_payload = raw_str as string
			}
		} else if hire_obj := m['hire'] {
			raw_payload = json2.encode(hire_obj)
		}
	}
	review := review_munder_hire_payload(raw_payload) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'person':  json2.decode[json2.Any](json2.encode(review.person)) or { json2.Any('') }
		'ignored': json2.Any(review.ignored.map(json2.Any(it)))
	})
}

@['/v1/people/import/munder'; post]
pub fn (app &App) import_munder_person(mut ctx Context) veb.Result {
	if ctx.req.data.len > 128 * 1024 {
		return json_request_error(mut ctx, 'Munder import payload exceeds 128 KiB limit')
	}
	m := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	mut raw_payload := ''
	if raw_str := m['raw'] {
		if raw_str is string {
			raw_payload = raw_str as string
		}
	} else if hire_obj := m['hire'] {
		raw_payload = json2.encode(hire_obj)
	} else if p_obj := m['person'] {
		// Allow persisting an already-reviewed Person with import_source
		p_raw := json2.encode(p_obj)
		person := validate_person_dto_json_raw(p_raw, false) or {
			return json_request_error(mut ctx, err.msg())
		}
		if person.import_source == none {
			return json_request_error(mut ctx, 'Munder import requires import_source metadata')
		}
		mut store := app.store
		saved := save_workspace_person_with_store(mut store, ws, person, true, false) or {
			if err.msg() == 'person already exists' {
				return json_conflict_error(mut ctx, err.msg())
			}
			return json_request_error(mut ctx, err.msg())
		}
		ctx.res.set_status(.created)
		return ctx.json(PersonResponse{
			ok:     true
			person: saved
		})
	}
	if raw_payload.len == 0 {
		return json_request_error(mut ctx, 'raw or hire payload is required')
	}
	review := review_munder_hire_payload(raw_payload) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	saved := save_workspace_person_with_store(mut store, ws, review.person, true, false) or {
		if err.msg() == 'person already exists' {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}

@['/v1/people/sessions'; get]
pub fn (app &App) list_person_sessions_route(mut ctx Context) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	mut store := app.store
	sessions := store.list_person_sessions(ws) or {
		return json_server_error(mut ctx, 'Unable to list person sessions')
	}
	return ctx.json(PersonSessionsResponse{
		ok:       true
		sessions: sessions
	})
}

@['/v1/people/sessions'; post]
pub fn (app &App) create_person_session_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Person session request exceeds 16 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	person_id := json_string_field(fields, 'person_id')
	project_id := json_string_field(fields, 'project_id')
	provider := json_string_field(fields, 'provider')
	model := json_string_field(fields, 'model')
	if ws.len == 0 || person_id.len == 0 {
		return json_request_error(mut ctx, 'workspace and person_id are required')
	}
	mut store := app.store
	person := get_workspace_person_with_store(mut store, ws, person_id) or {
		if err.msg() == 'person not found' || err.msg().contains('does not exist') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if person.archived {
		return json_request_error(mut ctx, 'archived person cannot start a session')
	}
	cwd := resolve_person_project_cwd(ws, project_id) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	app.validate_session_scope_refs(cwd, person.skills, person.mcp_servers) or {
		return json_request_error(mut ctx, err.msg())
	}
	eff_provider := if provider.len > 0 {
		provider
	} else if person.preferred_provider.len > 0 {
		person.preferred_provider
	} else if person.harness.len > 0 && person.harness != 'veasel' {
		person.harness
	} else {
		''
	}
	eff_model := if model.len > 0 { model } else { person.preferred_model }
	resolved_ws := canonical_workspace_root(ws) or { ws }
	ps := store.insert_person_session(PersonSession{
		id:         uuid.new_v4().str()
		workspace:  resolved_ws
		person_id:  person.id
		person:     person.name
		role:       person.role
		project_id: project_id
		cwd:        cwd
		provider:   eff_provider
		model:      eff_model
		status:     'launching'
		started_at: time.utc().format_rfc3339()
		exit_code:  -1
	}) or { return json_server_error(mut ctx, 'Unable to persist person session') }
	ctx.res.set_status(.created)
	return ctx.json(PersonSessionResponse{
		ok:      true
		session: ps
	})
}

@['/v1/people/sessions/:id/status'; post]
pub fn (app &App) update_person_session_status_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'Person session status request exceeds 8 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	status := json_string_field(fields, 'status')
	pty_id := json_string_field(fields, 'pty_id')
	mut exit_code := -1
	if ec := fields['exit_code'] {
		exit_code = ec.int()
	}
	mut store := app.store
	updated := store.update_person_session_status(id, status, exit_code, pty_id) or {
		msg := err.msg()
		if msg == 'person session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: msg
			})
		}
		if msg.starts_with('invalid lifecycle transition') {
			return json_conflict_error(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	return ctx.json(PersonSessionResponse{
		ok:      true
		session: updated
	})
}

@['/v1/people/sessions/:id/stop'; post]
pub fn (app &App) stop_person_session_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	updated := store.update_person_session_status(id, 'stopped', 0, '') or {
		msg := err.msg()
		if msg == 'person session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: msg
			})
		}
		if msg.starts_with('invalid lifecycle transition') {
			return json_conflict_error(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	return ctx.json(PersonSessionResponse{
		ok:      true
		session: updated
	})
}

@['/v1/people/org-chart'; get]
pub fn (app &App) get_people_org_chart(mut ctx Context) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace or directory query parameter is required')
	}
	mut store := app.store
	people := list_workspace_people_with_store(mut store, ws) or {
		if err.msg().contains('does not exist') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	org_filter := ctx.query['org_id'] or { '' }.trim_space()
	dept_filter := ctx.query['department'] or { '' }.trim_space()
	person_id := ctx.query['person_id'] or { '' }.trim_space()
	mut filtered := []Person{cap: people.len}
	for p in people {
		if org_filter.len > 0 && p.org_id.trim_space() != org_filter {
			continue
		}
		if dept_filter.len > 0 && p.department.trim_space() != dept_filter {
			continue
		}
		filtered << p
	}
	nodes := org_chart_nodes(filtered)
	chain := if person_id.len > 0 { escalation_chain(filtered, person_id) } else { []Person{} }
	return ctx.json(PeopleOrgChartResponse{
		ok:               true
		nodes:            nodes
		escalation_chain: chain
		total:            nodes.len
	})
}

@['/api/v1/people/org-chart'; get]
pub fn (app &App) get_people_org_chart_api(mut ctx Context) veb.Result {
	return app.get_people_org_chart(mut ctx)
}

@['/v1/people/:id'; get]
pub fn (app &App) get_person_route(mut ctx Context, id string) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace or directory query parameter is required')
	}
	mut store := app.store
	person := get_workspace_person_with_store(mut store, ws, id) or {
		if err.msg() == 'person not found' || err.msg().contains('does not exist') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PersonResponse{
		ok:     true
		person: person
	})
}

@['/v1/people/:id'; put]
pub fn (app &App) update_person_route(mut ctx Context, id string) veb.Result {
	ws, person_raw, confirm_bypass := decode_person_write_request(ctx) or {
		return json_request_error(mut ctx, err.msg())
	}
	person := validate_person_dto_json_raw(person_raw, confirm_bypass) or {
		return json_request_error(mut ctx, err.msg())
	}
	if person.id != id {
		return json_request_error(mut ctx, 'Person id in body must match URL path')
	}
	mut store := app.store
	saved := save_workspace_person_with_store(mut store, ws, person, false, confirm_bypass) or {
		if err.msg() == 'person not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}

@['/v1/people/:id/archive'; post]
pub fn (app &App) archive_person_route(mut ctx Context, id string) veb.Result {
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	mut store := app.store
	existing := get_workspace_person_with_store(mut store, ws, id) or {
		if err.msg() == 'person not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	saved := save_workspace_person_with_store(mut store, ws, Person{
		...existing
		archived: true
	}, false, existing.permission_mode == 'bypass') or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}

@['/v1/people/:id/restore'; post]
pub fn (app &App) restore_person_route(mut ctx Context, id string) veb.Result {
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	mut store := app.store
	existing := get_workspace_person_with_store(mut store, ws, id) or {
		if err.msg() == 'person not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	saved := save_workspace_person_with_store(mut store, ws, Person{
		...existing
		archived: false
	}, false, existing.permission_mode == 'bypass') or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}

fn people_json_string_array_field(fields map[string]json2.Any, key string) !(bool, []string) {
	raw := fields[key] or { return false, []string{} }
	if raw !is []json2.Any {
		return error('${key} must be an array of strings')
	}
	mut out := []string{}
	for item in raw as []json2.Any {
		if item !is string {
			return error('${key} must be an array of strings')
		}
		out << (item as string)
	}
	return true, out
}

@['/v1/people/:id/start'; post]
pub fn (app &App) start_person_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 32_768 {
		return json_request_error(mut ctx, 'Person start request exceeds 32 KiB limit')
	}
	mut fields := map[string]json2.Any{}
	if ctx.req.data.trim_space().len > 0 {
		fields = json2.decode[map[string]json2.Any](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected JSON object')
		}
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	mut store := app.store
	person := get_workspace_person_with_store(mut store, ws, id) or {
		if err.msg() == 'person not found' || err.msg().contains('does not exist') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if person.archived {
		return json_request_error(mut ctx, 'archived person cannot start a session')
	}
	project_id := json_string_field(fields, 'project_id')
	provider := json_string_field(fields, 'provider')
	model := json_string_field(fields, 'model')
	harness := json_string_field(fields, 'harness')
	custom_command := json_string_field(fields, 'custom_command')
	system_prompt := json_string_field(fields, 'system_prompt')
	permission_mode := json_string_field(fields, 'permission_mode')
	reasoning_effort := json_string_field(fields, 'reasoning_effort')
	pty_id := json_string_field(fields, 'pty_id')
	mut confirm_bypass := false
	if cb := fields['confirm_bypass'] {
		if cb !is bool {
			return json_request_error(mut ctx, 'confirm_bypass must be a boolean')
		}
		confirm_bypass = cb as bool
	}
	has_cli_flags, req_cli_flags := people_json_string_array_field(fields, 'cli_flags') or {
		return json_request_error(mut ctx, err.msg())
	}
	has_skills, req_skills := people_json_string_array_field(fields, 'skills') or {
		return json_request_error(mut ctx, err.msg())
	}
	has_mcp, req_mcp := people_json_string_array_field(fields, 'mcp_servers') or {
		return json_request_error(mut ctx, err.msg())
	}
	mut has_permissions := false
	mut req_permissions := ?PersonPermissions(none)
	if perm_any := fields['permissions'] {
		if perm_any !is map[string]json2.Any {
			return json_request_error(mut ctx, 'permissions must be an object')
		}
		has_permissions = true
		req_permissions = json2.decode[PersonPermissions](json2.encode(perm_any)) or {
			return json_request_error(mut ctx, 'permissions is invalid')
		}
	}
	mut has_budget := false
	mut req_budget := ?PersonBudget(none)
	if budget_any := fields['budget'] {
		if budget_any !is map[string]json2.Any {
			return json_request_error(mut ctx, 'budget must be an object')
		}
		has_budget = true
		req_budget = json2.decode[PersonBudget](json2.encode(budget_any)) or {
			return json_request_error(mut ctx, 'budget is invalid')
		}
	}
	cwd := resolve_person_project_cwd(ws, project_id) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	eff_harness := if harness.len > 0 { harness } else { person.harness }
	eff_custom_command := if custom_command.len > 0 {
		custom_command
	} else {
		person.custom_command
	}
	eff_cli_flags := if has_cli_flags { req_cli_flags } else { person.cli_flags }
	eff_system_prompt := if system_prompt.len > 0 { system_prompt } else { person.system_prompt }
	eff_permission_mode := if permission_mode.len > 0 {
		permission_mode
	} else if person.permission_mode.len > 0 {
		person.permission_mode
	} else {
		'ask'
	}
	eff_permissions := if has_permissions { req_permissions } else { person.permissions }
	eff_skills := if has_skills { req_skills } else { person.skills }
	eff_mcp_servers := if has_mcp { req_mcp } else { person.mcp_servers }
	eff_budget := if has_budget { req_budget } else { person.budget }
	mut eff_provider := if provider.len > 0 { provider } else { person.preferred_provider }
	mut eff_model := if model.len > 0 { model } else { person.preferred_model }
	eff_reasoning_effort := if reasoning_effort.len > 0 {
		reasoning_effort
	} else {
		person.reasoning_effort
	}
	if eff_harness == 'custom' && provider.len == 0 {
		eff_provider = 'custom'
		if eff_model.len == 0 {
			eff_model = 'custom'
		}
	} else if eff_harness.len > 0 && eff_harness != 'veasel' && provider.len == 0 {
		eff_provider = eff_harness
		if eff_model.len == 0 {
			eff_model = 'default'
		}
	} else if eff_provider.len > 0 {
		norm_prov := normalize_cli_provider_target(eff_provider)
		if norm_prov != 'custom' && provider_cli_by_id(norm_prov) == none
			&& model_provider_info(norm_prov) == none {
			return json_request_error(mut ctx, 'Unknown provider: ${eff_provider}')
		}
	}
	prefs := app.validate_session_create_preferences(SessionInput{
		title:              '${person.name} (${person.role})'
		directory:          cwd
		preferred_provider: eff_provider
		preferred_model:    eff_model
		permission_mode:    eff_permission_mode
		reasoning_effort:   eff_reasoning_effort
		confirm_bypass:     confirm_bypass
		person_id:          person.id
		harness:            eff_harness
		custom_command:     eff_custom_command
		cli_flags:          eff_cli_flags
		system_prompt:      eff_system_prompt
		permissions:        eff_permissions
		skills:             eff_skills
		mcp_servers:        eff_mcp_servers
		budget:             eff_budget
	}) or {
		msg := err.msg()
		if msg.contains('does not support permission mode') || msg.contains('not launchable')
			|| msg.contains('unavailable') || msg.contains('blocked') {
			return json_conflict_error(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	veasel_session := store.create_session(prefs) or {
		return json_server_error(mut ctx, 'Unable to create canonical Veasel session')
	}
	resolved_ws := canonical_workspace_root(ws) or { ws }
	ps := store.insert_person_session(PersonSession{
		id:         uuid.new_v4().str()
		workspace:  resolved_ws
		person_id:  person.id
		person:     person.name
		role:       person.role
		project_id: project_id
		cwd:        cwd
		provider:   if prefs.preferred_provider.len > 0 {
			prefs.preferred_provider
		} else {
			eff_harness
		}
		model:      prefs.preferred_model
		session_id: veasel_session.id
		pty_id:     pty_id
		status:     'running'
		started_at: time.utc().format_rfc3339()
		exit_code:  -1
	}) or { return json_server_error(mut ctx, 'Unable to persist person session') }
	ctx.res.set_status(.created)
	return ctx.json(PersonStartResponse{
		ok:             true
		session:        ps
		veasel_session: veasel_session
	})
}

@['/v1/people/promote-ephemeral'; post]
pub fn (app &App) promote_ephemeral_person_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_person_file_bytes {
		return json_request_error(mut ctx, 'Promote ephemeral payload exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected promote-ephemeral JSON object')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	name := json_string_field(fields, 'name').trim_space()
	raw_id := json_string_field(fields, 'id').trim_space()
	id := if raw_id.len > 0 { raw_id.to_lower() } else { person_slugify(name) }
	role := json_string_field(fields, 'role').trim_space().to_lower()
	goal := json_string_field(fields, 'goal').trim_space()
	provider := json_string_field(fields, 'preferred_provider').trim_space()
	model := json_string_field(fields, 'preferred_model').trim_space()
	reasoning_effort := json_string_field(fields, 'reasoning_effort').trim_space()
	mut skills := []string{}
	if sk_any := fields['skills'] {
		if sk_any is []json2.Any {
			for item in sk_any as []json2.Any {
				if item is string {
					skills << (item as string).trim_space()
				}
			}
		}
	}
	mut mcps := []string{}
	if mcp_any := fields['mcp_servers'] {
		if mcp_any is []json2.Any {
			for item in mcp_any as []json2.Any {
				if item is string {
					mcps << (item as string).trim_space()
				}
			}
		}
	}
	// Strip runtime/secret fields unconditionally by constructing clean agent-toolkit/person@1
	person := Person{
		spec:               person_spec_id
		id:                 id
		name:               name
		role:               role
		goal:               goal
		preferred_provider: provider
		preferred_model:    model
		reasoning_effort:   reasoning_effort
		skills:             skills
		mcp_servers:        mcps
	}
	mut store := app.store
	saved := save_workspace_person_with_store(mut store, ws, person, true, false) or {
		if err.msg() == 'person already exists' {
			return json_conflict_error(mut ctx, 'person already exists (${id})')
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}
