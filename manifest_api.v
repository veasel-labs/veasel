module main

import json2
import os
import time
import veb

const max_manifest_body_bytes = 512 * 1024
const default_gc_ttl_days = 14
const mandatory_social_blocked_patterns = ['nanlabs/*', 'skypiea*', '.audit-private']

pub struct ManifestProjectGroup {
pub:
	id          string
	name        string
	description string @[omitempty]
}

pub struct ManifestProject {
pub:
	id                string
	name              string
	target            string
	kind              string
	group_id          string @[json: 'group_id'; omitempty]
	public_visibility string @[json: 'public_visibility']
	social_enabled    bool   @[json: 'social_enabled'; omitempty]
	memory_enabled    bool   @[json: 'memory_enabled']
	memory_file_sync  bool   @[json: 'memory_file_sync']
	repositories      []ProjectRepositorySpec
	directories       []string
	websites          []string @[omitempty]
	brand_id          string   @[json: 'brand_id'; omitempty]
	social_accounts   []string @[json: 'social_accounts'; omitempty]
	knowledge_paths   []string @[json: 'knowledge_paths'; omitempty]
	goal_ids          []string @[json: 'goal_ids'; omitempty]
	intent_ids        []string @[json: 'intent_ids'; omitempty]
	person_ids        []string @[json: 'person_ids'; omitempty]
	permission_scope  []string @[json: 'permission_scope'; omitempty]
	denied_patterns   []string @[json: 'denied_patterns'; omitempty]
}

pub struct ManifestPreset {
pub:
	id                 string
	name               string
	role               string   @[omitempty]
	goal               string   @[omitempty]
	system_prompt      string   @[json: 'system_prompt'; omitempty]
	harness            string   @[omitempty]
	preferred_provider string   @[json: 'preferred_provider'; omitempty]
	preferred_model    string   @[json: 'preferred_model'; omitempty]
	cli_flags          []string @[json: 'cli_flags']
	skills             []string
	mcp_servers        []string @[json: 'mcp_servers']
	execution_policy   string   @[json: 'execution_policy']
	avatar_sprite      string   @[json: 'avatar_sprite'; omitempty]
	avatar_accent      string   @[json: 'avatar_accent'; omitempty]
}

pub struct ManifestAutomation {
pub:
	id              string
	project_id      string @[json: 'project_id'; omitempty]
	name            string
	schedule        string @[omitempty]
	trigger_kind    string @[json: 'trigger_kind']
	mode            string @[omitempty]
	permission_mode string @[json: 'permission_mode'; omitempty]
	timezone        string @[omitempty]
	prompt          string @[omitempty]
	preset_id       string @[json: 'preset_id'; omitempty]
	enabled         bool
}

pub struct CleanSlateManifest {
pub:
	schema_version int                    @[json: 'schema_version']
	project_groups []ManifestProjectGroup @[json: 'project_groups']
	projects       []ManifestProject
	presets        []ManifestPreset
	automations    []ManifestAutomation
}

pub struct ManifestApplyResult {
pub:
	ok             bool
	project_groups int @[json: 'project_groups']
	projects       int
	presets        int
	automations    int
}

pub struct ArtifactGCInput {
pub:
	days ?int @[omitempty]
}

pub struct ArtifactGCResult {
pub:
	ok              bool
	days            int
	cache_dir       string @[json: 'cache_dir']
	deleted_files   int    @[json: 'deleted_files']
	reclaimed_bytes u64    @[json: 'reclaimed_bytes']
}

pub struct SocialPolicy {
pub:
	id               string
	blocked_patterns []string @[json: 'blocked_patterns']
	require_approval bool     @[json: 'require_approval']
	paused           bool
	updated_at       i64 @[json: 'updated_at']
}

pub struct SocialPolicyInput {
pub:
	blocked_patterns []string @[json: 'blocked_patterns'; omitempty]
	require_approval ?bool    @[json: 'require_approval'; omitempty]
	paused           ?bool    @[omitempty]
}

pub struct SocialPolicyResponse {
pub:
	ok     bool
	policy SocialPolicy
}

// --- Deterministic Manifest Export & Idempotent Apply ---

