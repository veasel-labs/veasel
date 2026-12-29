module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct RnTestServerSlot {
	ready chan &veb.Server
}

const rn_test_slot = &RnTestServerSlot{
	ready: chan &veb.Server{cap: 1}
}

pub fn (mut app App) init_server(server &veb.Server) {
	rn_test_slot.ready <- server
}

fn run_rn_test_app(mut app App, port int) {
	veb.run_at[App, Context](mut app, host: '127.0.0.1', family: .ip, port: port) or { panic(err) }
}

fn rn_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	return port
}

fn rn_test_root(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or { panic(err) }
	return dir
}

fn rn_test_http(port int, method http.Method, path string, token string, body string) http.Response {
	mut h := http.new_header()
	if token.len > 0 {
		h.set(.authorization, 'Bearer ${token}')
	}
	h.set(.content_type, 'application/json')
	return http.fetch(
		url:    'http://127.0.0.1:${port}${path}'
		method: method
		header: h
		data:   body
	) or { panic(err) }
}

fn test_parse_serve_options_self_hosted_and_loopback_guards() {
	mut non_loopback_rejected := false
	_ = parse_serve_options(['--bind', '0.0.0.0']) or {
		non_loopback_rejected = true
		ServeOptions{}
	}
	assert non_loopback_rejected

	web_dir := rn_test_root('veasel-web-flag')
	defer { os.rmdir_all(web_dir) or {} }
	mut web_without_sh := false
	_ = parse_serve_options(['--web-dir', web_dir]) or {
		web_without_sh = true
		ServeOptions{}
	}
	assert web_without_sh

	opts := parse_serve_options([
		'--self-hosted',
		'--bind',
		'0.0.0.0',
		'--port',
		'4199',
		'--allow-hosts',
		'veasel.example.com',
		'--allow-origins',
		'https://veasel.example.com',
		'--public-url',
		'https://veasel.example.com',
		'--web-dir',
		web_dir,
		'--trusted-proxies',
		'10.0.0.0/8,127.0.0.1/32',
	]) or { panic(err) }
	assert opts.self_hosted
	assert opts.bind_ip == '0.0.0.0'
	assert opts.port_override == 4199
	assert opts.web_dir == web_dir
	assert 'veasel.example.com' in opts.allow_hosts
	assert '10.0.0.0/8' in opts.trusted_proxies
}

