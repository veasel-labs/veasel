module main

import json2
import net.urllib
import os

struct HeadlessStudiosOptions {
mut:
	action           string
	studio_id        string
	directory        string
	creative_root    string
	allow_community  bool
	accept_dangerous bool
	apply            bool
	json             bool
}

const headless_studios_help = 'Usage: veasel studios <list|enable|disable|doctor|setup|uninstall> [id] [options]

Commands:
  list                          List studio profiles and readiness
  enable <id>                   Enable a studio profile live (zero restart)
  disable <id>                  Disable a studio profile live
  doctor <id>                   Run host & HorneroOS studio diagnostics
  setup <id>                    Preview or apply guided studio setup
  uninstall <id>                Disable studio & remove managed MCPs (preserves user data)

Options:
  -w, --directory <dir>         Workspace directory (default: cwd)
      --creative-root <dir>     Resolve CREATIVE_PROJECT_ROOT for creative MCPs
      --allow-community         Confirm community plugin opt-in during setup
      --accept-dangerous        Confirm dangerous permissions during setup
      --apply                   Execute setup changes (default: preview plan only)
      --json                    Emit machine-readable JSON
  -h, --help                    Show this help'

fn parse_headless_studios_args(args []string, cwd string) !HeadlessStudiosOptions {
	if args.len == 0 {
		return error('help')
	}
	action := args[0]
	if action in ['--help', '-h', 'help'] {
		return error('help')
	}
	if action !in ['list', 'enable', 'disable', 'doctor', 'setup', 'uninstall'] {
		return error('unknown studios command: ${action}')
	}
	mut opts := HeadlessStudiosOptions{
		action:    action
		directory: cwd
	}
	mut i := 1
	for i < args.len {
		arg := args[i]
		match arg {
			'--directory', '-w' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--directory expects a path')
				}
				opts.directory = args[i]
			}
			'--creative-root' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--creative-root expects a path')
				}
				opts.creative_root = args[i]
			}
			'--allow-community' {
				opts.allow_community = true
			}
			'--accept-dangerous' {
				opts.accept_dangerous = true
			}
			'--apply' {
				opts.apply = true
			}
			'--json' {
				opts.json = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				if arg.starts_with('-') {
					return error('unknown studios option: ${arg}')
				}
				if opts.studio_id.len == 0 {
					opts.studio_id = arg
				} else {
					return error('unexpected argument: ${arg}')
				}
			}
		}
		i++
	}
	if action != 'list' && opts.studio_id.trim_space().len == 0 {
		return error('studios ${action} requires a studio id')
	}
	return opts
}

fn execute_headless_studios_command(port int, args []string) {
	opts := parse_headless_studios_args(args, os.getwd()) or {
		if err.msg() == 'help' {
			println(headless_studios_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		println(headless_studios_help)
		exit(2)
	}
	ensure_backend(port, '') or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	out := run_headless_studios_action(port, opts) or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	println(out)
}

fn run_headless_studios_action(port int, opts HeadlessStudiosOptions) !string {
	ws_query := 'workspace=${urllib.query_escape(opts.directory)}'
	match opts.action {
		'list' {
			resp := headless_json_request(port, .get, '/v1/studios?${ws_query}', '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			list := json2.decode[StudioListResponse](resp.body)!
			mut lines := ['Studios (${list.studios.len})']
			for s in list.studios {
				state := if s.enabled { 'enabled' } else { 'disabled' }
				lines << '${s.id}  [${state}/${s.readiness}]  ${s.name} — ${s.description}'
			}
			return lines.join('\n')
		}
		'enable', 'disable' {
			enabled := opts.action == 'enable'
			body := json2.encode(StudioPatchInput{
				enabled:   enabled
				workspace: opts.directory
			})
			resp := headless_json_request(port, .patch, '/v1/studios/${urllib.path_escape(opts.studio_id)}',
				body, false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			res := json2.decode[StudioResponse](resp.body)!
			return '${res.studio.id}: enabled=${res.studio.enabled} readiness=${res.studio.readiness}'
		}
		'doctor' {
			resp := headless_json_request(port, .get, '/v1/studios/${urllib.path_escape(opts.studio_id)}/doctor?${ws_query}',
				'', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			rep := json2.decode[StudioDoctorReport](resp.body)!
			mut lines := ['Studio Doctor: ${rep.studio_id} [${rep.overall_state}]']
			for c in rep.checks {
				lines << '  [${c.state}] ${c.id}: ${c.detail}'
			}
			return lines.join('\n')
		}
		'setup' {
			body := json2.encode(StudioSetupInput{
				workspace:        opts.directory
				creative_root:    opts.creative_root
				apply:            opts.apply
				allow_community:  opts.allow_community
				accept_dangerous: opts.accept_dangerous
				enable_studio:    true
			})
			resp := headless_json_request(port, .post, '/v1/studios/${urllib.path_escape(opts.studio_id)}/setup',
				body, false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			res := json2.decode[StudioSetupResult](resp.body)!
			mode := if res.applied { 'applied' } else { 'preview' }
			mut lines := ['Studio Setup (${mode}): ${res.studio_id} [trust=${res.trust_gate}]']
			for st in res.steps {
				lines << '  [${st.status}] ${st.title}: ${st.detail}'
			}
			return lines.join('\n')
		}
		'uninstall' {
			body := json2.encode({
				'workspace': opts.directory
			})
			resp := headless_json_request(port, .post, '/v1/studios/${urllib.path_escape(opts.studio_id)}/uninstall',
				body, false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			res := json2.decode[StudioUninstallResult](resp.body)!
			return 'Uninstalled studio ${res.studio_id} (removed MCPs: ${res.removed_mcps.join(', ')}; preserved user projects & workspace data)'
		}
		else {
			return error('unknown studios command: ${opts.action}')
		}
	}
}
