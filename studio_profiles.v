module main

import db.sqlite
import json2
import os
import time
import veb

const max_studio_profile_file_bytes = 64 * 1024

pub struct StudioProfile {
pub:
	id             string
	name           string
	description    string
	builtin        bool
	enabled        bool
	readiness      string   @[omitempty] // ready-verified | installed-not-configured | missing-deps | disabled
	plugin_refs    []string @[json: 'plugin_refs']
	mcp_refs       []string @[json: 'mcp_refs']
	team_template  string   @[json: 'team_template']
	required_bins  []string @[json: 'required_bins']
	optional_bins  []string @[json: 'optional_bins']
	surfaces       []string
	default_policy string @[json: 'default_policy']
	creative_root  string @[json: 'creative_root'; omitempty]
	updated_at     string @[json: 'updated_at'; omitempty]
}

pub struct StudioListResponse {
pub:
	ok        bool
	workspace string @[omitempty]
	studios   []StudioProfile
}

pub struct StudioResponse {
pub:
	ok     bool
	studio StudioProfile
}

pub struct StudioPatchInput {
pub:
	enabled        ?bool    @[omitempty]
	name           string   @[omitempty]
	description    string   @[omitempty]
	default_policy string   @[json: 'default_policy'; omitempty]
	creative_root  string   @[json: 'creative_root'; omitempty]
	surfaces       []string @[omitempty]
	plugin_refs    []string @[json: 'plugin_refs'; omitempty]
	mcp_refs       []string @[json: 'mcp_refs'; omitempty]
	team_template  string   @[json: 'team_template'; omitempty]
	workspace      string   @[omitempty]
}

pub struct StudioCreateInput {
pub:
	id             string
	name           string
	description    string @[omitempty]
	enabled        bool
	plugin_refs    []string @[json: 'plugin_refs'; omitempty]
	mcp_refs       []string @[json: 'mcp_refs'; omitempty]
	team_template  string   @[json: 'team_template'; omitempty]
	required_bins  []string @[json: 'required_bins'; omitempty]
	optional_bins  []string @[json: 'optional_bins'; omitempty]
	surfaces       []string @[omitempty]
	default_policy string   @[json: 'default_policy'; omitempty]
	creative_root  string   @[json: 'creative_root'; omitempty]
	workspace      string   @[omitempty]
}

pub struct StudioSetupStep {
pub:
	id            string
	kind          string // plugin | mcp | binary | config
	title         string
	status        string // ready | pending | blocked | manual_required
	detail        string
	command       string @[omitempty]
	requires_sudo bool   @[json: 'requires_sudo']
}

pub struct StudioSetupInput {
pub:
	workspace        string      @[omitempty]
	creative_root    string      @[json: 'creative_root'; omitempty]
	apply            bool        @[omitempty]
	allow_community  bool        @[json: 'allow_community'; omitempty]
	accept_dangerous bool        @[json: 'accept_dangerous'; omitempty]
	enable_studio    bool = true @[json: 'enable_studio']
}

pub struct StudioSetupResult {
pub:
	ok              bool
	studio_id       string @[json: 'studio_id']
	applied         bool
	trust_gate      string   @[json: 'trust_gate']
	configured_mcps []string @[json: 'configured_mcps']
	steps           []StudioSetupStep
	studio          StudioProfile
	warnings        []string @[omitempty]
}

pub struct StudioUninstallResult {
pub:
	ok              bool
	studio_id       string @[json: 'studio_id']
	disabled        bool
	removed_mcps    []string @[json: 'removed_mcps']
	preserved_paths []string @[json: 'preserved_paths']
	studio          StudioProfile
}