fn test_runner_node_token_scoping_atomic_claim_drain_stale_and_confined_execution() {
	root := rn_test_root('veasel-nodes')
	ws_root := os.join_path(root, 'runner-workspaces')
	outside_dir := os.join_path(root, 'outside-secret-dir')
	os.mkdir_all(ws_root, mode: 0o700) or { panic(err) }
	os.mkdir_all(outside_dir, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	master_token := 'f'.repeat(64)
	mut auth := api_auth_state()
	auth.configure(master_token, '', true)
	defer { auth.reset() }

	mut ent := enterprise_auth_state()
	ent.configure(EnterpriseAuthConfig{
		self_hosted: true
		scheme:      'http'
		data_dir:    root
		store:       store
	})
	defer { ent.reset() }

	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	port := rn_test_free_port()
	srv_thread := spawn run_rn_test_app(mut app, port)
	server := <-rn_test_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		srv_thread.wait()
	}

	// Create org A and org B.
	org_a_resp := rn_test_http(port, .post, '/v1/orgs', master_token, json2.encode({
		'name': json2.Any('Org A')
		'slug': json2.Any('org-a')
	}))
	assert org_a_resp.status_code == 201
	org_a_id := json_any_string((json2.decode[map[string]json2.Any](org_a_resp.body) or {
		panic(err)
	})['organization'] or { panic('missing org a') } as map[string]json2.Any, 'id')

	org_b_resp := rn_test_http(port, .post, '/v1/orgs', master_token, json2.encode({
		'name': json2.Any('Org B')
		'slug': json2.Any('org-b')
	}))
	assert org_b_resp.status_code == 201
	org_b_id := json_any_string((json2.decode[map[string]json2.Any](org_b_resp.body) or {
		panic(err)
	})['organization'] or { panic('missing org b') } as map[string]json2.Any, 'id')

	// Register node A1 (cpu), node A2 (gpu, linux), and node B1 (gpu, linux in org B).
	reg_a1 := rn_test_http(port, .post, '/v1/nodes', master_token, json2.encode({
		'org_id': json2.Any(org_a_id)
		'name':   json2.Any('cpu-worker')
		'labels': json2.Any([json2.Any('cpu'), json2.Any('linux')])
	}))
	assert reg_a1.status_code == 201
	a1_map := json2.decode[map[string]json2.Any](reg_a1.body) or { panic(err) }
	node_a1_id := json_any_string(a1_map['node'] or { panic('missing node') } as map[string]json2.Any,
		'id')
	node_a1_tok := json_any_string(a1_map, 'token')
	assert node_a1_tok.starts_with('vs_node_')

	reg_a2 := rn_test_http(port, .post, '/v1/nodes', master_token, json2.encode({
		'org_id': json2.Any(org_a_id)
		'name':   json2.Any('gpu-worker')
		'labels': json2.Any([json2.Any('gpu'), json2.Any('linux')])
	}))
	assert reg_a2.status_code == 201
	a2_map := json2.decode[map[string]json2.Any](reg_a2.body) or { panic(err) }
	node_a2_id := json_any_string(a2_map['node'] or { panic('missing node') } as map[string]json2.Any,
		'id')
	node_a2_tok := json_any_string(a2_map, 'token')

	reg_b1 := rn_test_http(port, .post, '/v1/nodes', master_token, json2.encode({
		'org_id': json2.Any(org_b_id)
		'name':   json2.Any('orgb-worker')
		'labels': json2.Any([json2.Any('gpu'), json2.Any('linux')])
	}))
	assert reg_b1.status_code == 201
	b1_map := json2.decode[map[string]json2.Any](reg_b1.body) or { panic(err) }
	node_b1_id := json_any_string(b1_map['node'] or { panic('missing node') } as map[string]json2.Any,
		'id')
	node_b1_tok := json_any_string(b1_map, 'token')

	// Node token strict ACL checks: blocked from admin/org/fleet/project/audit/other-node routes.
	for forbidden_req in [
		['GET', '/v1/orgs'],
		['GET', '/v1/fleets'],
		['GET', '/v1/projects'],
		['GET', '/v1/audit'],
		['GET', '/v1/nodes'],
		['POST', '/v1/nodes/${node_a1_id}/drain'],
		['DELETE', '/v1/nodes/${node_a1_id}'],
		['POST', '/v1/nodes/${node_a2_id}/claim'],
		['POST', '/v1/nodes/${node_b1_id}/heartbeat'],
	] {
		m := match forbidden_req[0] {
			'POST' { http.Method.post }
			'DELETE' { http.Method.delete }
			else { http.Method.get }
		}
		resp := rn_test_http(port, m, forbidden_req[1], node_a1_tok, '{}')
		assert resp.status_code == 403, '${forbidden_req} -> ${resp.status_code} ${resp.body}'
	}

	// Node token CAN access /v1/health, /v1/readyz, /v1/nodes/me, and own heartbeat.
	assert rn_test_http(port, .get, '/v1/health', node_a1_tok, '').status_code == 200
	assert rn_test_http(port, .get, '/v1/readyz', node_a1_tok, '').status_code == 200
	me_resp := rn_test_http(port, .get, '/v1/nodes/me', node_a1_tok, '')
	assert me_resp.status_code == 200
	assert me_resp.body.contains(node_a1_id)

	// Create shared fleet in org A and launch remotely with node_labels: ['gpu'].
	fleet_resp := rn_test_http(port, .post, '/v1/fleets', master_token, json2.encode({
		'org_id':           json2.Any(org_a_id)
		'name':             json2.Any('GPU Squad')
		'execution_policy': json2.Any('ask')
		'members':          json2.Any([
			json2.Any({
				'name':      json2.Any('trainer')
				'role':      json2.Any('implementer')
				'specialty': json2.Any('evals')
			}),
		])
	}))
	assert fleet_resp.status_code == 201
	fleet_id := json_any_string((json2.decode[map[string]json2.Any](fleet_resp.body) or {
		panic(err)
	})['fleet'] or { panic('missing fleet') } as map[string]json2.Any, 'id')

	launch_resp := rn_test_http(port, .post, '/v1/fleets/${fleet_id}/launch', master_token,
		json2.encode({
			'prompt':      json2.Any('Run distributed eval')
			'node_labels': json2.Any([json2.Any('gpu')])
		}))
	assert launch_resp.status_code == 202
	assert launch_resp.body.contains('"mode":"remote"')
	assert launch_resp.body.contains('trainer')

	// Node B1 (different org) and Node A1 (missing gpu label) CANNOT claim org A's gpu lease.
	b1_claim := rn_test_http(port, .post, '/v1/nodes/${node_b1_id}/claim', node_b1_tok, '{}')
	assert b1_claim.status_code == 200
	assert b1_claim.body.contains('"claimed":false')
	a1_claim := rn_test_http(port, .post, '/v1/nodes/${node_a1_id}/claim', node_a1_tok, '{}')
	assert a1_claim.status_code == 200
	assert a1_claim.body.contains('"claimed":false')

	// Node A2 claims the lease atomically; a second claim returns claimed:false.
	a2_claim := rn_test_http(port, .post, '/v1/nodes/${node_a2_id}/claim', node_a2_tok, '{}')
	assert a2_claim.status_code == 200
	assert a2_claim.body.contains('"claimed":true')
	a2_claim_again := rn_test_http(port, .post, '/v1/nodes/${node_a2_id}/claim', node_a2_tok,
		'{}')
	assert a2_claim_again.status_code == 200
	assert a2_claim_again.body.contains('"claimed":false')

	claimed_lease := json2.decode[NodeDispatchLease](json2.encode((json2.decode[map[string]json2.Any](a2_claim.body) or {
		panic(err)
	})['lease'] or { panic('missing lease') })) or { panic(err) }

	// Cross-node lease progress/complete is forbidden (403).
	cross_prog := rn_test_http(port, .post,
		'/v1/nodes/${node_a1_id}/leases/${claimed_lease.id}/progress', node_a1_tok, '{}')
	assert cross_prog.status_code == 403

	// Workspace confinement check: project_map outside workspace-root MUST fail closed.
	mut escape_rejected := false
	_ = resolve_confined_node_lease_dir(ws_root, NodeDispatchLease{
		id:         'lease-escape'
		project_id: 'proj-escape'
	}, {
		'proj-escape': outside_dir
	}) or {
		escape_rejected = true
		''
	}
	assert escape_rejected

	// Execute confined lease offline fallback -> writes veasel.fleet.json inside ws_root, inspects workspace, and records offline-dry-run!
	orig_prov := os.getenv_opt('VEASEL_MODEL_PROVIDER')
	orig_model := os.getenv_opt('VEASEL_MODEL')
	orig_key := os.getenv_opt('VEASEL_MODEL_API_KEY')
	orig_base := os.getenv_opt('VEASEL_MODEL_BASE_URL')
	os.unsetenv('VEASEL_MODEL_PROVIDER')
	os.unsetenv('VEASEL_MODEL')
	os.unsetenv('VEASEL_MODEL_API_KEY')
	os.unsetenv('VEASEL_MODEL_BASE_URL')
	defer {
		if v := orig_prov {
			os.setenv('VEASEL_MODEL_PROVIDER', v, true)
		} else {
			os.unsetenv('VEASEL_MODEL_PROVIDER')
		}
		if v := orig_model {
			os.setenv('VEASEL_MODEL', v, true)
		} else {
			os.unsetenv('VEASEL_MODEL')
		}
		if v := orig_key {
			os.setenv('VEASEL_MODEL_API_KEY', v, true)
		} else {
			os.unsetenv('VEASEL_MODEL_API_KEY')
		}
		if v := orig_base {
			os.setenv('VEASEL_MODEL_BASE_URL', v, true)
		} else {
			os.unsetenv('VEASEL_MODEL_BASE_URL')
		}
	}
	completed := execute_confined_node_lease('http://127.0.0.1:${port}', node_a2_tok, node_a2_id,
		ws_root, map[string]string{}, claimed_lease) or { panic(err) }
	assert completed.status == 'completed'
	assert completed.result_json.contains('gpu-squad')
	assert completed.result_json.contains('"execution_mode":"offline-dry-run"')
	expected_manifest := os.join_path(ws_root, 'leases', claimed_lease.id, 'veasel.fleet.json')
	assert os.is_file(expected_manifest)

	// Execute confined lease with a configured provider endpoint (mock OpenAI server) -> runs real agent-turn!
	mock_ready := chan int{cap: 1}
	mock_done := chan bool{cap: 1}
	spawn fn (ready chan int, done chan bool) {
		mut ml := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
		mport := ml.addr() or { panic(err) }.port() or { panic(err) }
		ready <- mport
		mut conn := ml.accept() or {
			ml.close() or {}
			done <- true
			return
		}
		mut buf := []u8{len: 8192}
		_ = conn.read(mut buf) or { 0 }
		sse_body := 'data: {"id":"chatcmpl-test","object":"chat.completion.chunk","model":"gpt-4o-mini","choices":[{"index":0,"delta":{"content":"Remote runner executed eval cleanly."},"finish_reason":"stop"}],"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19}}\n\ndata: [DONE]\n\n'
		resp := 'HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: ${sse_body.len}\r\nConnection: close\r\n\r\n${sse_body}'
		conn.write_string(resp) or {}
		conn.close() or {}
		ml.close() or {}
		done <- true
	}(mock_ready, mock_done)
	mock_port := <-mock_ready

	launch_agent := rn_test_http(port, .post, '/v1/fleets/${fleet_id}/launch', master_token,
		json2.encode({
			'prompt':  json2.Any('Summarize runner task')
			'node_id': json2.Any(node_a2_id)
		}))
	assert launch_agent.status_code == 202
	claim_agent := rn_test_http(port, .post, '/v1/nodes/${node_a2_id}/claim', node_a2_tok, '{}')
	assert claim_agent.body.contains('"claimed":true')
	agent_lease := json2.decode[NodeDispatchLease](json2.encode((json2.decode[map[string]json2.Any](claim_agent.body) or {
		panic(err)
	})['lease'] or { panic('missing agent lease') })) or { panic(err) }

	os.setenv('VEASEL_MODEL_PROVIDER', 'openai', true)
	os.setenv('VEASEL_MODEL', 'gpt-4o-mini', true)
	os.setenv('VEASEL_MODEL_API_KEY', 'sk-test-runner-key-1234567890', true)
	os.setenv('VEASEL_MODEL_BASE_URL', 'http://127.0.0.1:${mock_port}/v1', true)
	completed_agent := execute_confined_node_lease('http://127.0.0.1:${port}', node_a2_tok,
		node_a2_id, ws_root, map[string]string{}, agent_lease) or { panic(err) }
	_ = <-mock_done
	os.unsetenv('VEASEL_MODEL_PROVIDER')
	os.unsetenv('VEASEL_MODEL')
	os.unsetenv('VEASEL_MODEL_API_KEY')
	os.unsetenv('VEASEL_MODEL_BASE_URL')
	assert completed_agent.status == 'completed'
	assert completed_agent.result_json.contains('"execution_mode":"agent-turn"')
	assert completed_agent.result_json.contains('Remote runner executed eval cleanly.')

	// Drain node A2: heartbeat preserves draining and new lease cannot be claimed.
	drain_resp := rn_test_http(port, .post, '/v1/nodes/${node_a2_id}/drain', master_token, '{}')
	assert drain_resp.status_code == 200
	assert drain_resp.body.contains('"status":"draining"')
	hb_after_drain := rn_test_http(port, .post, '/v1/nodes/${node_a2_id}/heartbeat', node_a2_tok,
		json2.encode({
			'status': json2.Any('online')
		}))
	assert hb_after_drain.status_code == 200
	assert hb_after_drain.body.contains('"status":"draining"')

	// Queue another lease and verify draining node A2 does not claim it, while stale sweep handles expired leases.
	launch2 := rn_test_http(port, .post, '/v1/fleets/${fleet_id}/launch', master_token,
		json2.encode({
			'prompt':  json2.Any('Second dispatch')
			'node_id': json2.Any(node_a2_id)
		}))
	assert launch2.status_code == 202
	drain_claim := rn_test_http(port, .post, '/v1/nodes/${node_a2_id}/claim', node_a2_tok, '{}')
	assert drain_claim.body.contains('"claimed":false')

	// Stale sweep marks inactive node A1 offline when last_heartbeat_at is > 120s old.
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE runner_nodes SET last_heartbeat_at = ? WHERE id = ?',
		[(time.now().unix() - 300).str(), node_a1_id]) or { panic(err) }
	store.mu.unlock()
	store.sweep_stale_runner_nodes(time.now().unix()) or { panic(err) }
	a1_after_sweep := store.get_runner_node(node_a1_id) or { panic(err) }
	assert a1_after_sweep.status == 'offline'
}