fn (mut store Store) export_clean_slate_manifest() !CleanSlateManifest {
	mut groups := store.list_project_groups()!
	groups.sort(a.id < b.id)
	mut m_groups := []ManifestProjectGroup{cap: groups.len}
	for g in groups {
		m_groups << ManifestProjectGroup{
			id:          g.id
			name:        g.name
			description: g.description
		}
	}

	mut projects := store.list_universal_projects('')!
	projects.sort(a.id < b.id)
	mut m_projects := []ManifestProject{cap: projects.len}
	for p in projects {
		m_projects << ManifestProject{
			id:                p.id
			name:              p.name
			target:            p.target
			kind:              p.kind
			group_id:          p.group_id
			public_visibility: p.public_visibility
			social_enabled:    p.social_enabled
			memory_enabled:    p.memory_enabled
			memory_file_sync:  p.memory_file_sync
			repositories:      p.repositories
			directories:       p.directories
			websites:          p.websites
			brand_id:          p.brand_id
			social_accounts:   p.social_accounts
			knowledge_paths:   p.knowledge_paths
			goal_ids:          p.goal_ids
			intent_ids:        p.intent_ids
			person_ids:        p.person_ids
			permission_scope:  p.permission_scope
			denied_patterns:   p.denied_patterns
		}
	}

	mut presets := store.list_presets(false)!
	presets.sort(a.id < b.id)
	mut m_presets := []ManifestPreset{cap: presets.len}
	for pr in presets {
		m_presets << ManifestPreset{
			id:                 pr.id
			name:               pr.name
			role:               pr.role
			goal:               pr.goal
			system_prompt:      pr.system_prompt
			harness:            pr.harness
			preferred_provider: pr.preferred_provider
			preferred_model:    pr.preferred_model
			cli_flags:          pr.cli_flags
			skills:             pr.skills
			mcp_servers:        pr.mcp_servers
			execution_policy:   pr.execution_policy
			avatar_sprite:      pr.avatar_sprite
			avatar_accent:      pr.avatar_accent
		}
	}

	mut autos := store.list_automations('')!
	autos.sort(a.id < b.id)
	mut m_autos := []ManifestAutomation{cap: autos.len}
	for a in autos {
		m_autos << ManifestAutomation{
			id:              a.id
			project_id:      a.project_id
			name:            a.name
			schedule:        a.schedule
			trigger_kind:    a.trigger_kind
			mode:            a.mode
			permission_mode: a.permission_mode
			timezone:        a.timezone
			prompt:          a.prompt
			preset_id:       a.preset_id
			enabled:         a.enabled
		}
	}

	return CleanSlateManifest{
		schema_version: 1
		project_groups: m_groups
		projects:       m_projects
		presets:        m_presets
		automations:    m_autos
	}
}

fn yaml_quote_str(s string) string {
	return json2.encode(s)
}

fn yaml_inline_string_list(items []string) string {
	if items.len == 0 {
		return '[]'
	}
	mut parts := []string{cap: items.len}
	for item in items {
		parts << yaml_quote_str(item)
	}
	return '[${parts.join(', ')}]'
}

