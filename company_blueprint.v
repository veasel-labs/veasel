module main

import json2
import math
import os
import time

pub const company_blueprint_schema_version = 'veasel.company/v1'
pub const company_blueprint_kind = 'veasel.company.json'
pub const max_company_blueprint_bytes = 512 * 1024

pub struct CompanyOrgMetadata {
pub:
	name        string
	slug        string
	description string @[omitempty]
	mission     string @[omitempty]
}

pub struct CompanyPersonBlueprint {
pub:
	id              string
	name            string
	role            string
	goal            string
	notes           string        @[omitempty]
	reports_to      string        @[json: 'reports_to'; omitempty]
	department      string        @[omitempty]
	title           string        @[omitempty]
	org_id          string        @[json: 'org_id'; omitempty]
	provider        string        @[omitempty]
	model           string        @[omitempty]
	harness         string        @[omitempty]
	permission_mode string        @[json: 'permission_mode'; omitempty]
	skills          []string      @[omitempty]
	mcp_servers     []string      @[json: 'mcp_servers'; omitempty]
	capabilities    []string      @[omitempty]
	isolation       string        @[omitempty]
	budget          ?PersonBudget @[omitempty]
	avatar          ?PersonAvatar @[omitempty]
}

pub struct CompanyTeamBlueprint {
pub:
	slug              string
	name              string
	description       string   @[omitempty]
	lead_person_id    string   @[json: 'lead_person_id'; omitempty]
	member_person_ids []string @[json: 'member_person_ids'; omitempty]
}

pub struct CompanyFleetBlueprint {
pub:
	slug               string
	name               string
	description        string              @[omitempty]
	leader_preset_id   string              @[json: 'leader_preset_id'; omitempty]
	handoff_mode       string              @[json: 'handoff_mode'; omitempty]
	max_handoff_rounds int                 @[json: 'max_handoff_rounds'; omitempty]
	execution_policy   string              @[json: 'execution_policy'; omitempty]
	workflow_template  string              @[json: 'workflow_template'; omitempty]
	members            []SharedFleetMember @[omitempty]
}

pub struct CompanyBudgetPolicy {
pub:
	id              string
	scope           string
	name            string @[omitempty]
	max_tokens      ?i64   @[json: 'max_tokens'; omitempty]
	max_cost_usd    ?f64   @[json: 'max_cost_usd'; omitempty]
	max_seconds     ?int   @[json: 'max_seconds'; omitempty]
	max_daily_posts ?int   @[json: 'max_daily_posts'; omitempty]
	notes           string @[omitempty]
}

pub struct CompanyAutopilotBlueprint {
pub:
	id                         string
	name                       string
	trigger_kind               string                 @[json: 'trigger_kind']
	cron_expr                  string                 @[json: 'cron_expr'; omitempty]
	timezone                   string                 @[omitempty]
	triggers                   []AutopilotTriggerSpec @[omitempty]
	webhook_filters            AutopilotWebhookFilter @[json: 'webhook_filters'; omitempty]
	webhook_secret_placeholder string                 @[json: 'webhook_secret_placeholder'; omitempty]
	mode                       string                 @[omitempty]
	prompt                     string
	preset_id                  string @[json: 'preset_id'; omitempty]
	permission_mode            string @[json: 'permission_mode'; omitempty]
	max_runs_per_hour          int    @[json: 'max_runs_per_hour'; omitempty]
	enabled                    bool
}

pub struct CompanyStarterIntent {
pub:
	id                    string
	title                 string
	kind                  string
	scope                 string
	priority              int
	natural_language_spec string             @[json: 'natural_language_spec'; omitempty]
	constraints           ?IntentConstraints @[omitempty]
}

pub struct CompanyStarterGoal {
pub:
	id                  string
	title               string
	description         string   @[omitempty]
	department          string   @[omitempty]
	owner_person_id     string   @[json: 'owner_person_id'; omitempty]
	acceptance_criteria []string @[json: 'acceptance_criteria'; omitempty]
}

pub struct CompanyBlueprint {
pub:
	schema_version  string @[json: 'schema_version']
	kind            string = company_blueprint_kind
	template_id     string @[json: 'template_id'; omitempty]
	org             CompanyOrgMetadata
	people          []CompanyPersonBlueprint
	teams           []CompanyTeamBlueprint
	fleets          []CompanyFleetBlueprint
	budget_policies []CompanyBudgetPolicy @[json: 'budget_policies']
	autopilots      []CompanyAutopilotBlueprint
	starter_intents []CompanyStarterIntent @[json: 'starter_intents']
	starter_goals   []CompanyStarterGoal   @[json: 'starter_goals']
}

pub struct CompanyBlueprintSummary {
pub:
	people_count          int @[json: 'people_count']
	teams_count           int @[json: 'teams_count']
	fleets_count          int @[json: 'fleets_count']
	budget_policies_count int @[json: 'budget_policies_count']
	autopilots_count      int @[json: 'autopilots_count']
	starter_intents_count int @[json: 'starter_intents_count']
	starter_goals_count   int @[json: 'starter_goals_count']
}

pub struct CompanyBlueprintValidation {
pub:
	valid    bool
	errors   []string
	warnings []string
	summary  CompanyBlueprintSummary
}

pub struct CompanyBlueprintExportOptions {
pub:
	workspace   string @[omitempty]
	org_id      string @[json: 'org_id'; omitempty]
	name        string @[omitempty]
	slug        string @[omitempty]
	description string @[omitempty]
	mission     string @[omitempty]
}

pub struct CompanyBlueprintImportOptions {
pub:
	workspace                string
	org_id                   string @[json: 'org_id'; omitempty]
	dry_run                  bool   @[json: 'dry_run']
	allow_permission_modes   bool   @[json: 'allow_permission_modes']
	override_permission_mode string @[json: 'override_permission_mode'; omitempty]
	created_by               string @[json: 'created_by'; omitempty]
}

pub struct CompanyBlueprintImportAction {
pub:
	kind            string
	id              string
	action          string
	permission_mode string @[json: 'permission_mode'; omitempty]
}

pub struct CompanyBlueprintImportResult {
pub:
	ok                        bool
	dry_run                   bool @[json: 'dry_run']
	applied                   bool
	org_id                    string @[json: 'org_id'; omitempty]
	org_slug                  string @[json: 'org_slug']
	effective_permission_mode string @[json: 'effective_permission_mode']
	validation                CompanyBlueprintValidation
	actions                   []CompanyBlueprintImportAction
	created_count             int @[json: 'created_count']
	updated_count             int @[json: 'updated_count']
	unchanged_count           int @[json: 'unchanged_count']
}

const blueprint_extra_secret_markers = ['LLM_', 'sk_', 'ghu_', 'ghs_', 'ghr_', 'xoxa-', 'xoxs-',
	'xoxr-', 'vs_org_', 'vs_node_', 'vs_inv_', 'vs_wrk_', 'eyJ', 'AIza']

const blueprint_unix_abs_prefixes = ['/Users/', '/home/', '/root/', '/var/', '/tmp/', '/etc/',
	'/opt/', '/Applications/', '/private/']

fn is_blueprint_placeholder_value(val string) bool {
	trimmed := val.trim_space()
	if trimmed.len == 0 {
		return false
	}
	if (trimmed.starts_with('\${') && trimmed.ends_with('}'))
		|| (trimmed.starts_with('<') && trimmed.ends_with('>')) {
		return true
	}
	return trimmed == trace_redaction_marker
}

fn has_local_absolute_path(text string) bool {
	if text.len == 0 {
		return false
	}
	for prefix in blueprint_unix_abs_prefixes {
		if text.contains(prefix) {
			return true
		}
	}
	for i := 0; i + 2 < text.len; i++ {
		c := text[i]
		is_alpha := (c >= `A` && c <= `Z`) || (c >= `a` && c <= `z`)
		if is_alpha && text[i + 1] == `:` && (text[i + 2] == `\\` || text[i + 2] == `/`) {
			prev_ok := i == 0 || text[i - 1] in [` `, `\t`, `\n`, `\r`, `"`, `'`, `=`, `(`, `[`]
			if prev_ok {
				return true
			}
		}
	}
	return false
}

fn contains_blueprint_secret_pattern(text string) bool {
	if text.len == 0 || is_blueprint_placeholder_value(text) {
		return false
	}
	if contains_secret_like_token(text) {
		return true
	}
	for marker in blueprint_extra_secret_markers {
		if text.contains(marker) {
			return true
		}
	}
	lower := text.to_lower()
	if lower.contains('bearer ') && !lower.contains('bearer [redacted]')
		&& !lower.contains('bearer \${') {
		return true
	}
	for key_name in ['api_key', 'apikey', 'api-key', 'webhook_secret', 'client_secret', 'access_token',
		'auth_token', 'password', 'passwd'] {
		mut pos := 0
		for {
			idx := lower.index_after(key_name, pos) or { break }
			after := idx + key_name.len
			if after < lower.len {
				mut j := after
				for j < lower.len && lower[j] in [` `, `\t`] {
					j++
				}
				if j < lower.len && lower[j] in [`=`, `:`] {
					j++
					for j < lower.len && lower[j] in [` `, `\t`, `"`, `'`] {
						j++
					}
					mut end := j
					for end < text.len && text[end] !in [` `, `\t`, `\n`, `\r`, `"`, `'`, `,`,
						`;`, `}`] {
						end++
					}
					val := text[j..end].trim_space()
					if val.len >= 4 && !is_blueprint_placeholder_value(val) {
						return true
					}
				}
			}
			pos = after
		}
	}
	return false
}

