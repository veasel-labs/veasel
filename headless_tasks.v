module main

import json2
import net.http
import net.urllib
import os
import strconv

const headless_tasks_help = 'Usage: veasel tasks <add|ready|list|claim|heartbeat|block|done|graph|depend> [options]

Manage the persistent graph work ledger through the authenticated local API.

Commands:
  add --title <title> [--id <id>] [--description <d>] [--goal <g>] [--team <t>] [--depends-on <id>] [--path <p>] [--symbol <s>] [--json]
  ready [--goal <g>] [--team <t>] [--json]
  list [--status <s>] [--goal <g>] [--team <t>] [--json]
  claim <id> [--worker <w>] [--session <s>] [--lease-seconds <n>] [--json]
  heartbeat <id> [--worker <w>] [--lease-seconds <n>] [--json]
  block <id> [--reason <text>] [--json]
  done <id> [--worker <w>] [--json]
  graph [--goal <g>] [--team <t>] [--json]
  depend <id> <depends-on-id> [--json]

Options:
  --json                 Emit machine-readable JSON
  -h, --help             Show this help'

enum HeadlessTasksAction {
	add
	ready
	list
	claim
	heartbeat
	block
	done
	graph
	depend
}

struct HeadlessTasksOptions {
mut:
	action        HeadlessTasksAction
	id            string
	depends_on_id string
	title         string
	description   string
	goal_id       string
	team_id       string
	status        string
	worker_id     string
	session_id    string
	reason        string
	lease_seconds int
	depends_on    []string
	owned_paths   []string
	owned_symbols []string
	json          bool
}

struct HeadlessTasksRequest {
	method http.Method
	path   string
	body   string
}

fn parse_headless_tasks_args(args []string) !HeadlessTasksOptions {
	if args.len == 0 {
		return error('help')
	}
	mut opts := HeadlessTasksOptions{}
	mut index := 0
	action := args[index]
	index++
	match action {
		'add' { opts.action = .add }
		'ready' { opts.action = .ready }
		'list' { opts.action = .list }
		'claim' { opts.action = .claim }
		'heartbeat' { opts.action = .heartbeat }
		'block' { opts.action = .block }
		'done' { opts.action = .done }
		'graph' { opts.action = .graph }
		'depend' { opts.action = .depend }
		'--help', '-h', 'help' { return error('help') }
		else { return error('unknown tasks command: ${action}') }
	}
	mut positional := []string{}
	for index < args.len {
		arg := args[index]
		match arg {
			'--json' {
				opts.json = true
			}
			'--id' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--id expects a task identifier')
				}
				opts.id = args[index].trim_space()
			}
			'--title' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--title expects task title text')
				}
				opts.title = args[index]
			}
			'--description', '--desc' {
				index++
				if index >= args.len {
					return error('--description expects text')
				}
				opts.description = args[index]
			}
			'--goal' {
				index++
				if index >= args.len {
					return error('--goal expects a goal id')
				}
				opts.goal_id = args[index].trim_space()
			}
			'--team' {
				index++
				if index >= args.len {
					return error('--team expects a team id')
				}
				opts.team_id = args[index].trim_space()
			}
			'--status' {
				index++
				if index >= args.len {
					return error('--status expects a task status')
				}
				opts.status = args[index].trim_space()
			}
			'--depends-on' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--depends-on expects one or more comma-separated task ids')
				}
				for part in args[index].split(',') {
					dep := part.trim_space()
					if dep.len > 0 && dep !in opts.depends_on {
						opts.depends_on << dep
					}
				}
			}
			'--path' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--path expects a relative path')
				}
				opts.owned_paths << args[index].trim_space()
			}
			'--symbol' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--symbol expects a symbol name')
				}
				opts.owned_symbols << args[index].trim_space()
			}
			'--worker' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--worker expects a worker id')
				}
				opts.worker_id = args[index].trim_space()
			}
			'--session' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--session expects a session id')
				}
				opts.session_id = args[index].trim_space()
			}
			'--lease-seconds' {
				index++
				if index >= args.len {
					return error('--lease-seconds expects an integer')
				}
				opts.lease_seconds = strconv.atoi(args[index]) or {
					return error('--lease-seconds must be an integer')
				}
			}
			'--reason' {
				index++
				if index >= args.len {
					return error('--reason expects text')
				}
				opts.reason = args[index]
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				if arg.starts_with('-') {
					return error('unknown tasks option: ${arg}')
				}
				positional << arg
			}
		}
		index++
	}
	match opts.action {
		.add {
			if opts.title.trim_space().len == 0 && positional.len > 0 {
				opts.title = positional.join(' ')
			}
			if opts.title.trim_space().len == 0 {
				return error('tasks add requires --title <title>')
			}
		}
		.ready, .list, .graph {}
		.claim, .heartbeat, .block, .done {
			if opts.id.len == 0 && positional.len > 0 {
				opts.id = positional[0].trim_space()
			}
			if !valid_work_task_id(opts.id) {
				return error('expected valid task <id>')
			}
			if opts.action == .claim && opts.worker_id.len == 0 {
				opts.worker_id = 'cli-${os.getpid()}'
			}
		}
		.depend {
			if positional.len != 2 {
				return error('tasks depend expects <id> <depends-on-id>')
			}
			opts.id = positional[0].trim_space()
			opts.depends_on_id = positional[1].trim_space()
			if !valid_work_task_id(opts.id) || !valid_work_task_id(opts.depends_on_id) {
				return error('invalid task id')
			}
		}
	}
	return opts
}