fn migrate_studio_profiles(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS studio_profiles (
		id TEXT PRIMARY KEY NOT NULL,
		name TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		builtin INTEGER NOT NULL DEFAULT 0 CHECK (builtin IN (0, 1)),
		enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
		config_json TEXT NOT NULL DEFAULT '{}',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (51)')!
	db.commit()!
}

fn builtin_studio_profiles() []StudioProfile {
	return [
		StudioProfile{
			id:             'engineering'
			name:           'Engineering'
			description:    'Lightweight coding agent, repository editing, diff review, LSP, and terminal workflows.'
			builtin:        true
			enabled:        true
			plugin_refs:    ['veasel-essentials']
			mcp_refs:       []string{}
			team_template:  'engineering'
			required_bins:  []string{}
			optional_bins:  ['git', 'rg']
			surfaces:       ['/focus', '/code', '/mission-control', '/world', '/providers', '/library',
				'/terminal', '/people', '/studios']
			default_policy: 'ask'
		},
		StudioProfile{
			id:             'creative-studio'
			name:           'Creative Studio'
			description:    'End-to-end native video, motion, 3D, audio, image, and pixel-art production with editable project files.'
			builtin:        true
			enabled:        false
			plugin_refs:    ['agent-toolkit-creative-studio']
			mcp_refs:       ['kdenlive-mcp', 'blender-mcp']
			team_template:  'creative-social-team'
			required_bins:  ['ffmpeg', 'ffprobe']
			optional_bins:  ['kdenlive', 'melt', 'blender', 'inkscape', 'gimp', 'krita', 'obs',
				'reaper', 'audacity', 'uvx', 'kdenlive-mcp', 'blender-mcp', 'faster-whisper']
			surfaces:       ['/creative']
			default_policy: 'ask'
		},
		StudioProfile{
			id:             'social-studio'
			name:           'Social Studio'
			description:    'Project-aware Community Manager, brand linter, intent stack, review inbox, and bounded loops.'
			builtin:        true
			enabled:        false
			plugin_refs:    ['agent-toolkit-social-studio']
			mcp_refs:       ['xurl']
			team_template:  'creative-social-team'
			required_bins:  []string{}
			optional_bins:  ['xurl', 'gh']
			surfaces:       ['/social']
			default_policy: 'ask'
		},
		StudioProfile{
			id:             'research'
			name:           'Research'
			description:    'Deep repository analysis, documentation synthesis, benchmarks, and ATIF eval tracking.'
			builtin:        true
			enabled:        false
			plugin_refs:    ['agent-toolkit-core']
			mcp_refs:       []string{}
			team_template:  'engineering'
			required_bins:  []string{}
			optional_bins:  ['python3', 'uv']
			surfaces:       ['/mission-control']
			default_policy: 'ask'
		},
		StudioProfile{
			id:             'personal-ops'
			name:           'Personal Ops'
			description:    'Workspace hygiene, scheduled maintenance loops, triage, and durable People coordination.'
			builtin:        true
			enabled:        false
			plugin_refs:    ['agent-toolkit-core']
			mcp_refs:       []string{}
			team_template:  'engineering'
			required_bins:  []string{}
			optional_bins:  ['gh']
			surfaces:       ['/people', '/mission-control']
			default_policy: 'ask'
		},
	]
}

fn is_valid_studio_id(raw string) bool {
	id := if raw.starts_with('custom:') { raw['custom:'.len..] } else { raw }
	if id.len == 0 || id.len > 64 || id in ['.', '..'] {
		return false
	}
	c0 := id[0]
	if !((c0 >= `a` && c0 <= `z`) || (c0 >= `0` && c0 <= `9`)) {
		return false
	}
	for i in 1 .. id.len {
		ch := id[i]
		if !((ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `-` || ch == `_`) {
			return false
		}
	}
	return true
}

fn normalize_studio_id(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.starts_with('custom:') {
		return trimmed['custom:'.len..]
	}
	return trimmed
}

fn studio_workspace_file_path(workspace string, id string) string {
	return os.join_path(workspace, 'studios', '${id}.json')
}

fn validate_studio_policy(policy string) !string {
	trimmed := policy.trim_space()
	if trimmed.len == 0 {
		return 'ask'
	}
	if trimmed !in ['ask', 'auto-edit', 'sandbox-auto'] {
		return error('default_policy must be ask, auto-edit, or sandbox-auto')
	}
	return trimmed
}

struct WorkspaceStudioProfileDisk {
	spec           string   @[json: 'spec']
	id             string   @[json: 'id']
	name           string   @[json: 'name']
	description    string   @[json: 'description']
	enabled        bool     @[json: 'enabled']
	plugin_refs    []string @[json: 'plugin_refs']
	mcp_refs       []string @[json: 'mcp_refs']
	team_template  string   @[json: 'team_template'; omitempty]
	required_bins  []string @[json: 'required_bins']
	optional_bins  []string @[json: 'optional_bins']
	surfaces       []string @[json: 'surfaces']
	default_policy string   @[json: 'default_policy']
	custom_roots   []string @[json: 'custom_roots'; omitempty]
	updated_at     string   @[json: 'updated_at'; omitempty]
}

fn is_builtin_studio_id(id string) bool {
	return id in ['engineering', 'creative-studio', 'social-studio', 'research', 'personal-ops']
}

fn read_workspace_studio_profiles(workspace string) map[string]StudioProfile {
	mut out := map[string]StudioProfile{}
	if workspace.trim_space().len == 0 {
		return out
	}
	resolved_ws := canonical_workspace_root(workspace) or { return out }
	studios_dir := os.join_path(resolved_ws, 'studios')
	if os.is_link(studios_dir) || !os.is_dir(studios_dir) {
		return out
	}
	entries := os.ls(studios_dir) or { return out }
	for entry in entries {
		if !entry.ends_with('.json') {
			continue
		}
		file_path := os.join_path(studios_dir, entry)
		if os.is_link(file_path) || !os.is_file(file_path) {
			continue
		}
		info := os.lstat(file_path) or { continue }
		if info.size > max_studio_profile_file_bytes {
			continue
		}
		raw := os.read_file(file_path) or { continue }
		decoded := json2.decode[StudioProfile](raw) or { continue }
		norm_id := normalize_studio_id(decoded.id)
		if !is_valid_studio_id(norm_id) {
			continue
		}
		mut creative_root := decoded.creative_root.trim_space()
		if creative_root.len == 0 {
			if raw_map := json2.decode[map[string]json2.Any](raw) {
				if roots_any := raw_map['custom_roots'] {
					if roots_any is []json2.Any {
						for r_item in roots_any as []json2.Any {
							if r_item is string && (r_item as string).trim_space().len > 0 {
								creative_root = (r_item as string).trim_space()
								break
							}
						}
					}
				}
			}
		}
		out[norm_id] = StudioProfile{
			...decoded
			id:            norm_id
			builtin:       is_builtin_studio_id(norm_id)
			creative_root: creative_root
		}
	}
	return out
}

fn persist_workspace_studio_profile(workspace string, profile StudioProfile) ! {
	if workspace.trim_space().len == 0 {
		return
	}
	resolved_ws := canonical_workspace_root(workspace)!
	studios_dir := os.join_path(resolved_ws, 'studios')
	if os.is_link(studios_dir) {
		return error('studios directory must not be a symlink')
	}
	ensure_directory(studios_dir)!
	norm_id := normalize_studio_id(profile.id)
	target := studio_workspace_file_path(resolved_ws, norm_id)
	if os.is_link(target) {
		return error('studio profile file must not be a symlink')
	}
	disk_id := if is_builtin_studio_id(norm_id) { norm_id } else { 'custom:${norm_id}' }
	desc := if profile.description.trim_space().len > 0 {
		profile.description.trim_space()
	} else {
		profile.name.trim_space()
	}
	policy := if profile.default_policy in ['ask', 'auto-edit', 'sandbox-auto'] {
		profile.default_policy
	} else {
		'ask'
	}
	custom_roots := if profile.creative_root.trim_space().len > 0 {
		[profile.creative_root.trim_space()]
	} else {
		[]string{}
	}
	disk := WorkspaceStudioProfileDisk{
		spec:           'agent-toolkit/studio-profile@1'
		id:             disk_id
		name:           profile.name.trim_space()
		description:    desc
		enabled:        profile.enabled
		plugin_refs:    profile.plugin_refs
		mcp_refs:       profile.mcp_refs
		team_template:  profile.team_template.trim_space()
		required_bins:  profile.required_bins
		optional_bins:  profile.optional_bins
		surfaces:       profile.surfaces
		default_policy: policy
		custom_roots:   custom_roots
		updated_at:     profile.updated_at.trim_space()
	}
	write_private_file_atomic(target, json2.encode(disk))!
}

fn studio_profile_readiness(profile StudioProfile) string {
	if !profile.enabled {
		return 'disabled'
	}
	for bin in profile.required_bins {
		if os.find_abs_path_of_executable(bin) == none {
			return 'missing-deps'
		}
	}
	if profile.id == 'creative-studio' && profile.creative_root.trim_space().len == 0 {
		return 'installed-not-configured'
	}
	return 'ready-verified'
}

fn (mut store Store) upsert_studio_profile_row(profile StudioProfile) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	builtin_flag := if profile.builtin { '1' } else { '0' }
	enabled_flag := if profile.enabled { '1' } else { '0' }
	cfg_json := json2.encode(profile)
	_ = store.db.exec_param_many('INSERT INTO studio_profiles (id, name, description, builtin, enabled, config_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
		ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, enabled = excluded.enabled, config_json = excluded.config_json, updated_at = CURRENT_TIMESTAMP',
		[profile.id, profile.name, profile.description, builtin_flag, enabled_flag, cfg_json])!
}

fn (mut store Store) delete_custom_studio_profile_row(id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT builtin FROM studio_profiles WHERE id = ?', id)!
	if rows.len > 0 && rows[0].val(0).int() == 1 {
		return error('built-in studio profiles cannot be deleted')
	}
	_ = store.db.exec_param('DELETE FROM studio_profiles WHERE id = ? AND builtin = 0', id)!
	return store.db.get_affected_rows_count() > 0
}

fn (mut store Store) list_studio_profiles(workspace string) ![]StudioProfile {
	mut by_id := map[string]StudioProfile{}
	mut order := []string{}
	for b in builtin_studio_profiles() {
		by_id[b.id] = b
		order << b.id
	}
	// Overlay SQLite persisted state
	store.mu.lock()
	rows := store.db.exec('SELECT id, builtin, enabled, config_json, updated_at FROM studio_profiles ORDER BY id ASC') or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	for row in rows {
		id := normalize_studio_id(row.val(0))
		cfg := json2.decode[StudioProfile](row.val(3)) or { StudioProfile{ id: id } }
		enabled := row.val(2).int() == 1
		if existing := by_id[id] {
			by_id[id] = StudioProfile{
				...existing
				name:           if cfg.name.len > 0 { cfg.name } else { existing.name }
				description:    if cfg.description.len > 0 {
					cfg.description
				} else {
					existing.description
				}
				enabled:        enabled
				default_policy: if cfg.default_policy.len > 0 {
					cfg.default_policy
				} else {
					existing.default_policy
				}
				creative_root:  cfg.creative_root
				surfaces:       if cfg.surfaces.len > 0 { cfg.surfaces } else { existing.surfaces }
				updated_at:     row.val(4)
			}
		} else {
			by_id[id] = StudioProfile{
				...cfg
				id:         id
				builtin:    false
				enabled:    enabled
				updated_at: row.val(4)
			}
			order << id
		}
	}
	// Overlay workspace studios/*.json declarations (workspace overrides enabled/creative_root)
	ws_profiles := read_workspace_studio_profiles(workspace)
	for id, ws_p in ws_profiles {
		if existing := by_id[id] {
			by_id[id] = StudioProfile{
				...existing
				enabled:        ws_p.enabled
				default_policy: if ws_p.default_policy.len > 0 {
					ws_p.default_policy
				} else {
					existing.default_policy
				}
				creative_root:  if ws_p.creative_root.len > 0 {
					ws_p.creative_root
				} else {
					existing.creative_root
				}
				surfaces:       if ws_p.surfaces.len > 0 {
					ws_p.surfaces
				} else {
					existing.surfaces
				}
			}
		} else {
			by_id[id] = StudioProfile{
				...ws_p
				builtin: false
			}
			order << id
		}
	}
	mut result := []StudioProfile{cap: order.len}
	for id in order {
		p := by_id[id]
		result << StudioProfile{
			...p
			readiness: studio_profile_readiness(p)
		}
	}
	return result
}

fn (mut store Store) get_studio_profile(id string, workspace string) !StudioProfile {
	norm := normalize_studio_id(id)
	profiles := store.list_studio_profiles(workspace)!
	for p in profiles {
		if p.id == norm {
			return p
		}
	}
	return error('studio profile not found')
}

fn (app &App) is_studio_enabled(id string) bool {
	mut store := app.store
	p := store.get_studio_profile(id, '') or { return false }
	return p.enabled
}

fn (app &App) studio_setup(id string, input StudioSetupInput) !StudioSetupResult {
	mut store := app.store
	norm := normalize_studio_id(id)
	mut profile := store.get_studio_profile(norm, input.workspace)!
	mut steps := []StudioSetupStep{}
	mut warnings := []string{}
	mut configured_mcps := []string{}
	mut trust_gate := 'first-party'

	// 1. Check plugin_refs against plugins_library.v trust/approval gates
	catalog_path := library_catalog_path()
	if profile.plugin_refs.len > 0 {
		if catalog_path.len > 0 && os.is_file(catalog_path) {
			catalog := load_library_catalog(catalog_path) or { LibraryCatalog{} }
			for ref_id in profile.plugin_refs {
				if entry := catalog.entry(ref_id) {
					installable, reason := library_entry_installable(entry)
					if entry.trust == 'community' || entry.opt_in_required {
						trust_gate = 'community-opt-in'
					}
					if !installable {
						steps << StudioSetupStep{
							id:     'plugin:${ref_id}'
							kind:   'plugin'
							title:  'Install plugin ${ref_id}'
							status: 'blocked'
							detail: reason
						}
						if input.apply {
							return error('plugin ${ref_id} is not installable: ${reason}')
						}
						continue
					}
					if (entry.trust == 'community' || entry.opt_in_required) && !input.allow_community {
						steps << StudioSetupStep{
							id:     'plugin:${ref_id}'
							kind:   'plugin'
							title:  'Approve community plugin ${ref_id}'
							status: 'blocked'
							detail: 'Requires explicit allow_community confirmation (trust=${entry.trust})'
						}
						if input.apply {
							return error('community plugin ${ref_id} requires explicit allow_community approval')
						}
						continue
					}
					if library_has_dangerous_permissions(entry) && !input.accept_dangerous {
						steps << StudioSetupStep{
							id:     'plugin:${ref_id}'
							kind:   'plugin'
							title:  'Approve dangerous permissions for ${ref_id}'
							status: 'blocked'
							detail: 'Requires explicit accept_dangerous acknowledgement'
						}
						if input.apply {
							return error('plugin ${ref_id} requires explicit accept_dangerous approval')
						}
						continue
					}
					if input.apply {
						_ = install_library_entry(app.plugin_directory, store.plugin_links_path(),
							os.dir(catalog_path), entry, LibraryInstallOptions{
								allow_community:  input.allow_community
								accept_dangerous: input.accept_dangerous
								update:           true
								cache_directory:  os.join_path(os.dir(os.real_path(app.plugin_directory)),
									'library-cache')
							}) or {
							warnings << 'Plugin ${ref_id} install deferred: ${err.msg()}'
							PluginLink{}
						}
					}
					steps << StudioSetupStep{
						id:     'plugin:${ref_id}'
						kind:   'plugin'
						title:  'Plugin ${ref_id}'
						status: if input.apply { 'ready' } else { 'pending' }
						detail: 'Trust tier ${entry.trust} verified'
					}
				} else {
					steps << StudioSetupStep{
						id:     'plugin:${ref_id}'
						kind:   'plugin'
						title:  'Plugin ${ref_id}'
						status: 'pending'
						detail: 'Registered from Agent Toolkit catalog (${ref_id})'
					}
				}
			}
		} else {
			for ref_id in profile.plugin_refs {
				if ref_id == 'agent-toolkit-creative-studio' {
					trust_gate = 'community-opt-in'
					if input.apply && !input.allow_community {
						return error('community plugin ${ref_id} requires explicit allow_community approval')
					}
				}
				steps << StudioSetupStep{
					id:     'plugin:${ref_id}'
					kind:   'plugin'
					title:  'Plugin ${ref_id}'
					status: if input.allow_community || trust_gate != 'community-opt-in' {
						if input.apply { 'ready' } else { 'pending' }
					} else {
						'blocked'
					}
					detail: 'Bundled library catalog not present; profile tracks capability reference'
				}
			}
		}
	}

	// 2. Check binaries (never silent sudo!)
	for bin in profile.required_bins {
		if path := os.find_abs_path_of_executable(bin) {
			steps << StudioSetupStep{
				id:     'bin:${bin}'
				kind:   'binary'
				title:  'Required binary ${bin}'
				status: 'ready'
				detail: 'Found at ${path}'
			}
		} else {
			steps << StudioSetupStep{
				id:            'bin:${bin}'
				kind:          'binary'
				title:         'Install required binary ${bin}'
				status:        'manual_required'
				detail:        'Missing required executable ${bin}; install via your OS package manager (never run with silent sudo).'
				command:       'sudo pacman -S ${bin}'
				requires_sudo: true
			}
			if input.apply {
				return error('missing required dependency ${bin}; install it manually before completing setup')
			}
		}
	}

	// 3. Resolve CREATIVE_PROJECT_ROOT and configure studio MCP servers
	mut creative_root := input.creative_root.trim_space()
	if creative_root.len == 0 {
		creative_root = profile.creative_root.trim_space()
	}
	if creative_root.len == 0 && input.workspace.trim_space().len > 0 {
		creative_root = input.workspace.trim_space()
	}
	if norm == 'creative-studio' && creative_root.len > 0 {
		resolved_root := canonical_workspace_root(creative_root) or {
			return error('creative_root must be an existing directory: ${err.msg()}')
		}
		creative_root = resolved_root
	}

	for mcp_name in profile.mcp_refs {
		match mcp_name {
			'kdenlive-mcp' {
				bin_path := os.find_abs_path_of_executable('kdenlive-mcp') or { '' }
				raw_input := ConfiguredMCPServerInput{
					name:      'kdenlive-mcp'
					transport: 'stdio'
					command:   if bin_path.len > 0 { bin_path } else { 'uvx' }
					args:      if bin_path.len > 0 { []string{} } else { ['mcp-kdenlive'] }
					env:       {
						'KDENLIVE_MCP_ALLOWED_ROOTS': creative_project_root_placeholder
					}
					enabled:   true
					scope:     configured_mcp_scope_user
				}
				if creative_root.len == 0 {
					steps << StudioSetupStep{
						id:     'mcp:kdenlive-mcp'
						kind:   'mcp'
						title:  'Configure kdenlive-mcp'
						status: 'blocked'
						detail: 'Set creative_root so CREATIVE_PROJECT_ROOT resolves to a real directory'
					}
					if input.apply {
						return error('creative_root is required to configure kdenlive-mcp without literal CREATIVE_PROJECT_ROOT')
					}
				} else {
					resolved_mcp := resolve_configured_mcp_creative_root(raw_input, creative_root)!
					if input.apply {
						mut mcp_state := app.configured_mcp
						_ = mcp_state.upsert(resolved_mcp)!
						configured_mcps << 'kdenlive-mcp'
					}
					steps << StudioSetupStep{
						id:     'mcp:kdenlive-mcp'
						kind:   'mcp'
						title:  'Configure kdenlive-mcp'
						status: if input.apply { 'ready' } else { 'pending' }
						detail: 'Scoped KDENLIVE_MCP_ALLOWED_ROOTS=${creative_root}'
					}
				}
			}
			'blender-mcp' {
				bin_path := os.find_abs_path_of_executable('blender-mcp') or { '' }
				if bin_path.len == 0 {
					steps << StudioSetupStep{
						id:      'mcp:blender-mcp'
						kind:    'mcp'
						title:   'Optional blender-mcp'
						status:  'manual_required'
						detail:  'Optional 3D MCP not installed on PATH; install with uv tool install blender-mcp if desired'
						command: 'uv tool install blender-mcp'
					}
				} else {
					steps << StudioSetupStep{
						id:     'mcp:blender-mcp'
						kind:   'mcp'
						title:  'Optional blender-mcp'
						status: 'pending'
						detail: 'Available at ${bin_path} (explicit opt-in per project because it runs Python inside Blender)'
					}
				}
			}
			'xurl' {
				bin_path := os.find_abs_path_of_executable('xurl') or { '' }
				if bin_path.len == 0 {
					steps << StudioSetupStep{
						id:     'mcp:xurl'
						kind:   'mcp'
						title:  'Optional xurl X connector'
						status: 'manual_required'
						detail: 'xurl CLI not installed; Social Studio runs in full Draft-Only mode at $0 cost until xurl is installed and OAuth-linked'
					}
				} else {
					if input.apply {
						mut mcp_state := app.configured_mcp
						_ = mcp_state.upsert(ConfiguredMCPServerInput{
							name:      'xurl'
							transport: 'stdio'
							command:   bin_path
							args:      ['mcp']
							enabled:   true
							scope:     configured_mcp_scope_user
						})!
						configured_mcps << 'xurl'
					}
					steps << StudioSetupStep{
						id:     'mcp:xurl'
						kind:   'mcp'
						title:  'Configure xurl MCP'
						status: if input.apply { 'ready' } else { 'pending' }
						detail: 'Found at ${bin_path}'
					}
				}
			}
			else {}
		}
	}

	if input.apply {
		profile = StudioProfile{
			...profile
			enabled:       input.enable_studio
			creative_root: creative_root
			updated_at:    time.utc().format_rfc3339()
		}
		store.upsert_studio_profile_row(profile)!
		if input.workspace.trim_space().len > 0 {
			persist_workspace_studio_profile(input.workspace, profile)!
		}
		store.publish_system_event('studio.updated', EventData{
			studio_id: profile.id
			status:    if profile.enabled { 'enabled' } else { 'disabled' }
		})
	}
	profile = StudioProfile{
		...profile
		readiness: studio_profile_readiness(profile)
	}
	return StudioSetupResult{
		ok:              true
		studio_id:       profile.id
		applied:         input.apply
		trust_gate:      trust_gate
		configured_mcps: configured_mcps
		steps:           steps
		studio:          profile
		warnings:        warnings
	}
}

fn (app &App) studio_uninstall(id string, workspace string) !StudioUninstallResult {
	mut store := app.store
	norm := normalize_studio_id(id)
	mut profile := store.get_studio_profile(norm, workspace)!
	mut removed_mcps := []string{}
	mut mcp_state := app.configured_mcp
	for mcp_name in profile.mcp_refs {
		if _ := mcp_state.get_plugin_server(mcp_name) {
			mcp_state.remove(mcp_name) or {}
			removed_mcps << mcp_name
		}
	}
	profile = StudioProfile{
		...profile
		enabled:    false
		updated_at: time.utc().format_rfc3339()
	}
	store.upsert_studio_profile_row(profile)!
	if workspace.trim_space().len > 0 {
		persist_workspace_studio_profile(workspace, profile)!
	}
	// Non-destructive: user projects, ~/Videos, brands, intents, people, projects.yaml remain untouched.
	mut preserved := [
		os.join_path(os.home_dir(), 'Videos'),
		os.join_path(os.home_dir(), '.ai-workspace', 'people'),
		os.join_path(os.home_dir(), '.ai-workspace', 'brands'),
		os.join_path(os.home_dir(), '.ai-workspace', 'intents'),
		os.join_path(os.home_dir(), '.ai-workspace', 'projects.yaml'),
	]
	if profile.creative_root.len > 0 {
		preserved << profile.creative_root
	}
	store.publish_system_event('studio.updated', EventData{
		studio_id: profile.id
		status:    'uninstalled'
	})
	return StudioUninstallResult{
		ok:              true
		studio_id:       profile.id
		disabled:        true
		removed_mcps:    removed_mcps
		preserved_paths: preserved
		studio:          StudioProfile{
			...profile
			readiness: 'disabled'
		}
	}
}

// --- HTTP API Handlers ---

@['/v1/studios'; get]
pub fn (app &App) list_studios(mut ctx Context) veb.Result {
	workspace := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	mut store := app.store
	studios := store.list_studio_profiles(workspace) or {
		return json_server_error(mut ctx, 'Unable to list studio profiles: ${err.msg()}')
	}
	return ctx.json(StudioListResponse{
		ok:        true
		workspace: workspace
		studios:   studios
	})
}

@['/v1/studios'; post]
pub fn (app &App) create_studio(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_studio_profile_file_bytes {
		return json_request_error(mut ctx, 'Studio profile exceeds 64 KiB limit')
	}
	input := json2.decode[StudioCreateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected studio profile JSON')
	}
	norm := normalize_studio_id(input.id)
	if !is_valid_studio_id(norm) {
		return json_request_error(mut ctx, 'Invalid studio profile id')
	}
	for b in builtin_studio_profiles() {
		if b.id == norm {
			return json_conflict_error(mut ctx, 'Cannot overwrite built-in studio profile via POST')
		}
	}
	name := input.name.trim_space()
	if name.len == 0 || name.len > 128 || name.contains('\0') {
		return json_request_error(mut ctx, 'Studio name must be 1 to 128 characters')
	}
	policy := validate_studio_policy(input.default_policy) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut creative_root := input.creative_root.trim_space()
	if creative_root.len > 0 {
		creative_root = canonical_workspace_root(creative_root) or {
			return json_request_error(mut ctx, 'creative_root must resolve to an existing directory')
		}
	}
	mut profile := StudioProfile{
		id:             norm
		name:           name
		description:    input.description.trim_space()
		builtin:        false
		enabled:        input.enabled
		plugin_refs:    input.plugin_refs
		mcp_refs:       input.mcp_refs
		team_template:  input.team_template.trim_space()
		required_bins:  input.required_bins
		optional_bins:  input.optional_bins
		surfaces:       input.surfaces
		default_policy: policy
		creative_root:  creative_root
		updated_at:     time.utc().format_rfc3339()
	}
	mut store := app.store
	store.upsert_studio_profile_row(profile) or {
		return json_server_error(mut ctx, 'Unable to save studio profile')
	}
	if input.workspace.trim_space().len > 0 {
		persist_workspace_studio_profile(input.workspace, profile) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	store.publish_system_event('studio.updated', EventData{
		studio_id: profile.id
		status:    if profile.enabled { 'enabled' } else { 'created' }
	})
	profile = StudioProfile{
		...profile
		readiness: studio_profile_readiness(profile)
	}
	ctx.res.set_status(.created)
	return ctx.json(StudioResponse{
		ok:     true
		studio: profile
	})
}

@['/v1/studios/:id'; get]
pub fn (app &App) get_studio(mut ctx Context, id string) veb.Result {
	workspace := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	mut store := app.store
	studio := store.get_studio_profile(id, workspace) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'studio profile not found'
		})
	}
	return ctx.json(StudioResponse{
		ok:     true
		studio: studio
	})
}

