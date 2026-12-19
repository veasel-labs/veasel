module main

import os
import uuid

fn test_configured_mcp_upsert_list_enable_remove_and_catalog() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-configured-mcp-${uuid.new_v4().str()}')
	os.mkdir_all(data_dir) or { panic(err) }
	defer {
		os.rmdir_all(data_dir) or {}
	}
	path := os.join_path(data_dir, 'mcp-servers.json')
	mut state := new_configured_mcp_state(path)

	stdio := state.upsert(ConfiguredMCPServerInput{
		name:      'echo-tools'
		transport: 'stdio'
		command:   'true'
		args:      ['--noop']
		enabled:   true
	}) or { panic(err) }
	assert stdio.name == 'echo-tools'
	assert stdio.enabled
	assert stdio.scope == 'user'
	assert stdio.transport == 'stdio'
	assert stdio.command == 'true'
	assert stdio.args == ['--noop']

	http := state.upsert(ConfiguredMCPServerInput{
		name:      'docs-remote'
		transport: 'streamable-http'
		url:       'https://example.com/mcp'
		headers:   {
			'Authorization': 'Bearer secret'
		}
		enabled:   true
	}) or { panic(err) }
	assert http.url_origin == 'https://example.com'
	assert http.header_names == ['Authorization']
	assert os.is_file(path)

	listed := state.view()
	assert listed.scope == 'user'
	assert listed.servers.len == 2
	assert listed.servers[0].name == 'docs-remote'
	assert listed.servers[1].name == 'echo-tools'

	disabled := state.set_enabled('echo-tools', false) or { panic(err) }
	assert !disabled.enabled
	assert state.list_plugin_servers().len == 1
	assert state.list_plugin_servers()[0].name == 'docs-remote'
	_ := state.get_plugin_server('echo-tools') or {
		assert err.msg().contains('disabled')
		reloaded := new_configured_mcp_state(path)
		assert reloaded.view().servers.len == 2
		assert !reloaded.view().servers.filter(it.name == 'echo-tools')[0].enabled
		_ := reloaded.set_enabled('echo-tools', true) or { panic(err) }
		catalog := merge_configured_mcp_into_catalog(PluginCatalog{}, reloaded.list_plugin_servers())
		assert catalog.plugins.len == 1
		assert catalog.plugins[0].name == configured_mcp_plugin_name
		assert catalog.plugins[0].origin == 'configured'
		assert catalog.plugins[0].mcp_servers.len == 2
		reloaded.remove('docs-remote') or { panic(err) }
		assert reloaded.view().servers.len == 1
		return
	}
	assert false, 'disabled configured MCP server must not resolve for trust'
}

fn test_configured_mcp_rejects_unsafe_stdio_and_reserved_name() {
	mut state := new_configured_mcp_state('')
	_ := state.upsert(ConfiguredMCPServerInput{
		name:      configured_mcp_plugin_name
		transport: 'stdio'
		command:   'true'
	}) or {
		assert err.msg().contains('invalid')
		_ := state.upsert(ConfiguredMCPServerInput{
			name:      'relative-cmd'
			transport: 'stdio'
			command:   './bin/server'
		}) or {
			assert err.msg().contains('bare name or absolute')
			_ := state.upsert(ConfiguredMCPServerInput{
				name:      'bad-cwd'
				transport: 'stdio'
				command:   'true'
				cwd:       'relative'
			}) or {
				assert err.msg().contains('absolute')
				return
			}
			assert false, 'relative cwd must be rejected'
			return
		}
		assert false, 'relative command must be rejected'
		return
	}
	assert false, 'reserved configured name must be rejected'
}

fn test_find_session_mcp_server_promotes_absolute_cwd() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-configured-mcp-cwd-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(data_dir, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	defer {
		os.rmdir_all(data_dir) or {}
	}
	cwd := os.join_path(data_dir, 'work')
	os.mkdir_all(cwd) or { panic(err) }
	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer {
		store.close() or {}
	}
	mut app := new_app(store, plugin_dir)
	mut state := app.configured_mcp
	_ := state.upsert(ConfiguredMCPServerInput{
		name:      'cwd-server'
		transport: 'stdio'
		command:   'true'
		cwd:       cwd
	}) or { panic(err) }
	root, server := app.find_session_mcp_server(configured_mcp_plugin_name, 'cwd-server', '') or {
		panic(err)
	}
	assert root == cwd
	assert server.cwd == ''
	assert server.command == 'true'
}