fn sanitize_blueprint_unix_paths(text string) string {
	mut out := text
	for prefix in blueprint_unix_abs_prefixes {
		for {
			idx := out.index(prefix) or { break }
			mut end := idx + prefix.len
			for end < out.len && out[end] !in [` `, `\t`, `\n`, `\r`, `"`, `'`, `,`, `;`, `)`,
				`]`, `}`] {
				end++
			}
			out = out[..idx] + '<local-path>' + out[end..]
		}
	}
	mut i := 0
	for i + 2 < out.len {
		c := out[i]
		is_alpha := (c >= `A` && c <= `Z`) || (c >= `a` && c <= `z`)
		prev_ok := i == 0 || out[i - 1] in [` `, `\t`, `\n`, `\r`, `"`, `'`, `=`, `(`, `[`]
		if is_alpha && prev_ok && out[i + 1] == `:` && (out[i + 2] == `\\` || out[i + 2] == `/`) {
			mut end := i + 3
			for end < out.len && out[end] !in [` `, `\t`, `\n`, `\r`, `"`, `'`, `,`, `;`, `)`,
				`]`, `}`] {
				end++
			}
			out = out[..i] + '<local-path>' + out[end..]
			i += '<local-path>'.len
			continue
		}
		i++
	}
	return out
}

fn sanitize_blueprint_text(text string) string {
	if text.len == 0 {
		return ''
	}
	secrets := trace_secret_env_values()
	mut clean := redact_trace_text(text, secrets)
	for marker in ['vs_org_', 'vs_node_', 'vs_inv_', 'vs_wrk_'] {
		mut pos := 0
		for {
			idx := clean.index_after(marker, pos) or { break }
			mut end := idx + marker.len
			for end < clean.len && is_trace_token_byte(clean[end]) {
				end++
			}
			clean = clean[..idx] + trace_redaction_marker + clean[end..]
			pos = idx + trace_redaction_marker.len
		}
	}
	clean = sanitize_blueprint_unix_paths(clean)
	return clean.trim_space()
}

fn sanitize_blueprint_list(items []string) []string {
	mut out := []string{}
	for item in items {
		clean := sanitize_blueprint_text(item)
		if clean.len > 0 && !contains_blueprint_secret_pattern(clean) && !has_local_absolute_path(clean)
			&& clean !in out {
			out << clean
		}
	}
	return out
}

fn blueprint_env_token_name(raw string) string {
	slug := normalize_clean_slate_slug(raw)
	if slug.len == 0 {
		return 'DEFAULT'
	}
	return slug.replace('-', '_').to_upper()
}

fn blueprint_scope_key(org_id string, workspace string) string {
	if org_id.trim_space().len > 0 {
		return 'org:${org_id.trim_space()}'
	}
	if workspace.trim_space().len > 0 {
		ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
		return 'ws:${ws}'
	}
	return 'global'
}

fn (mut store Store) ensure_company_blueprint_tables_unlocked() ! {
	store.db.exec("CREATE TABLE IF NOT EXISTS company_budget_policies (
		scope_key TEXT NOT NULL,
		id TEXT NOT NULL,
		scope TEXT NOT NULL,
		name TEXT NOT NULL DEFAULT '',
		max_tokens INTEGER,
		max_cost_usd REAL,
		max_seconds INTEGER,
		max_daily_posts INTEGER,
		notes TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (scope_key, id)
	)")!
	store.db.exec("CREATE TABLE IF NOT EXISTS company_starter_goals (
		scope_key TEXT NOT NULL,
		id TEXT NOT NULL,
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		department TEXT NOT NULL DEFAULT '',
		owner_person_id TEXT NOT NULL DEFAULT '',
		acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (scope_key, id)
	)")!
}

fn (mut store Store) list_company_budget_policies(scope_key string) ![]CompanyBudgetPolicy {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_company_blueprint_tables_unlocked()!
	rows := store.db.exec_param('SELECT id, scope, name, max_tokens, max_cost_usd, max_seconds, max_daily_posts, notes FROM company_budget_policies WHERE scope_key = ? ORDER BY id ASC',
		scope_key)!
	mut out := []CompanyBudgetPolicy{cap: rows.len}
	for row in rows {
		max_tokens := if row.val(3).len > 0 { ?i64(row.val(3).i64()) } else { none }
		max_cost := if row.val(4).len > 0 { ?f64(row.val(4).f64()) } else { none }
		max_seconds := if row.val(5).len > 0 { ?int(row.val(5).int()) } else { none }
		max_posts := if row.val(6).len > 0 { ?int(row.val(6).int()) } else { none }
		out << CompanyBudgetPolicy{
			id:              row.val(0)
			scope:           row.val(1)
			name:            row.val(2)
			max_tokens:      max_tokens
			max_cost_usd:    max_cost
			max_seconds:     max_seconds
			max_daily_posts: max_posts
			notes:           row.val(7)
		}
	}
	return out
}

fn (mut store Store) upsert_company_budget_policy(scope_key string, p CompanyBudgetPolicy) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_company_blueprint_tables_unlocked()!
	mt := if v := p.max_tokens { v.str() } else { '' }
	mc := if v := p.max_cost_usd { '${v}' } else { '' }
	ms := if v := p.max_seconds { v.str() } else { '' }
	mp := if v := p.max_daily_posts { v.str() } else { '' }
	_ = store.db.exec_param_many("INSERT INTO company_budget_policies (scope_key, id, scope, name, max_tokens, max_cost_usd, max_seconds, max_daily_posts, notes, updated_at)
		VALUES (?, ?, ?, ?, NULLIF(?, ''), NULLIF(?, ''), NULLIF(?, ''), NULLIF(?, ''), ?, CURRENT_TIMESTAMP)
		ON CONFLICT(scope_key, id) DO UPDATE SET
			scope = excluded.scope,
			name = excluded.name,
			max_tokens = excluded.max_tokens,
			max_cost_usd = excluded.max_cost_usd,
			max_seconds = excluded.max_seconds,
			max_daily_posts = excluded.max_daily_posts,
			notes = excluded.notes,
			updated_at = CURRENT_TIMESTAMP",
		[scope_key, p.id, p.scope, p.name, mt, mc, ms, mp, p.notes])!
}

fn (mut store Store) list_company_starter_goals(scope_key string) ![]CompanyStarterGoal {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_company_blueprint_tables_unlocked()!
	rows := store.db.exec_param('SELECT id, title, description, department, owner_person_id, acceptance_criteria_json FROM company_starter_goals WHERE scope_key = ? ORDER BY id ASC',
		scope_key)!
	mut out := []CompanyStarterGoal{cap: rows.len}
	for row in rows {
		ac := decode_session_string_array_json(row.val(5))
		out << CompanyStarterGoal{
			id:                  row.val(0)
			title:               row.val(1)
			description:         row.val(2)
			department:          row.val(3)
			owner_person_id:     row.val(4)
			acceptance_criteria: ac
		}
	}
	return out
}

fn (mut store Store) upsert_company_starter_goal(scope_key string, g CompanyStarterGoal) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_company_blueprint_tables_unlocked()!
	ac_json := json2.encode(g.acceptance_criteria)
	_ = store.db.exec_param_many('INSERT INTO company_starter_goals (scope_key, id, title, description, department, owner_person_id, acceptance_criteria_json, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(scope_key, id) DO UPDATE SET
			title = excluded.title,
			description = excluded.description,
			department = excluded.department,
			owner_person_id = excluded.owner_person_id,
			acceptance_criteria_json = excluded.acceptance_criteria_json,
			updated_at = CURRENT_TIMESTAMP',
		[scope_key, g.id, g.title, g.description, g.department, g.owner_person_id, ac_json])!
}

