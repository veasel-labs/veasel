module main

import json2
import os
import uuid

fn studios_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn test_studios_builtin_lightweight_default_invariant() {
	tmp := studios_test_temp_dir('veasel-studios-default')
	defer { os.rmdir_all(tmp) or {} }

	mut store := open_store(':memory:') or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	studios := store.list_studio_profiles(tmp) or {
		assert false, err.msg()
		panic(err)
	}
	assert studios.len >= 5
	mut by_id := map[string]StudioProfile{}
	for s in studios {
		by_id[s.id] = s
	}
	assert by_id['engineering'].enabled == true
	assert by_id['creative-studio'].enabled == false
	assert by_id['social-studio'].enabled == false
	assert by_id['research'].enabled == false
	assert by_id['personal-ops'].enabled == false
	assert by_id['creative-studio'].readiness == 'disabled'
	assert by_id['social-studio'].readiness == 'disabled'
}

fn test_studios_custom_crud_live_patch_event_and_non_destructive_uninstall() {
	ws := studios_test_temp_dir('veasel-studios-ws')
	data_dir := studios_test_temp_dir('veasel-studios-data')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	// Seed user workspace assets that uninstall must preserve.
	people_dir := os.join_path(ws, 'people')
	brands_dir := os.join_path(ws, 'brands')
	intents_dir := os.join_path(ws, 'intents')
	os.mkdir_all(people_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(brands_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(intents_dir, mode: 0o755) or { panic(err) }
	os.write_file(os.join_path(ws, 'projects.yaml'), 'projects: []\n') or { panic(err) }
	os.write_file(os.join_path(brands_dir, 'founder.yaml'), 'id: founder\n') or { panic(err) }

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(data_dir, 'plugins'))

	sub := store.event_bus.subscribe(EventFilter{})
	defer { store.event_bus.unsubscribe(sub.id) }

	// Upsert custom studio profile into SQLite and workspace studios/<id>.json.
	custom := StudioProfile{
		id:             'motion-lab'
		name:           'Motion Lab'
		description:    'Custom motion studio profile'
		builtin:        false
		enabled:        true
		plugin_refs:    []string{}
		mcp_refs:       []string{}
		team_template:  'creative-social-team'
		required_bins:  []string{}
		optional_bins:  ['ffmpeg']
		surfaces:       ['/creative']
		default_policy: 'ask'
		creative_root:  ws
		updated_at:     '2026-01-01T00:00:00Z'
	}
	store.upsert_studio_profile_row(custom) or {
		assert false, err.msg()
		panic(err)
	}
	persist_workspace_studio_profile(ws, custom) or {
		assert false, err.msg()
		panic(err)
	}
	custom_disk_path := os.join_path(ws, 'studios', 'motion-lab.json')
	assert os.is_file(custom_disk_path)
	disk_raw := os.read_file(custom_disk_path) or { panic(err) }
	disk_map := json2.decode[map[string]json2.Any](disk_raw) or { panic(err) }
	assert (disk_map['spec'] or { json2.Any('') }).str() == 'agent-toolkit/studio-profile@1'
	assert (disk_map['id'] or { json2.Any('') }).str() == 'custom:motion-lab'
	assert 'builtin' !in disk_map
	assert 'readiness' !in disk_map
	assert 'creative_root' !in disk_map
	assert 'custom_roots' in disk_map
	reloaded_profiles := read_workspace_studio_profiles(ws)
	assert 'motion-lab' in reloaded_profiles
	assert reloaded_profiles['motion-lab'].builtin == false
	assert reloaded_profiles['motion-lab'].creative_root == ws

	// Live toggle & setup trust gate check on creative-studio:
	// Calling setup without allow_community must fail closed when apply=true.
	if _ := app.studio_setup('creative-studio', StudioSetupInput{
		workspace:       ws
		creative_root:   ws
		apply:           true
		allow_community: false
	}) {
		assert false, 'setup with apply=true and allow_community=false should fail closed'
	}

	// Social studio setup preview + apply (when xurl is optional, succeeds without sudo).
	preview := app.studio_setup('social-studio', StudioSetupInput{
		workspace:       ws
		apply:           false
		allow_community: true
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert preview.applied == false
	assert preview.studio_id == 'social-studio'

	applied := app.studio_setup('social-studio', StudioSetupInput{
		workspace:       ws
		apply:           true
		allow_community: true
		enable_studio:   true
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert applied.applied == true
	assert applied.studio.enabled == true

	// Verify studio.updated event was emitted cleanly onto EventBus without violating sessions FK.
	mut got_studio_event := false
	for _ in 0 .. 10 {
		select {
			ev := <-sub.ch {
				if ev.type == 'studio.updated' {
					got_studio_event = true
					break
				}
			}
			else {
				break
			}
		}
	}
	assert got_studio_event

	// Non-destructive uninstall disables studio while preserving user data.
	res := app.studio_uninstall('social-studio', ws) or {
		assert false, err.msg()
		panic(err)
	}
	assert res.disabled == true
	assert os.is_file(os.join_path(ws, 'projects.yaml'))
	assert os.is_file(os.join_path(brands_dir, 'founder.yaml'))
	assert os.is_dir(intents_dir)
}

fn test_studios_configured_mcp_creative_root_resolution() {
	ws := studios_test_temp_dir('veasel-mcp-creative-root')
	defer { os.rmdir_all(ws) or {} }

	raw := ConfiguredMCPServerInput{
		name:      'kdenlive-mcp'
		transport: 'stdio'
		command:   'uvx'
		args:      ['mcp-kdenlive', creative_project_root_placeholder]
		env:       {
			'KDENLIVE_MCP_ALLOWED_ROOTS': creative_project_root_placeholder
		}
		enabled:   true
	}
	// Fails closed if CREATIVE_PROJECT_ROOT is unresolved when parsing normally.
	if _ := parse_configured_mcp_input(raw) {
		assert false, 'unexpanded CREATIVE_PROJECT_ROOT must be rejected'
	}
	// Expands cleanly when resolved with an existing canonical root.
	resolved := resolve_configured_mcp_creative_root(raw, ws) or {
		assert false, err.msg()
		panic(err)
	}
	real_ws := os.real_path(ws)
	assert resolved.env['KDENLIVE_MCP_ALLOWED_ROOTS'] == real_ws
	assert resolved.args == ['mcp-kdenlive', real_ws]
	// Resolved server parses cleanly now.
	parsed := parse_configured_mcp_input(resolved) or {
		assert false, err.msg()
		panic(err)
	}
	assert parsed.env['KDENLIVE_MCP_ALLOWED_ROOTS'] == real_ws

	// Symlinked executable path (e.g. ~/.local/bin/kdenlive-mcp -> uv tool bin) must be accepted
	// when its resolved target is an existing regular file, while dangling symlinks fail closed.
	bin_dir := os.join_path(ws, 'bin')
	tool_dir := os.join_path(ws, 'uv-tools', 'bin')
	os.mkdir_all(bin_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(tool_dir, mode: 0o755) or { panic(err) }
	real_bin := os.join_path(tool_dir, 'kdenlive-mcp')
	link_bin := os.join_path(bin_dir, 'kdenlive-mcp')
	dangling_bin := os.join_path(bin_dir, 'dangling-mcp')
	os.write_file(real_bin, '#!/bin/sh\necho ok\n') or { panic(err) }
	os.chmod(real_bin, 0o755) or { panic(err) }
	os.symlink(real_bin, link_bin) or { panic(err) }
	os.symlink(os.join_path(tool_dir, 'missing-target'), dangling_bin) or { panic(err) }

	symlinked := parse_configured_mcp_input(ConfiguredMCPServerInput{
		name:      'kdenlive-mcp'
		transport: 'stdio'
		command:   link_bin
		enabled:   true
	}) or {
		assert false, 'expected symlinked stdio executable to succeed: ${err.msg()}'
		panic(err)
	}
	assert symlinked.command == link_bin

	if _ := parse_configured_mcp_input(ConfiguredMCPServerInput{
		name:      'dangling-mcp'
		transport: 'stdio'
		command:   dangling_bin
		enabled:   true
	}) {
		assert false, 'expected dangling symlink stdio executable to be rejected'
	}
}

fn test_studios_doctor_pxl_semver_and_probes() {
	maj, min, pat, ok := parse_node_semver('v22.18.0\n')
	assert ok == true
	assert maj == 22 && min == 18 && pat == 0
	assert node_meets_pxl_minimum(22, 18) == true
	assert node_meets_pxl_minimum(22, 17) == false
	assert node_meets_pxl_minimum(24, 0) == true

	ws := studios_test_temp_dir('veasel-studios-doc')
	defer { os.rmdir_all(ws) or {} }

	// Seed vendored design/pxl-pixel-art/bin/pxl.js to verify vendored script probe (NOT which pxl).
	pxl_dir := os.join_path(ws, 'design', 'pxl-pixel-art', 'bin')
	os.mkdir_all(pxl_dir, mode: 0o755) or { panic(err) }
	pxl_script := os.join_path(pxl_dir, 'pxl.js')
	os.write_file(pxl_script, '// pxl placeholder\n') or { panic(err) }
	found_pxl := find_vendored_pxl_script(ws)
	assert found_pxl == os.real_path(pxl_script)

	missing_chk := probe_binary_tool('__nonexistent_studio_tool_999__', 'binary', 'Install manually',
		true)
	assert missing_chk.state == 'installed-not-configured'
	assert missing_chk.requires_sudo == true

	mut store := open_store(':memory:') or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }
	app := new_app(store, os.join_path(ws, 'plugins'))
	report := app.run_studio_doctor('creative-studio', ws) or {
		assert false, err.msg()
		panic(err)
	}
	assert report.studio_id == 'creative-studio'
	encoded := json2.encode(report)
	assert encoded.contains('pxl.js')
	assert report.checks.any(it.id == 'pxl-pixel-art')
	assert report.checks.any(it.id == 'gpu-nvenc')
	assert report.checks.any(it.id == 'wayland-portal')
}

fn test_studios_headless_cli_arg_parser() {
	list_opts := parse_headless_studios_args(['list', '--directory', '/tmp/ws', '--json'], '/cwd') or {
		assert false, err.msg()
		panic(err)
	}
	assert list_opts.action == 'list'
	assert list_opts.directory == '/tmp/ws'
	assert list_opts.json == true

	setup_opts := parse_headless_studios_args([
		'setup',
		'creative-studio',
		'--creative-root',
		'/tmp/video',
		'--allow-community',
		'--accept-dangerous',
		'--apply',
	], '/cwd') or {
		assert false, err.msg()
		panic(err)
	}
	assert setup_opts.action == 'setup'
	assert setup_opts.studio_id == 'creative-studio'
	assert setup_opts.creative_root == '/tmp/video'
	assert setup_opts.allow_community == true
	assert setup_opts.accept_dangerous == true
	assert setup_opts.apply == true

	if _ := parse_headless_studios_args(['enable'], '/cwd') {
		assert false, 'enable without studio id must fail'
	}
	if _ := parse_headless_studios_args(['bogus'], '/cwd') {
		assert false, 'unknown studios command must fail'
	}
}
