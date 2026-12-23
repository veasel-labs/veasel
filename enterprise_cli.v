module main

import context as vcontext
import json2
import net.http
import os
import time
import uuid

const enterprise_org_help = 'Usage: veasel org <create|list|invite|accept-invite|members> [options]

Manage self-hosted organizations, members, and invites.

Subcommands:
  create --name <name> [--slug <slug>] [--sso-mode token|proxy_header|oidc] [--json]
  list [--json]
  invite --org <id-or-slug> [--email <email>] [--role owner|admin|member|viewer|guest] [--teams <csv>] [--json]
  accept-invite --code <vs_inv_...> [--user-id <id>] [--name <display>] [--json]
  members --org <id-or-slug> [--json]

Global options:
  --server <url>   Target server base URL (or VEASEL_SERVER_URL)
  --token <token>  Bearer token (or VEASEL_TOKEN / VEASEL_ORG_TOKEN / VEASEL_API_TOKEN)
  --json           Emit raw JSON output'

const enterprise_fleet_help = 'Usage: veasel fleet <list|create|share|launch|export|import> [options]

Manage shared agent fleets and squads.

Subcommands:
  list [--org <id-or-slug>] [--json]
  create --org <id-or-slug> --name <name> [--slug <slug>] [--member <name:role>] [--policy ask|auto-edit|sandbox-auto] [--visibility private|team|org] [--json]
  share <fleet-id> --visibility <private|team|org> [--teams <csv>] [--json]
  launch <fleet-id> --prompt <text> [--project <id>] [--node <id>] [--labels <csv>] [--policy ask|auto-edit|sandbox-auto] [--json]
  export <fleet-id> [--out <file>]
  import --org <id-or-slug> --file <veasel.fleet.json> [--visibility private|team|org] [--json]

Global options:
  --server <url>   Target server base URL (or VEASEL_SERVER_URL)
  --token <token>  Bearer token (or VEASEL_TOKEN / VEASEL_ORG_TOKEN / VEASEL_API_TOKEN)
  --json           Emit raw JSON output'

const enterprise_project_help = 'Usage: veasel project share <project-id> [options]

Configure project sharing visibility and team/user ACLs.

Options:
  --visibility <private|team|org|public>  Project visibility (default: private)
  --org <id-or-slug>                      Organization ID or slug
  --teams <csv>                           Comma-separated team IDs
  --users <csv>                           Comma-separated user IDs
  --fleet <fleet-id>                      Default shared fleet ID
  --role <owner|admin|member|viewer>      Maximum role granted via share
  --server <url>                          Target server base URL (or VEASEL_SERVER_URL)
  --token <token>                         Bearer token
  --json                                  Emit raw JSON output'

const enterprise_node_help = 'Usage: veasel node <register|run|list|drain|autostart> [options]

Manage and execute remote runner nodes.

Subcommands:
  register --org <id-or-slug> --name <name> [--labels <csv>] [--max-runs <n>] [--json]
  list [--org <id-or-slug>] [--leases] [--json]
  drain <node-id> [--json]
  run --server <url> --token <vs_node_...> --workspace-root <dir> [--project-map <id=path>] [--labels <csv>] [--node-id <id>] [--once] [--poll-ms <ms>]
  autostart <enable|disable|status> [--server <url>] [--token <vs_node_...>] [--workspace-root <dir>] [--labels <csv>] [--json]

Global options:
  --server <url>   Target server base URL (or VEASEL_SERVER_URL)
  --token <token>  Bearer token (or VEASEL_TOKEN / VEASEL_API_TOKEN)
  --json           Emit raw JSON output'

fn enterprise_cli_request(port int, server_url string, token_override string, method http.Method,
	path string, data string) !http.Response {
	base := if server_url.trim_space().len > 0 {
		normalize_headless_server_url(server_url)!
	} else {
		headless_base_url(port)
	}
	mut header := http.new_header()
	header.set(.content_type, 'application/json')
	header.set(.accept, 'application/json')
	if token_override.trim_space().len > 0 {
		header.set(.authorization, 'Bearer ${token_override.trim_space()}')
	} else if auth_hdr := headless_auth_header(default_data_dir()) {
		header.set(.authorization, auth_hdr)
	}
	return http.fetch(
		url:           '${base}${path}'
		method:        method
		data:          data
		header:        header
		read_timeout:  15 * time.second
		write_timeout: 15 * time.second
		max_retries:   1
	)
}

fn ensure_enterprise_cli_backend(port int, server_url string) {
	if server_url.trim_space().len == 0 && (os.getenv_opt('VEASEL_SERVER_URL') or { '' }).trim_space().len == 0 {
		ensure_backend(port, '') or {
			eprintln('veasel: ${err.msg()}')
			exit(1)
		}
	}
}

fn print_enterprise_cli_response(resp http.Response, as_json bool) {
	if resp.status_code < 200 || resp.status_code >= 300 {
		eprintln('veasel: HTTP ${resp.status_code}: ${resp.body}')
		exit(1)
	}
	if as_json || resp.body.trim_space().starts_with('{') {
		println(resp.body)
	} else {
		println(resp.body)
	}
}

