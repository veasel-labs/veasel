module main

import json2
import os
import strings
import veb

pub struct VeaselAssistantState {
pub:
	version          string                      @[json: 'version']
	data_dir         string                      @[json: 'data_dir']
	manifest_path    string                      @[json: 'manifest_path']
	manifest_exists  bool                        @[json: 'manifest_exists']
	manifest_in_sync bool                        @[json: 'manifest_in_sync']
	project_count    int                         @[json: 'project_count']
	repo_count       int                         @[json: 'repo_count']
	session_count    int                         @[json: 'session_count']
	group_count      int                         @[json: 'group_count']
	preset_count     int                         @[json: 'preset_count']
	automation_count int                         @[json: 'automation_count']
	attention_count  int                         @[json: 'attention_count']
	active_provider  string                      @[json: 'active_provider']
	active_model     string                      @[json: 'active_model']
	model_ready      bool                        @[json: 'model_ready']
	execution_policy ExecutionPolicySettingsView @[json: 'execution_policy']
	studios          []StudioProfile             @[json: 'studios']
}

pub struct AssistantSessionSummary {
pub:
	id                 string @[json: 'id']
	title              string @[json: 'title']
	message_count      int    @[json: 'message_count']
	created_at         string @[json: 'created_at']
	updated_at         string @[json: 'updated_at']
	preferred_provider string @[json: 'preferred_provider']
	preferred_model    string @[json: 'preferred_model']
	permission_mode    string @[json: 'permission_mode']
	reasoning_effort   string @[json: 'reasoning_effort']
	active_turn        bool   @[json: 'active_turn']
}

pub struct AssistantSessionsListResponse {
pub:
	ok                bool                      @[json: 'ok']
	sessions          []AssistantSessionSummary @[json: 'sessions']
	active_session_id string                    @[json: 'active_session_id']
	state             VeaselAssistantState      @[json: 'state']
}

pub struct AssistantSessionPatchResponse {
pub:
	ok      bool    @[json: 'ok']
	session Session @[json: 'session']
}

pub struct AssistantSessionDeleteResponse {
pub:
	ok         bool   @[json: 'ok']
	deleted_id string @[json: 'deleted_id']
}

pub struct AssistantUIContext {
pub:
	route                 string @[json: 'route'; omitempty]
	view_title            string @[json: 'view_title'; omitempty]
	active_tab            string @[json: 'active_tab'; omitempty]
	panel                 string @[json: 'panel'; omitempty]
	workspace             string @[json: 'workspace'; omitempty]
	project_id            string @[json: 'project_id'; omitempty]
	project_name          string @[json: 'project_name'; omitempty]
	selected_entity_kind  string @[json: 'selected_entity_kind'; omitempty]
	selected_entity_id    string @[json: 'selected_entity_id'; omitempty]
	selected_entity_label string @[json: 'selected_entity_label'; omitempty]
	summary               string @[json: 'summary'; omitempty]
}

pub struct AssistantSessionResponse {
pub:
	ok       bool                 @[json: 'ok']
	session  Session              @[json: 'session']
	messages []ChatTurn           @[json: 'messages']
	state    VeaselAssistantState @[json: 'state']
}

pub struct AssistantResetResponse {
pub:
	ok      bool    @[json: 'ok']
	session Session @[json: 'session']
}

pub struct AssistantStateResponse {
pub:
	ok    bool                 @[json: 'ok']
	state VeaselAssistantState @[json: 'state']
}

pub struct AssistantManifestSyncResponse {
pub:
	ok             bool   @[json: 'ok']
	path           string @[json: 'path']
	project_groups int    @[json: 'project_groups']
	projects       int    @[json: 'projects']
	presets        int    @[json: 'presets']
	automations    int    @[json: 'automations']
}

pub struct AssistantToolExecuteResponse {
pub:
	ok     bool   @[json: 'ok']
	name   string @[json: 'name']
	result string @[json: 'result']
}

fn assistant_default_directory(app &App) string {
	data_dir := if app.store.path.len > 0 && app.store.path != ':memory:' {
		os.dir(app.store.path)
	} else {
		default_data_dir()
	}
	if data_dir.len > 0 {
		if !os.is_dir(data_dir) {
			ensure_directory(data_dir) or {}
		}
		if os.is_dir(data_dir) {
			return data_dir
		}
	}
	cwd := os.getwd()
	return if cwd.len > 0 { cwd } else { '/' }
}

pub fn build_veasel_assistant_state(app &App) VeaselAssistantState {
	mut store := app.store
	data_dir := if store.path.len > 0 && store.path != ':memory:' {
		os.dir(store.path)
	} else {
		default_data_dir()
	}
	manifest_path, manifest_exists, manifest_in_sync, manifest, _ := veasel_manifest_sync_status(mut store)
	projects := store.list_universal_projects('') or { []UniversalProject{} }
	mut seen_repos := map[string]bool{}
	mut total_repos := 0
	for p in projects {
		for r in p.repositories {
			key := assistant_canonical_path_key(r.path)
			if key.len > 0 {
				if key !in seen_repos {
					seen_repos[key] = true
					total_repos++
				}
			} else {
				total_repos++
			}
		}
	}
	sessions := store.list_sessions() or { []Session{} }
	attention := store.list_attention_items('', '', 'pending') or { []AttentionItem{} }
	studios := store.list_studio_profiles('') or { []StudioProfile{} }
	model_view := app.model_settings_view()
	exec_view := app.execution_policy_settings_view()
	return VeaselAssistantState{
		version:          product_version
		data_dir:         data_dir
		manifest_path:    manifest_path
		manifest_exists:  manifest_exists
		manifest_in_sync: manifest_in_sync
		project_count:    projects.len
		repo_count:       total_repos
		session_count:    sessions.len
		group_count:      manifest.project_groups.len
		preset_count:     manifest.presets.len
		automation_count: manifest.automations.len
		attention_count:  attention.len
		active_provider:  model_view.active_provider
		active_model:     model_view.active_model
		model_ready:      model_view.model_ready
		execution_policy: exec_view
		studios:          studios
	}
}

