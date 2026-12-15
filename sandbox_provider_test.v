module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct SandboxProviderTestHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s SandboxProviderTestHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/sandbox/providers'; get]
pub fn (mut s SandboxProviderTestHTTPServer) list_sandbox_providers(mut ctx Context) veb.Result {
	return s.app.list_sandbox_providers(mut ctx)
}

fn sandbox_test_workspace(with_git bool) string {
	dir := os.join_path(os.temp_dir(), 'veasel-sandbox-test-${uuid.new_v4().str()}')
	os.mkdir_all(dir) or { panic(err) }
	sub := os.join_path(dir, 'src')
	os.mkdir_all(sub) or { panic(err) }
	if with_git {
		os.mkdir_all(os.join_path(dir, '.git')) or { panic(err) }
	}
	return os.real_path(dir)
}

fn test_probe_sandbox_providers_discovers_os_native_and_containers() {
	linux_env := SandboxProbeEnv{
		os_name:      'linux'
		mocked:       true
		executables:  {
			'bwrap':  '/usr/bin/bwrap'
			'docker': '/usr/bin/docker'
			'podman': '/usr/bin/podman'
		}
		selected_env: 'docker'
	}
	catalog := probe_sandbox_providers_with(linux_env)
	assert catalog.platform == 'linux'
	assert catalog.default_provider == 'bwrap'
	assert catalog.selected_provider == 'docker'
	assert catalog.providers.len == 6

	mut by_id := map[string]SandboxProviderInfo{}
	for info in catalog.providers {
		by_id[info.id] = info
	}
	assert by_id['bwrap'].available
	assert by_id['bwrap'].kind == 'os-native'
	assert by_id['docker'].available
	assert by_id['docker'].kind == 'container'
	assert by_id['podman'].available
	assert by_id['podman'].kind == 'container'
	assert !by_id['seatbelt'].available
	assert !by_id['windows-job'].available
	assert !by_id['apple-container'].available

	macos_env := SandboxProbeEnv{
		os_name:      'macos'
		mocked:       true
		executables:  {
			'seatbelt':        '/usr/bin/sandbox-exec'
			'apple-container': '/usr/local/bin/container'
		}
		selected_env: 'apple_container'
	}
	mac_catalog := probe_sandbox_providers_with(macos_env)
	assert mac_catalog.default_provider == 'seatbelt'
	assert mac_catalog.selected_provider == 'apple-container'
	assert mac_catalog.providers.any(it.id == 'apple-container' && it.available
		&& it.kind == 'microvm')

	win_env := SandboxProbeEnv{
		os_name:           'windows'
		mocked:            true
		windows_job_ready: true
		executables:       {}
	}
	win_catalog := probe_sandbox_providers_with(win_env)
	assert win_catalog.default_provider == 'windows-job'
	assert win_catalog.providers.any(it.id == 'windows-job' && it.available)

	empty_env := SandboxProbeEnv{
		os_name:     'linux'
		mocked:      true
		executables: {}
	}
	empty_catalog := probe_sandbox_providers_with(empty_env)
	assert empty_catalog.default_provider == 'none'
}

