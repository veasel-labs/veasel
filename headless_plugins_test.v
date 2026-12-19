module main

import json2
import net
import os
import time
import uuid
import veb

fn test_headless_plugins_parses_components_commands() {
	listed := parse_headless_plugins_args(['components', 'list', '--json']) or { panic(err) }
	assert listed.action == .components_list
	assert listed.json

	enabled := parse_headless_plugins_args([
		'components',
		'enable',
		'demo',
		'skill',
		'helper',
	]) or { panic(err) }
	assert enabled.action == .components_enable
	assert enabled.plugin == 'demo'
	assert enabled.kind == plugin_component_kind_skill
	assert enabled.name == 'helper'

	disabled := parse_headless_plugins_args([
		'components',
		'disable',
		'demo',
		'mcp',
		'local',
	]) or { panic(err) }
	assert disabled.action == .components_disable
	assert disabled.kind == plugin_component_kind_mcp
	assert disabled.name == 'local'

	agent_disabled := parse_headless_plugins_args([
		'components',
		'disable',
		'demo',
		'agent',
		'architect',
	]) or { panic(err) }
	assert agent_disabled.action == .components_disable
	assert agent_disabled.plugin == 'demo'
	assert agent_disabled.kind == plugin_component_kind_agent
	assert agent_disabled.name == 'architect'

	if _ := parse_headless_plugins_args(['components', 'enable', 'demo', 'tool', 'x']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['components', 'list', 'extra']) {
		assert false
	}
}

fn test_headless_plugins_parses_links_commands() {
	listed := parse_headless_plugins_args(['links', 'list', '--json']) or { panic(err) }
	assert listed.action == .links_list
	assert listed.json

	added := parse_headless_plugins_args([
		'links',
		'add',
		'/tmp/external-plugin',
	]) or { panic(err) }
	assert added.action == .links_add
	assert added.path == '/tmp/external-plugin'
	assert !added.replace
	assert added.scope == 'global'

	replaced := parse_headless_plugins_args([
		'links',
		'add',
		'--replace',
		'/tmp/retarget-plugin',
	]) or { panic(err) }
	assert replaced.action == .links_add
	assert replaced.path == '/tmp/retarget-plugin'
	assert replaced.replace

	grouped := parse_headless_plugins_args([
		'links',
		'add',
		'--replace',
		'--scope',
		'group',
		'--group',
		'client-engineering',
		'--group',
		'oss-team,platform',
		'/tmp/nanlabs-core',
	]) or { panic(err) }
	assert grouped.action == .links_add
	assert grouped.replace
	assert grouped.scope == 'group'
	assert grouped.group_ids == ['client-engineering', 'oss-team', 'platform']

	projected := parse_headless_plugins_args([
		'links',
		'add',
		'--project=proj-a,proj-b',
		'--project',
		'proj-c',
		'/tmp/proj-plugin',
	]) or { panic(err) }
	assert projected.action == .links_add
	assert projected.scope == 'project'
	assert projected.project_ids == ['proj-a', 'proj-b', 'proj-c']

	social := parse_headless_plugins_args([
		'links',
		'add',
		'--social-only',
		'/tmp/agent-toolkit-social-studio',
	]) or { panic(err) }
	assert social.action == .links_add
	assert social.scope == 'social'
	assert social.require_social_enabled

	rescoped := parse_headless_plugins_args([
		'links',
		'scope',
		'nanlabs-core',
		'--scope=group',
		'--group',
		'client-engineering',
		'--json',
	]) or { panic(err) }
	assert rescoped.action == .links_scope
	assert rescoped.name == 'nanlabs-core'
	assert rescoped.scope == 'group'
	assert rescoped.group_ids == ['client-engineering']
	assert rescoped.json

	removed := parse_headless_plugins_args(['links', 'remove', 'demo']) or { panic(err) }
	assert removed.action == .links_remove
	assert removed.name == 'demo'

	if _ := parse_headless_plugins_args(['links', 'add']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'list', '--replace']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'add', '--scope', 'group', '/tmp/x']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'add', '--scope', 'project', '/tmp/x']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'add', '--scope', 'global', '--group', 'g1',
		'/tmp/x']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'add', '--scope', 'bogus', '/tmp/x']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'scope', 'demo']) {
		assert false
	}
	if _ := parse_headless_plugins_args(['links', 'list', '--scope', 'global']) {
		assert false
	}
}

struct HeadlessPluginsTestHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut s HeadlessPluginsTestHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/plugins/links'; get]
pub fn (mut s HeadlessPluginsTestHTTPServer) list_links(mut ctx Context) veb.Result {
	return s.app.list_plugin_links_route(mut ctx)
}

@['/v1/plugins/links'; post]
pub fn (mut s HeadlessPluginsTestHTTPServer) add_link(mut ctx Context) veb.Result {
	return s.app.add_plugin_link_route(mut ctx)
}

@['/v1/plugins/links/:name/scope'; patch]
pub fn (mut s HeadlessPluginsTestHTTPServer) scope_link(mut ctx Context, name string) veb.Result {
	return s.app.update_plugin_link_scope_route(mut ctx, name)
}

