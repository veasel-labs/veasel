module main

import json2
import net
import net.http
import net.urllib
import os
import time
import uuid
import veb

fn test_openapi_documents_subagent_and_context_handoff_routes() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	for operation_id in ['listSessionSubagents', 'createSessionSubagent', 'getSessionSubagent',
		'cancelSessionSubagent', 'integrateSessionSubagent', 'listSessionContextHandoffs'] {
		assert openapi.contains('operationId: ${operation_id}'), operation_id
	}
	for schema in ['SubagentRun', 'SubagentCreateInput', 'SubagentTargetInput',
		'SubagentIntegrationResponse', 'SubagentIntegrationConflict', 'ContextHandoffArtifact',
		'ContextHandoffMessage'] {
		assert openapi.contains('${schema}:'), schema
	}
}

fn test_openapi_goal_projection_matches_durable_verification_states() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	assert openapi.contains('    GoalAdmission:')
	assert openapi.contains('    GoalTasksProjection:')
	assert openapi.contains('    GoalTaskProjectionItem:')
	assert openapi.contains('    GoalPreflightReport:')
	goal_admission := openapi.all_after('    GoalAdmission:').all_before('\n    GoalTasksProjection:')
	assert goal_admission.contains('required: [id, title, repository, base_sha, paths, depends_on, recipe, runner, verifier]')
	assert goal_admission.contains('verifier_provider: { type: string, minLength: 1, maxLength: 128 }')
	assert goal_admission.contains('verifier_model: { type: string, minLength: 1, maxLength: 256 }')
	assert goal_admission.contains('required: [verifier_provider]')
	assert goal_admission.contains('required: [verifier_model]')
	goal_projection := openapi.all_after('    GoalTaskProjectionItem:').all_before('\n    GoalPreflightReport:')
	assert goal_projection.contains('status: { enum: [pending, running, verifying, verified, succeeded, failed, uncertain] }')
	assert goal_projection.contains('status: { enum: [running, verifying, succeeded, failed, uncertain] }')
	assert goal_projection.contains('required: [attempt, status, started_at, ended_at, effective_deadline, lease_expires_at, lease_generation]')
	assert goal_projection.contains('verifier_provider: { type: string }')
	assert goal_projection.contains('verifier_model: { type: string }')
	assert goal_projection.contains('effective_deadline: { type: string }')
	assert goal_projection.contains('lease_expires_at: { type: string }')
	assert goal_projection.contains('lease_generation: { type: integer, minimum: 0 }')
}

fn test_openapi_documents_goal_task_receipt_projection_without_local_paths() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	assert openapi.contains('operationId: getGoalTaskAttemptReceipts')
	assert openapi.contains('/v1/goals/{id}/tasks/{task_id}/attempts/{attempt}/receipts:')
	receipt_schema := openapi.all_after('    GoalTaskReceiptProjection:').all_before('\n    GoalTaskProjectionItem:')
	assert receipt_schema.contains('schema_version: { const: 1 }')
	assert receipt_schema.contains('GoalTaskVerificationEvidence')
	assert receipt_schema.contains('GoalTaskAcceptanceEvidence')
	assert receipt_schema.contains('verifier_version: { type: string }')
	assert !receipt_schema.contains('repository_root')
	assert !receipt_schema.contains('worktree_path')
}

fn test_model_catalog_error_message_explains_provider_auth_rejection() {
	message := model_catalog_error_message('openai', 'model catalog endpoint returned HTTP 401')
	assert message.contains('rejected the API key')
	assert message.contains('HTTP 401')
}

fn test_model_catalog_error_message_explains_permission_and_endpoint_failures() {
	assert model_catalog_error_message('anthropic', 'model catalog endpoint returned HTTP 403').contains('account permissions')
	assert model_catalog_error_message('anthropic', 'model catalog endpoint returned HTTP 404').contains('enter a model ID manually')
	assert model_catalog_error_message('anthropic', 'model catalog endpoint returned HTTP 429').contains('rate-limited')
}

fn test_model_catalog_error_message_does_not_echo_untrusted_provider_errors() {
	message := model_catalog_error_message('openai', 'request failed with token=fixture-secret')
	assert message == 'Unable to retrieve model list from the configured provider endpoint.'
	assert !message.contains('fixture-secret')
}