fn test_docker_and_podman_argv_hardening_and_secret_stripping() {
	ws := sandbox_test_workspace(true)
	defer { os.rmdir_all(ws) or {} }
	env := SandboxProbeEnv{
		os_name:     'linux'
		mocked:      true
		executables: {
			'docker': '/usr/bin/docker'
			'podman': '/usr/bin/podman'
		}
	}
	for id in ['docker', 'podman'] {
		provider := find_sandbox_provider(id, env) or { panic(err) }
		plan := provider.build_argv(SandboxExecRequest{
			workspace_root: ws
			cwd:            'src'
			command:        'echo ok; id'
			image:          'alpine:3.20'
			memory_mb:      256
			cpus:           '1.5'
			pids_limit:     128
			env:            {
				'OPENAI_API_KEY':        'sk-secret-openai'
				'ANTHROPIC_API_KEY':     'sk-ant-secret'
				'VEASEL_API_TOKEN':      'veasel-secret-token'
				'AWS_SECRET_ACCESS_KEY': 'aws-secret'
				'GITHUB_TOKEN':          'ghp_secret'
				'MY_CUSTOM_PASSWORD':    'hunter2'
				'LANG':                  'C.UTF-8'
				'SAFE_VAR':              'hello'
			}
		}) or { panic(err) }

		assert plan.provider_id == id
		assert plan.executable == '/usr/bin/${id}'
		assert plan.network == 'none'
		assert plan.read_only_rootfs
		assert plan.args[0] == 'run'
		assert '--rm' in plan.args
		assert '--network=none' in plan.args
		assert '--read-only' in plan.args
		assert '--cap-drop=ALL' in plan.args
		assert '--security-opt=no-new-privileges' in plan.args
		assert '--memory=256m' in plan.args
		assert '--cpus=1.5' in plan.args
		assert '--pids-limit=128' in plan.args
		assert '65534:65534' in plan.args
		assert '${ws}:/workspace:rw' in plan.args
		assert '${ws}/.git:/workspace/.git:ro' in plan.args
		assert '/workspace/src' in plan.args

		// Only workspace + .git mounts; no host root or docker socket mounts.
		mut volume_count := 0
		for i, arg in plan.args {
			if arg == '--volume' && i + 1 < plan.args.len {
				volume_count++
				assert plan.args[i + 1].starts_with(ws)
			}
		}
		assert volume_count == 2

		// Secrets stripped from both plan.env and argv -e flags.
		for secret_key in ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'VEASEL_API_TOKEN',
			'AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'MY_CUSTOM_PASSWORD'] {
			assert secret_key !in plan.env
			for arg in plan.args {
				assert !arg.contains(secret_key), 'secret key ${secret_key} leaked in args'
			}
		}
		assert plan.env['SAFE_VAR'] == 'hello'
		assert plan.env['LANG'] == 'C.UTF-8'
		assert 'SAFE_VAR=hello' in plan.args

		// Command passed as discrete argv tokens after image (no outer shell interpolation).
		img_idx := plan.args.index('alpine:3.20')
		assert img_idx > 0
		assert plan.args[img_idx + 1..] == ['/bin/sh', '-c', 'echo ok; id']
	}
}

fn test_container_sandbox_rejects_shell_injection_flag_injection_and_unsafe_paths() {
	ws := sandbox_test_workspace(false)
	defer { os.rmdir_all(ws) or {} }
	env := SandboxProbeEnv{
		os_name:     'linux'
		mocked:      true
		executables: {
			'docker': '/usr/bin/docker'
		}
	}
	docker := find_sandbox_provider('docker', env) or { panic(err) }

	// Image flag injection & shell metacharacters rejected
	for bad_image in ['--privileged', '-v/:/host', 'alpine;id', 'alpine\$(id)', 'alpine:3.20 --net=host'] {
		if _ := docker.build_argv(SandboxExecRequest{
			workspace_root: ws
			command:        'echo ok'
			image:          bad_image
		})
		{
			assert false, 'expected unsafe image rejection: ${bad_image}'
		}
	}

	// Root user rejected
	for bad_user in ['0', '0:0', 'root', 'root:root', '1000:0'] {
		if _ := docker.build_argv(SandboxExecRequest{
			workspace_root: ws
			command:        'echo ok'
			non_root_user:  bad_user
		})
		{
			assert false, 'expected root user rejection: ${bad_user}'
		}
	}

	// Broad workspace roots and cwd traversal rejected
	for bad_root in ['/', '/home', '/etc', '/tmp'] {
		if _ := docker.build_argv(SandboxExecRequest{
			workspace_root: bad_root
			command:        'echo ok'
		})
		{
			assert false, 'expected broad root rejection: ${bad_root}'
		}
	}
	if _ := docker.build_argv(SandboxExecRequest{
		workspace_root: ws
		cwd:            '../../etc'
		command:        'echo ok'
	})
	{
		assert false, 'expected cwd traversal rejection'
	}

	// Direct argv rejects leading '-' on argv[0] and NUL/newline injection
	if _ := docker.build_argv(SandboxExecRequest{
		workspace_root: ws
		argv:           ['--privileged', 'id']
	})
	{
		assert false, 'expected argv[0] flag rejection'
	}
	if _ := docker.build_argv(SandboxExecRequest{
		workspace_root: ws
		argv:           ['echo', 'line1\nline2']
	})
	{
		assert false, 'expected newline rejection in argv'
	}

	// Missing docker binary fails closed
	missing_env := SandboxProbeEnv{
		os_name:     'linux'
		mocked:      true
		executables: {}
	}
	missing_docker := find_sandbox_provider('docker', missing_env) or { panic(err) }
	if _ := missing_docker.build_argv(SandboxExecRequest{
		workspace_root: ws
		command:        'echo ok'
	})
	{
		assert false, 'expected fail-closed error when docker is missing'
	}
}