fn test_runner_capabilities_summary_normalizes_platform_gpu_clis_and_concurrency() {
	gpu_node := RunnerNode{
		id:                  'node-gpu-1'
		os:                  'macOS'
		arch:                'aarch64'
		labels:              ['GPU', 'metal', '  linux-like ', 'gpu']
		capabilities:        ['steerable', 'remote_sync', 'seatbelt', 'cow_reflink', 'cli:codex',
			'cli:claude']
		providers:           ['Claude', 'gemini', 'claude']
		active_runs:         1
		max_concurrent_runs: 4
		last_heartbeat_at:   1700000000
	}
	summary := runner_capabilities_summary(gpu_node)
	assert summary.node_id == 'node-gpu-1'
	assert summary.os == 'darwin'
	assert summary.arch == 'arm64'
	assert summary.has_gpu
	assert 'gpu' in summary.gpu_labels
	assert 'metal' in summary.gpu_labels
	assert summary.labels == ['gpu', 'linux-like', 'metal']
	assert summary.available_clis == ['claude', 'codex', 'gemini']
	assert summary.max_concurrency == 4
	assert summary.active_runs == 1
	assert summary.available_slots == 3
	assert summary.steerable
	assert summary.polling
	assert summary.remote_branch_sync
	assert summary.heartbeat
	assert summary.os_sandbox
	assert summary.cow_reflink

	// Minimal/negative values normalize safely without underflow.
	minimal_node := RunnerNode{
		id:                  'node-cpu-min'
		os:                  'win32'
		arch:                'x86_64'
		labels:              ['cpu']
		capabilities:        ['no_polling']
		active_runs:         5
		max_concurrent_runs: -2
		last_heartbeat_at:   0
	}
	min_summary := runner_capabilities_summary(minimal_node)
	assert min_summary.os == 'windows'
	assert min_summary.arch == 'amd64'
	assert !min_summary.has_gpu
	assert min_summary.gpu_labels.len == 0
	assert min_summary.available_clis.len == 0
	assert min_summary.max_concurrency == 0
	assert min_summary.available_slots == 0
	assert !min_summary.polling
	assert !min_summary.heartbeat
	assert !min_summary.steerable
}