fn test_opencode_catalog_expired_key_guidance_survives_provider_error_mapping() {
	for provider in ['opencode', 'opencode-go'] {
		provider_error := provider_http_error_message(provider, 401,
			'model catalog endpoint returned')
		message := model_catalog_error_message(provider, provider_error)
		assert message.contains('OpenCode Console')
		assert message.contains('create a new key')
		assert message.contains('renew it')
		assert message.contains('does not reuse the OpenCode CLI login')
	}
}

fn test_configured_ui_preset_normalizes_env_values() {
	prior := os.getenv_opt('VEASEL_UI_PRESET')
	defer {
		if value := prior {
			os.setenv('VEASEL_UI_PRESET', value, true)
		} else {
			os.unsetenv('VEASEL_UI_PRESET')
		}
	}
	os.unsetenv('VEASEL_UI_PRESET')
	assert configured_ui_preset() == ''
	os.setenv('VEASEL_UI_PRESET', 'executive', true)
	assert configured_ui_preset() == 'executive'
	os.setenv('VEASEL_UI_PRESET', ' MINIMAL ', true)
	assert configured_ui_preset() == 'executive'
	os.setenv('VEASEL_UI_PRESET', 'Enterprise', true)
	assert configured_ui_preset() == 'executive'
	os.setenv('VEASEL_UI_PRESET', 'workshop', true)
	assert configured_ui_preset() == 'workshop'
	os.setenv('VEASEL_UI_PRESET', 'invalid', true)
	assert configured_ui_preset() == ''
}

fn test_opencode_catalog_errors_guide_console_keys_and_go_setup() {
	expired_key := model_catalog_error_message('opencode-go',
		'model catalog endpoint returned HTTP 401')
	assert expired_key.contains('Console keys can expire')
	assert expired_key.contains('signing in again will not renew it')
	assert expired_key.contains('does not reuse the OpenCode CLI login')
	free_access := model_catalog_error_message('opencode',
		'model catalog endpoint returned HTTP 403')
	assert free_access.contains('OpenCode Go subscriptions')
	assert free_access.contains('Console API key')
	go_access := model_catalog_error_message('opencode-go',
		'model catalog endpoint returned HTTP 403')
	assert go_access.contains('OpenCode Go denied model-list access')
	assert go_access.contains('Go plan/workspace access')
	assert go_access.contains('OpenCode Console API key')
	assert go_access.contains('enter a model ID manually')
}

fn test_opencode_go_data_use_notices_are_curated_by_provider_and_model() {
	models := [
		ModelCatalogEntry{
			id:             'iceman-contributor-free'
			name:           'Iceman'
			context_tokens: 262144
		},
		ModelCatalogEntry{
			id:   'muse-spark-1.3-contributor'
			name: 'Muse Spark'
		},
		ModelCatalogEntry{
			id:   'unknown-model'
			name: 'Unknown'
		},
	]
	annotated := annotate_model_catalog_with_data_use_notice('opencode-go', models)
	assert annotated[0].data_use_notice or { '' } == 'Prompts may be used to improve this model.'
	assert annotated[0].context_tokens or { 0 } == 262144
	assert annotated[1].data_use_notice or { '' } == 'Prompts may be used to train future Meta models.'
	assert annotated[2].data_use_notice == none

	other_provider := annotate_model_catalog_with_data_use_notice('openai', [models[0]])
	assert other_provider[0].data_use_notice == none
}

fn test_openapi_documents_a2a_agent_card_and_builder_exposes_protocols() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	assert openapi.contains('/.well-known/agent-card.json:')
	assert openapi.contains('operationId: getAgentCard')
	assert openapi.contains('AgentCard:')
	assert openapi.contains('AgentCardCapabilities:')

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.temp_dir())
	defer { app.close() }
	card := app.build_agent_card()
	assert card.name == 'Veasel Code'
	assert card.capabilities.acp_v2
	assert card.capabilities.atif_eval == 'ATIF-v1.8'
	assert '2026-07-28' in card.capabilities.mcp_protocol_versions
	assert card.skills.any(it.id == 'teamwork-orchestration')
	assert card.skills.any(it.id == 'workspace-coding')
}

