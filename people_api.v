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

fn decode_person_write_request(ctx &Context) !(string, string) {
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
	if p_any := m['person'] {
		return ws, json2.encode(p_any)
	}
	// Also accept flat person JSON when workspace was supplied via query param
	mut clean := m.clone()
	clean.delete('workspace')
	clean.delete('directory')
	return ws, json2.encode(clean)
}

@['/v1/people'; get]
pub fn (app &App) list_people(mut ctx Context) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace or directory query parameter is required')
	}
	people := list_workspace_people(ws) or {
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
	ws, person_raw := decode_person_write_request(ctx) or {
		return json_request_error(mut ctx, err.msg())
	}
	person := validate_person_json_raw(person_raw) or {
		return json_request_error(mut ctx, err.msg())
	}
	saved := save_workspace_person(ws, person, true) or {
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
		person := validate_person_json_raw(p_raw) or {
			return json_request_error(mut ctx, err.msg())
		}
		if person.import_source == none {
			return json_request_error(mut ctx, 'Munder import requires import_source metadata')
		}
		saved := save_workspace_person(ws, person, true) or {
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
	saved := save_workspace_person(ws, review.person, true) or {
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
	person := get_workspace_person(ws, person_id) or {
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
	eff_provider := if provider.len > 0 { provider } else { person.preferred_provider }
	eff_model := if model.len > 0 { model } else { person.preferred_model }
	resolved_ws := canonical_workspace_root(ws) or { ws }
	mut store := app.store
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

@['/v1/people/:id'; get]
pub fn (app &App) get_person_route(mut ctx Context, id string) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace or directory query parameter is required')
	}
	person := get_workspace_person(ws, id) or {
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
	ws, person_raw := decode_person_write_request(ctx) or {
		return json_request_error(mut ctx, err.msg())
	}
	person := validate_person_json_raw(person_raw) or {
		return json_request_error(mut ctx, err.msg())
	}
	if person.id != id {
		return json_request_error(mut ctx, 'Person id in body must match URL path')
	}
	saved := save_workspace_person(ws, person, false) or {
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
	existing := get_workspace_person(ws, id) or {
		if err.msg() == 'person not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	saved := save_workspace_person(ws, Person{
		...existing
		archived: true
	}, false) or { return json_request_error(mut ctx, err.msg()) }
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
	existing := get_workspace_person(ws, id) or {
		if err.msg() == 'person not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	saved := save_workspace_person(ws, Person{
		...existing
		archived: false
	}, false) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(PersonResponse{
		ok:     true
		person: saved
	})
}

@['/v1/people/:id/start'; post]
pub fn (app &App) start_person_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Person start request exceeds 16 KiB limit')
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
	person := get_workspace_person(ws, id) or {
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
	pty_id := json_string_field(fields, 'pty_id')
	cwd := resolve_person_project_cwd(ws, project_id) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	eff_provider := if provider.len > 0 { provider } else { person.preferred_provider }
	eff_model := if model.len > 0 { model } else { person.preferred_model }
	prefs := app.validate_session_create_preferences(SessionInput{
		title:              '${person.name} (${person.role})'
		directory:          cwd
		preferred_provider: eff_provider
		preferred_model:    eff_model
		permission_mode:    'ask'
	}) or { SessionInput{ title: '${person.name} (${person.role})', directory: cwd } }
	mut store := app.store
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
		provider:   eff_provider
		model:      eff_model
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
		skills:             skills
		mcp_servers:        mcps
	}
	saved := save_workspace_person(ws, person, true) or {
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