pub fn build_veasel_state_snapshot_prompt(app &App) string {
	mut store := app.store
	state := build_veasel_assistant_state(app)
	projects := store.list_universal_projects('') or { []UniversalProject{} }
	groups := store.list_project_groups() or { []ProjectGroup{} }
	sessions := store.list_sessions() or { []Session{} }
	mut sb := strings.new_builder(2048)
	sb.writeln('<veasel_state_snapshot>')
	sb.writeln('version: ${state.version}')
	sb.writeln('data_dir: ${state.data_dir}')
	sb.writeln('manifest_path: ${state.manifest_path} (exists=${state.manifest_exists}, in_sync=${state.manifest_in_sync})')
	sb.writeln('active_provider: ${state.active_provider} | active_model: ${state.active_model} | model_ready: ${state.model_ready}')
	sb.writeln('execution_policy: default=${state.execution_policy.default_policy}, auto_edit=${state.execution_policy.effective_allow_auto_edit}, autonomous=${state.execution_policy.effective_allow_autonomous}')
	sb.writeln('counts: projects=${state.project_count}, groups=${state.group_count}, repos=${state.repo_count}, sessions=${state.session_count}, presets=${state.preset_count}, automations=${state.automation_count}, pending_attention=${state.attention_count}')
	if groups.len > 0 {
		sb.writeln('project_groups:')
		for g in groups {
			sb.writeln('  - ${g.id}: ${g.name}')
		}
	}
	if projects.len > 0 {
		sb.writeln('projects:')
		for p in projects {
			sb.writeln('  - ${p.id} (${p.name}) kind=${p.kind} group=${p.group_id} visibility=${p.public_visibility} social=${p.social_enabled} repos=${p.repositories.len} dirs=${p.directories.len} target=${p.target}')
		}
	}
	if sessions.len > 0 {
		sb.writeln('recent_sessions:')
		for idx, s in sessions {
			if idx >= 10 {
				break
			}
			sb.writeln('  - ${s.id} kind=${s.session_kind} title="${s.title}" mode=${s.permission_mode}')
		}
	}
	mut enabled_studios := []string{}
	for st in state.studios {
		if st.enabled {
			enabled_studios << st.id
		}
	}
	if enabled_studios.len > 0 {
		sb.writeln('enabled_studios: ${enabled_studios.join(', ')}')
	}
	sb.write_string('</veasel_state_snapshot>')
	return sb.str()
}

fn strip_tag_case_insensitive(raw string, tag string) string {
	lower_tag := tag.to_lower()
	if lower_tag.len == 0 {
		return raw
	}
	mut cur := raw
	for {
		lower_cur := cur.to_lower()
		idx := lower_cur.index(lower_tag) or { break }
		cur = cur[..idx] + cur[idx + lower_tag.len..]
	}
	return cur
}

fn sanitize_assistant_ui_field(raw string, max_len int) string {
	if raw.len == 0 || max_len <= 0 {
		return ''
	}
	mut cleaned := strip_tag_case_insensitive(raw, '<veasel_ui_context>')
	cleaned = strip_tag_case_insensitive(cleaned, '</veasel_ui_context>')
	mut buf := []u8{cap: cleaned.len}
	mut last_space := true
	for ch in cleaned {
		if ch < 32 || ch == 127 {
			if !last_space {
				buf << ` `
				last_space = true
			}
			continue
		}
		if ch == ` ` {
			if !last_space {
				buf << ` `
				last_space = true
			}
			continue
		}
		buf << ch
		last_space = false
	}
	mut trimmed := buf.bytestr().trim_space()
	trimmed = strip_tag_case_insensitive(trimmed, '<veasel_ui_context>')
	trimmed = strip_tag_case_insensitive(trimmed, '</veasel_ui_context>').trim_space()
	if trimmed.len == 0 {
		return ''
	}
	runes := trimmed.runes()
	if runes.len <= max_len {
		return trimmed
	}
	return runes[..max_len].string().trim_space()
}

pub fn format_assistant_ui_context(ui AssistantUIContext) string {
	fields := [
		['route', sanitize_assistant_ui_field(ui.route, 160)],
		['view_title', sanitize_assistant_ui_field(ui.view_title, 160)],
		['active_tab', sanitize_assistant_ui_field(ui.active_tab, 160)],
		['panel', sanitize_assistant_ui_field(ui.panel, 160)],
		['workspace', sanitize_assistant_ui_field(ui.workspace, 160)],
		['project_id', sanitize_assistant_ui_field(ui.project_id, 160)],
		['project_name', sanitize_assistant_ui_field(ui.project_name, 160)],
		['selected_entity_kind', sanitize_assistant_ui_field(ui.selected_entity_kind, 160)],
		['selected_entity_id', sanitize_assistant_ui_field(ui.selected_entity_id, 160)],
		['selected_entity_label', sanitize_assistant_ui_field(ui.selected_entity_label, 160)],
		['summary', sanitize_assistant_ui_field(ui.summary, 400)],
	]
	mut lines := []string{}
	for pair in fields {
		if pair[1].len > 0 {
			lines << '${pair[0]}: ${pair[1]}'
		}
	}
	if lines.len == 0 {
		return ''
	}
	return '<veasel_ui_context>\n' + lines.join('\n') + '\n</veasel_ui_context>'
}