fn encode_clean_slate_manifest_yaml(m CleanSlateManifest) string {
	mut lines := ['schema_version: ${m.schema_version}']
	if m.project_groups.len == 0 {
		lines << 'project_groups: []'
	} else {
		lines << 'project_groups:'
		for g in m.project_groups {
			lines << '  - id: ${yaml_quote_str(g.id)}'
			lines << '    name: ${yaml_quote_str(g.name)}'
			if g.description.len > 0 {
				lines << '    description: ${yaml_quote_str(g.description)}'
			}
		}
	}
	if m.projects.len == 0 {
		lines << 'projects: []'
	} else {
		lines << 'projects:'
		for p in m.projects {
			lines << '  - id: ${yaml_quote_str(p.id)}'
			lines << '    name: ${yaml_quote_str(p.name)}'
			lines << '    target: ${yaml_quote_str(p.target)}'
			lines << '    kind: ${yaml_quote_str(p.kind)}'
			if p.group_id.len > 0 {
				lines << '    group_id: ${yaml_quote_str(p.group_id)}'
			}
			lines << '    public_visibility: ${yaml_quote_str(p.public_visibility)}'
			if p.social_enabled {
				lines << '    social_enabled: true'
			}
			lines << '    memory_enabled: ${p.memory_enabled}'
			lines << '    memory_file_sync: ${p.memory_file_sync}'
			if p.directories.len > 0 {
				lines << '    directories: ${yaml_inline_string_list(p.directories)}'
			}
			if p.websites.len > 0 {
				lines << '    websites: ${yaml_inline_string_list(p.websites)}'
			}
			if p.brand_id.len > 0 {
				lines << '    brand_id: ${yaml_quote_str(p.brand_id)}'
			}
			if p.social_accounts.len > 0 {
				lines << '    social_accounts: ${yaml_inline_string_list(p.social_accounts)}'
			}
			if p.knowledge_paths.len > 0 {
				lines << '    knowledge_paths: ${yaml_inline_string_list(p.knowledge_paths)}'
			}
			if p.goal_ids.len > 0 {
				lines << '    goal_ids: ${yaml_inline_string_list(p.goal_ids)}'
			}
			if p.intent_ids.len > 0 {
				lines << '    intent_ids: ${yaml_inline_string_list(p.intent_ids)}'
			}
			if p.person_ids.len > 0 {
				lines << '    person_ids: ${yaml_inline_string_list(p.person_ids)}'
			}
			if p.permission_scope.len > 0 {
				lines << '    permission_scope: ${yaml_inline_string_list(p.permission_scope)}'
			}
			if p.denied_patterns.len > 0 {
				lines << '    denied_patterns: ${yaml_inline_string_list(p.denied_patterns)}'
			}
		}
	}
	if m.presets.len == 0 {
		lines << 'presets: []'
	} else {
		lines << 'presets:'
		for pr in m.presets {
			lines << '  - id: ${yaml_quote_str(pr.id)}'
			lines << '    name: ${yaml_quote_str(pr.name)}'
			if pr.role.len > 0 {
				lines << '    role: ${yaml_quote_str(pr.role)}'
			}
			if pr.goal.len > 0 {
				lines << '    goal: ${yaml_quote_str(pr.goal)}'
			}
			if pr.system_prompt.len > 0 {
				lines << '    system_prompt: ${yaml_quote_str(pr.system_prompt)}'
			}
			if pr.harness.len > 0 {
				lines << '    harness: ${yaml_quote_str(pr.harness)}'
			}
			if pr.preferred_provider.len > 0 {
				lines << '    preferred_provider: ${yaml_quote_str(pr.preferred_provider)}'
			}
			if pr.preferred_model.len > 0 {
				lines << '    preferred_model: ${yaml_quote_str(pr.preferred_model)}'
			}
			lines << '    cli_flags: ${yaml_inline_string_list(pr.cli_flags)}'
			lines << '    skills: ${yaml_inline_string_list(pr.skills)}'
			lines << '    mcp_servers: ${yaml_inline_string_list(pr.mcp_servers)}'
			lines << '    execution_policy: ${yaml_quote_str(pr.execution_policy)}'
		}
	}
	if m.automations.len == 0 {
		lines << 'automations: []'
	} else {
		lines << 'automations:'
		for a in m.automations {
			lines << '  - id: ${yaml_quote_str(a.id)}'
			if a.project_id.len > 0 {
				lines << '    project_id: ${yaml_quote_str(a.project_id)}'
			}
			lines << '    name: ${yaml_quote_str(a.name)}'
			if a.schedule.len > 0 {
				lines << '    schedule: ${yaml_quote_str(a.schedule)}'
			}
			lines << '    trigger_kind: ${yaml_quote_str(a.trigger_kind)}'
			if a.mode.len > 0 {
				lines << '    mode: ${yaml_quote_str(a.mode)}'
			}
			if a.permission_mode.len > 0 {
				lines << '    permission_mode: ${yaml_quote_str(a.permission_mode)}'
			}
			if a.timezone.len > 0 {
				lines << '    timezone: ${yaml_quote_str(a.timezone)}'
			}
			if a.prompt.len > 0 {
				lines << '    prompt: ${yaml_quote_str(a.prompt)}'
			}
			if a.preset_id.len > 0 {
				lines << '    preset_id: ${yaml_quote_str(a.preset_id)}'
			}
			lines << '    enabled: ${a.enabled}'
		}
	}
	lines << ''
	return lines.join('\n')
}