fn test_project_configured_mcp_overrides_user_in_catalog_and_trust() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-configured-mcp-project-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(data_dir, 'plugins')
	workspace := os.join_path(data_dir, 'workspace')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(workspace) or { panic(err) }
	defer {
		os.rmdir_all(data_dir) or {}
	}
	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer {
		store.close() or {}
	}
	mut app := new_app(store, plugin_dir)
	mut user_state := app.configured_mcp
	_ := user_state.upsert(ConfiguredMCPServerInput{
		name:      'shared'
		transport: 'stdio'
		command:   'true'
		args:      ['--user']
	}) or { panic(err) }
	mut project_state := app.configured_mcp_state_for_scope(configured_mcp_scope_project, workspace) or {
		panic(err)
	}
	project_view := project_state.upsert_scoped(ConfiguredMCPServerInput{
		name:      'shared'
		transport: 'stdio'
		command:   'true'
		args:      ['--project']
		scope:     configured_mcp_scope_project
		directory: workspace
	}, configured_mcp_scope_project) or { panic(err) }
	assert project_view.scope == configured_mcp_scope_project
	assert os.is_file(project_configured_mcp_path(workspace))

	listed := app.list_configured_mcp_catalog(workspace)
	assert listed.scope == 'mixed'
	assert listed.project_path == project_configured_mcp_path(workspace)
	assert listed.servers.len == 2
	assert listed.servers.filter(it.scope == configured_mcp_scope_user).len == 1
	assert listed.servers.filter(it.scope == configured_mcp_scope_project).len == 1

	catalog := app.plugin_catalog_for_directory(workspace) or { panic(err) }
	configured := catalog.plugins.filter(it.name == configured_mcp_plugin_name)
	assert configured.len == 1
	assert configured[0].mcp_servers.len == 1
	assert configured[0].mcp_servers[0].name == 'shared'
	// Project wins for the synthetic catalog entry used at trust time.
	_, server := app.find_session_mcp_server(configured_mcp_plugin_name, 'shared', workspace) or {
		panic(err)
	}
	assert server.args == ['--project']
}

fn test_imported_mcp_json_overlays_user_and_loses_to_project() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-configured-mcp-import-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(data_dir, 'plugins')
	workspace := os.join_path(data_dir, 'workspace')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(workspace) or { panic(err) }
	defer {
		os.rmdir_all(data_dir) or {}
	}
	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer {
		store.close() or {}
	}
	mut app := new_app(store, plugin_dir)
	mut user_state := app.configured_mcp
	_ := user_state.upsert(ConfiguredMCPServerInput{
		name:      'shared'
		transport: 'stdio'
		command:   'true'
		args:      ['--user']
	}) or { panic(err) }
	placeholder := r'${workspaceFolder}/x'
	os.write_file(os.join_path(workspace, configured_mcp_import_mcp_json), '{
		"mcpServers": {
			"shared": { "command": "true", "args": ["--imported"] },
			"docs": { "type": "http", "url": "https://example.com/mcp" },
			"skipped": { "command": "true", "args": ["' + placeholder + '"] }
		}
	}') or { panic(err) }
	os.mkdir_all(os.join_path(workspace, '.cursor')) or { panic(err) }
	os.write_file(os.join_path(workspace, configured_mcp_import_cursor), '{
		"mcpServers": {
			"shared": { "command": "true", "args": ["--cursor"] },
			"cursor-only": { "command": "true", "args": ["--cursor-only"] }
		}
	}') or { panic(err) }

	listed := app.list_configured_mcp_catalog(workspace)
	assert listed.scope == 'mixed'
	assert listed.import_paths.len == 2
	assert listed.servers.filter(it.scope == configured_mcp_scope_project_import).len >= 3
	assert listed.servers.filter(it.name == 'skipped').len == 0

	catalog := app.plugin_catalog_for_directory(workspace) or { panic(err) }
	configured := catalog.plugins.filter(it.name == configured_mcp_plugin_name)
	assert configured.len == 1
	names := configured[0].mcp_servers.map(it.name)
	assert 'shared' in names
	assert 'docs' in names
	assert 'cursor-only' in names
	assert 'skipped' !in names

	_, imported := app.find_session_mcp_server(configured_mcp_plugin_name, 'shared', workspace) or {
		panic(err)
	}
	// Portable .mcp.json beats .cursor/mcp.json and user scope.
	assert imported.args == ['--imported']

	mut project_state := app.configured_mcp_state_for_scope(configured_mcp_scope_project, workspace) or {
		panic(err)
	}
	_ := project_state.upsert_scoped(ConfiguredMCPServerInput{
		name:      'shared'
		transport: 'stdio'
		command:   'true'
		args:      ['--project']
		scope:     configured_mcp_scope_project
		directory: workspace
	}, configured_mcp_scope_project) or { panic(err) }
	_, project := app.find_session_mcp_server(configured_mcp_plugin_name, 'shared', workspace) or {
		panic(err)
	}
	assert project.args == ['--project']
}