fn parse_assistant_ui_context(raw map[string]json2.Any) AssistantUIContext {
	return AssistantUIContext{
		route:                 assistant_arg_string(raw, 'route')
		view_title:            assistant_arg_string(raw, 'view_title')
		active_tab:            assistant_arg_string(raw, 'active_tab')
		panel:                 assistant_arg_string(raw, 'panel')
		workspace:             assistant_arg_string(raw, 'workspace')
		project_id:            assistant_arg_string(raw, 'project_id')
		project_name:          assistant_arg_string(raw, 'project_name')
		selected_entity_kind:  assistant_arg_string(raw, 'selected_entity_kind')
		selected_entity_id:    assistant_arg_string(raw, 'selected_entity_id')
		selected_entity_label: assistant_arg_string(raw, 'selected_entity_label')
		summary:               assistant_arg_string(raw, 'summary')
	}
}

fn derive_assistant_session_title(content string) string {
	trimmed := content.trim_space()
	if trimmed.len == 0 || trimmed.starts_with('/') {
		return ''
	}
	mut first_line := ''
	for line in trimmed.split_into_lines() {
		cand := line.trim_space()
		if cand.len > 0 {
			first_line = cand
			break
		}
	}
	if first_line.len == 0 {
		return ''
	}
	mut buf := []u8{cap: first_line.len}
	mut last_space := true
	for ch in first_line {
		if ch < 32 || ch == 127 || ch == ` ` {
			if !last_space {
				buf << ` `
				last_space = true
			}
			continue
		}
		buf << ch
		last_space = false
	}
	mut single := buf.bytestr().trim_space()
	if single.len == 0 {
		return ''
	}
	mut sentence_end := -1
	for idx in 0 .. single.len {
		ch := single[idx]
		if ch in [`.`, `?`, `!`] {
			if idx + 1 == single.len {
				sentence_end = if ch == `.` { idx } else { idx + 1 }
				break
			}
			if single[idx + 1] == ` ` {
				sentence_end = if ch == `.` { idx } else { idx + 1 }
				break
			}
		}
	}
	if sentence_end > 0 {
		single = single[..sentence_end].trim_space()
	}
	runes := single.runes()
	if runes.len <= 64 {
		return single
	}
	mut cut := 64
	for i := 64; i > 32; i-- {
		if runes[i - 1] == ` ` {
			cut = i - 1
			break
		}
	}
	return runes[..cut].string().trim_space()
}

pub fn handle_assistant_list_sessions(app &App, mut ctx Context) veb.Result {
	mut store := app.store
	mut sessions := store.list_assistant_sessions() or {
		return json_server_error(mut ctx, 'Unable to list assistant sessions: ${err.msg()}')
	}
	if sessions.len == 0 {
		default_dir := assistant_default_directory(app)
		created := store.get_or_create_assistant_session(default_dir, '', '') or {
			return json_server_error(mut ctx, 'Unable to initialize assistant session: ${err.msg()}')
		}
		sessions = [created]
	}
	counts := store.assistant_session_message_counts() or { map[string]int{} }
	mut summaries := []AssistantSessionSummary{cap: sessions.len}
	for s in sessions {
		active_db := store.session_has_active_operation(s.id) or { false }
		updated := if s.updated_at.len > 0 { s.updated_at } else { s.created_at }
		summaries << AssistantSessionSummary{
			id:                 s.id
			title:              s.title
			message_count:      counts[s.id] or { 0 }
			created_at:         s.created_at
			updated_at:         updated
			preferred_provider: s.preferred_provider
			preferred_model:    s.preferred_model
			permission_mode:    s.permission_mode
			reasoning_effort:   s.reasoning_effort
			active_turn:        app.session_has_active_turn(s.id) || active_db
		}
	}
	active_session_id := if summaries.len > 0 { summaries[0].id } else { '' }
	return ctx.json(AssistantSessionsListResponse{
		ok:                true
		sessions:          summaries
		active_session_id: active_session_id
		state:             build_veasel_assistant_state(app)
	})
}

