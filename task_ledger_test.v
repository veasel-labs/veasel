module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

fn task_ledger_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or {}
	return port
}

struct TaskLedgerTestServerSlot {
	ready chan &veb.Server
}

const task_ledger_slot = &TaskLedgerTestServerSlot{
	ready: chan &veb.Server{cap: 1}
}

struct TaskLedgerHTTPServer {
	app &App
}

pub fn (mut s TaskLedgerHTTPServer) init_server(server &veb.Server) {
	task_ledger_slot.ready <- server
}

@['/v1/tasks'; get]
pub fn (s &TaskLedgerHTTPServer) list_tasks(mut ctx Context) veb.Result {
	return s.app.list_work_tasks_route(mut ctx)
}

@['/v1/tasks'; post]
pub fn (s &TaskLedgerHTTPServer) create_task(mut ctx Context) veb.Result {
	return s.app.create_work_task_route(mut ctx)
}

@['/v1/tasks/ready'; get]
pub fn (s &TaskLedgerHTTPServer) ready_tasks(mut ctx Context) veb.Result {
	return s.app.list_ready_work_tasks_route(mut ctx)
}

@['/v1/tasks/graph'; get]
pub fn (s &TaskLedgerHTTPServer) task_graph(mut ctx Context) veb.Result {
	return s.app.get_work_task_graph_route(mut ctx)
}

@['/v1/tasks/:id/edges'; post]
pub fn (s &TaskLedgerHTTPServer) add_edge(mut ctx Context, id string) veb.Result {
	return s.app.add_work_task_edge_route(mut ctx, id)
}

@['/v1/tasks/:id/claim'; post]
pub fn (s &TaskLedgerHTTPServer) claim_task(mut ctx Context, id string) veb.Result {
	return s.app.claim_work_task_route(mut ctx, id)
}

@['/v1/tasks/:id/heartbeat'; post]
pub fn (s &TaskLedgerHTTPServer) heartbeat_task(mut ctx Context, id string) veb.Result {
	return s.app.heartbeat_work_task_route(mut ctx, id)
}

@['/v1/tasks/:id/block'; post]
pub fn (s &TaskLedgerHTTPServer) block_task(mut ctx Context, id string) veb.Result {
	return s.app.block_work_task_route(mut ctx, id)
}

@['/v1/tasks/:id/done'; post]
pub fn (s &TaskLedgerHTTPServer) done_task(mut ctx Context, id string) veb.Result {
	return s.app.complete_work_task_route(mut ctx, id)
}

fn run_task_ledger_http_server(mut s TaskLedgerHTTPServer, port int) {
	veb.run_at[TaskLedgerHTTPServer, Context](mut s, host: '127.0.0.1', family: .ip, port: port) or {
		panic(err)
	}
}

fn test_task_ledger_cycle_detection_fails_closed() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	assert store.db.q_int('SELECT MAX(version) FROM schema_migrations') or { panic(err) } == latest_schema_version

	_ = store.create_work_task(WorkTaskCreateInput{
		id:    'task-a'
		title: 'Task A'
	}) or { panic(err) }
	_ = store.create_work_task(WorkTaskCreateInput{
		id:         'task-b'
		title:      'Task B'
		depends_on: ['task-a']
	}) or { panic(err) }
	_ = store.create_work_task(WorkTaskCreateInput{
		id:         'task-c'
		title:      'Task C'
		depends_on: ['task-b']
	}) or { panic(err) }

	// Self-dependency must fail closed.
	if _ := store.add_work_task_edge('task-a', 'task-a') {
		assert false, 'self-dependency must fail closed'
	}
	// Adding A -> C creates cycle A -> C -> B -> A and must fail closed.
	store.add_work_task_edge('task-a', 'task-c') or {
		assert err.msg().contains('dependency cycle detected')
		graph := store.get_work_task_graph('', '') or { panic(err) }
		assert graph.edges.len == 2
		return
	}
	assert false, 'cycle A -> C -> B -> A must be rejected'
}