fn test_openapi_documents_plugin_scoping_agents_and_runtime_settings() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	assert openapi.contains('/v1/plugins/links/{name}/scope:')
	assert openapi.contains('operationId: updatePluginLinkScope')
	assert openapi.contains('/v1/plugins/agents:')
	assert openapi.contains('operationId: listPluginAgents')
	assert openapi.contains('/v1/config/runtime:')
	assert openapi.contains('operationId: getRuntimeSettings')
	assert openapi.contains('operationId: updateRuntimeSettings')
	for schema in ['PluginLinkScope:', 'PluginLinkScopeInput:', 'PluginAgentSummary:',
		'PluginAgentView:', 'PluginAgentCatalog:', 'RuntimeSettingsInput:', 'RuntimeSettingsView:'] {
		assert openapi.contains(schema), schema
	}
	assert openapi.contains('include_legacy_user_skill_roots:')
	assert openapi.contains('legacy_skill_sources:')
	assert openapi.contains('plugin_agent:')
	assert openapi.contains('enum: [skill, mcp, agent]')
}

struct M2HTTPTestServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut s M2HTTPTestServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/plugins'; get]
pub fn (mut s M2HTTPTestServer) plugins(mut ctx Context) veb.Result {
	return s.app.list_plugins(mut ctx)
}

@['/v1/plugins/agents'; get]
pub fn (mut s M2HTTPTestServer) plugin_agents(mut ctx Context) veb.Result {
	return s.app.list_plugin_agents(mut ctx)
}

@['/v1/plugins/links'; get]
pub fn (mut s M2HTTPTestServer) list_links(mut ctx Context) veb.Result {
	return s.app.list_plugin_links_route(mut ctx)
}

@['/v1/plugins/links'; post]
pub fn (mut s M2HTTPTestServer) add_link(mut ctx Context) veb.Result {
	return s.app.add_plugin_link_route(mut ctx)
}

@['/v1/plugins/links/:name/scope'; patch]
pub fn (mut s M2HTTPTestServer) scope_link(mut ctx Context, name string) veb.Result {
	return s.app.update_plugin_link_scope_route(mut ctx, name)
}

@['/v1/plugins/components'; patch]
pub fn (mut s M2HTTPTestServer) patch_component(mut ctx Context) veb.Result {
	return s.app.patch_plugin_component(mut ctx)
}

@['/v1/skills'; get]
pub fn (mut s M2HTTPTestServer) skills(mut ctx Context) veb.Result {
	return s.app.list_discovered_skills(mut ctx)
}

@['/v1/config/runtime'; get]
pub fn (mut s M2HTTPTestServer) get_runtime(mut ctx Context) veb.Result {
	return s.app.get_runtime_settings(mut ctx)
}

@['/v1/config/runtime'; post]
pub fn (mut s M2HTTPTestServer) post_runtime(mut ctx Context) veb.Result {
	return s.app.update_runtime_settings(mut ctx)
}

@['/v1/sessions'; post]
pub fn (mut s M2HTTPTestServer) create_session_route(mut ctx Context) veb.Result {
	return s.app.create_session(mut ctx)
}

@['/v1/sessions/:id/skills'; post]
pub fn (mut s M2HTTPTestServer) set_skill(mut ctx Context, id string) veb.Result {
	return s.app.set_session_skill(mut ctx, id)
}

@['/v1/sessions/:id/skills/invoke'; post]
pub fn (mut s M2HTTPTestServer) invoke_skill(mut ctx Context, id string) veb.Result {
	return s.app.invoke_session_skill(mut ctx, id)
}

@['/v1/sessions/:id/mcp-servers'; post]
pub fn (mut s M2HTTPTestServer) set_mcp(mut ctx Context, id string) veb.Result {
	return s.app.set_session_mcp_server(mut ctx, id)
}

@['/v1/people'; post]
pub fn (mut s M2HTTPTestServer) create_person_route(mut ctx Context) veb.Result {
	return s.app.create_person(mut ctx)
}

@['/v1/people/sessions'; post]
pub fn (mut s M2HTTPTestServer) create_person_sess(mut ctx Context) veb.Result {
	return s.app.create_person_session_route(mut ctx)
}

@['/v1/people/:id/start'; post]
pub fn (mut s M2HTTPTestServer) start_person(mut ctx Context, id string) veb.Result {
	return s.app.start_person_route(mut ctx, id)
}

fn m2_http_request(method http.Method, url string, body string) http.Response {
	return http.fetch(
		url:           url
		method:        method
		data:          body
		header:        http.new_header_from_map({
			http.CommonHeader.content_type:  'application/json'
			http.CommonHeader.authorization: 'Bearer cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
		})
		read_timeout:  10 * time.second
		write_timeout: 10 * time.second
	) or { panic(err) }
}