fn build_headless_tasks_query(pairs map[string]string) string {
	mut parts := []string{}
	mut keys := pairs.keys()
	keys.sort()
	for k in keys {
		v := pairs[k] or { '' }
		if v.len > 0 {
			parts << '${k}=${urllib.query_escape(v)}'
		}
	}
	return if parts.len > 0 { '?' + parts.join('&') } else { '' }
}

fn build_headless_tasks_request(opts HeadlessTasksOptions) HeadlessTasksRequest {
	match opts.action {
		.add {
			return HeadlessTasksRequest{
				method: .post
				path:   '/v1/tasks'
				body:   json2.encode(WorkTaskCreateInput{
					id:            opts.id
					goal_id:       opts.goal_id
					team_id:       opts.team_id
					title:         opts.title
					description:   opts.description
					owned_paths:   opts.owned_paths
					owned_symbols: opts.owned_symbols
					depends_on:    opts.depends_on
				})
			}
		}
		.ready {
			q := build_headless_tasks_query({
				'goal_id': opts.goal_id
				'team_id': opts.team_id
			})
			return HeadlessTasksRequest{
				method: .get
				path:   '/v1/tasks/ready${q}'
			}
		}
		.list {
			q := build_headless_tasks_query({
				'status':  opts.status
				'goal_id': opts.goal_id
				'team_id': opts.team_id
			})
			return HeadlessTasksRequest{
				method: .get
				path:   '/v1/tasks${q}'
			}
		}
		.graph {
			q := build_headless_tasks_query({
				'goal_id': opts.goal_id
				'team_id': opts.team_id
			})
			return HeadlessTasksRequest{
				method: .get
				path:   '/v1/tasks/graph${q}'
			}
		}
		.claim {
			return HeadlessTasksRequest{
				method: .post
				path:   '/v1/tasks/${opts.id}/claim'
				body:   json2.encode(WorkTaskClaimInput{
					session_id:    opts.session_id
					worker_id:     opts.worker_id
					lease_seconds: opts.lease_seconds
				})
			}
		}
		.heartbeat {
			return HeadlessTasksRequest{
				method: .post
				path:   '/v1/tasks/${opts.id}/heartbeat'
				body:   json2.encode(WorkTaskHeartbeatInput{
					worker_id:     opts.worker_id
					lease_seconds: opts.lease_seconds
				})
			}
		}
		.block {
			return HeadlessTasksRequest{
				method: .post
				path:   '/v1/tasks/${opts.id}/block'
				body:   json2.encode(WorkTaskBlockInput{
					reason: opts.reason
				})
			}
		}
		.done {
			return HeadlessTasksRequest{
				method: .post
				path:   '/v1/tasks/${opts.id}/done'
				body:   json2.encode(WorkTaskDoneInput{
					worker_id: opts.worker_id
				})
			}
		}
		.depend {
			return HeadlessTasksRequest{
				method: .post
				path:   '/v1/tasks/${opts.id}/edges'
				body:   json2.encode(WorkTaskEdgeInput{
					depends_on_task_id: opts.depends_on_id
				})
			}
		}
	}
}