@['/v1/studios/:id'; patch]
pub fn (app &App) patch_studio(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_studio_profile_file_bytes {
		return json_request_error(mut ctx, 'Studio update exceeds 64 KiB limit')
	}
	input := json2.decode[StudioPatchInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected studio patch JSON')
	}
	workspace := if input.workspace.trim_space().len > 0 {
		input.workspace.trim_space()
	} else {
		ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	}
	mut store := app.store
	existing := store.get_studio_profile(id, workspace) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'studio profile not found'
		})
	}
	next_enabled := input.enabled or { existing.enabled }
	next_policy := if input.default_policy.trim_space().len > 0 {
		validate_studio_policy(input.default_policy) or {
			return json_request_error(mut ctx, err.msg())
		}
	} else {
		existing.default_policy
	}
	mut next_root := existing.creative_root
	if input.creative_root.trim_space().len > 0 {
		next_root = canonical_workspace_root(input.creative_root) or {
			return json_request_error(mut ctx, 'creative_root must resolve to an existing directory')
		}
	}
	next_name := if input.name.trim_space().len > 0 {
		input.name.trim_space()
	} else {
		existing.name
	}
	next_desc := if input.description.trim_space().len > 0 {
		input.description.trim_space()
	} else {
		existing.description
	}
	mut updated := StudioProfile{
		...existing
		name:           next_name
		description:    next_desc
		enabled:        next_enabled
		default_policy: next_policy
		creative_root:  next_root
		surfaces:       if input.surfaces.len > 0 { input.surfaces } else { existing.surfaces }
		plugin_refs:    if input.plugin_refs.len > 0 {
			input.plugin_refs
		} else {
			existing.plugin_refs
		}
		mcp_refs:       if input.mcp_refs.len > 0 { input.mcp_refs } else { existing.mcp_refs }
		team_template:  if input.team_template.trim_space().len > 0 {
			input.team_template.trim_space()
		} else {
			existing.team_template
		}
		updated_at:     time.utc().format_rfc3339()
	}
	store.upsert_studio_profile_row(updated) or {
		return json_server_error(mut ctx, 'Unable to update studio profile')
	}
	if workspace.len > 0 {
		persist_workspace_studio_profile(workspace, updated) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	store.publish_system_event('studio.updated', EventData{
		studio_id: updated.id
		status:    if updated.enabled { 'enabled' } else { 'disabled' }
	})
	updated = StudioProfile{
		...updated
		readiness: studio_profile_readiness(updated)
	}
	return ctx.json(StudioResponse{
		ok:     true
		studio: updated
	})
}