pub fn handle_assistant_create_session(app &App, mut ctx Context) veb.Result {
	if ctx.req.data.len > 4096 {
		return json_request_error(mut ctx, 'Assistant session request exceeds 4 KiB limit')
	}
	mut title := ''
	mut reasoning_effort := ''
	trimmed_body := ctx.req.data.trim_space()
	if trimmed_body.len > 0 {
		fields := json2.decode[map[string]json2.Any](trimmed_body) or {
			return json_request_error(mut ctx, 'Expected optional JSON object with title')
		}
		if raw_title := fields['title'] {
			if raw_title is string {
				title = (raw_title as string).trim_space()
			} else if raw_title !is json2.Null {
				return json_request_error(mut ctx, 'title must be a string')
			}
		}
		if raw_effort := fields['reasoning_effort'] {
			if raw_effort is string {
				reasoning_effort = normalize_reasoning_effort(raw_effort as string) or {
					return json_request_error(mut ctx, err.msg())
				}
			} else if raw_effort !is json2.Null {
				return json_request_error(mut ctx, 'reasoning_effort must be a string')
			}
		}
	}
	mut store := app.store
	default_dir := assistant_default_directory(app)
	session := if reasoning_effort.len > 0 {
		store.create_session(SessionInput{
			title:            sanitize_assistant_session_title_for_create(title)
			directory:        store.resolve_assistant_default_dir(default_dir)
			permission_mode:  'accept-edits'
			reasoning_effort: reasoning_effort
			session_kind:     session_kind_veasel_assistant
		}) or {
			return json_server_error(mut ctx, 'Unable to create assistant session: ${err.msg()}')
		}
	} else {
		store.create_assistant_session(default_dir, title, '', '') or {
			return json_server_error(mut ctx, 'Unable to create assistant session: ${err.msg()}')
		}
	}
	return ctx.json(AssistantSessionResponse{
		ok:       true
		session:  session
		messages: []ChatTurn{}
		state:    build_veasel_assistant_state(app)
	})
}

pub fn handle_assistant_get_session(app &App, mut ctx Context) veb.Result {
	mut store := app.store
	req_session_id := (ctx.query['session_id'] or { '' }).trim_space()
	session := if req_session_id.len > 0 {
		store.get_assistant_session_by_id(req_session_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'assistant session not found'
			})
		}
	} else {
		default_dir := assistant_default_directory(app)
		store.get_or_create_assistant_session(default_dir, '', '') or {
			return json_server_error(mut ctx, 'Unable to load assistant session: ${err.msg()}')
		}
	}
	messages := store.messages_page_for_session(session.id, max_session_history_page_size, 0) or {
		return json_server_error(mut ctx, 'Unable to read assistant session messages')
	}
	state := build_veasel_assistant_state(app)
	return ctx.json(AssistantSessionResponse{
		ok:       true
		session:  session
		messages: messages
		state:    state
	})
}

pub fn handle_assistant_patch_session(app &App, mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4096 {
		return json_request_error(mut ctx, 'Assistant session update exceeds 4 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object with title')
	}
	raw_title := fields['title'] or {
		return json_request_error(mut ctx, 'title is required')
	}
	if raw_title !is string {
		return json_request_error(mut ctx, 'title must be a string')
	}
	title := (raw_title as string).trim_space()
	if title.len == 0 || title.runes().len > 120 || has_control_or_nul(title) {
		return json_request_error(mut ctx, 'title must be 1 to 120 printable characters')
	}
	mut store := app.store
	updated := store.rename_assistant_session(id, title) or {
		if err.msg() == 'assistant session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'assistant session not found'
			})
		}
		if err.msg().starts_with('title must be') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, 'Unable to rename assistant session: ${err.msg()}')
	}
	return ctx.json(AssistantSessionPatchResponse{
		ok:      true
		session: updated
	})
}

pub fn handle_assistant_delete_session(app &App, mut ctx Context, id string) veb.Result {
	mut store := app.store
	session := store.get_assistant_session_by_id(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'assistant session not found'
		})
	}
	active_db := store.session_has_active_operation(session.id) or {
		return json_server_error(mut ctx, 'Unable to check active assistant session operations')
	}
	if app.session_has_active_turn(session.id) || active_db {
		return json_conflict_error(mut ctx, 'Cannot delete assistant session while a turn is queued, running, or cancelling.')
	}
	store.delete_session(session.id) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'assistant session not found'
			})
		}
		return json_server_error(mut ctx, 'Unable to delete assistant session: ${err.msg()}')
	}
	return ctx.json(AssistantSessionDeleteResponse{
		ok:         true
		deleted_id: session.id
	})
}

pub fn handle_assistant_reset_session(app &App, mut ctx Context) veb.Result {
	if ctx.req.data.len > 4096 {
		return json_request_error(mut ctx, 'Assistant reset request exceeds 4 KiB limit')
	}
	mut req_session_id := ''
	trimmed_body := ctx.req.data.trim_space()
	if trimmed_body.len > 0 {
		fields := json2.decode[map[string]json2.Any](trimmed_body) or {
			return json_request_error(mut ctx, 'Expected optional JSON object with session_id')
		}
		if raw_sid := fields['session_id'] {
			if raw_sid is string {
				req_session_id = (raw_sid as string).trim_space()
			} else if raw_sid !is json2.Null {
				return json_request_error(mut ctx, 'session_id must be a string')
			}
		}
	}
	mut store := app.store
	default_dir := assistant_default_directory(app)
	if req_session_id.len > 0 {
		target := store.get_assistant_session_by_id(req_session_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'assistant session not found'
			})
		}
		active_db := store.session_has_active_operation(target.id) or {
			return json_server_error(mut ctx, 'Unable to check active assistant session operations')
		}
		if app.session_has_active_turn(target.id) || active_db {
			return json_conflict_error(mut ctx, 'Cannot reset assistant session while a turn is queued, running, or cancelling.')
		}
		session := store.create_session(SessionInput{
			title:              assistant_session_title
			directory:          store.resolve_assistant_default_dir(default_dir)
			preferred_provider: target.preferred_provider
			preferred_model:    target.preferred_model
			permission_mode:    'accept-edits'
			reasoning_effort:   target.reasoning_effort
			session_kind:       session_kind_veasel_assistant
		}) or {
			return json_server_error(mut ctx, 'Unable to reset assistant session: ${err.msg()}')
		}
		return ctx.json(AssistantResetResponse{
			ok:      true
			session: session
		})
	}
	if current := store.get_assistant_session_unlocked_safe() {
		if app.session_has_active_turn(current.id) {
			return json_conflict_error(mut ctx, 'Cannot reset assistant session while a turn is queued, running, or cancelling.')
		}
	}
	session := store.reset_assistant_session(default_dir, '', '') or {
		if err.msg() == 'session_busy' {
			return json_conflict_error(mut ctx, 'Cannot reset assistant session while a turn is queued, running, or cancelling.')
		}
		return json_server_error(mut ctx, 'Unable to reset assistant session: ${err.msg()}')
	}
	return ctx.json(AssistantResetResponse{
		ok:      true
		session: session
	})
}