fn execute_enterprise_org_command(port int, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(enterprise_org_help)
		return
	}
	sub := args[0]
	mut server_url := ''
	mut token := ''
	mut as_json := false
	mut name := ''
	mut slug := ''
	mut sso_mode := ''
	mut org_ref := ''
	mut email := ''
	mut role := ''
	mut teams_csv := ''
	mut code := ''
	mut user_id := ''
	mut i := 1
	for i < args.len {
		arg := args[i]
		match arg {
			'--server' {
				i++
				server_url = args[i] or { '' }
			}
			'--token' {
				i++
				token = args[i] or { '' }
			}
			'--json' {
				as_json = true
			}
			'--name' {
				i++
				name = args[i] or { '' }
			}
			'--slug' {
				i++
				slug = args[i] or { '' }
			}
			'--sso-mode' {
				i++
				sso_mode = args[i] or { '' }
			}
			'--org' {
				i++
				org_ref = args[i] or { '' }
			}
			'--email' {
				i++
				email = args[i] or { '' }
			}
			'--role' {
				i++
				role = args[i] or { '' }
			}
			'--teams' {
				i++
				teams_csv = args[i] or { '' }
			}
			'--code' {
				i++
				code = args[i] or { '' }
			}
			'--user-id' {
				i++
				user_id = args[i] or { '' }
			}
			'--help', '-h' {
				println(enterprise_org_help)
				return
			}
			else {
				eprintln('unknown org option: ${arg}')
				exit(2)
			}
		}
		i++
	}
	ensure_enterprise_cli_backend(port, server_url)
	match sub {
		'create' {
			if name.trim_space().len == 0 {
				eprintln('veasel org create requires --name')
				exit(2)
			}
			mut payload := {
				'name': json2.Any(name)
			}
			if slug.len > 0 {
				payload['slug'] = json2.Any(slug)
			}
			if sso_mode.len > 0 {
				payload['sso_mode'] = json2.Any(sso_mode)
			}
			resp := enterprise_cli_request(port, server_url, token, .post, '/v1/orgs',
				json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'list' {
			resp := enterprise_cli_request(port, server_url, token, .get, '/v1/orgs', '') or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'invite' {
			if org_ref.trim_space().len == 0 {
				eprintln('veasel org invite requires --org')
				exit(2)
			}
			teams := parse_csv_flag_values(teams_csv)
			payload := {
				'email':    json2.Any(email)
				'role':     json2.Any(if role.len > 0 { role } else { 'member' })
				'team_ids': json2.Any(teams.map(json2.Any(it)))
			}
			resp := enterprise_cli_request(port, server_url, token, .post, '/v1/orgs/${org_ref}/invites',
				json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'accept-invite' {
			if code.trim_space().len == 0 {
				eprintln('veasel org accept-invite requires --code')
				exit(2)
			}
			mut payload := map[string]json2.Any{}
			if user_id.len > 0 {
				payload['user_id'] = json2.Any(user_id)
			}
			if name.len > 0 {
				payload['display_name'] = json2.Any(name)
			}
			resp := enterprise_cli_request(port, server_url, token, .post, '/v1/orgs/invites/${code}/accept',
				json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'members' {
			if org_ref.trim_space().len == 0 {
				eprintln('veasel org members requires --org')
				exit(2)
			}
			resp := enterprise_cli_request(port, server_url, token, .get, '/v1/orgs/${org_ref}/members',
				'') or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		else {
			eprintln('unknown org subcommand: ${sub}')
			println(enterprise_org_help)
			exit(2)
		}
	}
}

fn execute_enterprise_fleet_command(port int, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(enterprise_fleet_help)
		return
	}
	sub := args[0]
	mut server_url := ''
	mut token := ''
	mut as_json := false
	mut org_ref := ''
	mut name := ''
	mut slug := ''
	mut policy := ''
	mut visibility := ''
	mut teams_csv := ''
	mut prompt := ''
	mut project_id := ''
	mut node_id := ''
	mut labels_csv := ''
	mut out_file := ''
	mut in_file := ''
	mut member_specs := []string{}
	mut positional := []string{}
	mut i := 1
	for i < args.len {
		arg := args[i]
		match arg {
			'--server' {
				i++
				server_url = args[i] or { '' }
			}
			'--token' {
				i++
				token = args[i] or { '' }
			}
			'--json' {
				as_json = true
			}
			'--org' {
				i++
				org_ref = args[i] or { '' }
			}
			'--name' {
				i++
				name = args[i] or { '' }
			}
			'--slug' {
				i++
				slug = args[i] or { '' }
			}
			'--policy' {
				i++
				policy = args[i] or { '' }
			}
			'--visibility' {
				i++
				visibility = args[i] or { '' }
			}
			'--teams' {
				i++
				teams_csv = args[i] or { '' }
			}
			'--prompt' {
				i++
				prompt = args[i] or { '' }
			}
			'--project' {
				i++
				project_id = args[i] or { '' }
			}
			'--node' {
				i++
				node_id = args[i] or { '' }
			}
			'--labels' {
				i++
				labels_csv = args[i] or { '' }
			}
			'--out' {
				i++
				out_file = args[i] or { '' }
			}
			'--file' {
				i++
				in_file = args[i] or { '' }
			}
			'--member' {
				i++
				if v := args[i] {
					member_specs << v
				}
			}
			'--help', '-h' {
				println(enterprise_fleet_help)
				return
			}
			else {
				if arg.starts_with('-') {
					eprintln('unknown fleet option: ${arg}')
					exit(2)
				}
				positional << arg
			}
		}
		i++
	}
	ensure_enterprise_cli_backend(port, server_url)
	match sub {
		'list' {
			path := if org_ref.len > 0 { '/v1/fleets?org_id=${org_ref}' } else { '/v1/fleets' }
			resp := enterprise_cli_request(port, server_url, token, .get, path, '') or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'create' {
			if name.trim_space().len == 0 {
				eprintln('veasel fleet create requires --name')
				exit(2)
			}
			mut members := []SharedFleetMember{}
			for spec in member_specs {
				m_name := spec.all_before(':').trim_space()
				m_role := if spec.contains(':') {
					spec.all_after(':').trim_space()
				} else {
					'implementer'
				}
				if m_name.len > 0 {
					members << SharedFleetMember{
						name: m_name
						role: m_role
					}
				}
			}
			if members.len == 0 {
				members << SharedFleetMember{
					name: 'lead'
					role: 'coordinator'
				}
			}
			mut payload := map[string]json2.Any{}
			if org_ref.len > 0 {
				payload['org_id'] = json2.Any(org_ref)
			}
			payload['name'] = json2.Any(name)
			if slug.len > 0 {
				payload['slug'] = json2.Any(slug)
			}
			if policy.len > 0 {
				payload['execution_policy'] = json2.Any(policy)
			}
			if visibility.len > 0 {
				payload['visibility'] = json2.Any(visibility)
			}
			payload['members'] = json2.decode[json2.Any](json2.encode(members)) or { json2.null }
			resp := enterprise_cli_request(port, server_url, token, .post, '/v1/fleets',
				json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'share' {
			if positional.len == 0 {
				eprintln('veasel fleet share requires <fleet-id>')
				exit(2)
			}
			teams := parse_csv_flag_values(teams_csv)
			mut payload := map[string]json2.Any{}
			if visibility.len > 0 {
				payload['visibility'] = json2.Any(visibility)
			}
			payload['shared_team_ids'] = json2.Any(teams.map(json2.Any(it)))
			resp := enterprise_cli_request(port, server_url, token, .post,
				'/v1/fleets/${positional[0]}/share', json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'launch' {
			if positional.len == 0 || prompt.trim_space().len == 0 {
				eprintln('veasel fleet launch requires <fleet-id> and --prompt')
				exit(2)
			}
			labels := parse_csv_flag_values(labels_csv)
			mut payload := {
				'prompt': json2.Any(prompt)
			}
			if project_id.len > 0 {
				payload['project_id'] = json2.Any(project_id)
			}
			if node_id.len > 0 {
				payload['node_id'] = json2.Any(node_id)
			}
			if labels.len > 0 {
				payload['node_labels'] = json2.Any(labels.map(json2.Any(it)))
			}
			if policy.len > 0 {
				payload['execution_policy'] = json2.Any(policy)
			}
			resp := enterprise_cli_request(port, server_url, token, .post,
				'/v1/fleets/${positional[0]}/launch', json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'export' {
			if positional.len == 0 {
				eprintln('veasel fleet export requires <fleet-id>')
				exit(2)
			}
			resp := enterprise_cli_request(port, server_url, token, .get,
				'/v1/fleets/${positional[0]}/export', '') or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			if resp.status_code < 200 || resp.status_code >= 300 {
				eprintln('veasel: HTTP ${resp.status_code}: ${resp.body}')
				exit(1)
			}
			if out_file.trim_space().len > 0 {
				os.write_file(out_file.trim_space(), resp.body + '\n') or {
					eprintln('veasel: unable to write ${out_file}: ${err.msg()}')
					exit(1)
				}
				println(out_file.trim_space())
			} else {
				println(resp.body)
			}
		}
		'import' {
			if in_file.trim_space().len == 0 {
				eprintln('veasel fleet import requires --file <veasel.fleet.json>')
				exit(2)
			}
			raw := os.read_file(in_file.trim_space()) or {
				eprintln('veasel: unable to read ${in_file}: ${err.msg()}')
				exit(1)
			}
			bundle := json2.decode[json2.Any](raw) or {
				eprintln('veasel: invalid JSON in ${in_file}')
				exit(2)
			}
			mut payload := map[string]json2.Any{}
			if org_ref.len > 0 {
				payload['org_id'] = json2.Any(org_ref)
			}
			if visibility.len > 0 {
				payload['visibility'] = json2.Any(visibility)
			}
			payload['bundle'] = bundle
			resp := enterprise_cli_request(port, server_url, token, .post, '/v1/fleets/import',
				json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		else {
			eprintln('unknown fleet subcommand: ${sub}')
			println(enterprise_fleet_help)
			exit(2)
		}
	}
}

fn execute_enterprise_project_command(port int, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(enterprise_project_help)
		return
	}
	if args[0] != 'share' {
		eprintln('unknown project subcommand: ${args[0]}')
		println(enterprise_project_help)
		exit(2)
	}
	mut server_url := ''
	mut token := ''
	mut as_json := false
	mut org_ref := ''
	mut visibility := ''
	mut teams_csv := ''
	mut users_csv := ''
	mut fleet_id := ''
	mut share_role := ''
	mut positional := []string{}
	mut i := 1
	for i < args.len {
		arg := args[i]
		match arg {
			'--server' {
				i++
				server_url = args[i] or { '' }
			}
			'--token' {
				i++
				token = args[i] or { '' }
			}
			'--json' {
				as_json = true
			}
			'--org' {
				i++
				org_ref = args[i] or { '' }
			}
			'--visibility' {
				i++
				visibility = args[i] or { '' }
			}
			'--teams' {
				i++
				teams_csv = args[i] or { '' }
			}
			'--users' {
				i++
				users_csv = args[i] or { '' }
			}
			'--fleet' {
				i++
				fleet_id = args[i] or { '' }
			}
			'--role' {
				i++
				share_role = args[i] or { '' }
			}
			'--help', '-h' {
				println(enterprise_project_help)
				return
			}
			else {
				if arg.starts_with('-') {
					eprintln('unknown project share option: ${arg}')
					exit(2)
				}
				positional << arg
			}
		}
		i++
	}
	if positional.len == 0 {
		eprintln('veasel project share requires <project-id>')
		exit(2)
	}
	ensure_enterprise_cli_backend(port, server_url)
	teams := parse_csv_flag_values(teams_csv)
	users := parse_csv_flag_values(users_csv)
	mut payload := map[string]json2.Any{}
	if org_ref.len > 0 {
		payload['org_id'] = json2.Any(org_ref)
	}
	if visibility.len > 0 {
		payload['visibility'] = json2.Any(visibility)
	}
	if teams_csv.len > 0 {
		payload['shared_team_ids'] = json2.Any(teams.map(json2.Any(it)))
	}
	if users_csv.len > 0 {
		payload['shared_user_ids'] = json2.Any(users.map(json2.Any(it)))
	}
	if fleet_id.len > 0 {
		payload['default_fleet_id'] = json2.Any(fleet_id)
	}
	if share_role.len > 0 {
		payload['share_role'] = json2.Any(share_role)
	}
	resp := enterprise_cli_request(port, server_url, token, .put,
		'/v1/projects/${positional[0]}/sharing', json2.encode(payload)) or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	print_enterprise_cli_response(resp, as_json)
}

fn canonicalize_node_workspace_root(raw_root string) !string {
	trimmed := raw_root.trim_space()
	if trimmed.len == 0 || trimmed.contains('\0') {
		return error('--workspace-root is required')
	}
	if !os.exists(trimmed) {
		os.mkdir_all(trimmed, mode: 0o700)!
	}
	if os.is_link(trimmed) || !os.is_dir(trimmed) {
		return error('--workspace-root must be an existing non-symlink directory: ${trimmed}')
	}
	return os.real_path(trimmed)
}

fn resolve_confined_node_lease_dir(workspace_root string, lease NodeDispatchLease,
	project_map map[string]string) !string {
	if lease.project_id.len > 0 {
		if mapped := project_map[lease.project_id] {
			if os.is_link(mapped) || !os.is_dir(mapped) {
				return error('mapped project directory is invalid or symlinked: ${mapped}')
			}
			if !path_is_within(workspace_root, mapped) {
				return error('mapped project path ${mapped} escapes --workspace-root ${workspace_root}')
			}
			return os.real_path(mapped)
		}
	}
	mut project_slug := lease.project_id.trim_space()
	if project_slug.len == 0 && lease.payload_json.len > 0 {
		if parsed := json2.decode[NodeDispatchPayload](lease.payload_json) {
			project_slug = parsed.project_slug.trim_space()
		}
	}
	if project_slug.len > 0 {
		safe_slug := person_slugify(project_slug)
		if safe_slug.len > 0 {
			candidate := os.join_path(workspace_root, safe_slug)
			if os.is_dir(candidate) && !os.is_link(candidate)
				&& path_is_within(workspace_root, candidate) {
				return os.real_path(candidate)
			}
		}
	}
	safe_id := person_slugify(lease.id)
	if safe_id.len == 0 {
		return error('invalid lease id')
	}
	lease_dir := os.join_path(workspace_root, 'leases', safe_id)
	os.mkdir_all(lease_dir, mode: 0o700)!
	if os.is_link(lease_dir) || !path_is_within(workspace_root, lease_dir) {
		return error('lease directory escapes --workspace-root')
	}
	return os.real_path(lease_dir)
}

fn resolve_node_lease_model_config(app &App, payload NodeDispatchPayload) ?ModelConfig {
	for member in payload.fleet_spec.members {
		if member.provider.trim_space().len > 0 {
			if cfg := app.resolve_explicit_target(member.provider, member.model) {
				return cfg
			}
		}
	}
	env_provider := os.getenv('VEASEL_MODEL_PROVIDER').trim_space()
	allow_cli := os.getenv('VEASEL_NODE_ALLOW_CLI_AUTODETECT').trim_space() == '1'
	mut state := app.model_settings
	state.mu.lock()
	has_profiles := state.settings.profiles.len > 0
	state.mu.unlock()
	if env_provider.len == 0 && !has_profiles && !allow_cli {
		return none
	}
	return app.model_config() or { return none }
}

fn build_confined_node_fleet_system_prompt(payload NodeDispatchPayload) string {
	mut lines := []string{}
	lines << 'You are executing a remote runner dispatch inside a confined workspace.'
	lines << 'Fleet: ${payload.fleet_spec.name} (${payload.fleet_spec.slug}), handoff_mode=${payload.fleet_spec.handoff_mode}, execution_policy=${payload.execution_policy}.'
	if payload.fleet_spec.workflow_template.trim_space().len > 0 {
		lines << 'Workflow template: ${payload.fleet_spec.workflow_template.trim_space()}'
	}
	for m in payload.fleet_spec.members {
		mut desc := '- ${m.name} (${m.role})'
		if m.specialty.trim_space().len > 0 {
			desc += ': ${m.specialty.trim_space()}'
		}
		if m.system_prompt.trim_space().len > 0 {
			desc += ' | Instructions: ${m.system_prompt.trim_space()}'
		}
		lines << desc
	}
	return lines.join('\n')
}

fn execute_confined_node_lease(server_url string, node_token string, node_id string,
	workspace_root string, project_map map[string]string, lease NodeDispatchLease) !NodeDispatchLease {
	payload := json2.decode[NodeDispatchPayload](lease.payload_json) or {
		return error('invalid portable dispatch payload_json')
	}
	if payload.fleet_spec.members.len == 0 {
		return error('portable fleet_spec has no members')
	}
	prompt := payload.prompt.trim_space()
	if prompt.len == 0 {
		return error('portable dispatch payload_json has an empty prompt')
	}
	lease_dir := resolve_confined_node_lease_dir(workspace_root, lease, project_map)!
	manifest_path := os.join_path(lease_dir, 'veasel.fleet.json')
	if !path_is_within(workspace_root, manifest_path) {
		return error('manifest path escaped workspace root')
	}
	write_private_file_atomic(manifest_path, json2.encode(payload.fleet_spec) + '\n')!
	_ = enterprise_cli_request(0, server_url, node_token, .post,
		'/v1/nodes/${node_id}/leases/${lease.id}/progress', json2.encode({
			'status': json2.Any('running')
			'result': {
				'phase':     json2.Any('executing')
				'workspace': json2.Any(lease_dir)
			}
		}))!
	member_names := payload.fleet_spec.members.map(it.name)
	mut runner_store := open_store(':memory:')!
	defer {
		runner_store.close() or {}
	}
	runner_plugins := os.join_path(lease_dir, '.veasel-plugins')
	mut runner_app := new_app(runner_store, runner_plugins)
	defer {
		runner_app.close()
	}
	mut result_obj := map[string]json2.Any{}
	result_obj['ok'] = json2.Any(true)
	result_obj['fleet_slug'] = json2.Any(payload.fleet_spec.slug)
	result_obj['handoff_mode'] = json2.Any(payload.fleet_spec.handoff_mode)
	result_obj['execution_policy'] = json2.Any(payload.execution_policy)
	result_obj['members'] = json2.Any(member_names.map(json2.Any(it)))
	result_obj['workspace'] = json2.Any(lease_dir)
	if raw_model_cfg := resolve_node_lease_model_config(runner_app, payload) {
		mut model_cfg := raw_model_cfg
		sess := runner_store.create_session(SessionInput{
			title:     'Runner: ${payload.fleet_spec.name}'
			directory: lease_dir
		})!
		eff_policy := if payload.execution_policy in ['ask', 'auto-edit', 'sandbox-auto'] {
			payload.execution_policy
		} else {
			'ask'
		}
		if spec := provider_cli_by_id(model_cfg.provider) {
			model_cfg.permission_mode = teamwork_direct_cli_permission_mode(spec, eff_policy, '')
		}
		policy := execution_policy_turn_from_input(eff_policy, eff_policy == 'sandbox-auto',
			true)
		mut messages := [
			ChatMessage{
				role:    'system'
				content: build_confined_node_fleet_system_prompt(payload)
			},
			ChatMessage{
				role:    'user'
				content: prompt
			},
		]
		inject_universal_project_context_into_messages(mut messages,
			runner_app.resolve_session_project_context(lease_dir))
		op_id := uuid.new_v4().str()
		mut bg := vcontext.background()
		mut turn_ctx, cancel := vcontext.with_timeout(mut bg, 20 * time.minute)
		defer {
			cancel()
		}
		mut skill_ctx := SessionSkillContext{}
		mut trace_steps := []ATIFStep{}
		on_delta := fn (_ string) ! {}
		turn_res := runner_app.run_workspace_agent_turn_with_model_override(mut turn_ctx, mut messages,
			lease_dir, sess.id, op_id, time.now().add(20 * time.minute), mut skill_ctx,
			on_delta, mut trace_steps, false, policy, .regular, model_cfg)!
		result_obj['execution_mode'] = json2.Any('agent-turn')
		result_obj['provider'] = json2.Any(turn_res.output.provider)
		result_obj['model'] = json2.Any(turn_res.output.model)
		result_obj['response'] = json2.Any(turn_res.output.content)
		result_obj['summary'] = json2.Any(truncate_utf8_bytes(turn_res.output.content.trim_space(),
			4096))
		result_obj['input_tokens'] = json2.Any(turn_res.usage.input_tokens)
		result_obj['output_tokens'] = json2.Any(turn_res.usage.output_tokens)
	} else {
		raw_entries := os.ls(lease_dir) or { []string{} }
		mut bounded_entries := []string{}
		for entry in raw_entries {
			if bounded_entries.len >= 100 {
				break
			}
			bounded_entries << entry
		}
		mut git_branch := ''
		mut git_change_count := 0
		if os.exists(os.join_path(lease_dir, '.git')) {
			if changes := workspace_git_changes(lease_dir) {
				git_branch = changes.branch
				git_change_count = changes.changes.len
			}
		}
		result_obj['execution_mode'] = json2.Any('offline-dry-run')
		result_obj['provider'] = json2.Any('')
		result_obj['model'] = json2.Any('')
		result_obj['summary'] = json2.Any('Offline dry-run: no model provider configured; materialized veasel.fleet.json and inspected confined workspace')
		result_obj['workspace_entries'] = json2.Any(bounded_entries.map(json2.Any(it)))
		result_obj['git_branch'] = json2.Any(git_branch)
		result_obj['git_change_count'] = json2.Any(git_change_count)
	}
	complete_resp := enterprise_cli_request(0, server_url, node_token, .post,
		'/v1/nodes/${node_id}/leases/${lease.id}/complete', json2.encode({
			'status': json2.Any('completed')
			'result': json2.Any(result_obj)
		}))!
	if complete_resp.status_code < 200 || complete_resp.status_code >= 300 {
		return error('failed to complete lease (HTTP ${complete_resp.status_code}): ${complete_resp.body}')
	}
	decoded := json2.decode[map[string]json2.Any](complete_resp.body) or {
		return lease
	}
	if lease_any := decoded['lease'] {
		return json2.decode[NodeDispatchLease](json2.encode(lease_any)) or { lease }
	}
	return lease
}

fn execute_enterprise_node_command(port int, data_dir string, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(enterprise_node_help)
		return
	}
	sub := args[0]
	mut server_url := ''
	mut token := ''
	mut as_json := false
	mut org_ref := ''
	mut name := ''
	mut labels_csv := ''
	mut max_runs := 4
	mut include_leases := false
	mut workspace_root := ''
	mut node_id := ''
	mut once := false
	mut poll_ms := 1500
	mut project_map := map[string]string{}
	mut positional := []string{}
	mut i := 1
	for i < args.len {
		arg := args[i]
		match arg {
			'--server' {
				i++
				server_url = args[i] or { '' }
			}
			'--token' {
				i++
				token = args[i] or { '' }
			}
			'--json' {
				as_json = true
			}
			'--org' {
				i++
				org_ref = args[i] or { '' }
			}
			'--name' {
				i++
				name = args[i] or { '' }
			}
			'--labels' {
				i++
				labels_csv = args[i] or { '' }
			}
			'--max-runs' {
				i++
				v := (args[i] or { '4' }).int()
				if v > 0 {
					max_runs = v
				}
			}
			'--leases' {
				include_leases = true
			}
			'--workspace-root' {
				i++
				workspace_root = args[i] or { '' }
			}
			'--node-id' {
				i++
				node_id = args[i] or { '' }
			}
			'--once' {
				once = true
			}
			'--poll-ms' {
				i++
				v := (args[i] or { '1500' }).int()
				if v >= 100 {
					poll_ms = v
				}
			}
			'--project-map' {
				i++
				raw_map := args[i] or { '' }
				if raw_map.contains('=') {
					k := raw_map.all_before('=').trim_space()
					v := raw_map.all_after('=').trim_space()
					if k.len > 0 && v.len > 0 {
						project_map[k] = v
					}
				}
			}
			'--help', '-h' {
				println(enterprise_node_help)
				return
			}
			else {
				if arg.starts_with('-') {
					eprintln('unknown node option: ${arg}')
					exit(2)
				}
				positional << arg
			}
		}
		i++
	}
	match sub {
		'register' {
			if name.trim_space().len == 0 {
				eprintln('veasel node register requires --name')
				exit(2)
			}
			ensure_enterprise_cli_backend(port, server_url)
			labels := parse_csv_flag_values(labels_csv)
			mut payload := {
				'name':                json2.Any(name)
				'hostname':            json2.Any(os.hostname() or { 'localhost' })
				'os':                  json2.Any(os.user_os())
				'arch':                json2.Any('x86_64')
				'labels':              json2.Any(labels.map(json2.Any(it)))
				'max_concurrent_runs': json2.Any(max_runs)
			}
			if org_ref.len > 0 {
				payload['org_id'] = json2.Any(org_ref)
			}
			resp := enterprise_cli_request(port, server_url, token, .post, '/v1/nodes',
				json2.encode(payload)) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'list' {
			ensure_enterprise_cli_backend(port, server_url)
			mut q := []string{}
			if org_ref.len > 0 {
				q << 'org_id=${org_ref}'
			}
			if include_leases {
				q << 'include_leases=1'
			}
			path := if q.len > 0 { '/v1/nodes?' + q.join('&') } else { '/v1/nodes' }
			resp := enterprise_cli_request(port, server_url, token, .get, path, '') or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'drain' {
			if positional.len == 0 {
				eprintln('veasel node drain requires <node-id>')
				exit(2)
			}
			ensure_enterprise_cli_backend(port, server_url)
			resp := enterprise_cli_request(port, server_url, token, .post,
				'/v1/nodes/${positional[0]}/drain', '{}') or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			print_enterprise_cli_response(resp, as_json)
		}
		'run' {
			eff_server := if server_url.trim_space().len > 0 {
				normalize_headless_server_url(server_url) or {
					eprintln('veasel: ${err.msg()}')
					exit(2)
				}
			} else {
				headless_base_url(port)
			}
			eff_token := if token.trim_space().len > 0 {
				token.trim_space()
			} else {
				(os.getenv_opt('VEASEL_NODE_TOKEN') or {
					os.getenv_opt('VEASEL_TOKEN') or { '' }
				}).trim_space()
			}
			if eff_token.len == 0 {
				eprintln('veasel node run requires --token <vs_node_...> or VEASEL_NODE_TOKEN')
				exit(2)
			}
			eff_root := canonicalize_node_workspace_root(workspace_root) or {
				eprintln('veasel: ${err.msg()}')
				exit(2)
			}
			_ = data_dir
			if node_id.trim_space().len == 0 {
				me_resp := enterprise_cli_request(port, eff_server, eff_token, .get, '/v1/nodes/me',
					'') or {
					eprintln('veasel: unable to identify node: ${err.msg()}')
					exit(1)
				}
				if me_resp.status_code != 200 {
					eprintln('veasel: unable to identify node (HTTP ${me_resp.status_code}): ${me_resp.body}')
					exit(1)
				}
				me_map := json2.decode[map[string]json2.Any](me_resp.body) or {
					eprintln('veasel: invalid /v1/nodes/me response')
					exit(1)
				}
				if n_any := me_map['node'] {
					node_obj := json2.decode[RunnerNode](json2.encode(n_any)) or { RunnerNode{} }
					node_id = node_obj.id
				}
			}
			if node_id.trim_space().len == 0 {
				eprintln('veasel: unable to determine runner node id')
				exit(1)
			}
			labels := parse_csv_flag_values(labels_csv)
			for {
				mut hb_payload := map[string]json2.Any{}
				hb_payload['status'] = json2.Any('online')
				if labels.len > 0 {
					hb_payload['labels'] = json2.Any(labels.map(json2.Any(it)))
				}
				hb_resp := enterprise_cli_request(port, eff_server, eff_token, .post,
					'/v1/nodes/${node_id}/heartbeat', json2.encode(hb_payload)) or {
					if once {
						eprintln('veasel: heartbeat failed: ${err.msg()}')
						exit(1)
					}
					time.sleep(poll_ms * time.millisecond)
					continue
				}
				if hb_resp.status_code != 200 {
					if once {
						eprintln('veasel: heartbeat HTTP ${hb_resp.status_code}: ${hb_resp.body}')
						exit(1)
					}
					time.sleep(poll_ms * time.millisecond)
					continue
				}
				claim_resp := enterprise_cli_request(port, eff_server, eff_token, .post,
					'/v1/nodes/${node_id}/claim', '{}') or {
					if once {
						eprintln('veasel: claim failed: ${err.msg()}')
						exit(1)
					}
					time.sleep(poll_ms * time.millisecond)
					continue
				}
				if claim_resp.status_code == 200 {
					c_map := json2.decode[map[string]json2.Any](claim_resp.body) or {
						map[string]json2.Any{}
					}
					if json_any_bool(c_map, 'claimed', false) {
						if l_any := c_map['lease'] {
							lease := json2.decode[NodeDispatchLease](json2.encode(l_any)) or {
								NodeDispatchLease{}
							}
							if lease.id.len > 0 {
								completed := execute_confined_node_lease(eff_server, eff_token,
									node_id, eff_root, project_map, lease) or {
									_ = enterprise_cli_request(port, eff_server, eff_token, .post,
										'/v1/nodes/${node_id}/leases/${lease.id}/complete',
										json2.encode({
											'status': json2.Any('failed')
											'error':  json2.Any(err.msg())
										})) or { http.Response{} }
									eprintln('veasel: lease ${lease.id} failed: ${err.msg()}')
									if once {
										exit(1)
									}
									continue
								}
								println(json2.encode({
									'ok':    json2.Any(true)
									'lease': json2.decode[json2.Any](json2.encode(completed)) or {
										json2.null
									}
								}))
								if once {
									return
								}
							}
						}
					}
				}
				if once {
					println('{"ok":true,"claimed":false}')
					return
				}
				time.sleep(poll_ms * time.millisecond)
			}
		}
		'autostart' {
			execute_node_autostart(positional, server_url, token, workspace_root, labels_csv,
				as_json, data_dir)
		}
		else {
			eprintln('unknown node subcommand: ${sub}')
			println(enterprise_node_help)
			exit(2)
		}
	}
}

fn node_autostart_paths(home_dir string, os_name string) (string, string) {
	home := if home_dir.trim_space().len > 0 { home_dir } else { os.home_dir() }
	env_path := os.join_path(home, '.config', 'veasel', 'node.env')
	unit_path := if os_name == 'macos' {
		os.join_path(home, 'Library', 'LaunchAgents', 'com.veasel.node.plist')
	} else {
		os.join_path(home, '.config', 'systemd', 'user', 'veasel-node.service')
	}
	return unit_path, env_path
}

fn generate_node_autostart_unit(os_name string, binary_path string, env_file_path string,
	server_url string, workspace_root string, labels string) string {
	bin := if binary_path.trim_space().len > 0 { binary_path.trim_space() } else { 'veasel' }
	if os_name == 'macos' {
		clean_server := server_url.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
		clean_root := workspace_root.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
		clean_labels := labels.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
		return '<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.veasel.node</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/sh</string>
    <string>-c</string>
    <string>set -a; [ -f "${env_file_path}" ] &amp;&amp; . "${env_file_path}"; set +a; exec "${bin}" node run</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>VEASEL_SERVER_URL</key>
    <string>${clean_server}</string>
    <key>VEASEL_NODE_WORKSPACE_ROOT</key>
    <string>${clean_root}</string>
    <key>VEASEL_NODE_LABELS</key>
    <string>${clean_labels}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
'
	}
	return '[Unit]
Description=Veasel Remote Runner Node
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
EnvironmentFile=${env_file_path}
ExecStart=${bin} node run
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
PrivateTmp=true
ProtectSystem=strict

[Install]
WantedBy=default.target
'
}

fn run_autostart_cmd(bin string, args []string) (int, string) {
	resolved := os.find_abs_path_of_executable(bin) or { return 1, '${bin} not found' }
	mut p := os.new_process(resolved)
	p.set_args(args)
	p.set_redirect_stdio()
	p.run()
	out := p.stdout_slurp()
	err_out := p.stderr_slurp()
	p.wait()
	combined := (out + '\n' + err_out).trim_space()
	return p.code, combined
}

fn execute_node_autostart(positional []string, server_url string, token string, workspace_root string,
	labels string, json_mode bool, data_dir string) {
	if positional.len == 0 || positional[0] in ['-h', '--help', 'help'] {
		println(enterprise_node_help)
		return
	}
	action := positional[0]
	if action !in ['enable', 'disable', 'status'] {
		eprintln('unknown node autostart action: ${action}')
		exit(2)
	}
	home_override := os.getenv('VEASEL_AUTOSTART_HOME')
	os_name := $if macos { 'macos' } $else { 'linux' }
	unit_path, env_path := node_autostart_paths(home_override, os_name)
	skip_sys := os.getenv('VEASEL_AUTOSTART_SKIP_SYSTEMCTL') == '1'

	match action {
		'enable' {
			eff_server := if server_url.len > 0 {
				server_url
			} else {
				os.getenv('VEASEL_SERVER_URL')
			}
			eff_token := if token.len > 0 {
				token
			} else if os.getenv('VEASEL_NODE_TOKEN').len > 0 {
				os.getenv('VEASEL_NODE_TOKEN')
			} else {
				os.getenv('VEASEL_TOKEN')
			}
			eff_root := if workspace_root.len > 0 {
				workspace_root
			} else if data_dir.len > 0 {
				data_dir
			} else {
				os.getwd()
			}
			if eff_server.trim_space().len == 0 || eff_token.trim_space().len == 0 {
				eprintln('veasel node autostart enable requires --server and --token')
				exit(2)
			}
			for v in [eff_server, eff_token, eff_root, labels] {
				if v.contains('\n') || v.contains('\r') || v.contains('\0') {
					eprintln('invalid control character in autostart configuration')
					exit(2)
				}
			}
			os.mkdir_all(os.dir(env_path), mode: 0o700) or {
				eprintln('unable to create config directory: ${err.msg()}')
				exit(1)
			}
			os.mkdir_all(os.dir(unit_path), mode: 0o755) or {
				eprintln('unable to create autostart unit directory: ${err.msg()}')
				exit(1)
			}
			env_lines := [
				'VEASEL_SERVER_URL=${eff_server}',
				'VEASEL_TOKEN=${eff_token}',
				'VEASEL_NODE_WORKSPACE_ROOT=${eff_root}',
				'VEASEL_NODE_LABELS=${labels}',
			]
			os.write_file(env_path, env_lines.join('\n') + '\n') or {
				eprintln('unable to write node env file: ${err.msg()}')
				exit(1)
			}
			os.chmod(env_path, 0o600) or {}
			exe := os.executable()
			unit_body := generate_node_autostart_unit(os_name, exe, env_path, eff_server,
				eff_root, labels)
			os.write_file(unit_path, unit_body) or {
				eprintln('unable to write autostart unit: ${err.msg()}')
				exit(1)
			}
			os.chmod(unit_path, 0o644) or {}
			mut activated := false
			mut activation_note := ''
			if !skip_sys {
				if os_name == 'macos' {
					code, out := run_autostart_cmd('launchctl', ['load', '-w', unit_path])
					activated = code == 0
					if !activated {
						activation_note = out
					}
				} else {
					_, _ = run_autostart_cmd('systemctl', ['--user', 'daemon-reload'])
					code, out := run_autostart_cmd('systemctl', ['--user', 'enable', '--now',
						'veasel-node.service'])
					activated = code == 0
					if !activated {
						activation_note = out
					}
				}
			}
			if json_mode {
				println(json2.encode({
					'ok':              json2.Any(true)
					'action':          json2.Any('enable')
					'os':              json2.Any(os_name)
					'unit_path':       json2.Any(unit_path)
					'env_path':        json2.Any(env_path)
					'activated':       json2.Any(activated)
					'activation_note': json2.Any(activation_note)
				}))
			} else {
				println('Installed node autostart unit at ${unit_path} (env: ${env_path})')
				if activation_note.len > 0 {
					println('Note: service manager returned: ${activation_note}')
				}
			}
		}
		'disable' {
			if !skip_sys {
				if os_name == 'macos' {
					_, _ = run_autostart_cmd('launchctl', ['unload', '-w', unit_path])
				} else {
					_, _ = run_autostart_cmd('systemctl', ['--user', 'disable', '--now',
						'veasel-node.service'])
				}
			}
			if os.exists(unit_path) {
				os.rm(unit_path) or {}
			}
			if !skip_sys && os_name != 'macos' {
				_, _ = run_autostart_cmd('systemctl', ['--user', 'daemon-reload'])
			}
			if json_mode {
				println(json2.encode({
					'ok':        json2.Any(true)
					'action':    json2.Any('disable')
					'unit_path': json2.Any(unit_path)
				}))
			} else {
				println('Disabled node autostart (${unit_path})')
			}
		}
		'status' {
			unit_exists := os.exists(unit_path)
			env_exists := os.exists(env_path)
			mut active_state := if unit_exists { 'configured' } else { 'disabled' }
			if unit_exists && !skip_sys && os_name != 'macos' {
				_, out := run_autostart_cmd('systemctl', ['--user', 'is-active', 'veasel-node.service'])
				if out.len > 0 {
					active_state = out
				}
			}
			if json_mode {
				println(json2.encode({
					'ok':          json2.Any(true)
					'unit_exists': json2.Any(unit_exists)
					'env_exists':  json2.Any(env_exists)
					'unit_path':   json2.Any(unit_path)
					'state':       json2.Any(active_state)
				}))
			} else {
				println('node autostart: ${active_state} (${unit_path})')
			}
		}
		else {}
	}
}