fn (mut store Store) apply_clean_slate_manifest(manifest CleanSlateManifest) !ManifestApplyResult {
	mut g_count := 0
	for g in manifest.project_groups {
		_ = store.upsert_project_group(ProjectGroupInput{
			id:          g.id
			name:        g.name
			description: g.description
		}, g.id)!
		g_count++
	}
	mut p_count := 0
	for p in manifest.projects {
		_ = store.upsert_universal_project(UniversalProject{
			id:                p.id
			name:              p.name
			target:            p.target
			kind:              p.kind
			group_id:          p.group_id
			public_visibility: p.public_visibility
			social_enabled:    p.social_enabled
			memory_enabled:    p.memory_enabled
			memory_file_sync:  p.memory_file_sync
			repositories:      p.repositories
			directories:       p.directories
			websites:          p.websites
			brand_id:          p.brand_id
			social_accounts:   p.social_accounts
			knowledge_paths:   p.knowledge_paths
			goal_ids:          p.goal_ids
			intent_ids:        p.intent_ids
			person_ids:        p.person_ids
			permission_scope:  p.permission_scope
			denied_patterns:   p.denied_patterns
		})!
		p_count++
	}
	mut pr_count := 0
	for pr in manifest.presets {
		_ = store.upsert_preset(PresetInput{
			id:                 pr.id
			name:               pr.name
			role:               pr.role
			goal:               pr.goal
			system_prompt:      pr.system_prompt
			harness:            pr.harness
			preferred_provider: pr.preferred_provider
			preferred_model:    pr.preferred_model
			cli_flags:          pr.cli_flags
			skills:             pr.skills
			mcp_servers:        pr.mcp_servers
			execution_policy:   pr.execution_policy
			avatar_sprite:      pr.avatar_sprite
			avatar_accent:      pr.avatar_accent
		}, pr.id)!
		pr_count++
	}
	mut a_count := 0
	for a in manifest.automations {
		_ = store.upsert_automation(AutomationInput{
			id:              a.id
			project_id:      a.project_id
			name:            a.name
			schedule:        a.schedule
			trigger_kind:    a.trigger_kind
			mode:            a.mode
			permission_mode: a.permission_mode
			timezone:        a.timezone
			prompt:          a.prompt
			preset_id:       a.preset_id
			enabled:         a.enabled
		}, a.id)!
		a_count++
	}
	return ManifestApplyResult{
		ok:             true
		project_groups: g_count
		projects:       p_count
		presets:        pr_count
		automations:    a_count
	}
}

// --- Artifact Cache TTL Garbage Collection ---

fn default_artifact_cache_dir() string {
	cache_base := os.getenv_opt('VEASEL_CACHE_DIR') or {
		os.join_path(os.home_dir(), '.cache', 'veasel')
	}
	return os.join_path(cache_base, 'artifacts')
}

fn sweep_artifact_dir_recursive(dir string, cutoff_unix i64, mut deleted_files &int, mut reclaimed_bytes &u64) {
	entries := os.ls(dir) or { return }
	for entry in entries {
		full := os.join_path(dir, entry)
		if os.is_link(full) {
			continue
		}
		if os.is_dir(full) {
			sweep_artifact_dir_recursive(full, cutoff_unix, mut deleted_files, mut reclaimed_bytes)
			remaining := os.ls(full) or { []string{} }
			if remaining.len == 0 {
				os.rmdir(full) or {}
			}
			continue
		}
		if os.is_file(full) {
			mtime := os.file_last_mod_unix(full)
			if mtime <= cutoff_unix {
				size := os.file_size(full)
				os.rm(full) or { continue }
				deleted_files++
				reclaimed_bytes += size
			}
		}
	}
}

fn run_artifact_gc(artifacts_dir string, ttl_days int) ArtifactGCResult {
	clamped_days := if ttl_days < 0 { 0 } else { ttl_days }
	if !os.is_dir(artifacts_dir) || os.is_link(artifacts_dir) {
		return ArtifactGCResult{
			ok:              true
			days:            clamped_days
			cache_dir:       artifacts_dir
			deleted_files:   0
			reclaimed_bytes: 0
		}
	}
	cutoff_unix := time.utc().unix() - i64(clamped_days) * 86400
	mut deleted_files := 0
	mut reclaimed_bytes := u64(0)
	sweep_artifact_dir_recursive(artifacts_dir, cutoff_unix, mut &deleted_files, mut &reclaimed_bytes)
	return ArtifactGCResult{
		ok:              true
		days:            clamped_days
		cache_dir:       artifacts_dir
		deleted_files:   deleted_files
		reclaimed_bytes: reclaimed_bytes
	}
}

// --- SQLite Social Policy (Fail-Closed Private Repo Blocks) ---