fn (mut store Store) upsert_blueprint_autopilot(ap CompanyAutopilotBlueprint) !(AutopilotDefinition, string) {
	id := normalize_clean_slate_slug(ap.id)
	if id.len == 0 {
		return error('autopilot id must contain alphanumeric characters')
	}
	name := ap.name.trim_space()
	trigger_kind := ap.trigger_kind.trim_space().to_lower()
	cron_expr := ap.cron_expr.trim_space()
	timezone := normalize_autopilot_timezone(ap.timezone)!
	triggers := validate_autopilot_triggers(ap.triggers)!
	webhook_filters := validate_autopilot_webhook_filter(ap.webhook_filters)!
	mode := if ap.mode.trim_space().len > 0 {
		ap.mode.trim_space().to_lower()
	} else {
		'run_only'
	}
	prompt := ap.prompt.trim_space()
	preset_id := ap.preset_id.trim_space()
	max_runs := clamp_autopilot_max_runs_per_hour(ap.max_runs_per_hour)
	validate_autopilot_fields(name, trigger_kind, cron_expr, mode, prompt)!

	enabled_int := if ap.enabled { '1' } else { '0' }
	now := time.utc().format_rfc3339()
	triggers_json := json2.encode(triggers)
	wf_json := json2.encode(webhook_filters)

	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_autopilot_tables_unlocked()!
	existing_rows := store.db.exec_param('SELECT id FROM autopilot_definitions WHERE id = ?',
		id)!
	action := if existing_rows.len > 0 { 'update' } else { 'create' }
	_ = store.db.exec_param_many('INSERT INTO autopilot_definitions (id, project_id, name, trigger_kind, cron_expr, webhook_secret_hash, mode, prompt, preset_id, max_runs_per_hour, enabled, last_triggered_at, created_at, updated_at, timezone, triggers_json, webhook_filters_json, consecutive_failures, auto_paused_reason)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
		ON CONFLICT(id) DO UPDATE SET
			name = excluded.name,
			trigger_kind = excluded.trigger_kind,
			cron_expr = excluded.cron_expr,
			mode = excluded.mode,
			prompt = excluded.prompt,
			preset_id = excluded.preset_id,
			max_runs_per_hour = excluded.max_runs_per_hour,
			enabled = excluded.enabled,
			timezone = excluded.timezone,
			triggers_json = excluded.triggers_json,
			webhook_filters_json = excluded.webhook_filters_json,
			updated_at = excluded.updated_at',
		[id, '', name, trigger_kind, cron_expr, '', mode, prompt, preset_id, max_runs.str(),
			enabled_int, '', now, now, timezone, triggers_json, wf_json, ''])!
	def := store.get_autopilot_unlocked(id)!
	return def, action
}

// export_company_blueprint builds a deterministic, secret-scrubbed and path-sanitized
// veasel.company/v1 blueprint from the current organization and workspace state.
pub fn export_company_blueprint(mut store Store, opts CompanyBlueprintExportOptions) !CompanyBlueprint {
	mut resolved_org := Organization{}
	mut has_org := false
	if opts.org_id.trim_space().len > 0 {
		resolved_org = store.get_organization(opts.org_id.trim_space()) or {
			return error('organization not found')
		}
		has_org = true
	} else {
		orgs := store.list_organizations() or { []Organization{} }
		if orgs.len == 1 {
			resolved_org = orgs[0]
			has_org = true
		}
	}

	raw_name := if opts.name.trim_space().len > 0 {
		opts.name.trim_space()
	} else if has_org {
		resolved_org.name
	} else if opts.workspace.trim_space().len > 0 {
		ws_base := os.base(opts.workspace.trim_space())
		if ws_base.len > 0 { ws_base } else { 'Veasel Workspace' }
	} else {
		'Veasel Company'
	}
	org_name := sanitize_blueprint_text(raw_name)
	org_slug := normalize_enterprise_slug(if opts.slug.trim_space().len > 0 {
		opts.slug.trim_space()
	} else if has_org {
		resolved_org.slug
	} else {
		org_name
	}, org_name)!
	org_meta := CompanyOrgMetadata{
		name:        org_name
		slug:        org_slug
		description: sanitize_blueprint_text(opts.description)
		mission:     sanitize_blueprint_text(opts.mission)
	}

	mut people_out := []CompanyPersonBlueprint{}
	if opts.workspace.trim_space().len > 0 {
		raw_people := list_workspace_people_with_store(mut store, opts.workspace)!
		for p in raw_people {
			if p.archived {
				continue
			}
			if has_org && p.org_id.trim_space().len > 0 && p.org_id != resolved_org.id
				&& p.org_id != resolved_org.slug {
				continue
			}
			safe_harness := if p.harness == 'custom' || p.harness.len == 0 {
				'veasel'
			} else {
				p.harness
			}
			safe_perm := if p.permission_mode == 'bypass' || p.permission_mode.len == 0 {
				'ask'
			} else {
				p.permission_mode
			}
			people_out << CompanyPersonBlueprint{
				id:              p.id
				name:            sanitize_blueprint_text(p.name)
				role:            p.role
				goal:            sanitize_blueprint_text(p.goal)
				notes:           sanitize_blueprint_text(p.notes)
				reports_to:      p.reports_to.trim_space()
				department:      sanitize_blueprint_text(p.department)
				title:           sanitize_blueprint_text(p.title)
				org_id:          if has_org { resolved_org.slug } else { '' }
				provider:        sanitize_blueprint_text(p.preferred_provider)
				model:           sanitize_blueprint_text(p.preferred_model)
				harness:         safe_harness
				permission_mode: safe_perm
				skills:          sanitize_blueprint_list(p.skills)
				mcp_servers:     sanitize_blueprint_list(p.mcp_servers)
				capabilities:    sanitize_blueprint_list(p.capabilities)
				isolation:       p.isolation
				budget:          p.budget
				avatar:          p.avatar
			}
		}
		people_out.sort(a.id < b.id)
	}

	mut teams_out := []CompanyTeamBlueprint{}
	mut fleets_out := []CompanyFleetBlueprint{}
	if has_org {
		teams := store.list_org_teams(resolved_org.id) or { []OrgTeam{} }
		for t in teams {
			teams_out << CompanyTeamBlueprint{
				slug:        t.slug
				name:        sanitize_blueprint_text(t.name)
				description: sanitize_blueprint_text(t.description)
			}
		}
		teams_out.sort(a.slug < b.slug)

		fleets := store.list_shared_fleets(resolved_org.id) or { []SharedFleet{} }
		for f in fleets {
			mut clean_members := []SharedFleetMember{cap: f.members.len}
			for m in f.members {
				safe_m_policy := if m.execution_policy in ['ask', 'auto-edit', 'sandbox-auto'] {
					m.execution_policy
				} else {
					'ask'
				}
				clean_members << SharedFleetMember{
					preset_id:        sanitize_blueprint_text(m.preset_id)
					name:             sanitize_blueprint_text(m.name)
					role:             m.role
					specialty:        sanitize_blueprint_text(m.specialty)
					system_prompt:    sanitize_blueprint_text(m.system_prompt)
					harness:          if m.harness == 'custom' { 'veasel' } else { m.harness }
					provider:         sanitize_blueprint_text(m.provider)
					model:            sanitize_blueprint_text(m.model)
					skills:           sanitize_blueprint_list(m.skills)
					mcp_servers:      sanitize_blueprint_list(m.mcp_servers)
					execution_policy: safe_m_policy
					max_tokens:       m.max_tokens
				}
			}
			fleets_out << CompanyFleetBlueprint{
				slug:               f.slug
				name:               sanitize_blueprint_text(f.name)
				description:        sanitize_blueprint_text(f.description)
				leader_preset_id:   sanitize_blueprint_text(f.leader_preset_id)
				handoff_mode:       f.handoff_mode
				max_handoff_rounds: f.max_handoff_rounds
				execution_policy:   if f.execution_policy in ['ask', 'auto-edit', 'sandbox-auto'] {
					f.execution_policy
				} else {
					'ask'
				}
				workflow_template:  sanitize_blueprint_text(f.workflow_template)
				members:            clean_members
			}
		}
		fleets_out.sort(a.slug < b.slug)
	}

	scope_key := blueprint_scope_key(if has_org { resolved_org.id } else { '' }, opts.workspace)
	budget_policies := store.list_company_budget_policies(scope_key) or { []CompanyBudgetPolicy{} }
	mut clean_budgets := []CompanyBudgetPolicy{cap: budget_policies.len}
	for bp_pol in budget_policies {
		clean_budgets << CompanyBudgetPolicy{
			id:              bp_pol.id
			scope:           sanitize_blueprint_text(bp_pol.scope)
			name:            sanitize_blueprint_text(bp_pol.name)
			max_tokens:      bp_pol.max_tokens
			max_cost_usd:    bp_pol.max_cost_usd
			max_seconds:     bp_pol.max_seconds
			max_daily_posts: bp_pol.max_daily_posts
			notes:           sanitize_blueprint_text(bp_pol.notes)
		}
	}

	autopilots := store.list_autopilots('', '', '') or { []AutopilotDefinition{} }
	mut autopilots_out := []CompanyAutopilotBlueprint{cap: autopilots.len}
	for ap in autopilots {
		has_wh := ap.has_webhook_secret || ap.trigger_kind == 'webhook'
			|| ap.triggers.any(it.kind == 'webhook')
		wh_placeholder := if has_wh {
			'\${VEASEL_AUTOPILOT_WEBHOOK_SECRET_' + blueprint_env_token_name(ap.id) + '}'
		} else {
			''
		}
		autopilots_out << CompanyAutopilotBlueprint{
			id:                         ap.id
			name:                       sanitize_blueprint_text(ap.name)
			trigger_kind:               ap.trigger_kind
			cron_expr:                  ap.cron_expr
			timezone:                   ap.timezone
			triggers:                   ap.triggers
			webhook_filters:            ap.webhook_filters
			webhook_secret_placeholder: wh_placeholder
			mode:                       ap.mode
			prompt:                     sanitize_blueprint_text(ap.prompt)
			preset_id:                  sanitize_blueprint_text(ap.preset_id)
			permission_mode:            'ask'
			max_runs_per_hour:          ap.max_runs_per_hour
			enabled:                    ap.enabled
		}
	}
	autopilots_out.sort(a.id < b.id)

	intents := store.list_intents() or { []IntentRecord{} }
	mut intents_out := []CompanyStarterIntent{}
	for intent in intents {
		if intent.status == 'archived' || is_private_or_forbidden_source_ref(intent.scope)
			|| is_private_or_forbidden_source_ref(intent.title) {
			continue
		}
		intents_out << CompanyStarterIntent{
			id:                    intent.id
			title:                 sanitize_blueprint_text(intent.title)
			kind:                  intent.kind
			scope:                 sanitize_blueprint_text(intent.scope)
			priority:              intent.priority
			natural_language_spec: sanitize_blueprint_text(intent.natural_language_spec)
			constraints:           intent.constraints
		}
	}
	intents_out.sort(a.id < b.id)

	goals := store.list_company_starter_goals(scope_key) or { []CompanyStarterGoal{} }
	mut goals_out := []CompanyStarterGoal{cap: goals.len}
	for g in goals {
		goals_out << CompanyStarterGoal{
			id:                  g.id
			title:               sanitize_blueprint_text(g.title)
			description:         sanitize_blueprint_text(g.description)
			department:          sanitize_blueprint_text(g.department)
			owner_person_id:     g.owner_person_id
			acceptance_criteria: sanitize_blueprint_list(g.acceptance_criteria)
		}
	}

	return CompanyBlueprint{
		schema_version:  company_blueprint_schema_version
		kind:            company_blueprint_kind
		org:             org_meta
		people:          people_out
		teams:           teams_out
		fleets:          fleets_out
		budget_policies: clean_budgets
		autopilots:      autopilots_out
		starter_intents: intents_out
		starter_goals:   goals_out
	}
}