fn (mut store Store) get_assistant_session_unlocked_safe() ?Session {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.get_assistant_session_unlocked() or { return none }
}

pub fn handle_assistant_get_state(app &App, mut ctx Context) veb.Result {
	return ctx.json(AssistantStateResponse{
		ok:    true
		state: build_veasel_assistant_state(app)
	})
}

pub fn handle_assistant_manifest_sync(app &App, mut ctx Context) veb.Result {
	mut store := app.store
	manifest_path, _, _, manifest, encoded := veasel_manifest_sync_status(mut store)
	ensure_directory(os.dir(manifest_path)) or {
		return json_server_error(mut ctx, 'Unable to prepare manifest directory: ${err.msg()}')
	}
	write_private_file_atomic(manifest_path, encoded + '\n') or {
		return json_server_error(mut ctx, 'Unable to write manifest file: ${err.msg()}')
	}
	return ctx.json(AssistantManifestSyncResponse{
		ok:             true
		path:           manifest_path
		project_groups: manifest.project_groups.len
		projects:       manifest.projects.len
		presets:        manifest.presets.len
		automations:    manifest.automations.len
	})
}

pub fn handle_assistant_execute_tool(app &App, mut ctx Context) veb.Result {
	if ctx.req.data.len > 128 * 1024 {
		return json_request_error(mut ctx, 'Assistant tool request exceeds 128 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object with name and optional arguments')
	}
	name := assistant_arg_string(fields, 'name')
	if name.len == 0 || !is_veasel_assistant_tool(name) {
		return json_request_error(mut ctx, 'Unknown or missing veasel_* assistant tool name')
	}
	mut args_json := '{}'
	if raw_args := fields['arguments'] {
		if raw_args is string {
			args_json = if (raw_args as string).trim_space().len > 0 {
				raw_args as string
			} else {
				'{}'
			}
		} else if raw_args is map[string]json2.Any {
			args_json = json2.encode(raw_args)
		} else {
			return json_request_error(mut ctx, 'arguments must be a JSON object or JSON string')
		}
	}
	mut store := app.store
	req_session_id := assistant_arg_string(fields, 'session_id')
	sess := if req_session_id.len > 0 {
		loaded := store.get_session(req_session_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		if loaded.session_kind != session_kind_veasel_assistant {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: 'session_id must refer to a veasel_assistant session'
			})
		}
		loaded
	} else {
		store.get_or_create_assistant_session(assistant_default_directory(app), '', '') or {
			return json_server_error(mut ctx, 'Unable to resolve assistant session')
		}
	}
	if (sess.permission_mode == 'plan' || app.is_assistant_turn_plan_mode(sess.id))
		&& is_veasel_assistant_write_tool(name) {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: 'Write tool "${name}" is disabled while assistant session is in plan mode'
		})
	}
	result_json, ok := execute_veasel_assistant_tool(app, name, args_json, sess)
	return ctx.json(AssistantToolExecuteResponse{
		ok:     ok
		name:   name
		result: result_json
	})
}