@['/v1/plugins/components'; patch]
pub fn (mut s HeadlessPluginsTestHTTPServer) patch_component(mut ctx Context) veb.Result {
	return s.app.patch_plugin_component(mut ctx)
}

fn run_headless_plugins_test_http_server(mut s HeadlessPluginsTestHTTPServer, port int) {
	veb.run_at[HeadlessPluginsTestHTTPServer, Context](mut s,
		host:   '127.0.0.1'
		family: .ip
		port:   port
	) or { panic(err) }
}

fn test_headless_plugins_http_links_scope_and_agent_component() {
	prev_token := os.getenv('VEASEL_TOKEN')
	test_token := 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
	os.setenv('VEASEL_TOKEN', test_token, true)
	api_auth_state().configure(test_token, '', true)
	defer {
		if prev_token.len > 0 {
			os.setenv('VEASEL_TOKEN', prev_token, true)
		} else {
			os.unsetenv('VEASEL_TOKEN')
		}
	}

	root := os.join_path(os.temp_dir(), 'veasel-headless-plugins-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	nanlabs_pkg := os.join_path(root, 'ext', 'nanlabs-core')
	social_pkg := os.join_path(root, 'ext', social_studio_plugin_name)
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(os.join_path(nanlabs_pkg, 'agents')) or { panic(err) }
	os.mkdir_all(os.join_path(nanlabs_pkg, 'skills', 'review')) or { panic(err) }
	os.mkdir_all(os.join_path(social_pkg, 'skills', 'social-studio')) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}
	os.write_file(os.join_path(nanlabs_pkg, 'plugin.json'), '{"${plugin_schema_key}":"${plugin_manifest_schema}","name":"nanlabs-core","version":"1.0.0"}') or {
		panic(err)
	}
	os.write_file(os.join_path(nanlabs_pkg, 'skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: Review.\n---\nReview body') or {
		panic(err)
	}
	os.write_file(os.join_path(nanlabs_pkg, 'agents', 'lead.md'), '---\nname: lead\ndescription: Lead agent.\n---\nLead body') or {
		panic(err)
	}
	os.write_file(os.join_path(social_pkg, 'plugin.json'), '{"${plugin_schema_key}":"${plugin_manifest_schema}","name":"${social_studio_plugin_name}","version":"1.0.0"}') or {
		panic(err)
	}
	os.write_file(os.join_path(social_pkg, 'skills', 'social-studio', 'SKILL.md'), '---\nname: social-studio\ndescription: Social.\n---\nSocial body') or {
		panic(err)
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &HeadlessPluginsTestHTTPServer{
		app:          app
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_headless_plugins_test_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}

	// Add nanlabs-core with --group client-engineering.
	add_opts := parse_headless_plugins_args(['links', 'add', '--scope', 'group', '--group',
		'client-engineering', nanlabs_pkg]) or { panic(err) }
	add_out := execute_headless_plugins_links_add(port, add_opts) or { panic(err) }
	assert add_out.contains('nanlabs-core')
	assert add_out.contains('agents=1')
	assert add_out.contains('scope=group(groups=client-engineering)')

	// Update scope via links scope command.
	scope_opts := parse_headless_plugins_args(['links', 'scope', 'nanlabs-core', '--project',
		'nanlabs-app', '--json']) or { panic(err) }
	scope_out := execute_headless_plugins_links_scope(port, scope_opts) or { panic(err) }
	updated_link := json2.decode[PluginLink](scope_out) or { panic(err) }
	assert updated_link.scope.scope == 'project'
	assert updated_link.scope.project_ids == ['nanlabs-app']
	assert updated_link.agent_count == 1

	// List includes scope and agent count.
	list_opts := parse_headless_plugins_args(['links', 'list']) or { panic(err) }
	list_out := execute_headless_plugins_links_list(port, list_opts) or { panic(err) }
	assert list_out.contains('scope=project(projects=nanlabs-app)')
	assert list_out.contains('agents=1')

	// Social-studio without --social-only is rejected by the API.
	bad_social_opts := parse_headless_plugins_args(['links', 'add', social_pkg]) or { panic(err) }
	if _ := execute_headless_plugins_links_add(port, bad_social_opts) {
		assert false, 'social-studio without --social-only must fail'
	}

	// Social-studio with --social-only succeeds.
	good_social_opts := parse_headless_plugins_args(['links', 'add', '--social-only', social_pkg]) or {
		panic(err)
	}
	good_social_out := execute_headless_plugins_links_add(port, good_social_opts) or { panic(err) }
	assert good_social_out.contains('scope=social')

	// Disable agent component via CLI helper.
	disable_agent_opts := parse_headless_plugins_args(['components', 'disable', 'nanlabs-core',
		'agent', 'lead']) or { panic(err) }
	disable_out := execute_headless_plugins_components_toggle(port, disable_agent_opts, false) or {
		panic(err)
	}
	assert disable_out == 'nanlabs-core/agent/lead  disabled'
	mut comp_state := app.plugin_components
	assert !comp_state.is_enabled('nanlabs-core', plugin_component_kind_agent, 'lead')
}