fn run_m2_http_server(mut s M2HTTPTestServer, port int) {
	veb.run_at[M2HTTPTestServer, Context](mut s,
		host:   '127.0.0.1'
		family: .ip
		port:   port
	) or { panic(err) }
}

fn test_http_plugins_scoping_agents_skills_sessions_and_people() {
	api_auth_state().configure('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
		'', true)
	root := os.join_path(os.temp_dir(), 'veasel-m2-http-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	ext_dir := os.join_path(root, 'ext')
	client_dir := os.join_path(root, 'workspaces', 'nanlabs-app')
	personal_dir := os.join_path(root, 'workspaces', 'personal-notes')
	public_dir := os.join_path(root, 'workspaces', 'oss-tool')
	unassigned_dir := os.join_path(root, 'workspaces', 'unassigned')
	cwd_fake := os.join_path(root, 'cwd-with-skills')
	legacy_home := os.join_path(root, 'home')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(client_dir) or { panic(err) }
	os.mkdir_all(personal_dir) or { panic(err) }
	os.mkdir_all(public_dir) or { panic(err) }
	os.mkdir_all(unassigned_dir) or { panic(err) }
	os.mkdir_all(os.join_path(cwd_fake, '.agents', 'skills', 'cwd-leak')) or { panic(err) }
	os.mkdir_all(os.join_path(legacy_home, '.agents', 'skills', 'legacy-helper')) or {
		panic(err)
	}
	os.write_file(os.join_path(cwd_fake, '.agents', 'skills', 'cwd-leak', 'SKILL.md'), '---\nname: cwd-leak\ndescription: Must not leak on empty dir.\n---\nBody') or {
		panic(err)
	}
	os.write_file(os.join_path(legacy_home, '.agents', 'skills', 'legacy-helper', 'SKILL.md'), '---\nname: legacy-helper\ndescription: Legacy helper.\n---\nBody') or {
		panic(err)
	}

	// Build 3 external plugins: global-core, nanlabs-core, agent-toolkit-social-studio.
	global_pkg := os.join_path(ext_dir, 'global-core')
	os.mkdir_all(os.join_path(global_pkg, 'skills', 'common-helper')) or { panic(err) }
	os.mkdir_all(os.join_path(global_pkg, 'agents')) or { panic(err) }
	os.write_file(os.join_path(global_pkg, 'plugin.json'), '{"${plugin_schema_key}":"${plugin_manifest_schema}","name":"global-core","version":"1.0.0"}') or {
		panic(err)
	}
	os.write_file(os.join_path(global_pkg, 'skills', 'common-helper', 'SKILL.md'), '---\nname: common-helper\ndescription: Common helper.\n---\nCommon body') or {
		panic(err)
	}
	os.write_file(os.join_path(global_pkg, 'agents', 'generalist.md'), '---\nname: generalist\ndescription: Global generalist.\n---\nGeneralist instructions.') or {
		panic(err)
	}

	nanlabs_pkg := os.join_path(ext_dir, 'nanlabs-core')
	os.mkdir_all(os.join_path(nanlabs_pkg, 'skills', 'nan-review')) or { panic(err) }
	os.mkdir_all(os.join_path(nanlabs_pkg, 'agents')) or { panic(err) }
	os.write_file(os.join_path(nanlabs_pkg, 'plugin.json'), '{"${plugin_schema_key}":"${plugin_manifest_schema}","name":"nanlabs-core","version":"1.0.0"}') or {
		panic(err)
	}
	os.write_file(os.join_path(nanlabs_pkg, 'skills', 'nan-review', 'SKILL.md'), '---\nname: nan-review\ndescription: Nanlabs review.\n---\nNanlabs review body') or {
		panic(err)
	}
	os.write_file(os.join_path(nanlabs_pkg, 'agents', 'nanlabs-architect.md'), '---\nname: nanlabs-architect\ndescription: Nanlabs architect.\nskills:\n  - core/nan-review\n  - general/common-helper\n  - social/social-studio\n  - missing/unknown-skill\n---\nNanlabs architect prompt body.') or {
		panic(err)
	}

	social_pkg := os.join_path(ext_dir, social_studio_plugin_name)
	os.mkdir_all(os.join_path(social_pkg, 'skills', 'social-studio')) or { panic(err) }
	os.mkdir_all(os.join_path(social_pkg, 'agents')) or { panic(err) }
	os.write_file(os.join_path(social_pkg, 'plugin.json'), '{"${plugin_schema_key}":"${plugin_manifest_schema}","name":"${social_studio_plugin_name}","version":"1.0.0"}') or {
		panic(err)
	}
	os.write_file(os.join_path(social_pkg, 'skills', 'social-studio', 'SKILL.md'), '---\nname: social-studio\ndescription: Social.\n---\nSocial body') or {
		panic(err)
	}
	os.write_file(os.join_path(social_pkg, 'mcp.json'), '{"${plugin_schema_key}":"${plugin_mcp_schema}","mcpServers":{"x":{"type":"stdio","command":"true"}}}') or {
		panic(err)
	}
	os.write_file(os.join_path(social_pkg, 'agents', 'community-manager.agent.md'), '---\nname: community-manager\ndescription: Community manager.\nskills:\n  - social/social-studio\n---\nCommunity manager prompt.') or {
		panic(err)
	}

	prev_home := os.getenv('HOME')
	prev_userprofile := os.getenv('USERPROFILE')
	prev_cwd := os.getwd()
	os.setenv('HOME', legacy_home, true)
	os.setenv('USERPROFILE', legacy_home, true)
	os.chdir(cwd_fake) or { panic(err) }
	defer {
		os.chdir(prev_cwd) or {}
		if prev_home.len > 0 {
			os.setenv('HOME', prev_home, true)
		} else {
			os.unsetenv('HOME')
		}
		if prev_userprofile.len > 0 {
			os.setenv('USERPROFILE', prev_userprofile, true)
		} else {
			os.unsetenv('USERPROFILE')
		}
		os.rmdir_all(root) or {}
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	store.upsert_universal_project(UniversalProject{
		id:                'nanlabs-app'
		name:              'Nanlabs App'
		target:            client_dir
		group_id:          'client-engineering'
		public_visibility: 'private'
		social_enabled:    false
	}) or { panic(err) }
	store.upsert_universal_project(UniversalProject{
		id:                'personal-notes'
		name:              'Personal Notes'
		target:            personal_dir
		group_id:          'personal'
		public_visibility: 'private'
		social_enabled:    false
	}) or { panic(err) }
	store.upsert_universal_project(UniversalProject{
		id:                'oss-tool'
		name:              'OSS Tool'
		target:            public_dir
		group_id:          'oss'
		public_visibility: 'public'
		social_enabled:    true
	}) or { panic(err) }

	mut app := new_app(store, plugin_dir)
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &M2HTTPTestServer{
		app:          app
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_m2_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}

	base := 'http://127.0.0.1:${port}'

	// 1. Link plugins via POST /v1/plugins/links; social-studio rejects global/private scopes.
	assert m2_http_request(.post, '${base}/v1/plugins/links', json2.encode({
		'path': json2.Any(global_pkg)
	})).status_code == 200
	assert m2_http_request(.post, '${base}/v1/plugins/links', json2.encode({
		'path':      json2.Any(nanlabs_pkg)
		'scope':     json2.Any('group')
		'group_ids': json2.Any([json2.Any('client-engineering')])
	})).status_code == 200
	assert m2_http_request(.post, '${base}/v1/plugins/links', json2.encode({
		'path': json2.Any(social_pkg)
	})).status_code == 400
	assert m2_http_request(.post, '${base}/v1/plugins/links', json2.encode({
		'path':  json2.Any(social_pkg)
		'scope': json2.Any('social')
	})).status_code == 200
	assert m2_http_request(.patch, '${base}/v1/plugins/links/${social_studio_plugin_name}/scope',
		json2.encode({
			'scope':                  json2.Any('project')
			'project_ids':            json2.Any([json2.Any('personal-notes')])
			'require_social_enabled': json2.Any(true)
		})).status_code == 400

	// 2. Empty directory on /v1/plugins, /v1/skills, and /v1/plugins/agents never leaks CWD or scoped plugins.
	empty_plugins := json2.decode[PluginCatalog](m2_http_request(.get, '${base}/v1/plugins',
		'').body) or { panic(err) }
	assert empty_plugins.plugins.any(it.name == 'global-core')
	assert !empty_plugins.plugins.any(it.name == 'nanlabs-core')
	assert !empty_plugins.plugins.any(it.name == social_studio_plugin_name)
	assert !empty_plugins.plugins.any(it.skills.any(it.name == 'cwd-leak'))

	empty_skills := json2.decode[SkillsCatalog](m2_http_request(.get, '${base}/v1/skills',
		'').body) or { panic(err) }
	assert empty_skills.skills.any(it.name == 'legacy-helper')
	assert !empty_skills.skills.any(it.name == 'cwd-leak')

	// RuntimeSettings toggle disables legacy_user_skill_roots dynamically.
	assert m2_http_request(.post, '${base}/v1/config/runtime', '{"include_legacy_user_skill_roots":false}').status_code == 200
	no_legacy_skills := json2.decode[SkillsCatalog](m2_http_request(.get, '${base}/v1/skills',
		'').body) or { panic(err) }
	assert !no_legacy_skills.skills.any(it.name == 'legacy-helper')

	// 3. GET /v1/plugins/agents honors scope per directory.
	unassigned_agents := json2.decode[PluginAgentCatalog](m2_http_request(.get, '${base}/v1/plugins/agents',
		'').body) or { panic(err) }
	assert unassigned_agents.agents.map(it.id) == ['global-core/generalist']

	client_agents := json2.decode[PluginAgentCatalog](m2_http_request(.get, '${base}/v1/plugins/agents?directory=${urllib.query_escape(client_dir)}',
		'').body) or { panic(err) }
	assert 'nanlabs-core/nanlabs-architect' in client_agents.agents.map(it.id)
	assert '${social_studio_plugin_name}/community-manager' !in client_agents.agents.map(it.id)

	public_agents := json2.decode[PluginAgentCatalog](m2_http_request(.get, '${base}/v1/plugins/agents?directory=${urllib.query_escape(public_dir)}',
		'').body) or { panic(err) }
	assert '${social_studio_plugin_name}/community-manager' in public_agents.agents.map(it.id)
	assert 'nanlabs-core/nanlabs-architect' !in public_agents.agents.map(it.id)

	// 4. PATCH /v1/plugins/links/:name/scope updates scope and returns 404 when missing.
	assert m2_http_request(.patch, '${base}/v1/plugins/links/missing-plugin/scope', '{"scope":"global"}').status_code == 404

	// 5. Session creation validates skills/mcp_servers and resolves plugin_agent ephemerally.
	bad_skill_sess := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':     json2.Any('Bad skill')
		'directory': json2.Any(personal_dir)
		'skills':    json2.Any([json2.Any('nanlabs-core/nan-review')])
	}))
	assert bad_skill_sess.status_code == 400

	bad_x_mcp_sess := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':       json2.Any('Bad x MCP')
		'directory':   json2.Any(personal_dir)
		'mcp_servers': json2.Any([json2.Any('x')])
	}))
	assert bad_x_mcp_sess.status_code == 400

	bad_agent_sess := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':        json2.Any('Out-of-scope agent')
		'directory':    json2.Any(personal_dir)
		'plugin_agent': json2.Any('nanlabs-core/nanlabs-architect')
	}))
	assert bad_agent_sess.status_code == 409

	bad_social_agent := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':        json2.Any('Social agent on private')
		'directory':    json2.Any(personal_dir)
		'plugin_agent': json2.Any('${social_studio_plugin_name}/community-manager')
	}))
	assert bad_social_agent.status_code == 409

	missing_agent := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':        json2.Any('Missing agent')
		'directory':    json2.Any(client_dir)
		'plugin_agent': json2.Any('nanlabs-core/missing-agent')
	}))
	assert missing_agent.status_code == 400

	good_agent_resp := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':         json2.Any('Nanlabs architect session')
		'directory':     json2.Any(client_dir)
		'system_prompt': json2.Any('Caller context.')
		'plugin_agent':  json2.Any('nanlabs-core/nanlabs-architect')
	}))
	assert good_agent_resp.status_code == 201, good_agent_resp.body
	good_agent_sess := json2.decode[Session](good_agent_resp.body) or { panic(err) }
	assert good_agent_sess.system_prompt.contains('Nanlabs architect prompt body.')
	assert good_agent_sess.system_prompt.contains('Caller context.')
	assert 'nanlabs-core/nan-review' in good_agent_sess.skills
	assert 'global-core/common-helper' in good_agent_sess.skills
	assert !good_agent_sess.skills.any(it.contains('social-studio'))
	assert !good_agent_sess.skills.any(it.contains('unknown-skill'))

	// Disabled plugin agent cannot be selected.
	assert m2_http_request(.patch, '${base}/v1/plugins/components', json2.encode({
		'plugin':  json2.Any('nanlabs-core')
		'kind':    json2.Any('agent')
		'name':    json2.Any('nanlabs-architect')
		'enabled': json2.Any(false)
	})).status_code == 200
	disabled_agent_resp := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':        json2.Any('Disabled agent')
		'directory':    json2.Any(client_dir)
		'plugin_agent': json2.Any('nanlabs-core/nanlabs-architect')
	}))
	assert disabled_agent_resp.status_code == 409

	// 6. Session skill enable & invoke enforce scoping.
	personal_sess_resp := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':     json2.Any('Personal session')
		'directory': json2.Any(personal_dir)
	}))
	assert personal_sess_resp.status_code == 201
	personal_sess := json2.decode[Session](personal_sess_resp.body) or { panic(err) }

	assert m2_http_request(.post, '${base}/v1/sessions/${personal_sess.id}/skills', json2.encode({
		'plugin_name': json2.Any('nanlabs-core')
		'skill_name':  json2.Any('nan-review')
		'enabled':     json2.Any(true)
	})).status_code == 400
	assert m2_http_request(.post, '${base}/v1/sessions/${personal_sess.id}/skills/invoke',
		json2.encode({
			'plugin_name': json2.Any(social_studio_plugin_name)
			'skill_name':  json2.Any('social-studio')
		})).status_code == 400

	// Turn skill assembly never falls back to symbolic_skills for out-of-scope plugin refs.
	resolved_scope := app.resolve_directory_scope(personal_dir)
	if _, _ := app.resolve_session_turn_skill_ref(store.plugin_links_path(), resolved_scope,
		personal_dir, 'nanlabs-core/nan-review') {
		assert false, 'out-of-scope skill ref must error rather than fall back to symbolic_skills'
	}
	if _, _ := app.resolve_session_turn_skill_ref(store.plugin_links_path(), resolved_scope,
		personal_dir, 'social-studio') {
		assert false, 'social-studio bare skill ref must error on private project'
	}

	// 7. People session creation & start enforce directory scope on skills and mcp_servers.
	create_person_resp := m2_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace': json2.Any(personal_dir)
		'person':    json2.Any({
			'spec':        json2.Any(person_spec_id)
			'id':          json2.Any('social-bot')
			'name':        json2.Any('Social Bot')
			'role':        json2.Any('writer')
			'goal':        json2.Any('Draft posts')
			'skills':      json2.Any([json2.Any('${social_studio_plugin_name}/social-studio')])
			'mcp_servers': json2.Any([json2.Any('x')])
		})
	}))
	assert create_person_resp.status_code == 201, create_person_resp.body
	assert m2_http_request(.post, '${base}/v1/people/sessions', json2.encode({
		'workspace': json2.Any(personal_dir)
		'person_id': json2.Any('social-bot')
	})).status_code == 400
	assert m2_http_request(.post, '${base}/v1/people/social-bot/start', json2.encode({
		'workspace': json2.Any(personal_dir)
	})).status_code == 400

	// 8. Mixed-case/uppercase bypass regression checks across sessions, people, and turn assembly.
	for bad_skill_ref in ['Agent-Toolkit-Social-Studio/social-studio', 'Social-Studio',
		'Nanlabs-Core/nan-review', 'Nan-Review'] {
		mixed_sess := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
			'title':     json2.Any('Mixed case skill')
			'directory': json2.Any(personal_dir)
			'skills':    json2.Any([json2.Any(bad_skill_ref)])
		}))
		assert mixed_sess.status_code == 400, 'mixed-case skill ${bad_skill_ref} must return 400, got ${mixed_sess.status_code}'
		if _, _ := app.resolve_session_turn_skill_ref(store.plugin_links_path(), resolved_scope,
			personal_dir, bad_skill_ref) {
			assert false, 'mixed-case turn skill ref ${bad_skill_ref} must error rather than fall back to symbolic_skills'
		}
	}
	for bad_mcp_ref in ['Agent-Toolkit-Social-Studio/x', 'X'] {
		mixed_mcp := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
			'title':       json2.Any('Mixed case mcp')
			'directory':   json2.Any(personal_dir)
			'mcp_servers': json2.Any([json2.Any(bad_mcp_ref)])
		}))
		assert mixed_mcp.status_code == 400, 'mixed-case mcp ${bad_mcp_ref} must return 400, got ${mixed_mcp.status_code}'
	}
	for bad_mixed_agent in ['Agent-Toolkit-Social-Studio/community-manager',
		'Nanlabs-Core/nanlabs-architect'] {
		mixed_agent_resp := m2_http_request(.post, '${base}/v1/sessions', json2.encode({
			'title':        json2.Any('Mixed case agent')
			'directory':    json2.Any(personal_dir)
			'plugin_agent': json2.Any(bad_mixed_agent)
		}))
		assert mixed_agent_resp.status_code in [400, 409], 'mixed-case plugin_agent ${bad_mixed_agent} must fail closed, got ${mixed_agent_resp.status_code}'
	}
	assert m2_http_request(.post, '${base}/v1/sessions/${personal_sess.id}/skills', json2.encode({
		'plugin_name': json2.Any('Agent-Toolkit-Social-Studio')
		'skill_name':  json2.Any('social-studio')
		'enabled':     json2.Any(true)
	})).status_code == 400

	mixed_person_resp := m2_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace': json2.Any(personal_dir)
		'person':    json2.Any({
			'spec':        json2.Any(person_spec_id)
			'id':          json2.Any('mixed-social-bot')
			'name':        json2.Any('Mixed Social Bot')
			'role':        json2.Any('writer')
			'goal':        json2.Any('Draft posts')
			'skills':      json2.Any([
				json2.Any('Agent-Toolkit-Social-Studio/social-studio'),
				json2.Any('Social-Studio'),
				json2.Any('Nanlabs-Core/nan-review'),
			])
			'mcp_servers': json2.Any([json2.Any('Agent-Toolkit-Social-Studio/x'), json2.Any('X')])
		})
	}))
	assert mixed_person_resp.status_code == 201, mixed_person_resp.body
	assert m2_http_request(.post, '${base}/v1/people/sessions', json2.encode({
		'workspace': json2.Any(personal_dir)
		'person_id': json2.Any('mixed-social-bot')
	})).status_code == 400
	assert m2_http_request(.post, '${base}/v1/people/mixed-social-bot/start', json2.encode({
		'workspace': json2.Any(personal_dir)
	})).status_code == 400
}