fn check_blueprint_safe_text(label string, text string) ! {
	if has_control_or_nul(text) {
		return error('${label} contains invalid control characters')
	}
	if contains_blueprint_secret_pattern(text) {
		return error('blueprint rejected (fail-closed): secret pattern detected in ${label}')
	}
	if has_local_absolute_path(text) {
		return error('blueprint rejected (fail-closed): local absolute path detected in ${label}')
	}
}

// validate_company_blueprint performs fail-closed schema, cycle, secret, path,
// and permission safety checks on a portable company blueprint.
pub fn validate_company_blueprint(bp CompanyBlueprint) !CompanyBlueprintValidation {
	if bp.schema_version != company_blueprint_schema_version {
		return error('unsupported company blueprint schema_version: expected ${company_blueprint_schema_version}')
	}
	if bp.kind.len > 0 && bp.kind != company_blueprint_kind {
		return error('unsupported company blueprint kind: expected ${company_blueprint_kind}')
	}
	org_name := bp.org.name.trim_space()
	if org_name.len == 0 || org_name.len > 128 {
		return error('blueprint org.name must be 1 to 128 characters')
	}
	check_blueprint_safe_text('org.name', org_name)!
	check_blueprint_safe_text('org.description', bp.org.description)!
	check_blueprint_safe_text('org.mission', bp.org.mission)!
	if !is_valid_person_slug(bp.org.slug) {
		return error('blueprint org.slug must match ^[a-z0-9][a-z0-9_-]*$ (max 64 chars)')
	}

	mut warnings := []string{}
	mut person_ids := map[string]bool{}
	mut as_people := []Person{cap: bp.people.len}
	for p in bp.people {
		if !is_valid_person_slug(p.id) {
			return error('blueprint person.id "${p.id}" is invalid')
		}
		if p.id in person_ids {
			return error('duplicate person.id in blueprint: ${p.id}')
		}
		person_ids[p.id] = true
		if !is_valid_person_slug(p.role) {
			return error('blueprint person "${p.id}" role "${p.role}" is invalid')
		}
		if p.name.trim_space().len == 0 || p.name.len > 128 {
			return error('blueprint person "${p.id}" name must be 1 to 128 characters')
		}
		if p.goal.trim_space().len == 0 || p.goal.len > 2048 {
			return error('blueprint person "${p.id}" goal must be 1 to 2048 characters')
		}
		if p.harness.trim_space().to_lower() == 'custom' {
			return error('blueprint person "${p.id}" cannot import custom harness commands (fail-closed)')
		}
		if p.harness.len > 0 && p.harness !in valid_person_harnesses {
			return error('blueprint person "${p.id}" has unsupported harness "${p.harness}"')
		}
		pm := p.permission_mode.trim_space().to_lower()
		if pm == 'bypass' || pm == 'dangerously-skip-permissions' {
			return error('blueprint rejected (fail-closed): unsafe permission_mode "${p.permission_mode}" on person "${p.id}"')
		}
		if pm.len > 0 && pm !in ['ask', 'accept-edits', 'plan'] {
			return error('blueprint person "${p.id}" has invalid permission_mode "${p.permission_mode}"')
		}
		if p.reports_to.trim_space().len > 0 {
			if !is_valid_person_slug(p.reports_to.trim_space()) {
				return error('blueprint person "${p.id}" reports_to "${p.reports_to}" is invalid')
			}
			if p.reports_to.trim_space() == p.id {
				return error('blueprint person "${p.id}" cannot report to self')
			}
		}
		for label, val in {
			'person.${p.id}.name':       p.name
			'person.${p.id}.goal':       p.goal
			'person.${p.id}.notes':      p.notes
			'person.${p.id}.department': p.department
			'person.${p.id}.title':      p.title
			'person.${p.id}.provider':   p.provider
			'person.${p.id}.model':      p.model
		} {
			check_blueprint_safe_text(label, val)!
		}
		for s in p.skills {
			check_blueprint_safe_text('person.${p.id}.skills', s)!
			if !is_valid_person_ref(s) || s.contains('..') {
				return error('blueprint person "${p.id}" has invalid skill ref "${s}"')
			}
		}
		for m in p.mcp_servers {
			check_blueprint_safe_text('person.${p.id}.mcp_servers', m)!
			if !is_valid_person_ref(m) || m.contains('..') {
				return error('blueprint person "${p.id}" has invalid mcp_server ref "${m}"')
			}
		}
		for c in p.capabilities {
			check_blueprint_safe_text('person.${p.id}.capabilities', c)!
		}
		if b := p.budget {
			if mt := b.max_tokens {
				if mt < 0 || mt > 1_000_000_000 {
					return error('blueprint person "${p.id}" budget.max_tokens out of range')
				}
			}
			if mc := b.max_cost_usd {
				if math.is_nan(mc) || math.is_inf(mc, 0) || mc < 0 || mc > 1_000_000 {
					return error('blueprint person "${p.id}" budget.max_cost_usd out of range')
				}
			}
			if ms := b.max_seconds {
				if ms < 0 || ms > 31_536_000 {
					return error('blueprint person "${p.id}" budget.max_seconds out of range')
				}
			}
		}
		as_people << Person{
			spec:       person_spec_id
			id:         p.id
			name:       p.name
			role:       p.role
			goal:       p.goal
			reports_to: p.reports_to.trim_space()
		}
	}
	validate_people_org_cycles(as_people)!
	for p in bp.people {
		mgr := p.reports_to.trim_space()
		if mgr.len > 0 && mgr !in person_ids {
			warnings << 'person "${p.id}" reports_to "${mgr}" not defined in blueprint'
		}
	}

	mut team_slugs := map[string]bool{}
	for t in bp.teams {
		if !is_valid_person_slug(t.slug) {
			return error('blueprint team slug "${t.slug}" is invalid')
		}
		if t.slug in team_slugs {
			return error('duplicate team slug in blueprint: ${t.slug}')
		}
		team_slugs[t.slug] = true
		if t.name.trim_space().len == 0 || t.name.len > 128 {
			return error('blueprint team "${t.slug}" name must be 1 to 128 characters')
		}
		check_blueprint_safe_text('team.${t.slug}.name', t.name)!
		check_blueprint_safe_text('team.${t.slug}.description', t.description)!
		if t.lead_person_id.trim_space().len > 0 {
			check_blueprint_safe_text('team.${t.slug}.lead_person_id', t.lead_person_id)!
		}
		for mid in t.member_person_ids {
			check_blueprint_safe_text('team.${t.slug}.member_person_ids', mid)!
		}
	}

	mut fleet_slugs := map[string]bool{}
	for f in bp.fleets {
		if !is_valid_person_slug(f.slug) {
			return error('blueprint fleet slug "${f.slug}" is invalid')
		}
		if f.slug in fleet_slugs {
			return error('duplicate fleet slug in blueprint: ${f.slug}')
		}
		fleet_slugs[f.slug] = true
		if f.name.trim_space().len == 0 || f.name.len > 128 {
			return error('blueprint fleet "${f.slug}" name must be 1 to 128 characters')
		}
		fp := f.execution_policy.trim_space().to_lower()
		if fp == 'bypass' || fp == 'dangerously-skip-permissions' {
			return error('blueprint rejected (fail-closed): unsafe execution_policy "${f.execution_policy}" on fleet "${f.slug}"')
		}
		if fp.len > 0 && fp !in ['ask', 'auto-edit', 'sandbox-auto'] {
			return error('blueprint fleet "${f.slug}" has invalid execution_policy "${f.execution_policy}"')
		}
		check_blueprint_safe_text('fleet.${f.slug}.name', f.name)!
		check_blueprint_safe_text('fleet.${f.slug}.description', f.description)!
		check_blueprint_safe_text('fleet.${f.slug}.workflow_template', f.workflow_template)!
		for m in f.members {
			mp := m.execution_policy.trim_space().to_lower()
			if mp == 'bypass' || mp == 'dangerously-skip-permissions' {
				return error('blueprint rejected (fail-closed): unsafe member execution_policy "${m.execution_policy}" in fleet "${f.slug}"')
			}
			check_blueprint_safe_text('fleet.${f.slug}.member.name', m.name)!
			check_blueprint_safe_text('fleet.${f.slug}.member.specialty', m.specialty)!
			check_blueprint_safe_text('fleet.${f.slug}.member.system_prompt', m.system_prompt)!
		}
	}

	mut budget_ids := map[string]bool{}
	for bp_pol in bp.budget_policies {
		if !is_valid_person_slug(bp_pol.id) {
			return error('blueprint budget_policy.id "${bp_pol.id}" is invalid')
		}
		if bp_pol.id in budget_ids {
			return error('duplicate budget_policy.id in blueprint: ${bp_pol.id}')
		}
		budget_ids[bp_pol.id] = true
		if bp_pol.scope.trim_space().len == 0 {
			return error('blueprint budget_policy "${bp_pol.id}" scope is required')
		}
		check_blueprint_safe_text('budget_policy.${bp_pol.id}.scope', bp_pol.scope)!
		check_blueprint_safe_text('budget_policy.${bp_pol.id}.name', bp_pol.name)!
		check_blueprint_safe_text('budget_policy.${bp_pol.id}.notes', bp_pol.notes)!
		if mt := bp_pol.max_tokens {
			if mt < 0 {
				return error('blueprint budget_policy "${bp_pol.id}" max_tokens must be non-negative')
			}
		}
		if mc := bp_pol.max_cost_usd {
			if math.is_nan(mc) || math.is_inf(mc, 0) || mc < 0 {
				return error('blueprint budget_policy "${bp_pol.id}" max_cost_usd must be finite and non-negative')
			}
		}
		if ms := bp_pol.max_seconds {
			if ms < 0 {
				return error('blueprint budget_policy "${bp_pol.id}" max_seconds must be non-negative')
			}
		}
		if mp := bp_pol.max_daily_posts {
			if mp < 0 {
				return error('blueprint budget_policy "${bp_pol.id}" max_daily_posts must be non-negative')
			}
		}
	}

	mut autopilot_ids := map[string]bool{}
	for ap in bp.autopilots {
		if !is_valid_person_slug(ap.id) {
			return error('blueprint autopilot.id "${ap.id}" is invalid')
		}
		if ap.id in autopilot_ids {
			return error('duplicate autopilot.id in blueprint: ${ap.id}')
		}
		autopilot_ids[ap.id] = true
		ap_mode := if ap.mode.trim_space().len > 0 {
			ap.mode.trim_space().to_lower()
		} else {
			'run_only'
		}
		validate_autopilot_fields(ap.name.trim_space(), ap.trigger_kind.trim_space().to_lower(),
			ap.cron_expr.trim_space(), ap_mode, ap.prompt.trim_space())!
		_ = normalize_autopilot_timezone(ap.timezone)!
		_ = validate_autopilot_triggers(ap.triggers)!
		_ = validate_autopilot_webhook_filter(ap.webhook_filters)!
		ap_pm := ap.permission_mode.trim_space().to_lower()
		if ap_pm == 'bypass' || ap_pm == 'dangerously-skip-permissions' {
			return error('blueprint rejected (fail-closed): unsafe permission_mode "${ap.permission_mode}" on autopilot "${ap.id}"')
		}
		if ap_pm.len > 0 && ap_pm !in ['ask', 'accept-edits', 'plan'] {
			return error('blueprint autopilot "${ap.id}" has invalid permission_mode "${ap.permission_mode}"')
		}
		if ap.webhook_secret_placeholder.trim_space().len > 0 {
			if !is_blueprint_placeholder_value(ap.webhook_secret_placeholder) {
				return error('blueprint rejected (fail-closed): autopilot "${ap.id}" webhook_secret_placeholder must be a \${...} or <...> placeholder, never a raw secret')
			}
			check_blueprint_safe_text('autopilot.${ap.id}.webhook_secret_placeholder',
				ap.webhook_secret_placeholder)!
		}
		check_blueprint_safe_text('autopilot.${ap.id}.name', ap.name)!
		check_blueprint_safe_text('autopilot.${ap.id}.prompt', ap.prompt)!
		check_blueprint_safe_text('autopilot.${ap.id}.preset_id', ap.preset_id)!
	}

	mut intent_ids := map[string]bool{}
	for intent in bp.starter_intents {
		if !is_valid_person_slug(intent.id) {
			return error('blueprint starter_intent.id "${intent.id}" is invalid')
		}
		if intent.id in intent_ids {
			return error('duplicate starter_intent.id in blueprint: ${intent.id}')
		}
		intent_ids[intent.id] = true
		check_blueprint_safe_text('starter_intent.${intent.id}.title', intent.title)!
		check_blueprint_safe_text('starter_intent.${intent.id}.scope', intent.scope)!
		check_blueprint_safe_text('starter_intent.${intent.id}.natural_language_spec',
			intent.natural_language_spec)!
		rec := IntentRecord{
			id:                    intent.id
			title:                 intent.title
			kind:                  intent.kind
			scope:                 intent.scope
			priority:              intent.priority
			status:                'active'
			natural_language_spec: intent.natural_language_spec
			constraints:           intent.constraints or { IntentConstraints{} }
		}
		validate_intent_record(rec, none)!
	}

	mut goal_ids := map[string]bool{}
	for goal in bp.starter_goals {
		if !is_valid_person_slug(goal.id) {
			return error('blueprint starter_goal.id "${goal.id}" is invalid')
		}
		if goal.id in goal_ids {
			return error('duplicate starter_goal.id in blueprint: ${goal.id}')
		}
		goal_ids[goal.id] = true
		if goal.title.trim_space().len == 0 || goal.title.len > 200 {
			return error('blueprint starter_goal "${goal.id}" title must be 1 to 200 characters')
		}
		check_blueprint_safe_text('starter_goal.${goal.id}.title', goal.title)!
		check_blueprint_safe_text('starter_goal.${goal.id}.description', goal.description)!
		check_blueprint_safe_text('starter_goal.${goal.id}.department', goal.department)!
		for ac in goal.acceptance_criteria {
			check_blueprint_safe_text('starter_goal.${goal.id}.acceptance_criteria', ac)!
		}
	}

	return CompanyBlueprintValidation{
		valid:    true
		errors:   []string{}
		warnings: warnings
		summary:  CompanyBlueprintSummary{
			people_count:          bp.people.len
			teams_count:           bp.teams.len
			fleets_count:          bp.fleets.len
			budget_policies_count: bp.budget_policies.len
			autopilots_count:      bp.autopilots.len
			starter_intents_count: bp.starter_intents.len
			starter_goals_count:   bp.starter_goals.len
		}
	}
}