fn assistant_deterministic_slash_reply(app &App, content string) ?string {
	trimmed := content.trim_space()
	if !trimmed.starts_with('/') {
		return none
	}
	mut cmd := trimmed
	mut arg := ''
	for idx, ch in trimmed {
		if ch in [` `, `\t`, `\n`, `\r`] {
			cmd = trimmed[..idx]
			arg = trimmed[idx + 1..].trim_space()
			break
		}
	}
	cmd = cmd.to_lower()
	match cmd {
		'/overview' {
			state := build_veasel_assistant_state(app)
			mut store := app.store
			groups := store.list_project_groups() or { []ProjectGroup{} }
			mut sb := strings.new_builder(1024)
			sb.writeln('### Veasel Live Overview')
			sb.writeln('')
			sb.writeln('- **Version**: `${state.version}`')
			sb.writeln('- **Data Dir**: `${state.data_dir}`')
			sb.writeln('- **Active Provider / Model**: `${state.active_provider}` / `${state.active_model}` (ready: `${state.model_ready}`)')
			sb.writeln('- **Execution Policy**: `default=${state.execution_policy.default_policy}`, `auto_edit=${state.execution_policy.effective_allow_auto_edit}`, `autonomous=${state.execution_policy.effective_allow_autonomous}`')
			sb.writeln('- **Projects**: ${state.project_count} across ${state.group_count} group(s), ${state.repo_count} linked repo(s)')
			sb.writeln('- **Sessions**: ${state.session_count} | **Presets**: ${state.preset_count} | **Automations**: ${state.automation_count} | **Pending Attention**: ${state.attention_count}')
			sb.writeln('- **Manifest**: `${state.manifest_path}` (exists=${state.manifest_exists}, in_sync=${state.manifest_in_sync})')
			if groups.len > 0 {
				sb.writeln('')
				sb.writeln('**Groups:**')
				for g in groups {
					sb.writeln('- `${g.id}` — ${g.name}')
				}
			}
			return sb.str().trim_space()
		}
		'/projects' {
			mut store := app.store
			projects := store.list_universal_projects('') or { return 'Unable to list projects: ${err.msg()}' }
			if projects.len == 0 {
				return 'No projects configured in Veasel.'
			}
			mut sb := strings.new_builder(1024)
			sb.writeln('### Veasel Projects (${projects.len})')
			sb.writeln('')
			for p in projects {
				grp := if p.group_id.len > 0 { p.group_id } else { 'ungrouped' }
				sb.writeln('- **`${p.id}`** (${p.name}) — kind: `${p.kind}`, group: `${grp}`, visibility: `${p.public_visibility}`, repos: ${p.repositories.len}, dirs: ${p.directories.len}, status: `${p.status}`')
			}
			return sb.str().trim_space()
		}
		'/project' {
			if arg.len == 0 {
				return 'Usage: `/project <id-or-name>`'
			}
			mut store := app.store
			proj := find_project_by_id_or_name(mut store, arg) or {
				return 'Project `${arg}` not found.'
			}
			mut sb := strings.new_builder(1024)
			sb.writeln('### Project `${proj.id}` — ${proj.name}')
			sb.writeln('')
			sb.writeln('- **Kind**: `${proj.kind}` | **Group**: `${proj.group_id}` | **Visibility**: `${proj.public_visibility}` | **Social**: `${proj.social_enabled}` | **Status**: `${proj.status}`')
			sb.writeln('- **Target**: `${proj.target}` (exists: `${proj.target.len > 0 && os.exists(proj.target)}`)')
			if proj.websites.len > 0 {
				sb.writeln('- **Websites**: ${proj.websites.join(', ')}')
			}
			if proj.brand_id.len > 0 {
				sb.writeln('- **Brand**: `${proj.brand_id}`')
			}
			if proj.intent_ids.len > 0 {
				sb.writeln('- **Intents**: ${proj.intent_ids.join(', ')}')
			}
			if proj.person_ids.len > 0 {
				sb.writeln('- **People**: ${proj.person_ids.join(', ')}')
			}
			sb.writeln('- **Repositories (${proj.repositories.len})**:')
			for r in proj.repositories {
				exists := r.path.len > 0 && os.exists(r.path)
				sb.writeln('  - `${r.name}` -> `${r.path}` (exists: `${exists}`)')
			}
			if proj.directories.len > 0 {
				sb.writeln('- **Directories (${proj.directories.len})**:')
				for d in proj.directories {
					sb.writeln('  - `${d}` (exists: `${os.is_dir(d)}`)')
				}
			}
			return sb.str().trim_space()
		}
		'/sessions' {
			mut store := app.store
			sessions := store.list_sessions_by_kind('all') or {
				return 'Unable to list sessions: ${err.msg()}'
			}
			if sessions.len == 0 {
				return 'No sessions recorded in Veasel.'
			}
			mut sb := strings.new_builder(1024)
			sb.writeln('### Veasel Sessions (${sessions.len})')
			sb.writeln('')
			for idx, s in sessions {
				if idx >= 30 {
					sb.writeln('- ... (${sessions.len - 30} more)')
					break
				}
				msg_count := store.session_turn_count(s.id) or { 0 }
				sb.writeln('- `${s.id}` — **${s.title}** (`${s.session_kind}`, mode: `${s.permission_mode}`, messages: ${msg_count}, dir: `${s.directory}`)')
			}
			return sb.str().trim_space()
		}
		'/config' {
			mut store := app.store
			model_view := app.model_settings_view()
			exec_view := app.execution_policy_settings_view()
			runtime_view := app.runtime_settings_view()
			social := store.get_social_policy() or { SocialPolicy{} }
			studios := store.list_studio_profiles('') or { []StudioProfile{} }
			mut sb := strings.new_builder(1024)
			sb.writeln('### Veasel Configuration (Secrets Redacted)')
			sb.writeln('')
			sb.writeln('- **Active Provider**: `${model_view.active_provider}` (source: `${model_view.active_provider_source}`, model: `${model_view.active_model}`, ready: `${model_view.model_ready}`)')
			sb.writeln('- **Configured Providers**: ${model_view.configured_providers.join(', ')}')
			sb.writeln('- **Secret Store**: `${model_view.secret_store}`')
			sb.writeln('- **Execution Policy**: `default=${exec_view.default_policy}`, `auto_edit=${exec_view.effective_allow_auto_edit}`, `autonomous=${exec_view.effective_allow_autonomous}`')
			sb.writeln('- **Runtime**: `sandbox_provider=${runtime_view.effective_sandbox_provider}`, `shell_network=${runtime_view.effective_shell_sandbox_network}`, `mcp_lazy_discovery=${runtime_view.effective_mcp_lazy_discovery}`, `exthost=${runtime_view.effective_exthost_runtime}`')
			sb.writeln('- **Social Policy**: `require_approval=${social.require_approval}`, `paused=${social.paused}`, `blocked_patterns=${social.blocked_patterns.join(', ')}`')
			mut studio_labels := []string{}
			for st in studios {
				studio_labels << '${st.id}(${if st.enabled { 'enabled' } else { 'disabled' }})'
			}
			sb.writeln('- **Studios**: ${studio_labels.join(', ')}')
			return sb.str().trim_space()
		}
		'/sync-manifest' {
			mut store := app.store
			manifest_path, _, _, manifest, encoded := veasel_manifest_sync_status(mut store)
			ensure_directory(os.dir(manifest_path)) or {
				return 'Failed to prepare manifest directory: ${err.msg()}'
			}
			write_private_file_atomic(manifest_path, encoded + '\n') or {
				return 'Failed to write manifest: ${err.msg()}'
			}
			return 'Synced Veasel manifest to `${manifest_path}` (${manifest.project_groups.len} groups, ${manifest.projects.len} projects, ${manifest.presets.len} presets, ${manifest.automations.len} automations).'
		}
		'/help' {
			return '### Veasel Management Assistant Help

Deterministic offline commands:
- `/overview` — System health, provider, counts, and manifest sync status
- `/projects` — List all projects in SQLite
- `/project <id>` — Inspect one project with repo/directory disk status
- `/sessions` — List workspace and assistant sessions
- `/config` — View non-secret model, execution policy, runtime, studio, and social configuration
- `/sync-manifest` — Export SQLite state atomically to `veasel.manifest.json`
- `/help` — Show this command reference

You can also ask in natural language (English or Spanish) to query or manage projects, groups, repositories, memories, sessions, presets, automations, studios, and non-secret config. For coding or file editing in a workspace, switch to `/focus` or `/code`.'
		}
		else {
			return none
		}
	}
}