fn format_headless_tasks_output(opts HeadlessTasksOptions, raw_body string) string {
	if opts.json {
		return raw_body
	}
	match opts.action {
		.ready, .list {
			tasks := json2.decode[[]WorkTask](raw_body) or { return raw_body }
			if tasks.len == 0 {
				return '(no tasks)'
			}
			mut lines := []string{cap: tasks.len}
			for t in tasks {
				owner := if t.owner_worker_id.len > 0 { ' [${t.owner_worker_id}]' } else { '' }
				deps := if t.depends_on.len > 0 {
					' deps=${t.depends_on.join(',')}'
				} else {
					''
				}
				lines << '${t.id}  ${t.status}${owner}  ${t.title}${deps}'
			}
			return lines.join('\n')
		}
		.graph {
			g := json2.decode[WorkTaskGraph](raw_body) or { return raw_body }
			mut lines := ['Tasks: ${g.tasks.len}, Edges: ${g.edges.len}, Ready: ${g.ready_ids.len}']
			for t in g.tasks {
				deps := if t.depends_on.len > 0 {
					' <- [${t.depends_on.join(', ')}]'
				} else {
					''
				}
				lines << '- ${t.id} (${t.status}) ${t.title}${deps}'
			}
			return lines.join('\n')
		}
		else {
			t := json2.decode[WorkTask](raw_body) or { return raw_body }
			return '${t.id} (${t.status}): ${t.title}'
		}
	}
}

fn discover_headless_tasks_auth_header(data_dir string) ?string {
	if worker_tok := os.getenv_opt(worker_token_env) {
		trimmed := worker_tok.trim_space()
		if trimmed.len > 0 {
			return 'Bearer ${trimmed}'
		}
	}
	return api_auth_header(data_dir)
}

fn headless_tasks_json_request(port int, method http.Method, path string, data string) !http.Response {
	if worker_tok := os.getenv_opt(worker_token_env) {
		trimmed := worker_tok.trim_space()
		if trimmed.len > 0 {
			mut header := http.new_header()
			header.set(.content_type, 'application/json')
			header.set(.accept, 'application/json')
			header.set(.authorization, 'Bearer ${trimmed}')
			return headless_fetch(port, path, method, data, header)
		}
	}
	return headless_json_request(port, method, path, data, false, '')
}

fn execute_headless_tasks_command(port int, args []string) {
	opts := parse_headless_tasks_args(args) or {
		if err.msg() == 'help' {
			println(headless_tasks_help)
			return
		}
		eprintln('veasel tasks: ${err}')
		exit(2)
	}
	ensure_backend(port, '') or {
		eprintln('veasel tasks: ${err}')
		exit(1)
	}
	req := build_headless_tasks_request(opts)
	response := headless_tasks_json_request(port, req.method, req.path, req.body) or {
		eprintln('veasel tasks: ${err}')
		exit(1)
	}
	if response.status_code !in [200, 201] {
		api_error := json2.decode[APIError](response.body) or {
			APIError{ error: 'HTTP ${response.status_code}' }
		}
		eprintln('veasel tasks: ${api_error.error}')
		exit(1)
	}
	println(format_headless_tasks_output(opts, response.body))
}