fn resolve_blueprint_import_permission_mode(requested string, opts CompanyBlueprintImportOptions) !string {
	ov := opts.override_permission_mode.trim_space().to_lower()
	if ov.len > 0 {
		if ov == 'bypass' || ov !in ['ask', 'plan', 'accept-edits'] {
			return error('override_permission_mode must be ask, plan, or accept-edits')
		}
		return ov
	}
	if opts.allow_permission_modes {
		req := requested.trim_space().to_lower()
		if req in ['ask', 'plan', 'accept-edits'] {
			return req
		}
	}
	return 'ask'
}

// import_company_blueprint validates and imports a CompanyBlueprint into the
// target organization and workspace, supporting dry_run previews and idempotent upserts.
pub fn import_company_blueprint(mut store Store, bp CompanyBlueprint, opts CompanyBlueprintImportOptions) !CompanyBlueprintImportResult {
	validation := validate_company_blueprint(bp)!
	ws := opts.workspace.trim_space()
	if ws.len == 0 && !opts.dry_run {
		return error('workspace is required to import a company blueprint')
	}
	default_eff_mode := resolve_blueprint_import_permission_mode('', opts)!

	mut target_org := Organization{}
	mut has_org := false
	if opts.org_id.trim_space().len > 0 {
		if existing_org := store.get_organization(opts.org_id.trim_space()) {
			target_org = existing_org
			has_org = true
		} else if !opts.dry_run {
			return error('organization not found')
		}
	} else if existing_org := store.get_organization(bp.org.slug) {
		target_org = existing_org
		has_org = true
	}

	mut actions := []CompanyBlueprintImportAction{}
	mut created_count := 0
	mut updated_count := 0
	mut unchanged_count := 0

	if has_org {
		actions << CompanyBlueprintImportAction{
			kind:   'organization'
			id:     target_org.slug
			action: 'update'
		}
		updated_count++
		if !opts.dry_run {
			target_org = store.update_organization(target_org.id, bp.org.name, none, none,
				none, none) or { target_org }
		}
	} else {
		actions << CompanyBlueprintImportAction{
			kind:   'organization'
			id:     bp.org.slug
			action: 'create'
		}
		created_count++
		if !opts.dry_run {
			creator := if opts.created_by.trim_space().len > 0 {
				opts.created_by.trim_space()
			} else {
				'local-owner'
			}
			target_org, _, _ = store.create_organization(bp.org.name, bp.org.slug, 'token',
				'', '', true, creator, '', '')!
			has_org = true
		}
	}

	eff_org_id := if has_org { target_org.id } else { opts.org_id.trim_space() }
	scope_key := blueprint_scope_key(eff_org_id, ws)

	mut existing_people_map := map[string]Person{}
	if ws.len > 0 {
		existing_people := list_workspace_people_with_store(mut store, ws) or { []Person{} }
		for p in existing_people {
			existing_people_map[p.id] = p
		}
	}
	for p in bp.people {
		eff_pm := resolve_blueprint_import_permission_mode(p.permission_mode, opts)!
		exists := p.id in existing_people_map
		act := if exists { 'update' } else { 'create' }
		actions << CompanyBlueprintImportAction{
			kind:            'person'
			id:              p.id
			action:          act
			permission_mode: eff_pm
		}
		if exists {
			updated_count++
		} else {
			created_count++
		}
		if !opts.dry_run {
			person := Person{
				spec:               person_spec_id
				id:                 p.id
				name:               p.name.trim_space()
				role:               p.role.trim_space()
				goal:               p.goal.trim_space()
				notes:              p.notes.trim_space()
				archived:           false
				avatar:             p.avatar
				harness:            if p.harness.len > 0 { p.harness } else { 'veasel' }
				preferred_provider: p.provider.trim_space()
				preferred_model:    p.model.trim_space()
				permission_mode:    eff_pm
				capabilities:       p.capabilities
				skills:             p.skills
				mcp_servers:        p.mcp_servers
				isolation:          p.isolation
				budget:             p.budget
				reports_to:         p.reports_to.trim_space()
				department:         p.department.trim_space()
				title:              p.title.trim_space()
				org_id:             if eff_org_id.len > 0 {
					eff_org_id
				} else {
					p.org_id.trim_space()
				}
			}
			_ = save_workspace_person_with_store(mut store, ws, person, !exists, false)!
		}
	}

	mut existing_teams := map[string]OrgTeam{}
	if has_org {
		for t in store.list_org_teams(target_org.id) or { []OrgTeam{} } {
			existing_teams[t.slug] = t
		}
	}
	for t in bp.teams {
		exists := t.slug in existing_teams
		act := if exists { 'unchanged' } else { 'create' }
		actions << CompanyBlueprintImportAction{
			kind:   'team'
			id:     t.slug
			action: act
		}
		if exists {
			unchanged_count++
		} else {
			created_count++
			if !opts.dry_run && has_org {
				_ = store.create_org_team(target_org.id, t.name, t.slug, t.description)!
			}
		}
	}

	mut existing_fleets := map[string]SharedFleet{}
	if has_org {
		for f in store.list_shared_fleets(target_org.id) or { []SharedFleet{} } {
			existing_fleets[f.slug] = f
		}
	}
	for f in bp.fleets {
		eff_fleet_pm := resolve_blueprint_import_permission_mode(f.execution_policy, opts)!
		eff_fleet_policy := if eff_fleet_pm == 'accept-edits' { 'auto-edit' } else { 'ask' }
		exists := f.slug in existing_fleets
		act := if exists { 'update' } else { 'create' }
		actions << CompanyBlueprintImportAction{
			kind:            'fleet'
			id:              f.slug
			action:          act
			permission_mode: eff_fleet_policy
		}
		if exists {
			updated_count++
		} else {
			created_count++
		}
		if !opts.dry_run && has_org {
			mut safe_members := []SharedFleetMember{cap: f.members.len}
			for m in f.members {
				safe_members << SharedFleetMember{
					...m
					execution_policy: eff_fleet_policy
				}
			}
			if safe_members.len == 0 {
				safe_members << SharedFleetMember{
					name:             f.name
					role:             'coordinator'
					execution_policy: eff_fleet_policy
				}
			}
			if existing_f := existing_fleets[f.slug] {
				_ = store.update_shared_fleet(existing_f.id, f.name, f.description, f.leader_preset_id,
					f.handoff_mode, f.max_handoff_rounds, eff_fleet_policy, safe_members,
					f.workflow_template, none, none)!
			} else {
				creator := if opts.created_by.trim_space().len > 0 {
					opts.created_by.trim_space()
				} else {
					'local-owner'
				}
				_ = store.create_shared_fleet(target_org.id, f.name, f.slug, f.description,
					f.leader_preset_id, f.handoff_mode, f.max_handoff_rounds, eff_fleet_policy,
					safe_members, f.workflow_template, 'org', []string{}, creator)!
			}
		}
	}

	mut existing_budgets := map[string]bool{}
	for b in store.list_company_budget_policies(scope_key) or { []CompanyBudgetPolicy{} } {
		existing_budgets[b.id] = true
	}
	for b in bp.budget_policies {
		exists := b.id in existing_budgets
		actions << CompanyBlueprintImportAction{
			kind:   'budget_policy'
			id:     b.id
			action: if exists { 'update' } else { 'create' }
		}
		if exists {
			updated_count++
		} else {
			created_count++
		}
		if !opts.dry_run {
			store.upsert_company_budget_policy(scope_key, b)!
		}
	}

	for ap in bp.autopilots {
		eff_ap_pm := resolve_blueprint_import_permission_mode(ap.permission_mode, opts)!
		ap_id := normalize_clean_slate_slug(ap.id)
		mut exists := false
		if _ := store.get_autopilot(ap_id) {
			exists = true
		}
		actions << CompanyBlueprintImportAction{
			kind:            'autopilot'
			id:              ap_id
			action:          if exists { 'update' } else { 'create' }
			permission_mode: eff_ap_pm
		}
		if exists {
			updated_count++
		} else {
			created_count++
		}
		if !opts.dry_run {
			_, _ = store.upsert_blueprint_autopilot(ap)!
		}
	}

	for intent in bp.starter_intents {
		mut exists := false
		if _ := store.get_intent(intent.id) {
			exists = true
		}
		actions << CompanyBlueprintImportAction{
			kind:   'starter_intent'
			id:     intent.id
			action: if exists { 'update' } else { 'create' }
		}
		if exists {
			updated_count++
		} else {
			created_count++
		}
		if !opts.dry_run {
			if exists {
				_ = store.update_intent(intent.id, IntentPatchInput{
					title:                 intent.title
					kind:                  intent.kind
					scope:                 intent.scope
					priority:              intent.priority
					natural_language_spec: intent.natural_language_spec
					constraints:           intent.constraints
					summary:               'Upserted from company blueprint'
				}, 'api')!
			} else {
				_ = store.create_intent(IntentCreateInput{
					id:                    intent.id
					title:                 intent.title
					kind:                  intent.kind
					scope:                 intent.scope
					priority:              intent.priority
					status:                'active'
					natural_language_spec: intent.natural_language_spec
					constraints:           intent.constraints
				})!
			}
		}
	}

	mut existing_goals := map[string]bool{}
	for g in store.list_company_starter_goals(scope_key) or { []CompanyStarterGoal{} } {
		existing_goals[g.id] = true
	}
	for g in bp.starter_goals {
		exists := g.id in existing_goals
		actions << CompanyBlueprintImportAction{
			kind:   'starter_goal'
			id:     g.id
			action: if exists { 'update' } else { 'create' }
		}
		if exists {
			updated_count++
		} else {
			created_count++
		}
		if !opts.dry_run {
			store.upsert_company_starter_goal(scope_key, g)!
		}
	}

	return CompanyBlueprintImportResult{
		ok:                        true
		dry_run:                   opts.dry_run
		applied:                   !opts.dry_run
		org_id:                    eff_org_id
		org_slug:                  bp.org.slug
		effective_permission_mode: default_eff_mode
		validation:                validation
		actions:                   actions
		created_count:             created_count
		updated_count:             updated_count
		unchanged_count:           unchanged_count
	}
}