fn assistant_effective_default_permission_mode(app &App, session Session, raw_input ChatMessageInput) string {
	requested := raw_input.permission_mode.trim_space()
	if requested.len > 0 {
		if requested == 'auto-edit' {
			return 'accept-edits'
		}
		return requested
	}
	mut eff_provider := if raw_input.provider.trim_space().len > 0 {
		normalize_cli_provider_target(raw_input.provider)
	} else if session.preferred_provider.trim_space().len > 0 {
		normalize_cli_provider_target(session.preferred_provider)
	} else {
		(app.model_config() or { ModelConfig{} }).provider
	}
	if eff_provider.len > 0 {
		if spec := provider_cli_by_id(eff_provider) {
			if 'accept-edits' !in spec.permission_modes && 'ask' in spec.permission_modes {
				return 'ask'
			}
		}
	}
	return if session.permission_mode.len > 0 { session.permission_mode } else { 'accept-edits' }
}

pub fn handle_assistant_post_message(app &App, mut ctx Context) veb.Result {
	if ctx.req.data.len > chat_input_byte_limit() + 1024 {
		return json_request_error(mut ctx, 'Request body exceeds the size limit')
	}
	raw_fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with a content field')
	}
	mut req_session_id := ''
	if sid_val := raw_fields['session_id'] {
		if sid_val is string {
			req_session_id = (sid_val as string).trim_space()
		} else if sid_val !is json2.Null {
			return json_request_error(mut ctx, 'session_id must be a string')
		}
	}
	mut ui_ctx := AssistantUIContext{}
	if ui_val := raw_fields['ui_context'] {
		if ui_val is map[string]json2.Any {
			ui_ctx = parse_assistant_ui_context(ui_val)
		} else if ui_val !is json2.Null {
			return json_request_error(mut ctx, 'ui_context must be a JSON object')
		}
	}
	raw_input := json2.decode[ChatMessageInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with a content field')
	}
	for rule in raw_input.allow_tools {
		_ = parse_execution_tool_rule('allow', rule) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	for rule in raw_input.deny_tools {
		_ = parse_execution_tool_rule('deny', rule) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	if raw_input.output_schema.trim_space().len > 0 {
		validate_json_schema_definition(raw_input.output_schema) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	user_message := ChatMessage{
		role:    'user'
		content: raw_input.content
	}
	validate_messages([user_message]) or {
		return json_request_error(mut ctx, err.msg())
	}
	raw_perm := raw_input.permission_mode.trim_space()
	if raw_perm.len > 0 && raw_perm != 'auto-edit' && raw_perm !in valid_session_permission_modes {
		return json_request_error(mut ctx, 'permission_mode is invalid')
	}
	mut store := app.store
	mut session := if req_session_id.len > 0 {
		store.get_assistant_session_by_id(req_session_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'assistant session not found'
			})
		}
	} else {
		default_dir := assistant_default_directory(app)
		store.get_or_create_assistant_session(default_dir, '', '') or {
			return json_server_error(mut ctx, 'Unable to load assistant session: ${err.msg()}')
		}
	}
	if slash_reply := assistant_deterministic_slash_reply(app, raw_input.content) {
		persisted := store.append_exchange(session.id, '', raw_input.content, slash_reply,
			'veasel', 'assistant-slash', '', ProviderUsage{}) or {
			return json_server_error(mut ctx, 'Unable to persist assistant slash command exchange')
		}
		return ctx.json(ChatExchange{
			messages: persisted
			provider: 'veasel'
			model:    'assistant-slash'
		})
	}
	formatted_ui_ctx := format_assistant_ui_context(ui_ctx)
	eff_perm := assistant_effective_default_permission_mode(app, session, raw_input)
	effective_raw_input := ChatMessageInput{
		...raw_input
		permission_mode:      eff_perm
		assistant_ui_context: formatted_ui_ctx
	}
	policy := execution_policy_turn_for_session(session, effective_raw_input)
	if err_msg := app.execution_policy_forbidden_reason(policy) {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: err_msg
		})
	}
	resolved := app.resolve_turn_preferences(session, effective_raw_input) or {
		return session_preference_error_response(mut ctx, err)
	}
	input := resolved.input
	_ := app.model_config_for_chat_input(session.id, input) or {
		ctx.res.set_status(if input.provider.len > 0 || input.model.len > 0 {
			.bad_request
		} else {
			.service_unavailable
		})
		return ctx.json(APIError{
			error: if input.provider.len > 0 || input.model.len > 0 {
				err.msg()
			} else {
				no_model_configured_message
			}
		})
	}
	if session.title == assistant_session_title && !raw_input.content.trim_space().starts_with('/') {
		auto_title := derive_assistant_session_title(raw_input.content)
		if auto_title.len > 0 {
			if renamed := store.rename_assistant_session(session.id, auto_title) {
				session = renamed
			}
		}
	}
	requested_id := ctx.req.header.get_custom('X-Veasel-Operation-ID', exact: false) or { '' }
	if !validate_operation_id(requested_id) {
		return json_request_error(mut ctx, 'X-Veasel-Operation-ID must be a non-nil UUID')
	}
	respond_async := request_prefers_async(mut ctx)
	operation_id, mut turn_ctx, cancel, request_deadline := app.begin_requested_session_turn(session.id,
		requested_id, respond_async) or {
		if err.msg() == 'operations_busy' {
			ctx.res.set_status(.service_unavailable)
			ctx.res.header.add_custom('Retry-After', '1') or {}
			return ctx.json(APIError{
				error: 'Too many active operations; retry shortly'
			})
		}
		ctx.res.set_status(.conflict)
		return ctx.json(APIError{
			error: 'Operation identifier is already active or invalid'
		})
	}
	if respond_async {
		turn_done := turn_ctx.done()
		request_json := json2.encode(input)
		store.enqueue_session_operation(session.id, operation_id, request_json) or {
			app.mark_turn_operation_persistence_resolved(operation_id)
			app.finish_turn_operation(operation_id)
			cancel()
			if err.msg() == 'session operation already exists' {
				return json_conflict_error(mut ctx, 'Operation identifier has already been used by this session')
			}
			if err.msg() == 'queued_operations_full' {
				ctx.res.set_status(.service_unavailable)
				ctx.res.header.add_custom('Retry-After', '1') or {}
				return ctx.json(APIError{
					error: 'Too many queued operations for this session; retry shortly'
				})
			}
			return json_server_error(mut ctx, 'Unable to persist session operation')
		}
		app.mark_turn_operation_persistence_resolved(operation_id)
		store.stamp_session_operation(session.id, operation_id, resolved.provider, resolved.model,
			input.permission_mode, resolved.target_source) or {
			eprintln('veasel: unable to stamp resolved turn preferences (${err.msg()})')
		}
		app.schedule_durable_session_operation(operation_id, cancel, turn_done, session.id,
			session, input)
		ctx.res.set_status(.accepted)
		ctx.res.header.add_custom('Preference-Applied', 'respond-async') or {}
		return ctx.json(SessionTurnAccepted{
			operation_id: operation_id
			status:       'queued'
		})
	}
	defer {
		app.finish_turn_operation(operation_id)
		cancel()
	}
	store.stamp_session_operation(session.id, operation_id, resolved.provider, resolved.model,
		input.permission_mode, resolved.target_source) or {
		eprintln('veasel: unable to stamp resolved turn preferences (${err.msg()})')
	}
	exchange := app.run_session_message(mut turn_ctx, session.id, session, input, operation_id,
		request_deadline or { return json_server_error(mut ctx, 'Turn deadline was unavailable') }) or {
		app.record_session_turn_failure(session.id, operation_id, err.msg(), input.content)
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg() in ['cancelled', 'deadline_exceeded'] {
			if err.msg() == 'cancelled' {
				return json_conflict_error(mut ctx, err.msg())
			}
			ctx.res.set_status(.gateway_timeout)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg() in ['provider_busy', 'plugin_mcp_busy', 'app_shutting_down'] {
			ctx.res.set_status(.service_unavailable)
			ctx.res.header.add_custom('Retry-After', '1') or {}
			return ctx.json(APIError{
				error: if err.msg() == 'plugin_mcp_busy' {
					'MCP plugin runtime is at capacity; retry shortly'
				} else {
					'Model provider is at capacity; retry shortly'
				}
			})
		}
		if err.msg().starts_with('unable to persist') || err.msg().starts_with('Unable to') {
			return json_server_error(mut ctx, err.msg())
		}
		eprintln('veasel: assistant session completion failed (${err.msg()})')
		ctx.res.set_status(.bad_gateway)
		return ctx.json(APIError{
			error: 'Model provider request failed'
		})
	}
	return ctx.json(exchange)
}