@['/v1/studios/:id'; delete]
pub fn (app &App) delete_studio(mut ctx Context, id string) veb.Result {
	norm := normalize_studio_id(id)
	workspace := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	mut store := app.store
	deleted := store.delete_custom_studio_profile_row(norm) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut removed_ws := false
	if workspace.trim_space().len > 0 {
		if resolved := canonical_workspace_root(workspace) {
			p := studio_workspace_file_path(resolved, norm)
			if os.is_file(p) && !os.is_link(p) {
				os.rm(p) or {}
				removed_ws = true
			}
		}
	}
	if !deleted && !removed_ws {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'custom studio profile not found'
		})
	}
	store.publish_system_event('studio.updated', EventData{
		studio_id: norm
		status:    'deleted'
	})
	return ctx.json({
		'ok':      'true'
		'deleted': norm
	})
}

@['/v1/studios/:id/setup'; post]
pub fn (app &App) setup_studio(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 32_768 {
		return json_request_error(mut ctx, 'Studio setup request exceeds 32 KiB limit')
	}
	mut input := StudioSetupInput{}
	if ctx.req.data.trim_space().len > 0 {
		input = json2.decode[StudioSetupInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected studio setup JSON')
		}
	}
	result := app.studio_setup(id, input) or {
		if err.msg() == 'studio profile not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/studios/:id/uninstall'; post]
pub fn (app &App) uninstall_studio(mut ctx Context, id string) veb.Result {
	mut workspace := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	if ctx.req.data.trim_space().len > 0 && ctx.req.data.len <= 8_192 {
		if body := json2.decode[map[string]json2.Any](ctx.req.data) {
			if ws := body['workspace'] {
				if ws is string && ws.trim_space().len > 0 {
					workspace = ws.trim_space()
				}
			}
		}
	}
	result := app.studio_uninstall(id, workspace) or {
		if err.msg() == 'studio profile not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}