// starter_company_blueprints returns the four built-in portable company
// blueprint templates shipped with Veasel.
pub fn starter_company_blueprints() []CompanyBlueprint {
	return [
		blueprint_template_engineering_org(),
		blueprint_template_qa_verification_guild(),
		blueprint_template_creative_studio_house(),
		blueprint_template_social_ops_desk(),
	]
}

pub fn get_starter_company_blueprint(id_or_slug string) !CompanyBlueprint {
	key := id_or_slug.trim_space().to_lower()
	for bp in starter_company_blueprints() {
		if bp.template_id == key || bp.org.slug == key {
			return bp
		}
	}
	return error('company blueprint template not found')
}

fn blueprint_template_engineering_org() CompanyBlueprint {
	return CompanyBlueprint{
		schema_version:  company_blueprint_schema_version
		kind:            company_blueprint_kind
		template_id:     'engineering-org'
		org:             CompanyOrgMetadata{
			name:        'Engineering Org'
			slug:        'engineering-org'
			description: 'Full-stack product engineering organization with architecture review, backend/frontend delivery, and release governance.'
			mission:     'Ship reliable, well-tested software with clear technical ownership and bounded autonomy.'
		}
		people:          [
			CompanyPersonBlueprint{
				id:              'vp-engineering'
				name:            'VP of Engineering'
				role:            'coordinator'
				title:           'VP of Engineering'
				department:      'engineering'
				goal:            'Coordinate architecture, delivery cadence, and escalation triage across squads.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				skills:          ['architecture-diagram', 'planning']
				capabilities:    ['planning', 'architecture']
				budget:          PersonBudget{
					max_tokens:   250000
					max_cost_usd: 15.0
				}
			},
			CompanyPersonBlueprint{
				id:              'staff-architect'
				name:            'Staff Architect'
				role:            'architect'
				title:           'Staff Software Architect'
				department:      'platform'
				reports_to:      'vp-engineering'
				goal:            'Review system boundaries, schemas, and cross-service contracts.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				skills:          ['adr', 'deep-review']
				capabilities:    ['design', 'review']
			},
			CompanyPersonBlueprint{
				id:              'backend-lead'
				name:            'Backend Lead'
				role:            'implementer'
				title:           'Principal Backend Engineer'
				department:      'backend'
				reports_to:      'staff-architect'
				goal:            'Build and maintain APIs, SQLite migrations, and concurrency-safe services.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				skills:          ['development-workflow', 'threat-modeling']
				isolation:       'worktree'
			},
			CompanyPersonBlueprint{
				id:              'frontend-lead'
				name:            'Frontend Lead'
				role:            'implementer'
				title:           'Staff Frontend Engineer'
				department:      'frontend'
				reports_to:      'staff-architect'
				goal:            'Deliver accessible, responsive UI surfaces backed by typed API contracts.'
				provider:        'openai'
				model:           'gpt-5'
				permission_mode: 'ask'
				skills:          ['frontend-design', 'web-design-guidelines']
				isolation:       'worktree'
			},
		]
		teams:           [
			CompanyTeamBlueprint{
				slug:              'core-platform'
				name:              'Core Platform'
				description:       'Architecture, APIs, storage, and security boundaries.'
				lead_person_id:    'staff-architect'
				member_person_ids: ['staff-architect', 'backend-lead']
			},
			CompanyTeamBlueprint{
				slug:              'product-ui'
				name:              'Product UI'
				description:       'Desktop and web UI implementation.'
				lead_person_id:    'frontend-lead'
				member_person_ids: ['frontend-lead']
			},
		]
		fleets:          [
			CompanyFleetBlueprint{
				slug:               'feature-delivery-squad'
				name:               'Feature Delivery Squad'
				description:        'Coordinated engineering squad for spec-driven feature delivery.'
				leader_preset_id:   'staff-architect'
				handoff_mode:       'leader'
				max_handoff_rounds: 4
				execution_policy:   'ask'
				members:            [
					SharedFleetMember{
						preset_id:        'staff-architect'
						name:             'Staff Architect'
						role:             'coordinator'
						specialty:        'system design and review'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'backend-lead'
						name:             'Backend Lead'
						role:             'implementer'
						specialty:        'backend APIs and persistence'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'frontend-lead'
						name:             'Frontend Lead'
						role:             'implementer'
						specialty:        'frontend UI'
						execution_policy: 'ask'
					},
				]
			},
		]
		budget_policies: [
			CompanyBudgetPolicy{
				id:           'eng-org-daily-cap'
				scope:        'org'
				name:         'Engineering Org Daily Guardrail'
				max_tokens:   2000000
				max_cost_usd: 50.0
				notes:        'Symbolic ceiling enforced across engineering runs.'
			},
		]
		autopilots:      [
			CompanyAutopilotBlueprint{
				id:                         'eng-ci-triage'
				name:                       'CI Failure Triage'
				trigger_kind:               'webhook'
				webhook_secret_placeholder: '\${VEASEL_AUTOPILOT_WEBHOOK_SECRET_ENG_CI_TRIAGE}'
				mode:                       'create_issue'
				prompt:                     'Inspect the failing CI workflow metadata and draft a root-cause triage issue for engineering review.'
				permission_mode:            'ask'
				max_runs_per_hour:          10
				enabled:                    true
			},
			CompanyAutopilotBlueprint{
				id:                'eng-nightly-health'
				name:              'Nightly Health Digest'
				trigger_kind:      'cron'
				cron_expr:         '0 2 * * *'
				timezone:          'UTC'
				mode:              'run_only'
				prompt:            'Summarize open technical debt, flaky tests, and pending PR blockers.'
				permission_mode:   'ask'
				max_runs_per_hour: 2
				enabled:           true
			},
		]
		starter_intents: [
			CompanyStarterIntent{
				id:                    'eng-release-readiness'
				title:                 'Maintain Release Readiness'
				kind:                  'maintenance'
				scope:                 'global'
				priority:              80
				natural_language_spec: 'Keep main green, surface CI regressions quickly, and require human review before merges.'
				constraints:           IntentConstraints{
					auto_reply_enabled: false
					review_required:    true
					max_budget_usd:     25.0
					max_daily_posts:    5
				}
			},
		]
		starter_goals:   [
			CompanyStarterGoal{
				id:                  'goal-ci-reliability'
				title:               'Achieve deterministic CI pass rate'
				description:         'Eliminate flaky tests and tighten schema verification.'
				department:          'engineering'
				owner_person_id:     'vp-engineering'
				acceptance_criteria: [
					'Zero unguarded external network calls in unit tests',
					'Clean v fmt -verify across backend files',
				]
			},
		]
	}
}

