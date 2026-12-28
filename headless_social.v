module main

import json2
import net.http
import net.urllib
import os

struct HeadlessSocialOptions {
mut:
	action    string
	target_id string
	status    string
	reason    string
	directory string
	dry_run   bool
	json      bool
}

const headless_social_help = 'Usage: veasel social <subcommand> [options]

Commands:
  status                        Show unified social pause status and policy
  accounts                      List configured social accounts and verification state
  campaigns [--status <st>]     List social campaigns (optionally filtered by status)
  queue                         List active review/scheduled/pending campaigns
  opportunities                 List discovered public-source growth opportunities
  pause [--reason <text>]       Activate global social kill-switch pause
  resume                        Resume global social dispatch
  account-pause <id>            Pause dispatch for one social account
  account-resume <id>           Resume dispatch for one social account
  doctor                        Show Social Studio readiness, adapters, and pause state
  run-due [--dry-run]           Dispatch due scheduled campaigns once
  metrics                       Show recorded social metrics and A/B experiments
  reconcile                     List imported external schedules for duplicate reconciliation

Options:
  -w, --directory <dir>         Workspace directory (default: cwd)
      --status <status>         Filter campaigns by status
      --reason <text>           Reason for global pause
      --dry-run                 Simulate dispatch without external writes
      --json                    Emit machine-readable JSON (credentials redacted)
  -h, --help                    Show this help

Environment: VEASEL_API_URL, VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_API_TOKEN'

fn redact_social_cli_text(raw string) string {
	mut out := raw
	for env_name in ['VEASEL_API_TOKEN', 'VEASEL_TOKEN', 'VEASEL_ORG_TOKEN', 'VEASEL_BUFFER_API_KEY',
		'BUFFER_API_KEY', 'VEASEL_LINKEDIN_ACCESS_TOKEN', 'LINKEDIN_ACCESS_TOKEN', 'XAI_API_KEY',
		'VEASEL_XAI_API_KEY', 'VEASEL_YOUTUBE_ACCESS_TOKEN', 'VEASEL_DISCORD_WEBHOOK_URL'] {
		val := os.getenv(env_name).trim_space()
		if val.len >= 6 {
			out = out.replace(val, '[REDACTED]')
		}
	}
	return out
}

fn parse_headless_social_args(args []string, cwd string) !HeadlessSocialOptions {
	if args.len == 0 {
		return error('help')
	}
	action := args[0]
	if action in ['--help', '-h', 'help'] {
		return error('help')
	}
	if action !in ['status', 'accounts', 'campaigns', 'queue', 'opportunities', 'pause', 'resume',
		'account-pause', 'account-resume', 'doctor', 'run-due', 'metrics', 'reconcile'] {
		return error('unknown social command: ${action}')
	}
	mut opts := HeadlessSocialOptions{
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
			'--status' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--status expects a campaign status')
				}
				opts.status = args[i].trim_space().to_lower()
			}
			'--reason' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--reason expects text')
				}
				opts.reason = args[i].trim_space()
			}
			'--dry-run' {
				opts.dry_run = true
			}
			'--json' {
				opts.json = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				if arg.starts_with('-') {
					return error('unknown social option: ${arg}')
				}
				if opts.target_id.len == 0 {
					opts.target_id = arg.trim_space()
				} else {
					return error('unexpected argument: ${arg}')
				}
			}
		}
		i++
	}
	if action in ['account-pause', 'account-resume'] && opts.target_id.len == 0 {
		return error('social ${action} requires an account id')
	}
	return opts
}