fn merge_mandatory_social_blocks(patterns []string) []string {
	mut out := []string{}
	for pat in mandatory_social_blocked_patterns {
		out << pat
	}
	for pat in patterns {
		trimmed := pat.trim_space()
		if trimmed.len > 0 && trimmed !in out {
			out << trimmed
		}
	}
	return out
}

fn (mut store Store) get_social_policy() !SocialPolicy {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, blocked_patterns_json, require_approval, paused, updated_at FROM social_policy WHERE id = ?',
		'default')!
	if rows.len != 1 {
		return SocialPolicy{
			id:               'default'
			blocked_patterns: mandatory_social_blocked_patterns.clone()
			require_approval: true
			paused:           false
			updated_at:       0
		}
	}
	decoded := decode_json_string_list(rows[0].val(1))
	return SocialPolicy{
		id:               rows[0].val(0)
		blocked_patterns: merge_mandatory_social_blocks(decoded)
		require_approval: rows[0].val(2) == '1'
		paused:           rows[0].val(3) == '1'
		updated_at:       rows[0].val(4).i64()
	}
}

fn (mut store Store) update_social_policy(input SocialPolicyInput) !SocialPolicy {
	current := store.get_social_policy()!
	merged_patterns := if input.blocked_patterns.len > 0 {
		merge_mandatory_social_blocks(input.blocked_patterns)
	} else {
		current.blocked_patterns
	}
	require_approval := input.require_approval or { current.require_approval }
	paused := input.paused or { current.paused }
	now_unix := time.utc().unix()
	req_int := if require_approval { '1' } else { '0' }
	paused_int := if paused { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many("INSERT INTO social_policy (id, blocked_patterns_json, require_approval, paused, updated_at) VALUES ('default', ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET blocked_patterns_json = excluded.blocked_patterns_json, require_approval = excluded.require_approval, paused = excluded.paused, updated_at = excluded.updated_at",
		[json2.encode(merged_patterns), req_int, paused_int, now_unix.str()])!
	store.mu.unlock()
	return SocialPolicy{
		id:               'default'
		blocked_patterns: merged_patterns
		require_approval: require_approval
		paused:           paused
		updated_at:       now_unix
	}
}

// --- Manifest, GC, and Social Policy HTTP Routes ---

@['/v1/manifest/export'; get]
pub fn (app &App) export_manifest_route(mut ctx Context) veb.Result {
	format := (ctx.query['format'] or { 'json' }).trim_space().to_lower()
	mut store := app.store
	manifest := store.export_clean_slate_manifest() or {
		return json_server_error(mut ctx, 'Unable to export manifest')
	}
	if format == 'yaml' || format == 'yml' {
		ctx.set_content_type('text/yaml; charset=utf-8')
		return ctx.text(encode_clean_slate_manifest_yaml(manifest))
	}
	return ctx.json(manifest)
}

@['/v1/manifest/apply'; post]
pub fn (app &App) apply_manifest_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_manifest_body_bytes {
		return json_request_error(mut ctx, 'Manifest payload exceeds 512 KiB limit')
	}
	manifest := json2.decode[CleanSlateManifest](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected valid clean-slate manifest JSON')
	}
	mut store := app.store
	result := store.apply_clean_slate_manifest(manifest) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/gc'; post]
pub fn (app &App) gc_route(mut ctx Context) veb.Result {
	mut days := default_gc_ttl_days
	if ctx.req.data.trim_space().len > 0 {
		input := json2.decode[ArtifactGCInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected GC JSON payload')
		}
		if d := input.days {
			days = d
		}
	}
	result := run_artifact_gc(default_artifact_cache_dir(), days)
	return ctx.json(result)
}

@['/v1/social-policy'; get]
pub fn (app &App) get_social_policy_route(mut ctx Context) veb.Result {
	mut store := app.store
	policy := store.get_social_policy() or {
		return json_server_error(mut ctx, 'Unable to read social policy')
	}
	return ctx.json(SocialPolicyResponse{
		ok:     true
		policy: policy
	})
}

@['/v1/social-policy'; put]
pub fn (app &App) update_social_policy_route(mut ctx Context) veb.Result {
	input := json2.decode[SocialPolicyInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected social policy JSON')
	}
	mut store := app.store
	policy := store.update_social_policy(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(SocialPolicyResponse{
		ok:     true
		policy: policy
	})
}