fn test_muse_cli_model_catalog_parses_list_models_and_includes_default() {
	parsed := parse_muse_list_models_output('muse-wonder-1.0\nmuse-spark-1.3\nmuse-wonder-1.0\n--bad-flag\n')
	assert parsed == ['muse-wonder-1.0', 'muse-spark-1.3']

	spec := provider_cli_by_id('muse') or { panic('missing muse spec') }
	entries := cli_provider_model_catalog_entries(spec)
	assert entries.len > 1
	assert entries[0].id == 'default'
	assert entries.any(it.id == 'muse-wonder-1.0')
	assert entries.any(it.id == 'muse-spark-1.3')
}

fn test_openapi_documents_desktop_parity_m1_routes_and_schemas() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	for route_path in ['/v1/sessions/{id}/compact:', '/v1/sessions/{id}/checkpoints:',
		'/v1/sessions/{id}/checkpoints/prune:', '/v1/sessions/{id}/checkpoints/{cp_id}/restore:',
		'/v1/sessions/{id}/workspace/git/review:', '/v1/triage:', '/v1/evals/inspect:',
		'/v1/evals/grade:', '/v1/evals/score:', '/v1/evals/export:'] {
		assert openapi.contains(route_path), route_path
	}
	for operation_id in ['compactSession', 'listSessionCheckpoints', 'createSessionCheckpoint',
		'pruneSessionCheckpoints', 'restoreSessionCheckpoint', 'reviewSessionGit', 'getTriageReport',
		'inspectEvalTrajectory', 'gradeEvalTrajectory', 'scoreEvalTrials', 'exportEvalTrajectory'] {
		assert openapi.contains('operationId: ${operation_id}'), operation_id
	}
	for schema in ['SessionCompactInput:', 'SessionCompactionResponse:', 'ShadowCheckpointInfo:',
		'ShadowCheckpointListResponse:', 'ShadowCheckpointRestoreResult:',
		'ShadowCheckpointPruneResult:', 'WorkspaceGitReviewInput:', 'ReviewFinding:', 'ReviewReport:',
		'TriageReport:', 'EvalTraceSummary:', 'EvalGradeReport:', 'EvalScoreReport:',
		'EvalOtlpExportResponse:'] {
		assert openapi.contains(schema), schema
	}
}