fn execute_headless_social_command(port int, args []string) {
	opts := parse_headless_social_args(args, os.getwd()) or {
		if err.msg() == 'help' {
			println(headless_social_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		println(headless_social_help)
		exit(2)
	}
	// If VEASEL_API_URL or VEASEL_SERVER_URL is explicitly configured, talk directly to it.
	if (os.getenv_opt('VEASEL_API_URL') or { '' }).trim_space().len == 0
		&& (os.getenv_opt('VEASEL_SERVER_URL') or { '' }).trim_space().len == 0 {
		ensure_backend(port, '') or {
			eprintln('veasel: ${redact_social_cli_text(err.msg())}')
			exit(1)
		}
	}
	out := run_headless_social_action(port, opts) or {
		eprintln('veasel: ${redact_social_cli_text(err.msg())}')
		exit(1)
	}
	println(redact_social_cli_text(out))
}

fn run_headless_social_action(port int, opts HeadlessSocialOptions) !string {
	match opts.action {
		'status' {
			resp := headless_json_request(port, .get, '/v1/social/status', '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			st := json2.decode[SocialPauseStatus](resp.body)!
			state := if st.paused { 'PAUSED' } else { 'ACTIVE' }
			reason := if st.pause_reason.len > 0 { ' (${st.pause_reason})' } else { '' }
			return 'Social Runtime: ${state}${reason}'
		}
		'accounts' {
			resp := headless_json_request(port, .get, '/v1/social/accounts', '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			root := json2.decode[map[string]json2.Any](resp.body)!
			accounts := if a := root['accounts'] {
				json2.decode[[]SocialAccount](json2.encode(a)) or { []SocialAccount{} }
			} else {
				[]SocialAccount{}
			}
			mut lines := ['Social Accounts (${accounts.len})']
			for acc in accounts {
				paused_tag := if acc.paused { ' [PAUSED]' } else { '' }
				lines << '  ${acc.id}  [${acc.platform}]  ${acc.identity_label}  auth=${acc.auth_mode}${paused_tag}'
			}
			return lines.join('\n')
		}
		'campaigns', 'queue' {
			path := if opts.action == 'campaigns' && opts.status.len > 0 {
				'/v1/social/campaigns?status=${urllib.query_escape(opts.status)}'
			} else {
				'/v1/social/campaigns'
			}
			resp := headless_json_request(port, .get, path, '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			root := json2.decode[map[string]json2.Any](resp.body)!
			all_items := if c := root['campaigns'] {
				json2.decode[[]SocialCampaignItem](json2.encode(c)) or { []SocialCampaignItem{} }
			} else {
				[]SocialCampaignItem{}
			}
			items := if opts.action == 'queue' {
				all_items.filter(it.status in ['discovered', 'proposed', 'draft', 'review_pending',
					'approved', 'scheduled', 'dispatching', 'uncertain', 'missed_window'])
			} else {
				all_items
			}
			if opts.json {
				return json2.encode({
					'ok':        json2.Any(true)
					'campaigns': json2.decode[json2.Any](json2.encode(items)) or {
						json2.Any([]json2.Any{})
					}
				})
			}
			label := if opts.action == 'queue' { 'Social Queue' } else { 'Social Campaigns' }
			mut lines := ['${label} (${items.len})']
			for c in items {
				sched := if c.scheduled_at.len > 0 { ' sched=${c.scheduled_at}' } else { '' }
				lines << '  ${c.id}  [${c.status}]  ${c.platform}  ${c.title}${sched}'
			}
			return lines.join('\n')
		}
		'opportunities' {
			resp := headless_json_request(port, .get, '/v1/social/opportunities', '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			root := json2.decode[map[string]json2.Any](resp.body)!
			items := if o := root['opportunities'] {
				json2.decode[[]SocialOpportunityRecord](json2.encode(o)) or {
					[]SocialOpportunityRecord{}
				}
			} else {
				[]SocialOpportunityRecord{}
			}
			mut lines := ['Social Opportunities (${items.len})']
			for opp in items {
				lines << '  ${opp.id}  [${opp.status}/${opp.source_kind}]  score=${opp.score:.1f}  ${opp.source_ref}  ${opp.title}'
			}
			return lines.join('\n')
		}
		'pause' {
			body := json2.encode({
				'reason': if opts.reason.len > 0 { opts.reason } else { 'CLI global pause' }
			})
			resp := headless_json_request(port, .post, '/v1/social/pause', body, false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			st := json2.decode[SocialPauseStatus](resp.body)!
			return 'Social Runtime: PAUSED (${st.pause_reason})'
		}
		'resume' {
			resp := headless_json_request(port, .post, '/v1/social/resume', '{}', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			st := json2.decode[SocialPauseStatus](resp.body)!
			state := if st.paused { 'PAUSED (${st.pause_reason})' } else { 'ACTIVE' }
			return 'Social Runtime: ${state}'
		}
		'account-pause', 'account-resume' {
			paused := opts.action == 'account-pause'
			body := json2.encode({
				'paused': paused
			})
			resp := headless_json_request(port, .post, '/v1/social/accounts/${urllib.path_escape(opts.target_id)}/pause',
				body, false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			state := if paused { 'paused' } else { 'resumed' }
			return 'Account ${opts.target_id}: ${state}'
		}
		'doctor' {
			ws_q := 'workspace=${urllib.query_escape(opts.directory)}'
			st_resp := headless_json_request(port, .get, '/v1/social/status', '', false, '')!
			ad_resp := headless_json_request(port, .get, '/v1/social/adapters', '', false, '')!
			doc_resp := headless_json_request(port, .get, '/v1/studios/social-studio/doctor?${ws_q}',
				'', false, '') or { http.Response{} }
			if st_resp.status_code != 200 {
				return error(headless_skills_api_error(st_resp))
			}
			if ad_resp.status_code != 200 {
				return error(headless_skills_api_error(ad_resp))
			}
			if opts.json {
				return json2.encode({
					'ok':       json2.Any(true)
					'status':   json2.decode[json2.Any](st_resp.body) or { json2.Any('') }
					'adapters': json2.decode[json2.Any](ad_resp.body) or { json2.Any('') }
					'studio':   if doc_resp.status_code == 200 {
						json2.decode[json2.Any](doc_resp.body) or { json2.Any('') }
					} else {
						json2.Any(json2.Null{})
					}
				})
			}
			st := json2.decode[SocialPauseStatus](st_resp.body) or { SocialPauseStatus{} }
			ad_root := json2.decode[map[string]json2.Any](ad_resp.body) or {
				map[string]json2.Any{}
			}
			adapters := if a := ad_root['adapters'] {
				json2.decode[[]SocialPlatformAdapter](json2.encode(a)) or {
					[]SocialPlatformAdapter{}
				}
			} else {
				[]SocialPlatformAdapter{}
			}
			mut lines := [
				'Social Doctor: paused=${st.paused} adapters=${adapters.len}',
			]
			for ad in adapters {
				avail := if ad.available { 'available' } else { 'draft-only' }
				lines << '  ${ad.id}  [tier ${ad.tier} / ${avail}]  auth=${ad.capabilities.auth_mode}  cost=${ad.capabilities.cost_model}'
			}
			return lines.join('\n')
		}
		'run-due' {
			body := json2.encode({
				'dry_run':   json2.Any(opts.dry_run)
				'workspace': json2.Any(opts.directory)
			})
			resp := headless_json_request(port, .post, '/v1/social/scheduler/run-due', body,
				false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			res := json2.decode[SocialDispatchSummary](resp.body)!
			if res.paused {
				return 'Social Scheduler: PAUSED (${res.pause_reason})'
			}
			return 'Social Scheduler (dry_run=${res.dry_run}): dispatched=${res.dispatched} simulated=${res.simulated} exported=${res.exported} missed=${res.missed} retried=${res.retried} failed=${res.failed} uncertain=${res.uncertain}'
		}
		'metrics' {
			m_resp := headless_json_request(port, .get, '/v1/social/metrics', '', false, '')!
			e_resp := headless_json_request(port, .get, '/v1/social/experiments', '', false, '')!
			if m_resp.status_code != 200 {
				return error(headless_skills_api_error(m_resp))
			}
			if e_resp.status_code != 200 {
				return error(headless_skills_api_error(e_resp))
			}
			if opts.json {
				return json2.encode({
					'ok':          json2.Any(true)
					'metrics':     json2.decode[json2.Any](m_resp.body) or { json2.Any('') }
					'experiments': json2.decode[json2.Any](e_resp.body) or { json2.Any('') }
				})
			}
			m_root := json2.decode[map[string]json2.Any](m_resp.body) or { map[string]json2.Any{} }
			e_root := json2.decode[map[string]json2.Any](e_resp.body) or { map[string]json2.Any{} }
			metrics := if m := m_root['metrics'] {
				json2.decode[[]SocialMetricRecord](json2.encode(m)) or { []SocialMetricRecord{} }
			} else {
				[]SocialMetricRecord{}
			}
			exps := if e := e_root['experiments'] {
				json2.decode[[]SocialExperimentRecord](json2.encode(e)) or {
					[]SocialExperimentRecord{}
				}
			} else {
				[]SocialExperimentRecord{}
			}
			mut lines := ['Social Metrics (${metrics.len}) & Experiments (${exps.len})']
			for m in metrics {
				lines << '  metric ${m.platform}/${m.metric_name}=${m.metric_value} [${m.source}, reported=${m.reported}]'
			}
			for ex in exps {
				lines << '  exp ${ex.id} [${ex.outcome}, n=${ex.sample_size}, reported=${ex.reported}] ${ex.hypothesis}'
			}
			return lines.join('\n')
		}
		'reconcile' {
			resp := headless_json_request(port, .get, '/v1/social/reconcile', '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			root := json2.decode[map[string]json2.Any](resp.body)!
			items := if s := root['schedules'] {
				json2.decode[[]SocialExternalScheduleRecord](json2.encode(s)) or {
					[]SocialExternalScheduleRecord{}
				}
			} else {
				[]SocialExternalScheduleRecord{}
			}
			mut lines := ['External Schedules (${items.len})']
			for s in items {
				lines << '  ${s.id}  [${s.provider}/${s.platform}/${s.status}]  ext=${s.external_id}  sched=${s.scheduled_at}  ${s.copy_preview}'
			}
			return lines.join('\n')
		}
		else {
			return error('unknown social command: ${opts.action}')
		}
	}
}