fn test_task_ledger_ready_gating_lease_reclamation_and_heartbeat() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }

	t0 := time.unix(1_700_000_000)
	_ = store.create_work_task(WorkTaskCreateInput{
		id:          't-root'
		goal_id:     'goal-1'
		team_id:     'team-1'
		title:       'Root task'
		owned_paths: ['src/a.v']
	}) or { panic(err) }
	_ = store.create_work_task(WorkTaskCreateInput{
		id:         't-child'
		goal_id:    'goal-1'
		team_id:    'team-1'
		title:      'Child task'
		depends_on: ['t-root']
	}) or { panic(err) }
	_ = store.create_work_task(WorkTaskCreateInput{
		id:         't-blocked-dep'
		goal_id:    'goal-1'
		team_id:    'team-1'
		title:      'Depends on blocked'
		depends_on: ['t-child']
	}) or { panic(err) }

	// Initially only t-root is ready.
	ready0 := store.list_ready_work_tasks_at('goal-1', 'team-1', t0) or { panic(err) }
	assert ready0.map(it.id) == ['t-root']

	// Claim t-root for 30s by worker-1.
	claimed := store.claim_work_task_at('t-root', 'sess-1', 'worker-1', 30, t0) or { panic(err) }
	assert claimed.status == 'claimed'
	assert claimed.owner_worker_id == 'worker-1'

	// Cannot be claimed by worker-2 while lease is active.
	if _ := store.claim_work_task_at('t-root', 'sess-1', 'worker-2', 30, t0.add(10 * time.second)) {
		assert false, 'active lease must reject claim by another worker'
	}
	// Ready is empty while t-root lease is active and t-child depends on t-root.
	assert (store.list_ready_work_tasks_at('goal-1', 'team-1', t0.add(10 * time.second)) or {
		panic(err)
	}).len == 0

	// Heartbeat extends lease by 60s from t0+20s (until t0+80s).
	hb := store.heartbeat_work_task_at('t-root', 'worker-1', 60, t0.add(20 * time.second)) or {
		panic(err)
	}
	assert hb.lease_expires_at == t0.add(80 * time.second).format_rfc3339()

	// At t0+50s, lease is still active thanks to heartbeat!
	assert (store.list_ready_work_tasks_at('goal-1', 'team-1', t0.add(50 * time.second)) or {
		panic(err)
	}).len == 0

	// At t0+81s, lease expired -> t-root is reclaimed as ready and worker-2 can claim it.
	ready_expired := store.list_ready_work_tasks_at('goal-1', 'team-1', t0.add(81 * time.second)) or {
		panic(err)
	}
	assert ready_expired.map(it.id) == ['t-root']
	reclaimed := store.claim_work_task_at('t-root', 'sess-2', 'worker-2', 60,
		t0.add(81 * time.second)) or { panic(err) }
	assert reclaimed.owner_worker_id == 'worker-2'

	// Complete t-root -> t-child becomes ready, t-blocked-dep remains gated.
	_ = store.complete_work_task_at('t-root', 'worker-2', t0.add(85 * time.second)) or { panic(err) }
	ready_after_done := store.list_ready_work_tasks_at('goal-1', 'team-1',
		t0.add(85 * time.second)) or { panic(err) }
	assert ready_after_done.map(it.id) == ['t-child']

	// Block t-child -> neither t-child nor t-blocked-dep is ready.
	blocked := store.block_work_task('t-child', 'waiting on schema') or { panic(err) }
	assert blocked.status == 'blocked'
	assert blocked.description.contains('waiting on schema')
	assert (store.list_ready_work_tasks_at('goal-1', 'team-1', t0.add(90 * time.second)) or {
		panic(err)
	}).len == 0
}