fn test_apple_container_and_os_native_providers_build_safe_argv() {
	ws := sandbox_test_workspace(true)
	defer { os.rmdir_all(ws) or {} }

	mac_env := SandboxProbeEnv{
		os_name:     'macos'
		mocked:      true
		executables: {
			'seatbelt':        '/usr/bin/sandbox-exec'
			'apple-container': '/usr/local/bin/container'
		}
	}
	apple := find_sandbox_provider('apple-container', mac_env) or { panic(err) }
	apple_plan := apple.build_argv(SandboxExecRequest{
		workspace_root: ws
		argv:           ['python3', '-m', 'pytest']
		image:          'python:3.12-slim'
		env:            {
			'OPENAI_API_KEY': 'secret-1'
			'PYTHONPATH':     '/workspace'
		}
	}) or { panic(err) }
	assert apple_plan.executable == '/usr/local/bin/container'
	assert '--rm' in apple_plan.args
	assert '--network=none' in apple_plan.args
	assert '--read-only' in apple_plan.args
	assert 'OPENAI_API_KEY' !in apple_plan.env
	assert apple_plan.env['PYTHONPATH'] == '/workspace'
	assert apple_plan.args[apple_plan.args.len - 4..] == ['python:3.12-slim', 'python3', '-m',
		'pytest']

	seatbelt := find_sandbox_provider('seatbelt', mac_env) or { panic(err) }
	sb_plan := seatbelt.build_argv(SandboxExecRequest{
		workspace_root: ws
		command:        'echo mac'
	}) or { panic(err) }
	assert sb_plan.executable == '/usr/bin/sandbox-exec'
	assert sb_plan.network == 'none'
	assert '-DWORKSPACE=${ws}' in sb_plan.args

	linux_env := SandboxProbeEnv{
		os_name:     'linux'
		mocked:      true
		executables: {
			'bwrap': '/usr/bin/bwrap'
		}
	}
	bwrap := find_sandbox_provider('bwrap', linux_env) or { panic(err) }
	bwrap_plan := bwrap.build_argv(SandboxExecRequest{
		workspace_root: ws
		command:        'echo linux'
		env:            {
			'GITHUB_TOKEN': 'ghp_secret'
		}
	}) or { panic(err) }
	assert bwrap_plan.executable == '/usr/bin/bwrap'
	assert '--unshare-all' in bwrap_plan.args
	assert '--share-net' !in bwrap_plan.args
	assert '${ws}/.git' in bwrap_plan.args
	assert 'GITHUB_TOKEN' !in bwrap_plan.env
}

fn test_sandbox_providers_http_endpoint_returns_catalog() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-sandbox-http-test-${os.getpid()}')
	os.mkdir_all(data_dir) or { panic(err) }
	defer { os.rmdir_all(data_dir) or {} }
	plugin_dir := os.join_path(data_dir, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }

	init_api_auth(data_dir) or { panic(err) }
	mut auth := api_auth_state()
	defer { auth.reset() }
	token := read_token_file(api_token_path(data_dir)) or { panic(err) }

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := (listener.addr() or { panic(err) }).port() or { panic(err) }
	listener.close() or {}

	ready := chan &veb.Server{cap: 1}
	mut srv := &SandboxProviderTestHTTPServer{
		app:          app
		port:         port
		server_ready: ready
	}
	server_thread := spawn fn (mut s SandboxProviderTestHTTPServer, p int) {
		veb.run_at[SandboxProviderTestHTTPServer, Context](mut s,
			host:                 '127.0.0.1'
			family:               .ip
			port:                 p
			show_startup_message: false
		) or { panic(err) }
	}(mut srv, port)
	mut running := <-ready
	running.wait_till_running() or { panic(err) }
	defer {
		running.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer ${token}')
	resp := http.fetch(url: 'http://127.0.0.1:${port}/v1/sandbox/providers', header: hdr) or {
		panic(err)
	}
	assert resp.status_code == 200
	catalog := json2.decode[SandboxProviderCatalog](resp.body) or { panic(err) }
	assert catalog.providers.len == 6
	for expected_id in ['bwrap', 'seatbelt', 'windows-job', 'docker', 'podman', 'apple-container'] {
		assert catalog.providers.any(it.id == expected_id), 'missing provider ${expected_id}'
	}
}
