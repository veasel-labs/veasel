module main

import os

fn make_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${os.getpid()}-${generate_uuid_v4()}')
	os.mkdir_all(dir) or { panic(err) }
	return dir
}

fn test_resolve_harness_precedence_and_fallback() {
	home := '/home/tester'
	cwd := '/tmp/proj'
	fallback := '/tmp/fallback'

	// 1. Override wins when directory exists
	res_override := resolve_harness(HarnessInputs{
		env:                {
			'AGENT_TOOLKIT_WORKSPACE': '~/ws-override'
		}
		home_dir:           home
		cwd:                cwd
		fallback_directory: fallback
		user_choice:        '/opt/saved'
		is_directory:       fn (p string) bool {
			return p == '/home/tester/ws-override' || p == '/opt/saved' || p == '/home/tester/.ai-workspace'
		}
	})
	assert res_override.source == 'override'
	assert res_override.path == '/home/tester/ws-override'
	assert res_override.override_var == 'AGENT_TOOLKIT_WORKSPACE'

	// 2. Saved user choice wins over default when override unset
	res_user := resolve_harness(HarnessInputs{
		env:                map[string]string{}
		home_dir:           home
		cwd:                cwd
		fallback_directory: fallback
		user_choice:        '/opt/saved'
		is_directory:       fn (p string) bool {
			return p == '/opt/saved' || p == '/home/tester/.ai-workspace'
		}
	})
	assert res_user.source == 'user'
	assert res_user.path == '/opt/saved'

	// 3. Canonical ~/.local/share/veasel/workspace wins over legacy ~/.ai-workspace when present
	res_canonical := resolve_harness(HarnessInputs{
		env:                map[string]string{}
		home_dir:           home
		cwd:                cwd
		fallback_directory: fallback
		is_directory:       fn (p string) bool {
			return p == '/home/tester/.local/share/veasel/workspace'
				|| p == '/home/tester/.ai-workspace'
		}
	})
	assert res_canonical.source == 'default'
	assert res_canonical.path == '/home/tester/.local/share/veasel/workspace'

	// 3b. Legacy default ~/.ai-workspace when canonical Veasel workspace does not exist
	res_def := resolve_harness(HarnessInputs{
		env:                map[string]string{}
		home_dir:           home
		cwd:                cwd
		fallback_directory: fallback
		is_directory:       fn (p string) bool {
			return p == '/home/tester/.ai-workspace'
		}
	})
	assert res_def.source == 'default'
	assert res_def.path == '/home/tester/.ai-workspace'

	// 3c. VEASEL_WORKSPACE_DIR override takes precedence over AGENT_TOOLKIT_WORKSPACE
	res_veasel_override := resolve_harness(HarnessInputs{
		env:                {
			'VEASEL_WORKSPACE_DIR':    '~/veasel-ws'
			'AGENT_TOOLKIT_WORKSPACE': '~/ws-override'
		}
		home_dir:           home
		cwd:                cwd
		fallback_directory: fallback
		is_directory:       fn (p string) bool {
			return p == '/home/tester/veasel-ws' || p == '/home/tester/ws-override'
		}
	})
	assert res_veasel_override.source == 'override'
	assert res_veasel_override.path == '/home/tester/veasel-ws'
	assert res_veasel_override.override_var == 'VEASEL_WORKSPACE_DIR'

	// 4. Fallback isolated dir when nothing exists
	res_fb := resolve_harness(HarnessInputs{
		env:                map[string]string{}
		home_dir:           home
		cwd:                cwd
		fallback_directory: fallback
		user_choice:        '/does/not/exist'
		is_directory:       fn (_ string) bool {
			return false
		}
	})
	assert res_fb.source == 'fallback'
	assert res_fb.path == fallback
	assert res_fb.has_notice
	assert res_fb.notice.contains('not found')
}

fn test_harness_store_atomic_mru_and_controller() {
	tmp := make_temp_dir('veasel-harness-test')
	defer { os.rmdir_all(tmp) or {} }

	home := os.join_path(tmp, 'home')
	ws1 := os.join_path(tmp, 'ws1')
	ws2 := os.join_path(tmp, 'ws2')
	def_ws := os.join_path(home, '.ai-workspace')
	user_data := os.join_path(tmp, 'userdata')
	os.mkdir_all(ws1) or { panic(err) }
	os.mkdir_all(ws2) or { panic(err) }
	os.mkdir_all(def_ws) or { panic(err) }
	os.mkdir_all(user_data) or { panic(err) }

	mut store := new_harness_store(harness_store_path(user_data))
	store.set_current(ws1) or { panic(err) }
	store.set_current(ws2) or { panic(err) }
	store.set_current(ws1) or { panic(err) }

	// Re-read from disk to prove persistence without losing order
	mut reloaded := new_harness_store(harness_store_path(user_data))
	assert reloaded.current() == ws1
	assert reloaded.recent() == [ws1, ws2]

	mut ctrl := new_harness_controller(mut reloaded, home, user_data)
	ctrl.env_fn = fn () map[string]string {
		return map[string]string{}
	}
	ctrl.cwd_fn = fn [ws1] () string {
		return ws1
	}

	invalid := ctrl.set('relative/path')
	assert !invalid.ok
	assert invalid.error == 'invalid-path'

	missing := ctrl.set(os.join_path(tmp, 'missing-dir'))
	assert !missing.ok
	assert missing.error == 'not-found'

	// Test env spawn setup clears override vars only on fallback
	fb_path, fb_env := harness_spawn_env(HarnessResolution{
		path:   '/tmp/fb'
		source: 'fallback'
	}, {
		'AGENT_TOOLKIT_WORKSPACE': '/bad'
		'HARNESS_DIR':             '/bad2'
	})
	assert fb_path == '/tmp/fb'
	assert 'AGENT_TOOLKIT_WORKSPACE' !in fb_env
	assert 'HARNESS_DIR' !in fb_env
}

fn test_harness_controller_resolve_creates_missing_fallback_directory() {
	tmp := make_temp_dir('veasel-harness-fallback-mkdir')
	defer { os.rmdir_all(tmp) or {} }

	home := os.join_path(tmp, 'home-without-workspace')
	cwd := os.join_path(tmp, 'cwd')
	user_data := os.join_path(tmp, 'userdata')
	os.mkdir_all(home) or { panic(err) }
	os.mkdir_all(cwd) or { panic(err) }
	os.mkdir_all(user_data) or { panic(err) }

	mut store := new_harness_store(harness_store_path(user_data))
	mut ctrl := new_harness_controller(mut store, home, user_data)
	ctrl.env_fn = fn () map[string]string {
		return map[string]string{}
	}
	ctrl.cwd_fn = fn [cwd] () string {
		return cwd
	}

	assert !os.exists(ctrl.fallback_directory)
	res := ctrl.resolve()
	assert res.source == 'fallback'
	assert res.path == ctrl.fallback_directory
	assert os.is_dir(ctrl.fallback_directory)

	// Removing the fallback directory later should recreate it on next resolve/status.
	os.rmdir_all(ctrl.fallback_directory) or { panic(err) }
	assert !os.exists(ctrl.fallback_directory)
	status := ctrl.status()
	assert status.resolution.source == 'fallback'
	assert status.resolution.path == ctrl.fallback_directory
	assert os.is_dir(ctrl.fallback_directory)
}