fn test_headless_tasks_cli_parsing_and_http_json_round_trip() {
	root := os.join_path(os.temp_dir(), 'veasel-tasks-http-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut state := api_auth_state()
	token := 't'.repeat(64)
	state.configure(token, '', true)
	defer { state.reset() }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	port := task_ledger_test_free_port()
	mut srv := &TaskLedgerHTTPServer{
		app: app
	}
	srv_thread := spawn run_task_ledger_http_server(mut srv, port)
	server := <-task_ledger_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		srv_thread.wait()
	}

	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer ${token}')
	hdr.set(.content_type, 'application/json')

	// Exercise CLI parser -> request builder -> real HTTP API round-trip.
	add1_opts := parse_headless_tasks_args(['add', '--id', 'cli-1', '--title', 'First CLI task',
		'--path', 'a.v', '--symbol', 'alpha', '--json']) or { panic(err) }
	add1_req := build_headless_tasks_request(add1_opts)
	r1 := http.fetch(
		url:    'http://127.0.0.1:${port}${add1_req.path}'
		method: add1_req.method
		header: hdr
		data:   add1_req.body
	) or { panic(err) }
	assert r1.status_code == 201
	t1 := json2.decode[WorkTask](r1.body) or { panic(err) }
	assert t1.id == 'cli-1'
	assert t1.owned_symbols == ['alpha']

	add2_opts := parse_headless_tasks_args(['add', '--id', 'cli-2', '--title', 'Second CLI task',
		'--depends-on', 'cli-1', '--json']) or { panic(err) }
	add2_req := build_headless_tasks_request(add2_opts)
	r2 := http.fetch(
		url:    'http://127.0.0.1:${port}${add2_req.path}'
		method: add2_req.method
		header: hdr
		data:   add2_req.body
	) or { panic(err) }
	assert r2.status_code == 201

	// Cycle via HTTP POST /v1/tasks/cli-1/edges -> 409 Conflict.
	dep_opts := parse_headless_tasks_args(['depend', 'cli-1', 'cli-2', '--json']) or { panic(err) }
	dep_req := build_headless_tasks_request(dep_opts)
	r_cyc := http.fetch(
		url:    'http://127.0.0.1:${port}${dep_req.path}'
		method: dep_req.method
		header: hdr
		data:   dep_req.body
	) or { panic(err) }
	assert r_cyc.status_code == 409
	assert r_cyc.body.contains('cycle')

	// Ready -> only cli-1.
	ready_opts := parse_headless_tasks_args(['ready', '--json']) or { panic(err) }
	ready_req := build_headless_tasks_request(ready_opts)
	r_ready := http.fetch(
		url:    'http://127.0.0.1:${port}${ready_req.path}'
		method: ready_req.method
		header: hdr
	) or { panic(err) }
	assert r_ready.status_code == 200
	ready_list := json2.decode[[]WorkTask](r_ready.body) or { panic(err) }
	assert ready_list.map(it.id) == ['cli-1']

	// Claim -> heartbeat -> done -> cli-2 ready -> graph.
	claim_opts := parse_headless_tasks_args(['claim', 'cli-1', '--worker', 'w-cli', '--lease-seconds',
		'120', '--json']) or { panic(err) }
	claim_req := build_headless_tasks_request(claim_opts)
	r_claim := http.fetch(
		url:    'http://127.0.0.1:${port}${claim_req.path}'
		method: claim_req.method
		header: hdr
		data:   claim_req.body
	) or { panic(err) }
	assert r_claim.status_code == 200
	assert (json2.decode[WorkTask](r_claim.body) or { panic(err) }).status == 'claimed'

	hb_opts := parse_headless_tasks_args(['heartbeat', 'cli-1', '--worker', 'w-cli', '--lease-seconds',
		'300', '--json']) or { panic(err) }
	hb_req := build_headless_tasks_request(hb_opts)
	r_hb := http.fetch(
		url:    'http://127.0.0.1:${port}${hb_req.path}'
		method: hb_req.method
		header: hdr
		data:   hb_req.body
	) or { panic(err) }
	assert r_hb.status_code == 200

	done_opts := parse_headless_tasks_args(['done', 'cli-1', '--worker', 'w-cli', '--json']) or {
		panic(err)
	}
	done_req := build_headless_tasks_request(done_opts)
	r_done := http.fetch(
		url:    'http://127.0.0.1:${port}${done_req.path}'
		method: done_req.method
		header: hdr
		data:   done_req.body
	) or { panic(err) }
	assert r_done.status_code == 200
	assert (json2.decode[WorkTask](r_done.body) or { panic(err) }).status == 'done'

	graph_opts := parse_headless_tasks_args(['graph', '--json']) or { panic(err) }
	graph_req := build_headless_tasks_request(graph_opts)
	r_graph := http.fetch(
		url:    'http://127.0.0.1:${port}${graph_req.path}'
		method: graph_req.method
		header: hdr
	) or { panic(err) }
	assert r_graph.status_code == 200
	graph := json2.decode[WorkTaskGraph](r_graph.body) or { panic(err) }
	assert graph.tasks.len == 2
	assert graph.edges.len == 1
	assert graph.ready_ids == ['cli-2']

	// Verify veasel tasks helper prefers VEASEL_WORKER_TOKEN over api-token on disk.
	prior_wt := os.getenv_opt(worker_token_env)
	os.setenv(worker_token_env, 'vwk_preferred_worker_token', true)
	defer {
		if v := prior_wt {
			os.setenv(worker_token_env, v, true)
		} else {
			os.unsetenv(worker_token_env)
		}
	}
	disk_dir := os.join_path(root, 'fake-data')
	os.mkdir_all(disk_dir) or { panic(err) }
	os.write_file(os.join_path(disk_dir, api_token_file_name), 'z'.repeat(64)) or { panic(err) }
	os.chmod(os.join_path(disk_dir, api_token_file_name), 0o600) or {}
	assert (discover_headless_tasks_auth_header(disk_dir) or { '' }) == 'Bearer vwk_preferred_worker_token'
}