fn blueprint_template_qa_verification_guild() CompanyBlueprint {
	return CompanyBlueprint{
		schema_version:  company_blueprint_schema_version
		kind:            company_blueprint_kind
		template_id:     'qa-verification-guild'
		org:             CompanyOrgMetadata{
			name:        'QA Verification Guild'
			slug:        'qa-verification-guild'
			description: 'Independent adversarial verification, regression hunting, and security audit guild.'
			mission:     'Prove correctness and fail-closed safety before any change reaches production.'
		}
		people:          [
			CompanyPersonBlueprint{
				id:              'qa-director'
				name:            'QA Director'
				role:            'reviewer'
				title:           'Director of Quality Engineering'
				department:      'quality'
				goal:            'Govern acceptance gates, verification leases, and release sign-off.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				skills:          ['deep-review', 'evals']
			},
			CompanyPersonBlueprint{
				id:              'security-verifier'
				name:            'Security Verifier'
				role:            'reviewer'
				title:           'Application Security Verifier'
				department:      'security'
				reports_to:      'qa-director'
				goal:            'Audit auth, path confinement, secret redaction, and fail-closed policies.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'plan'
				skills:          ['owasp-agentic-review', 'threat-modeling']
			},
			CompanyPersonBlueprint{
				id:              'e2e-challenger'
				name:            'E2E Challenger'
				role:            'qa'
				title:           'Adversarial Test Engineer'
				department:      'quality'
				reports_to:      'qa-director'
				goal:            'Write regression and boundary tests to disprove optimistic assumptions.'
				provider:        'openai'
				model:           'gpt-5'
				permission_mode: 'ask'
				skills:          ['review']
				isolation:       'worktree'
			},
		]
		teams:           [
			CompanyTeamBlueprint{
				slug:              'verification-guild'
				name:              'Verification Guild'
				description:       'Adversarial QA and security sign-off.'
				lead_person_id:    'qa-director'
				member_person_ids: ['qa-director', 'security-verifier', 'e2e-challenger']
			},
		]
		fleets:          [
			CompanyFleetBlueprint{
				slug:               'adversarial-qa-panel'
				name:               'Adversarial QA Panel'
				description:        'Multi-angle verification panel for release candidates.'
				leader_preset_id:   'qa-director'
				handoff_mode:       'leader'
				max_handoff_rounds: 3
				execution_policy:   'ask'
				members:            [
					SharedFleetMember{
						preset_id:        'qa-director'
						name:             'QA Director'
						role:             'coordinator'
						specialty:        'release acceptance'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'security-verifier'
						name:             'Security Verifier'
						role:             'reviewer'
						specialty:        'security verification'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'e2e-challenger'
						name:             'E2E Challenger'
						role:             'qa'
						specialty:        'adversarial testing'
						execution_policy: 'ask'
					},
				]
			},
		]
		budget_policies: [
			CompanyBudgetPolicy{
				id:           'qa-guild-cap'
				scope:        'org'
				name:         'QA Guild Verification Budget'
				max_tokens:   1200000
				max_cost_usd: 30.0
				max_seconds:  1800
			},
		]
		autopilots:      [
			CompanyAutopilotBlueprint{
				id:                'qa-regression-sweep'
				name:              'Daily Regression Sweep'
				trigger_kind:      'cron'
				cron_expr:         '30 3 * * 1-5'
				timezone:          'UTC'
				mode:              'create_issue'
				prompt:            'Run verification checklists against recent commits and report any broken invariants.'
				permission_mode:   'ask'
				max_runs_per_hour: 4
				enabled:           true
			},
		]
		starter_intents: [
			CompanyStarterIntent{
				id:                    'qa-zero-silent-failures'
				title:                 'Enforce Fail-Closed Verification'
				kind:                  'strategic'
				scope:                 'global'
				priority:              90
				natural_language_spec: 'Block release acceptance whenever verification evidence is incomplete or security invariants fail.'
				constraints:           IntentConstraints{
					auto_reply_enabled: false
					review_required:    true
					max_budget_usd:     20.0
					max_daily_posts:    3
				}
			},
		]
		starter_goals:   [
			CompanyStarterGoal{
				id:                  'goal-adversarial-coverage'
				title:               'Verify critical security boundaries'
				description:         'Maintain challenger tests for auth, secrets, and sandbox policies.'
				department:          'quality'
				owner_person_id:     'qa-director'
				acceptance_criteria: [
					'All security invariants covered by negative tests',
					'Zero skipped assertions in acceptance suites',
				]
			},
		]
	}
}