fn test_scoped_plugin_mcp_and_catalog_isolation() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-scoped-mcp-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(data_dir, 'plugins')
	nanlabs_pkg := os.join_path(data_dir, 'ext', 'nanlabs-integrations')
	social_pkg := os.join_path(data_dir, 'ext', social_studio_plugin_name)
	private_ws := os.join_path(data_dir, 'workspaces', 'nanlabs-crm')
	public_ws := os.join_path(data_dir, 'workspaces', 'oss-site')
	unassigned_ws := os.join_path(data_dir, 'workspaces', 'scratch')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(nanlabs_pkg) or { panic(err) }
	os.mkdir_all(social_pkg) or { panic(err) }
	os.mkdir_all(private_ws) or { panic(err) }
	os.mkdir_all(public_ws) or { panic(err) }
	os.mkdir_all(unassigned_ws) or { panic(err) }
	defer { os.rmdir_all(data_dir) or {} }

	os.write_file(os.join_path(nanlabs_pkg, 'plugin.json'), '{"' + plugin_schema_key + '":"' +
		plugin_manifest_schema + '","name":"nanlabs-integrations"}') or { panic(err) }
	os.write_file(os.join_path(nanlabs_pkg, 'mcp.json'), '{"' + plugin_schema_key + '":"' +
		plugin_mcp_schema + '","mcpServers":{"linear":{"type":"stdio","command":"true"}}}') or {
		panic(err)
	}
	os.write_file(os.join_path(social_pkg, 'plugin.json'), '{"' + plugin_schema_key + '":"' +
		plugin_manifest_schema + '","name":"' + social_studio_plugin_name + '"}') or { panic(err) }
	os.write_file(os.join_path(social_pkg, 'mcp.json'), '{"' + plugin_schema_key + '":"' +
		plugin_mcp_schema + '","mcpServers":{"x":{"type":"stdio","command":"true"}}}') or {
		panic(err)
	}

	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	store.upsert_universal_project(UniversalProject{
		id:                'nanlabs-crm'
		name:              'Nanlabs CRM'
		target:            private_ws
		public_visibility: 'private'
		social_enabled:    false
		group_id:          'client-engineering'
	}) or { panic(err) }
	store.upsert_universal_project(UniversalProject{
		id:                'oss-site'
		name:              'OSS Site'
		target:            public_ws
		public_visibility: 'public'
		social_enabled:    true
		group_id:          'oss'
	}) or { panic(err) }

	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	registry := store.plugin_links_path()
	add_plugin_link_with_scope(plugin_dir, registry, nanlabs_pkg, true, PluginLinkScope{
		scope:     'group'
		group_ids: ['client-engineering']
	}, store) or { panic(err) }
	add_plugin_link_with_scope(plugin_dir, registry, social_pkg, true, PluginLinkScope{
		scope: 'social'
	}, store) or { panic(err) }

	// Unassigned and empty directories exclude both scoped plugins.
	empty_cat := app.plugin_catalog_for_directory('') or { panic(err) }
	assert !empty_cat.plugins.any(it.name == 'nanlabs-integrations')
	assert !empty_cat.plugins.any(it.name == social_studio_plugin_name)
	unassigned_cat := app.plugin_catalog_for_directory(unassigned_ws) or { panic(err) }
	assert !unassigned_cat.plugins.any(it.name == 'nanlabs-integrations')
	assert !unassigned_cat.plugins.any(it.name == social_studio_plugin_name)

	// Private client-engineering project sees nanlabs-integrations, never social-studio.
	priv_cat := app.plugin_catalog_for_directory(private_ws) or { panic(err) }
	assert priv_cat.plugins.any(it.name == 'nanlabs-integrations')
	assert !priv_cat.plugins.any(it.name == social_studio_plugin_name)

	// Public social project sees social-studio, never nanlabs-integrations.
	pub_cat := app.plugin_catalog_for_directory(public_ws) or { panic(err) }
	assert !pub_cat.plugins.any(it.name == 'nanlabs-integrations')
	assert pub_cat.plugins.any(it.name == social_studio_plugin_name)

	// find_session_mcp_server enforces scope identically.
	if _, _ := app.find_session_mcp_server('nanlabs-integrations', 'linear', public_ws) {
		assert false, 'nanlabs MCP server must be blocked in public OSS workspace'
	}
	if _, _ := app.find_session_mcp_server(social_studio_plugin_name, 'x', private_ws) {
		assert false, 'social-studio x MCP server must be blocked in private workspace'
	}
	if _, _ := app.find_session_mcp_server(social_studio_plugin_name, 'x', '') {
		assert false, 'social-studio x MCP server must be blocked in empty directory'
	}
	_, lin := app.find_session_mcp_server('nanlabs-integrations', 'linear', private_ws) or {
		panic(err)
	}
	assert lin.name == 'linear'
	_, x_srv := app.find_session_mcp_server(social_studio_plugin_name, 'x', public_ws) or {
		panic(err)
	}
	assert x_srv.name == 'x'

	// Mixed-case / uppercase plugin names must not bypass check_plugin_scope_for_directory.
	if _ := app.check_plugin_scope_for_directory('Agent-Toolkit-Social-Studio', private_ws) {
		assert false, 'mixed-case social-studio must be rejected on private project'
	}
	if _ := app.check_plugin_scope_for_directory('Nanlabs-Integrations', public_ws) {
		assert false, 'mixed-case scoped plugin must be rejected out of scope'
	}
	app.check_plugin_scope_for_directory('Nanlabs-Integrations', private_ws) or {
		panic('mixed-case scoped plugin should pass inside matching scope: ${err}')
	}
}