fn blueprint_template_creative_studio_house() CompanyBlueprint {
	return CompanyBlueprint{
		schema_version:  company_blueprint_schema_version
		kind:            company_blueprint_kind
		template_id:     'creative-studio-house'
		org:             CompanyOrgMetadata{
			name:        'Creative Studio House'
			slug:        'creative-studio-house'
			description: 'Creative direction, visual asset production, video editing, and media QA house.'
			mission:     'Craft memorable, brand-consistent visual and video productions with editable project files.'
		}
		people:          [
			CompanyPersonBlueprint{
				id:              'creative-director'
				name:            'Creative Director'
				role:            'creative-director'
				title:           'Executive Creative Director'
				department:      'creative'
				goal:            'Own creative briefs, visual direction, and final editorial sign-off.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				skills:          ['frontend-design', 'design-assessment']
			},
			CompanyPersonBlueprint{
				id:              'motion-editor'
				name:            'Motion Editor'
				role:            'video-editor'
				title:           'Senior Video and Motion Editor'
				department:      'production'
				reports_to:      'creative-director'
				goal:            'Assemble timelines, transitions, and crisp technical screencasts.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				mcp_servers:     ['kdenlive']
			},
			CompanyPersonBlueprint{
				id:              'media-qa-reviewer'
				name:            'Media QA Reviewer'
				role:            'reviewer'
				title:           'Media Quality Specialist'
				department:      'production'
				reports_to:      'creative-director'
				goal:            'Audit audio levels, frame timing, captions, and accessibility compliance.'
				provider:        'openai'
				model:           'gpt-5'
				permission_mode: 'ask'
				skills:          ['review']
			},
		]
		teams:           [
			CompanyTeamBlueprint{
				slug:              'studio-production'
				name:              'Studio Production'
				description:       'End-to-end creative direction, editing, and media QA.'
				lead_person_id:    'creative-director'
				member_person_ids: ['creative-director', 'motion-editor', 'media-qa-reviewer']
			},
		]
		fleets:          [
			CompanyFleetBlueprint{
				slug:               'launch-film-crew'
				name:               'Launch Film Crew'
				description:        'Creative production crew for release demos and brand visuals.'
				leader_preset_id:   'creative-director'
				handoff_mode:       'leader'
				max_handoff_rounds: 3
				execution_policy:   'ask'
				members:            [
					SharedFleetMember{
						preset_id:        'creative-director'
						name:             'Creative Director'
						role:             'coordinator'
						specialty:        'creative brief and pacing'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'motion-editor'
						name:             'Motion Editor'
						role:             'implementer'
						specialty:        'video timeline assembly'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'media-qa-reviewer'
						name:             'Media QA Reviewer'
						role:             'reviewer'
						specialty:        'frame and audio QA'
						execution_policy: 'ask'
					},
				]
			},
		]
		budget_policies: [
			CompanyBudgetPolicy{
				id:           'studio-render-budget'
				scope:        'org'
				name:         'Studio Render & Review Cap'
				max_tokens:   1000000
				max_cost_usd: 25.0
				max_seconds:  3600
			},
		]
		autopilots:      [
			CompanyAutopilotBlueprint{
				id:                'studio-asset-audit'
				name:              'Weekly Asset Hygiene Audit'
				trigger_kind:      'cron'
				cron_expr:         '0 10 * * 1'
				timezone:          'UTC'
				mode:              'run_only'
				prompt:            'Review recent creative project exports for missing captions, broken references, or aspect ratio drift.'
				permission_mode:   'ask'
				max_runs_per_hour: 2
				enabled:           true
			},
		]
		starter_intents: [
			CompanyStarterIntent{
				id:                    'studio-brand-consistency'
				title:                 'Preserve Brand Craft and Accessibility'
				kind:                  'creative'
				scope:                 'global'
				priority:              75
				natural_language_spec: 'Ensure every published media asset passes legibility, contrast, and caption QA before release.'
				constraints:           IntentConstraints{
					auto_reply_enabled: false
					review_required:    true
					max_budget_usd:     15.0
					max_daily_posts:    3
				}
			},
		]
		starter_goals:   [
			CompanyStarterGoal{
				id:                  'goal-launch-reel'
				title:               'Produce editable product walkthrough reel'
				description:         'Deliver an editable timeline and captioned 1080p master.'
				department:          'creative'
				owner_person_id:     'creative-director'
				acceptance_criteria: ['Editable source project saved', 'Captions verified by Media QA']
			},
		]
	}
}

fn blueprint_template_social_ops_desk() CompanyBlueprint {
	return CompanyBlueprint{
		schema_version:  company_blueprint_schema_version
		kind:            company_blueprint_kind
		template_id:     'social-ops-desk'
		org:             CompanyOrgMetadata{
			name:        'Social Ops Desk'
			slug:        'social-ops-desk'
			description: 'Human-reviewed community communications, release announcements, and public listening desk.'
			mission:     'Keep community channels informed with accurate, human-approved updates and strict privacy boundaries.'
		}
		people:          [
			CompanyPersonBlueprint{
				id:              'comms-lead'
				name:            'Communications Lead'
				role:            'community-manager'
				title:           'Head of Developer Relations'
				department:      'community'
				goal:            'Coordinate release messaging, approval queues, and public community listening.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'ask'
				skills:          ['docs-generator', 'unslop']
			},
			CompanyPersonBlueprint{
				id:              'release-scribe'
				name:            'Release Scribe'
				role:            'writer'
				title:           'Technical Release Writer'
				department:      'editorial'
				reports_to:      'comms-lead'
				goal:            'Draft clear changelog notes and launch threads grounded in verified releases.'
				provider:        'openai'
				model:           'gpt-5'
				permission_mode: 'ask'
				skills:          ['unslop']
			},
			CompanyPersonBlueprint{
				id:              'community-listener'
				name:            'Community Listener'
				role:            'analyst'
				title:           'Community Feedback Analyst'
				department:      'community'
				reports_to:      'comms-lead'
				goal:            'Synthesize public OSS feedback and route actionable bugs to engineering.'
				provider:        'anthropic'
				model:           'claude-sonnet'
				permission_mode: 'plan'
			},
		]
		teams:           [
			CompanyTeamBlueprint{
				slug:              'social-editorial'
				name:              'Social Editorial Desk'
				description:       'Drafting, fact-checking, and human-gated release communications.'
				lead_person_id:    'comms-lead'
				member_person_ids: ['comms-lead', 'release-scribe', 'community-listener']
			},
		]
		fleets:          [
			CompanyFleetBlueprint{
				slug:               'release-comms-desk'
				name:               'Release Comms Desk'
				description:        'Draft and verify release announcements with mandatory human review.'
				leader_preset_id:   'comms-lead'
				handoff_mode:       'leader'
				max_handoff_rounds: 3
				execution_policy:   'ask'
				members:            [
					SharedFleetMember{
						preset_id:        'comms-lead'
						name:             'Communications Lead'
						role:             'coordinator'
						specialty:        'editorial review and sign-off'
						execution_policy: 'ask'
					},
					SharedFleetMember{
						preset_id:        'release-scribe'
						name:             'Release Scribe'
						role:             'implementer'
						specialty:        'release notes drafting'
						execution_policy: 'ask'
					},
				]
			},
		]
		budget_policies: [
			CompanyBudgetPolicy{
				id:              'social-ops-daily-limit'
				scope:           'org'
				name:            'Social Ops Daily Posting & Spend Guardrail'
				max_tokens:      600000
				max_cost_usd:    10.0
				max_daily_posts: 3
				notes:           'Enforces human review and bounded daily outbound volume.'
			},
		]
		autopilots:      [
			CompanyAutopilotBlueprint{
				id:                         'social-release-draft'
				name:                       'Release Announcement Drafter'
				trigger_kind:               'webhook'
				webhook_secret_placeholder: '\${VEASEL_AUTOPILOT_WEBHOOK_SECRET_SOCIAL_RELEASE_DRAFT}'
				mode:                       'create_issue'
				prompt:                     'Draft a release summary for human review based on public release notes only. Never publish automatically.'
				permission_mode:            'ask'
				max_runs_per_hour:          4
				enabled:                    true
			},
		]
		starter_intents: [
			CompanyStarterIntent{
				id:                    'social-human-review-gate'
				title:                 'Human-Reviewed Public Communications'
				kind:                  'campaign'
				scope:                 'global'
				priority:              85
				natural_language_spec: 'Draft accurate updates from public sources only, keeping auto-reply disabled and human review mandatory.'
				constraints:           IntentConstraints{
					auto_reply_enabled: false
					review_required:    true
					max_budget_usd:     10.0
					max_daily_posts:    3
				}
			},
		]
		starter_goals:   [
			CompanyStarterGoal{
				id:                  'goal-weekly-community-digest'
				title:               'Deliver weekly community feedback digest'
				description:         'Aggregate public community questions and release highlights for team review.'
				department:          'community'
				owner_person_id:     'comms-lead'
				acceptance_criteria: ['Zero private repository references',
					'Human review sign-off recorded before any outbound post']
			},
		]
	}
}
