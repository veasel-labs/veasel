module main

import db.sqlite
import json2
import os
import time

const max_project_file_bytes = 64 * 1024

pub struct ProjectRepositorySpec {
pub:
	name           string
	owner          string @[omitempty]
	path           string
	default_branch string @[json: 'default_branch'; omitempty]
	remote_url     string @[json: 'remote_url'; omitempty]
}

pub struct UniversalProject {
pub:
	id                string
	name              string
	target            string
	workspace_root    string @[json: 'workspace_root'; omitempty]
	status            string // active | missing | archived
	kind              string // engineering | creative | research | product | multidisciplinary
	parent_project_id string @[json: 'parent_project_id'; omitempty]
	workspace         string @[omitempty]
	repositories      []ProjectRepositorySpec
	directories       []string
	websites          []string
	brand_id          string   @[json: 'brand_id'; omitempty]
	social_accounts   []string @[json: 'social_accounts']
	knowledge_paths   []string @[json: 'knowledge_paths']
	goal_ids          []string @[json: 'goal_ids']
	intent_ids        []string @[json: 'intent_ids']
	person_ids        []string @[json: 'person_ids']
	public_visibility string   @[json: 'public_visibility'] // private | public | internal | unlisted
	social_enabled    bool     @[json: 'social_enabled']
	group_id          string   @[json: 'group_id'; omitempty]
	memory_enabled    bool     @[json: 'memory_enabled']
	memory_file_sync  bool     @[json: 'memory_file_sync']
	permission_scope  []string @[json: 'permission_scope']
	denied_patterns   []string @[json: 'denied_patterns'; omitempty]
	updated_at        string   @[json: 'updated_at']
}

pub struct ProjectListResponse {
pub:
	ok        bool
	workspace string @[omitempty]
	projects  []UniversalProject
}

pub struct ProjectResponse {
pub:
	ok      bool
	project UniversalProject
}

fn migrate_universal_projects(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS projects (
		id TEXT PRIMARY KEY NOT NULL,
		workspace TEXT NOT NULL DEFAULT '',
		name TEXT NOT NULL,
		kind TEXT NOT NULL DEFAULT 'engineering' CHECK (kind IN ('engineering', 'creative', 'research', 'product', 'multidisciplinary')),
		parent_project_id TEXT NOT NULL DEFAULT '',
		target TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'active',
		public_visibility TEXT NOT NULL DEFAULT 'private' CHECK (public_visibility IN ('private', 'public', 'internal', 'unlisted')),
		social_enabled INTEGER NOT NULL DEFAULT 0 CHECK (social_enabled IN (0, 1)),
		config_json TEXT NOT NULL DEFAULT '{}',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS projects_workspace_idx ON projects (workspace, name)')!
	db.exec("CREATE TABLE IF NOT EXISTS project_links (
		project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
		link_kind TEXT NOT NULL,
		link_id TEXT NOT NULL,
		metadata_json TEXT NOT NULL DEFAULT '{}',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (project_id, link_kind, link_id)
	)")!
	add_column_if_missing(db, 'creative_projects', 'project_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'goal_admissions', 'project_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'intents', 'project_id', "TEXT NOT NULL DEFAULT ''")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (56)')!
	db.commit()!
}

fn is_valid_project_kind(kind string) bool {
	return kind in ['engineering', 'creative', 'research', 'product', 'multidisciplinary']
}

fn is_valid_project_visibility(vis string) bool {
	return vis in ['private', 'public', 'internal', 'unlisted']
}

fn expand_project_path(raw_path string, workspace string) string {
	trimmed := raw_path.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	expanded := if trimmed == '~' || trimmed.starts_with('~/') {
		os.expand_tilde_to_home(trimmed)
	} else {
		trimmed
	}
	if !os.is_abs_path(expanded) && workspace.trim_space().len > 0 {
		joined := os.join_path(workspace.trim_space(), expanded)
		if os.exists(joined) {
			return joined
		}
	}
	return expanded
}

fn json_any_string(m map[string]json2.Any, key string) string {
	if v := m[key] {
		if v is string {
			return (v as string).trim_space()
		}
	}
	return ''
}

fn json_any_bool(m map[string]json2.Any, key string, fallback bool) bool {
	if v := m[key] {
		if v is bool {
			return v as bool
		}
	}
	return fallback
}

fn json_any_string_list(v json2.Any) []string {
	mut out := []string{}
	if v is []json2.Any {
		for item in v as []json2.Any {
			if item is string {
				s := (item as string).trim_space()
				if s.len > 0 && s !in out {
					out << s
				}
			}
		}
	}
	return out
}

fn parse_universal_project_json(raw string, workspace string) !UniversalProject {
	m := json2.decode[map[string]json2.Any](raw)!
	ws := if workspace.trim_space().len > 0 {
		workspace.trim_space()
	} else {
		json_any_string(m, 'workspace')
	}
	mut repos := []ProjectRepositorySpec{}
	if r_any := m['repositories'] {
		if r_any is []json2.Any {
			for item in r_any as []json2.Any {
				if item is string {
					rp := expand_project_path(item as string, ws)
					if rp.len > 0 {
						repos << ProjectRepositorySpec{
							name: os.file_name(rp)
							path: rp
						}
					}
				} else if item is map[string]json2.Any {
					rm := item as map[string]json2.Any
					slug := json_any_string(rm, 'slug')
					mut owner := json_any_string(rm, 'owner')
					mut name := json_any_string(rm, 'name')
					if slug.contains('/') {
						parts := slug.split('/')
						if owner.len == 0 && parts.len >= 1 {
							owner = parts[0].trim_space()
						}
						if name.len == 0 && parts.len >= 2 {
							name = parts[1..].join('/').trim_space()
						}
					}
					rp := expand_project_path(json_any_string(rm, 'path'), ws)
					if name.len == 0 {
						name = if rp.len > 0 { os.file_name(rp) } else { slug }
					}
					remote_url := if json_any_string(rm, 'remote_url').len > 0 {
						json_any_string(rm, 'remote_url')
					} else {
						json_any_string(rm, 'url')
					}
					repos << ProjectRepositorySpec{
						name:           name
						owner:          owner
						path:           rp
						default_branch: json_any_string(rm, 'default_branch')
						remote_url:     remote_url
					}
				}
			}
		}
	}
	mut dirs := []string{}
	if d_any := m['directories'] {
		if d_any is []json2.Any {
			for item in d_any as []json2.Any {
				mut dp := ''
				if item is string {
					dp = expand_project_path(item as string, ws)
				} else if item is map[string]json2.Any {
					dp = expand_project_path(json_any_string(item as map[string]json2.Any,
						'path'), ws)
				}
				if dp.len > 0 && dp !in dirs {
					dirs << dp
				}
			}
		}
	}
	mut social_accounts := []string{}
	if s_any := m['social_accounts'] {
		if s_any is []json2.Any {
			for item in s_any as []json2.Any {
				if item is string {
					sa := (item as string).trim_space()
					if sa.len > 0 && sa !in social_accounts {
						social_accounts << sa
					}
				} else if item is map[string]json2.Any {
					sm := item as map[string]json2.Any
					plat := json_any_string(sm, 'platform').to_lower()
					acc := if json_any_string(sm, 'account_ref').len > 0 {
						json_any_string(sm, 'account_ref')
					} else {
						json_any_string(sm, 'handle')
					}
					formatted := if plat.len > 0 && acc.len > 0 {
						'${plat}:${acc}'
					} else if acc.len > 0 {
						acc
					} else {
						plat
					}
					if formatted.len > 0 && formatted !in social_accounts {
						social_accounts << formatted
					}
				}
			}
		}
	}
	mut websites := []string{}
	if w_any := m['websites'] {
		if w_any is []json2.Any {
			for item in w_any as []json2.Any {
				mut wu := ''
				if item is string {
					wu = (item as string).trim_space()
				} else if item is map[string]json2.Any {
					wu = json_any_string(item as map[string]json2.Any, 'url')
				}
				if wu.len > 0 && wu !in websites {
					websites << wu
				}
			}
		}
	}
	mut perm_scope := []string{}
	mut denied_patterns := []string{}
	if dp_any := m['denied_patterns'] {
		for pat in json_any_string_list(dp_any) {
			if pat !in denied_patterns {
				denied_patterns << pat
			}
		}
	}
	if ps_any := m['permission_scope'] {
		if ps_any is []json2.Any {
			perm_scope = json_any_string_list(ps_any)
		} else if ps_any is map[string]json2.Any {
			pm := ps_any as map[string]json2.Any
			if eff_any := pm['allowed_effects'] {
				for eff in json_any_string_list(eff_any) {
					if eff !in perm_scope {
						perm_scope << eff
					}
				}
			}
			if eff2_any := pm['effects'] {
				for eff in json_any_string_list(eff2_any) {
					if eff !in perm_scope {
						perm_scope << eff
					}
				}
			}
			if roots_any := pm['allowed_roots'] {
				for root_raw in json_any_string_list(roots_any) {
					rp := expand_project_path(root_raw, ws)
					if rp.len > 0 && rp !in dirs {
						dirs << rp
					}
				}
			}
			if dp2_any := pm['denied_patterns'] {
				for pat in json_any_string_list(dp2_any) {
					if pat !in denied_patterns {
						denied_patterns << pat
					}
				}
			}
		}
	}
	mut knowledge_paths := []string{}
	if kp_any := m['knowledge_paths'] {
		for kp in json_any_string_list(kp_any) {
			expanded_kp := if kp == '~' || kp.starts_with('~/') {
				os.expand_tilde_to_home(kp)
			} else {
				kp
			}
			if expanded_kp.len > 0 && expanded_kp !in knowledge_paths {
				knowledge_paths << expanded_kp
			}
		}
	}
	mut goal_ids := []string{}
	if g_any := m['goal_ids'] {
		goal_ids = json_any_string_list(g_any)
	}
	mut intent_ids := []string{}
	if i_any := m['intent_ids'] {
		intent_ids = json_any_string_list(i_any)
	}
	mut person_ids := []string{}
	if p_any := m['person_ids'] {
		person_ids = json_any_string_list(p_any)
	}
	target := expand_project_path(json_any_string(m, 'target'), ws)
	return UniversalProject{
		id:                json_any_string(m, 'id')
		name:              json_any_string(m, 'name')
		target:            target
		status:            json_any_string(m, 'status')
		kind:              json_any_string(m, 'kind')
		parent_project_id: json_any_string(m, 'parent_project_id')
		workspace:         ws
		repositories:      repos
		directories:       dirs
		websites:          websites
		brand_id:          json_any_string(m, 'brand_id')
		social_accounts:   social_accounts
		knowledge_paths:   knowledge_paths
		goal_ids:          goal_ids
		intent_ids:        intent_ids
		person_ids:        person_ids
		public_visibility: json_any_string(m, 'public_visibility')
		social_enabled:    json_any_bool(m, 'social_enabled', false)
		group_id:          json_any_string(m, 'group_id')
		memory_enabled:    json_any_bool(m, 'memory_enabled', false)
		memory_file_sync:  json_any_bool(m, 'memory_file_sync', false)
		permission_scope:  perm_scope
		denied_patterns:   denied_patterns
		updated_at:        json_any_string(m, 'updated_at')
	}
}

fn is_private_project_pattern(text string) bool {
	low := text.trim_space().to_lower()
	if low.len == 0 {
		return false
	}
	return low.contains('nanlabs') || low.contains('skypiea') || low.contains('.audit-private')
}

fn sanitize_universal_project(p UniversalProject) !UniversalProject {
	clean_name := p.name.trim_space()
	if clean_name.len == 0 || clean_name.len > 128 || has_control_or_nul(clean_name) {
		return error('project name must be 1 to 128 characters')
	}
	id := if p.id.trim_space().len > 0 {
		p.id.trim_space().to_lower()
	} else {
		person_slugify(clean_name)
	}
	if !is_valid_person_slug(id) {
		return error('project id must be a valid slug')
	}
	kind := if p.kind.trim_space().len > 0 {
		p.kind.trim_space().to_lower()
	} else {
		'engineering'
	}
	if !is_valid_project_kind(kind) {
		return error('invalid project kind: ${kind}')
	}
	mut vis := if p.public_visibility.trim_space().len > 0 {
		p.public_visibility.trim_space().to_lower()
	} else {
		'private'
	}
	if !is_valid_project_visibility(vis) {
		return error('public_visibility must be private, public, internal, or unlisted')
	}
	mut social_ok := p.social_enabled && vis == 'public'
	mut is_priv := is_private_project_pattern(id) || is_private_project_pattern(clean_name)
		|| is_private_project_pattern(p.target)
	mut clean_repos := []ProjectRepositorySpec{}
	for r in p.repositories {
		rp := r.path.trim_space()
		if rp.len > 0 {
			if rp.contains('\0') {
				return error('repository path contains NUL byte')
			}
			if is_private_project_pattern(rp) || is_private_project_pattern(r.name)
				|| is_private_project_pattern(r.owner) {
				is_priv = true
			}
		}
		clean_repos << ProjectRepositorySpec{
			name:           if r.name.trim_space().len > 0 {
				r.name.trim_space()
			} else {
				os.file_name(rp)
			}
			owner:          r.owner.trim_space()
			path:           if rp.len > 0 && os.exists(rp) && !os.is_link(rp) {
				os.real_path(rp)
			} else {
				rp
			}
			default_branch: r.default_branch.trim_space()
			remote_url:     r.remote_url.trim_space()
		}
	}
	mut clean_dirs := []string{}
	for d in p.directories {
		td := d.trim_space()
		if td.len == 0 || td.contains('\0') {
			continue
		}
		if is_private_project_pattern(td) {
			is_priv = true
		}
		resolved := if os.is_dir(td) { os.real_path(td) } else { td }
		if resolved !in clean_dirs {
			clean_dirs << resolved
		}
	}
	if is_priv {
		vis = 'private'
		social_ok = false
	}
	mut target := p.target.trim_space()
	if target.len == 0 {
		if clean_repos.len > 0 && clean_repos[0].path.len > 0 {
			target = clean_repos[0].path
		} else if clean_dirs.len > 0 {
			target = clean_dirs[0]
		}
	} else if os.exists(target) {
		target = os.real_path(target)
	}
	status := if p.status.trim_space().len > 0 {
		p.status.trim_space().to_lower()
	} else if target.len > 0 && !os.exists(target) {
		'missing'
	} else {
		'active'
	}
	ws := if p.workspace.trim_space().len > 0 {
		canonical_workspace_root(p.workspace) or { p.workspace.trim_space() }
	} else {
		''
	}
	if p.brand_id.len > 0 && contains_secret_like_token(p.brand_id) {
		return error('project fields must not contain secrets')
	}
	mut perm_scope := p.permission_scope.clone()
	if perm_scope.len == 0 {
		perm_scope = if clean_repos.len > 0 {
			['repository.read', 'repository.write', 'workspace.read']
		} else {
			['workspace.read', 'workspace.write']
		}
	}
	mut clean_denied := []string{}
	for pat in p.denied_patterns {
		tp := pat.trim_space().to_lower()
		if tp.len > 0 && !has_control_or_nul(tp) && tp !in clean_denied {
			clean_denied << tp
		}
	}
	return UniversalProject{
		id:                id
		name:              clean_name
		target:            target
		status:            status
		kind:              kind
		parent_project_id: p.parent_project_id.trim_space()
		workspace:         ws
		repositories:      clean_repos
		directories:       clean_dirs
		websites:          p.websites.filter(it.trim_space().len > 0)
		brand_id:          p.brand_id.trim_space()
		social_accounts:   p.social_accounts.filter(it.trim_space().len > 0)
		knowledge_paths:   p.knowledge_paths.filter(it.trim_space().len > 0)
		goal_ids:          p.goal_ids.filter(it.trim_space().len > 0)
		intent_ids:        p.intent_ids.filter(it.trim_space().len > 0)
		person_ids:        p.person_ids.filter(it.trim_space().len > 0)
		public_visibility: vis
		social_enabled:    social_ok
		group_id:          p.group_id.trim_space().to_lower()
		memory_enabled:    p.memory_enabled
		memory_file_sync:  p.memory_file_sync
		permission_scope:  perm_scope
		denied_patterns:   clean_denied
		updated_at:        if p.updated_at.len > 0 {
			p.updated_at
		} else {
			time.utc().format_rfc3339()
		}
	}
}

fn persist_workspace_project_json(workspace string, p UniversalProject) ! {
	ws := canonical_workspace_root(workspace)!
	proj_dir := os.join_path(ws, 'projects')
	if os.is_link(proj_dir) {
		return error('projects directory must not be a symlink')
	}
	ensure_directory(proj_dir)!
	target := os.join_path(proj_dir, '${p.id}.json')
	if os.is_link(target) {
		return error('project manifest must not be a symlink')
	}
	encoded := json2.encode(p)
	if encoded.len > max_project_file_bytes {
		return error('project manifest exceeds 64 KiB limit')
	}
	write_private_file_atomic(target, encoded + '\n')!
}

fn is_valid_workspace_project_slug(slug string) bool {
	if slug.len == 0 || slug.len > 128 {
		return false
	}
	if slug == '.' || slug == '..' || slug.contains('..') {
		return false
	}
	first := slug[0]
	if !((first >= `a` && first <= `z`) || (first >= `0` && first <= `9`)) {
		return false
	}
	for ch in slug {
		ok := (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `.` || ch == `_`
			|| ch == `-`
		if !ok {
			return false
		}
	}
	return true
}

fn project_needs_workspace_root(project UniversalProject) bool {
	return project.repositories.len > 1
		|| (project.repositories.len >= 1 && project.directories.len >= 1)
}

fn store_data_dir(store &Store) string {
	if store == unsafe { nil } {
		return ''
	}
	clean_path := store.path.trim_space()
	if clean_path.len == 0 || clean_path == ':memory:' {
		return ''
	}
	return os.dir(clean_path)
}

fn project_workspace_root_path(data_dir string, project_id string) !string {
	clean_data := data_dir.trim_space()
	if clean_data.len == 0 || clean_data.contains('\0') {
		return error('data_dir is required for project workspace root')
	}
	slug := project_id.trim_space().to_lower()
	if !is_valid_workspace_project_slug(slug) {
		return error('invalid project workspace slug: "${project_id}"')
	}
	workspaces_dir := os.join_path(clean_data, 'workspaces')
	ws_root := os.join_path(workspaces_dir, slug)
	norm_parent := workspaces_dir.replace('\\', '/').trim_right('/')
	norm_root := ws_root.replace('\\', '/').trim_right('/')
	if !norm_root.starts_with(norm_parent + '/') || os.file_name(ws_root) != slug {
		return error('project workspace root escapes workspaces directory')
	}
	return ws_root
}

fn sanitize_workspace_link_name(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	mut leaf := trimmed
	if leaf.contains('/') || leaf.contains('\\') {
		parts := leaf.replace('\\', '/').split('/').filter(it.trim_space().len > 0)
		if parts.len == 0 {
			return ''
		}
		leaf = parts[parts.len - 1].trim_space()
	}
	mut buf := []u8{cap: leaf.len}
	for ch in leaf {
		if (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
			|| ch == `.` || ch == `_` || ch == `-` {
			buf << ch
		} else {
			buf << `-`
		}
	}
	cleaned := buf.bytestr().trim('.-')
	if cleaned.len == 0 || cleaned == '.' || cleaned == '..' || cleaned.contains('..') {
		return ''
	}
	return cleaned
}

struct WorkspaceLinkCandidate {
	base      string
	owner     string
	real_path string
}

fn ensure_project_workspace_root(data_dir string, project UniversalProject) !string {
	if !project_needs_workspace_root(project) {
		return project.target
	}
	ws_root := project_workspace_root_path(data_dir, project.id)!
	workspaces_dir := os.dir(ws_root)
	if os.is_link(workspaces_dir) {
		return error('workspaces directory must not be a symlink')
	}
	ensure_directory(workspaces_dir)!
	if os.is_link(ws_root) || (os.exists(ws_root) && !os.is_dir(ws_root)) {
		return error('project workspace root must be a regular directory')
	}
	ensure_directory(ws_root)!
	canonical_ws_root := os.real_path(ws_root)

	mut candidates := []WorkspaceLinkCandidate{}
	mut seen_real_paths := map[string]bool{}
	mut base_counts := map[string]int{}

	for repo in project.repositories {
		rp := repo.path.trim_space()
		if rp.len == 0 || !os.exists(rp) || !os.is_dir(rp) {
			continue
		}
		real_rp := os.real_path(rp)
		if real_rp == canonical_ws_root || real_rp in seen_real_paths
			|| project_path_matches_denied_pattern(real_rp, project.denied_patterns) {
			continue
		}
		seen_real_paths[real_rp] = true
		mut raw_base := repo.name.trim_space()
		mut raw_owner := repo.owner.trim_space()
		if raw_base.contains('/') {
			parts := raw_base.split('/').filter(it.trim_space().len > 0)
			if parts.len >= 2 {
				if raw_owner.len == 0 {
					raw_owner = parts[0]
				}
				raw_base = parts[parts.len - 1]
			}
		}
		if raw_base.len == 0 {
			raw_base = os.file_name(real_rp)
		}
		if raw_owner.len == 0 {
			raw_owner = os.file_name(os.dir(real_rp))
		}
		mut base := sanitize_workspace_link_name(raw_base)
		if base.len == 0 {
			base = sanitize_workspace_link_name(os.file_name(real_rp))
		}
		if base.len == 0 {
			continue
		}
		owner := sanitize_workspace_link_name(raw_owner)
		candidates << WorkspaceLinkCandidate{
			base:      base
			owner:     owner
			real_path: real_rp
		}
		base_counts[base.to_lower()] = (base_counts[base.to_lower()] or { 0 }) + 1
	}

	for raw_dir in project.directories {
		dp := raw_dir.trim_space()
		if dp.len == 0 || !os.exists(dp) || !os.is_dir(dp) {
			continue
		}
		real_dp := os.real_path(dp)
		if real_dp == canonical_ws_root || real_dp in seen_real_paths
			|| project_path_matches_denied_pattern(real_dp, project.denied_patterns) {
			continue
		}
		seen_real_paths[real_dp] = true
		base := sanitize_workspace_link_name(os.file_name(real_dp))
		if base.len == 0 {
			continue
		}
		owner := sanitize_workspace_link_name(os.file_name(os.dir(real_dp)))
		candidates << WorkspaceLinkCandidate{
			base:      base
			owner:     owner
			real_path: real_dp
		}
		base_counts[base.to_lower()] = (base_counts[base.to_lower()] or { 0 }) + 1
	}

	mut desired_links := map[string]string{}
	mut used_lower := map[string]bool{}
	for cand in candidates {
		mut name := if (base_counts[cand.base.to_lower()] or { 0 }) > 1 && cand.owner.len > 0 {
			'${cand.owner}-${cand.base}'
		} else {
			cand.base
		}
		if name.to_lower() in used_lower {
			mut idx := 2
			for '${name}-${idx}'.to_lower() in used_lower {
				idx++
			}
			name = '${name}-${idx}'
		}
		used_lower[name.to_lower()] = true
		desired_links[name] = cand.real_path
	}

	existing_entries := os.ls(canonical_ws_root) or { []string{} }
	for entry in existing_entries {
		entry_path := os.join_path(canonical_ws_root, entry)
		if !os.is_link(entry_path) {
			// Never overwrite or remove a real non-symlink file or directory.
			continue
		}
		desired_target := desired_links[entry] or { '' }
		if desired_target.len == 0 {
			os.rm(entry_path) or {}
			continue
		}
		if os.exists(entry_path) && os.real_path(entry_path) == desired_target {
			continue
		}
		os.rm(entry_path) or {}
		os.symlink(desired_target, entry_path)!
	}

	for link_name, target_path in desired_links {
		entry_path := os.join_path(canonical_ws_root, link_name)
		if os.is_link(entry_path) || os.exists(entry_path) {
			// Either already synced above or a non-symlink file/dir exists; never overwrite.
			continue
		}
		os.symlink(target_path, entry_path)!
	}

	return canonical_ws_root
}

fn project_expected_workspace_root(store &Store, project UniversalProject) string {
	if !project_needs_workspace_root(project) {
		return ''
	}
	if project.workspace_root.trim_space().len > 0 {
		return project.workspace_root.trim_space()
	}
	data_dir := store_data_dir(store)
	if data_dir.len == 0 {
		return ''
	}
	return project_workspace_root_path(data_dir, project.id) or { '' }
}

fn materialize_project_workspace_root(store &Store, project UniversalProject) UniversalProject {
	if !project_needs_workspace_root(project) {
		if project.workspace_root.len == 0 {
			return project
		}
		return UniversalProject{
			...project
			workspace_root: ''
		}
	}
	data_dir := store_data_dir(store)
	if data_dir.len == 0 {
		return project
	}
	ws_root := ensure_project_workspace_root(data_dir, project) or { return project }
	return UniversalProject{
		...project
		workspace_root: ws_root
	}
}

fn (mut store Store) upsert_universal_project(raw_p UniversalProject) !UniversalProject {
	sanitized := sanitize_universal_project(raw_p)!
	p := materialize_project_workspace_root(store, sanitized)
	cfg := json2.encode(p)
	soc_int := if p.social_enabled { '1' } else { '0' }
	mem_int := if p.memory_enabled { '1' } else { '0' }
	sync_int := if p.memory_file_sync { '1' } else { '0' }
	db_vis := if p.public_visibility == 'unlisted' { 'internal' } else { p.public_visibility }
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO projects (id, workspace, name, kind, parent_project_id, target, status, public_visibility, social_enabled, group_id, memory_enabled, memory_file_sync, config_json, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET workspace = excluded.workspace, name = excluded.name, kind = excluded.kind, parent_project_id = excluded.parent_project_id, target = excluded.target, status = excluded.status, public_visibility = excluded.public_visibility, social_enabled = excluded.social_enabled, group_id = excluded.group_id, memory_enabled = excluded.memory_enabled, memory_file_sync = excluded.memory_file_sync, config_json = excluded.config_json, updated_at = excluded.updated_at',
		[p.id, p.workspace, p.name, p.kind, p.parent_project_id, p.target, p.status, db_vis, soc_int,
			p.group_id, mem_int, sync_int, cfg, p.updated_at])!
	_ = store.db.exec_param('DELETE FROM project_links WHERE project_id = ?', p.id)!
	for gid in p.goal_ids {
		_ = store.db.exec_param_many("INSERT OR IGNORE INTO project_links (project_id, link_kind, link_id) VALUES (?, 'goal', ?)",
			[p.id, gid])!
	}
	for iid in p.intent_ids {
		_ = store.db.exec_param_many("INSERT OR IGNORE INTO project_links (project_id, link_kind, link_id) VALUES (?, 'intent', ?)",
			[p.id, iid])!
	}
	for pid in p.person_ids {
		_ = store.db.exec_param_many("INSERT OR IGNORE INTO project_links (project_id, link_kind, link_id) VALUES (?, 'person', ?)",
			[p.id, pid])!
	}
	store.mu.unlock()
	store.publish_system_event('project.updated', EventData{
		project_id: p.id
		status:     p.status
	})
	return p
}

fn (mut store Store) get_universal_project(id string) !UniversalProject {
	norm := id.trim_space().to_lower()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT config_json, group_id, memory_enabled, memory_file_sync FROM projects WHERE id = ?',
		norm)!
	if rows.len != 1 {
		return error('project not found')
	}
	decoded := json2.decode[UniversalProject](rows[0].val(0)) or {
		return error('unable to decode project')
	}
	return UniversalProject{
		...decoded
		group_id:         rows[0].val(1)
		memory_enabled:   rows[0].val(2) == '1'
		memory_file_sync: rows[0].val(3) == '1'
	}
}

fn (mut store Store) list_universal_projects(workspace string) ![]UniversalProject {
	store.mu.lock()
	rows := if workspace.trim_space().len > 0 {
		ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
		store.db.exec_param('SELECT config_json, group_id, memory_enabled, memory_file_sync FROM projects WHERE workspace = ? OR workspace = "" ORDER BY name ASC, id ASC',
			ws)!
	} else {
		store.db.exec('SELECT config_json, group_id, memory_enabled, memory_file_sync FROM projects ORDER BY name ASC, id ASC')!
	}
	store.mu.unlock()
	mut out := []UniversalProject{cap: rows.len}
	for row in rows {
		if p := json2.decode[UniversalProject](row.val(0)) {
			out << UniversalProject{
				...p
				group_id:         row.val(1)
				memory_enabled:   row.val(2) == '1'
				memory_file_sync: row.val(3) == '1'
			}
		}
	}
	return out
}

fn (mut store Store) delete_universal_project(id string) !bool {
	norm := id.trim_space().to_lower()
	store.mu.lock()
	_ = store.db.exec_param('DELETE FROM projects WHERE id = ?', norm)!
	deleted := store.db.get_affected_rows_count() > 0
	store.mu.unlock()
	if deleted {
		store.publish_system_event('project.updated', EventData{
			project_id: norm
			status:     'deleted'
		})
	}
	return deleted
}

fn normalize_yaml_visibility_token(raw string) string {
	val := raw.trim_space().trim('\'"').to_lower()
	return match val {
		'true', 'public' { 'public' }
		'false', 'private' { 'private' }
		'internal' { 'internal' }
		'unlisted' { 'unlisted' }
		else { '' }
	}
}

fn parse_projects_yaml_entries(ws string) []UniversalProject {
	pyaml := os.join_path(ws, 'projects.yaml')
	if os.is_link(pyaml) || !os.is_file(pyaml) {
		return []UniversalProject{}
	}
	lines := os.read_lines(pyaml) or { return []UniversalProject{} }
	mut entries := []UniversalProject{}
	mut cur_name := ''
	mut cur_path := ''
	mut cur_kind := ''
	mut cur_vis := ''
	mut cur_brand := ''
	mut cur_social := false
	flush := fn (ws string, mut entries []UniversalProject, name string, path string, kind string, vis string, brand string, social bool) {
		if name.len == 0 && path.len == 0 {
			return
		}
		eff_name := if name.len > 0 { name } else { os.file_name(path) }
		expanded_path := expand_project_path(path, ws)
		resolved := if expanded_path.len > 0 {
			if os.is_abs_path(expanded_path) {
				expanded_path
			} else {
				os.join_path(ws, expanded_path)
			}
		} else {
			os.join_path(ws, 'projects', eff_name)
		}
		has_git := os.is_dir(os.join_path(resolved, '.git'))
		mut repos := []ProjectRepositorySpec{}
		mut dirs := []string{}
		if has_git {
			repos << ProjectRepositorySpec{
				name: eff_name
				path: resolved
			}
		} else if resolved.len > 0 {
			dirs << resolved
		}
		if p := sanitize_universal_project(UniversalProject{
			id:                person_slugify(eff_name)
			name:              eff_name
			target:            resolved
			kind:              if kind.len > 0 {
				kind
			} else if has_git {
				'engineering'
			} else {
				'creative'
			}
			workspace:         ws
			repositories:      repos
			directories:       dirs
			brand_id:          brand
			public_visibility: if vis.len > 0 { vis } else { 'private' }
			social_enabled:    social
		}) {
			entries << p
		}
	}
	for raw_line in lines {
		t := raw_line.trim_space()
		if t.len == 0 || t.starts_with('#') {
			continue
		}
		if t.starts_with('- ') {
			flush(ws, mut entries, cur_name, cur_path, cur_kind, cur_vis, cur_brand, cur_social)
			cur_name = ''
			cur_path = ''
			cur_kind = ''
			cur_vis = ''
			cur_brand = ''
			cur_social = false
			rest := t[2..].trim_space()
			if rest.starts_with('name:') {
				cur_name = rest['name:'.len..].trim_space().trim('\'"')
			} else if rest.starts_with('path:') {
				cur_path = rest['path:'.len..].trim_space().trim('\'"')
			}
			continue
		}
		if t.starts_with('name:') {
			cur_name = t['name:'.len..].trim_space().trim('\'"')
		} else if t.starts_with('path:') || t.starts_with('target:') {
			val := if t.starts_with('path:') { t['path:'.len..] } else { t['target:'.len..] }
			cur_path = val.trim_space().trim('\'"')
		} else if t.starts_with('kind:') {
			cur_kind = t['kind:'.len..].trim_space().trim('\'"')
		} else if t.starts_with('visibility:') {
			parsed_vis := normalize_yaml_visibility_token(t['visibility:'.len..])
			if parsed_vis.len > 0 {
				cur_vis = parsed_vis
			}
		} else if t.starts_with('public_visibility:') {
			parsed_vis := normalize_yaml_visibility_token(t['public_visibility:'.len..])
			if parsed_vis.len > 0 && cur_vis != 'private' {
				if parsed_vis == 'private' || cur_vis.len == 0 {
					cur_vis = parsed_vis
				}
			}
		} else if t.starts_with('brand_id:') {
			cur_brand = t['brand_id:'.len..].trim_space().trim('\'"')
		} else if t.starts_with('social_enabled:') {
			cur_social = t['social_enabled:'.len..].trim_space().to_lower() == 'true'
		}
	}
	flush(ws, mut entries, cur_name, cur_path, cur_kind, cur_vis, cur_brand, cur_social)
	return entries
}

fn (mut store Store) reconcile_workspace_projects(workspace string) ![]UniversalProject {
	if workspace.trim_space().len == 0 {
		return store.list_universal_projects('')
	}
	ws := canonical_workspace_root(workspace) or {
		// Never fail or require ~/.ai-workspace to exist; operate cleanly against SQLite alone.
		return store.list_universal_projects('')
	}
	mut seen := map[string]bool{}
	// 1. JSON manifests under <workspace>/projects/*.json (highest declarative precedence)
	proj_dir := os.join_path(ws, 'projects')
	if os.is_dir(proj_dir) && !os.is_link(proj_dir) {
		mut names := os.ls(proj_dir) or { []string{} }
		names.sort()
		for name in names {
			full := os.join_path(proj_dir, name)
			if name.ends_with('.json') && os.is_file(full) && !os.is_link(full) {
				raw := os.read_file(full) or { continue }
				if raw.len > max_project_file_bytes || contains_secret_like_token(raw) {
					continue
				}
				if dec := parse_universal_project_json(raw, ws) {
					saved := store.upsert_universal_project(UniversalProject{
						...dec
						workspace: ws
					}) or { continue }
					seen[saved.id] = true
				}
			} else if os.is_dir(full) {
				// Indexed directory or symlink under <workspace>/projects/<name>
				real_target := os.real_path(full)
				slug := person_slugify(name)
				if slug.len == 0 || seen[slug] {
					continue
				}
				has_git := os.is_dir(os.join_path(real_target, '.git'))
				saved := store.upsert_universal_project(UniversalProject{
					id:                slug
					name:              name
					target:            real_target
					kind:              if has_git { 'engineering' } else { 'creative' }
					workspace:         ws
					repositories:      if has_git {
						[ProjectRepositorySpec{
							name: name
							path: real_target
						}]
					} else {
						[]ProjectRepositorySpec{}
					}
					directories:       if !has_git { [real_target] } else { []string{} }
					public_visibility: 'private'
				}) or { continue }
				seen[saved.id] = true
			}
		}
	}
	// 2. Fallback entries from <workspace>/projects.yaml
	for y_proj in parse_projects_yaml_entries(ws) {
		if y_proj.id !in seen {
			saved := store.upsert_universal_project(y_proj) or { continue }
			seen[saved.id] = true
		}
	}
	return store.list_universal_projects(ws)
}

fn resolve_repo_root_in_project(p UniversalProject, repo_name string) !string {
	clean_repo := repo_name.trim_space()
	if clean_repo.len > 0 {
		for r in p.repositories {
			if r.path.len == 0 {
				continue
			}
			if r.name == clean_repo || os.file_name(r.path) == clean_repo {
				return os.real_path(r.path)
			}
		}
		if p.repositories.len == 0 && p.target.len > 0 && os.is_dir(os.join_path(p.target, '.git'))
			&& os.file_name(p.target) == clean_repo {
			return os.real_path(p.target)
		}
		return error('repository "${clean_repo}" not found in project "${p.id}"')
	}
	if p.repositories.len > 0 && p.repositories[0].path.len > 0 {
		return os.real_path(p.repositories[0].path)
	}
	if p.target.len > 0 && os.is_dir(os.join_path(p.target, '.git')) {
		return os.real_path(p.target)
	}
	return error('project "${p.id}" has no attached Git repository')
}

fn (mut store Store) resolve_project_repo_root_for_repo(workspace string, id_or_name string, repo_name string) !string {
	if workspace.trim_space().len > 0 {
		store.reconcile_workspace_projects(workspace) or { []UniversalProject{} }
	}
	if p := store.get_universal_project(id_or_name) {
		return resolve_repo_root_in_project(p, repo_name)
	}
	// Legacy slug match by name
	for p in store.list_universal_projects(workspace) or { []UniversalProject{} } {
		if p.name == id_or_name || person_slugify(p.name) == person_slugify(id_or_name) {
			return resolve_repo_root_in_project(p, repo_name)
		}
	}
	clean_repo := repo_name.trim_space()
	if workspace.trim_space().len > 0 {
		ws := canonical_workspace_root(workspace)!
		cand := os.join_path(ws, 'projects', id_or_name)
		if os.is_dir(cand) {
			resolved := os.real_path(cand)
			if os.is_dir(os.join_path(resolved, '.git'))
				&& (clean_repo.len == 0 || clean_repo == id_or_name
					|| os.file_name(resolved) == clean_repo) {
				return resolved
			}
		}
	}
	if clean_repo.len > 0 {
		return error('repository "${clean_repo}" not found for project "${id_or_name}"')
	}
	return error('project repository not found')
}

fn (mut store Store) resolve_project_repo_root(workspace string, id_or_name string) !string {
	return store.resolve_project_repo_root_for_repo(workspace, id_or_name, '')
}

// verify_project_path_access enforces strict runtime project_id boundary confinement
// across tools, subagents, asset search, and knowledge lookups.
fn (mut store Store) verify_project_path_access(project_id string, candidate_path string, social_context bool) !string {
	clean_pid := project_id.trim_space().to_lower()
	resolved := os.real_path(candidate_path)
	if is_private_project_pattern(resolved) && (social_context || clean_pid.len > 0) {
		if clean_pid.len > 0 {
			proj := store.get_universal_project(clean_pid) or {
				return error('access denied: project not found for private path')
			}
			if proj.public_visibility == 'public' || proj.social_enabled || social_context {
				return error('access denied: private path cannot enter public or social context')
			}
		} else {
			return error('access denied: private path cannot enter social context')
		}
	}
	if clean_pid.len == 0 {
		return resolved
	}
	proj := store.get_universal_project(clean_pid)!
	low_resolved := resolved.to_lower()
	low_cand := candidate_path.to_lower()
	for pat in proj.denied_patterns {
		if pat.len > 0 && (low_resolved.contains(pat) || low_cand.contains(pat)) {
			return error('access denied: path matches project denied pattern "${pat}"')
		}
	}
	if (proj.public_visibility == 'public' || proj.social_enabled || social_context)
		&& is_private_project_pattern(resolved) {
		return error('access denied: private path blocked in public/social project scope')
	}
	mut allowed_roots := []string{}
	for r in proj.repositories {
		if r.path.len > 0 && os.exists(r.path) {
			allowed_roots << os.real_path(r.path)
		}
	}
	for d in proj.directories {
		cand_d := if !os.is_abs_path(d) && proj.workspace.len > 0 {
			os.join_path(proj.workspace, d)
		} else {
			d
		}
		if cand_d.len > 0 && os.exists(cand_d) {
			allowed_roots << os.real_path(cand_d)
		}
	}
	for kp in proj.knowledge_paths {
		cand_kp := if !os.is_abs_path(kp) && proj.workspace.len > 0 {
			os.join_path(proj.workspace, kp)
		} else {
			kp
		}
		if cand_kp.len > 0 && os.exists(cand_kp) {
			allowed_roots << os.real_path(cand_kp)
		}
	}
	if proj.target.len > 0 && os.exists(proj.target) {
		t := os.real_path(proj.target)
		if t !in allowed_roots {
			allowed_roots << t
		}
	}
	ws_root := project_expected_workspace_root(store, proj)
	if ws_root.len > 0 && os.exists(ws_root) {
		real_ws := os.real_path(ws_root)
		if real_ws !in allowed_roots {
			allowed_roots << real_ws
		}
	}
	if allowed_roots.len == 0 {
		return error('project "${proj.id}" has no authorized filesystem roots')
	}
	for root in allowed_roots {
		if resolved == root || resolved.starts_with(root.trim_right('/') + '/') {
			return resolved
		}
	}
	return error('access denied: path "${resolved}" is outside project "${proj.id}" boundary')
}

fn (mut store Store) enforce_session_project_and_goal_boundary(root string, session_id string, target_arg string, tool_name string) ! {
	// 1. Check public/social project boundary against private path leakage.
	clean_root := if root.len > 0 && os.exists(root) { os.real_path(root) } else { root }
	store.mu.lock()
	pub_rows := store.db.exec_param_many("SELECT id FROM projects WHERE (target = ? OR workspace = ?) AND (public_visibility = 'public' OR social_enabled = 1) LIMIT 1",
		[clean_root, clean_root]) or {
		store.mu.unlock()
		return error('unable to verify project privacy boundary: ${err.msg()}')
	}
	// 2. Check linked goal task permissions if this session belongs to a Goal task attempt.
	goal_rows := store.db.exec_param_many('SELECT g.manifest, a.task_id FROM goal_task_attempts a JOIN goal_admissions g ON g.id = a.goal_id WHERE a.session_id = ? ORDER BY a.attempt DESC LIMIT 1',
		[session_id]) or {
		store.mu.unlock()
		return error('unable to verify goal task boundary: ${err.msg()}')
	}
	store.mu.unlock()

	is_public_scope := pub_rows.len > 0
		|| resolve_directory_scope(store, clean_root).public_social
	if target_arg.trim_space().len > 0 {
		if is_public_scope && is_private_project_pattern(target_arg) {
			return error('access denied: private repository or directory blocked inside public/social project context')
		}
		if clean_root.len > 0 && !os.is_abs_path(target_arg) {
			joined := os.join_path(clean_root, target_arg)
			if os.exists(joined) {
				resolved := os.real_path(joined)
				if is_public_scope && is_private_project_pattern(resolved) {
					return error('access denied: private path blocked inside public/social project context')
				}
			}
		}
	}
	if goal_rows.len == 1 {
		goal := json2.decode[GoalAdmission](goal_rows[0].val(0)) or { return }
		task := goal_task_by_id(goal, goal_rows[0].val(1)) or { return }
		if goal.schema_version >= 2 {
			t_class := execution_tool_class(tool_name)
			if t_class == 'read' && 'repository.read' !in task.permissions
				&& 'workspace.read' !in task.permissions {
				return error('tool "${tool_name}" denied: task.permissions lacks repository.read or workspace.read')
			}
			if t_class == 'write' && 'repository.write' !in task.permissions
				&& 'workspace.write' !in task.permissions && 'creative.edit' !in task.permissions {
				return error('tool "${tool_name}" denied: task.permissions lacks write/creative.edit permission')
			}
			if t_class == 'shell' && 'process.execute' !in task.permissions
				&& 'creative.render' !in task.permissions && 'media.qa' !in task.permissions {
				return error('tool "${tool_name}" denied: task.permissions lacks process.execute/render/qa permission')
			}
			if t_class == 'write' && target_arg.trim_space().len > 0 {
				norm := target_arg.trim_space().replace('\\', '/').trim_left('./')
				if norm.starts_with('sources/') && task.repository.len == 0 {
					return error('tool "${tool_name}" denied: creative sources/ are read-only')
				}
				if task.paths.len > 0 && !goal_candidate_path_in_scope(norm, task.paths) {
					return error('tool "${tool_name}" denied: path "${norm}" is outside task.paths scope')
				}
			}
		}
	}
}

const max_project_context_prompt_bytes = 16384

fn project_path_matches_denied_pattern(path string, denied_patterns []string) bool {
	if denied_patterns.len == 0 {
		return false
	}
	low := path.to_lower()
	for pat in denied_patterns {
		clean := pat.trim_space().to_lower()
		if clean.len > 0 && low.contains(clean) {
			return true
		}
	}
	return false
}

// format_universal_project_context renders a concise, bounded system context
// block listing sibling repositories, directories, and knowledge paths for a
// multi-repo or multi-directory Universal Project so both HTTP models and
// installed CLIs know all project roots without asking the user to paste paths.
pub fn format_universal_project_context(proj UniversalProject, active_dir string) string {
	norm_active := active_dir.trim_space().replace('\\', '/').trim_right('/')
	mut repo_lines := []string{}
	mut seen_paths := map[string]bool{}
	for repo in proj.repositories {
		rp := repo.path.trim_space()
		if rp.len == 0 || project_path_matches_denied_pattern(rp, proj.denied_patterns) {
			continue
		}
		norm_rp := rp.replace('\\', '/').trim_right('/')
		if norm_rp in seen_paths {
			continue
		}
		seen_paths[norm_rp] = true
		label := if repo.name.trim_space().len > 0 {
			repo.name.trim_space()
		} else {
			os.file_name(norm_rp)
		}
		mut meta := []string{}
		if repo.default_branch.trim_space().len > 0 {
			meta << 'branch: ${repo.default_branch.trim_space()}'
		}
		if norm_active.len > 0 && norm_rp == norm_active {
			meta << 'active cwd'
		}
		suffix := if meta.len > 0 { ' (${meta.join(', ')})' } else { '' }
		repo_lines << '- ${label}: ${rp}${suffix}'
	}

	mut dir_lines := []string{}
	for raw_dir in proj.directories {
		dp := raw_dir.trim_space()
		if dp.len == 0 || project_path_matches_denied_pattern(dp, proj.denied_patterns) {
			continue
		}
		norm_dp := dp.replace('\\', '/').trim_right('/')
		if norm_dp in seen_paths || (norm_active.len > 0 && norm_dp == norm_active) {
			continue
		}
		seen_paths[norm_dp] = true
		dir_lines << '- ${dp}'
	}

	mut knowledge_lines := []string{}
	for raw_kp in proj.knowledge_paths {
		kp := raw_kp.trim_space()
		if kp.len == 0 || project_path_matches_denied_pattern(kp, proj.denied_patterns) {
			continue
		}
		norm_kp := kp.replace('\\', '/').trim_right('/')
		if norm_kp in seen_paths {
			continue
		}
		seen_paths[norm_kp] = true
		knowledge_lines << '- ${kp}'
	}

	// Single-repo projects with no extra directories or knowledge paths need no extra prompt chrome.
	if repo_lines.len <= 1 && dir_lines.len == 0 && knowledge_lines.len == 0 {
		return ''
	}

	mut lines := []string{}
	lines << '<veasel_project_context>'
	proj_label := if proj.name.trim_space().len > 0 { proj.name.trim_space() } else { proj.id }
	kind_part := if proj.kind.trim_space().len > 0 { ' [${proj.kind.trim_space()}]' } else { '' }
	lines << 'Project: ${proj_label} (id: ${proj.id})${kind_part}'
	if active_dir.trim_space().len > 0 {
		lines << 'Active working directory: ${active_dir.trim_space()}'
	}
	if repo_lines.len > 0 {
		lines << 'Project repositories (${repo_lines.len}):'
		lines << repo_lines
	}
	if dir_lines.len > 0 {
		lines << 'Additional project directories:'
		lines << dir_lines
	}
	if knowledge_lines.len > 0 {
		lines << 'Project knowledge paths:'
		lines << knowledge_lines
	}
	lines << 'You may inspect and work across all listed repositories and directories belonging to this project directly.'
	lines << '</veasel_project_context>'

	joined := lines.join('\n')
	if joined.len <= max_project_context_prompt_bytes {
		return joined
	}
	closing := '\n...\n</veasel_project_context>'
	budget := max_project_context_prompt_bytes - closing.len
	if budget <= 0 {
		return ''
	}
	return joined[..budget] + closing
}

fn resolve_session_project_context_in_store(store &Store, directory string) string {
	return resolve_session_project_context_with_query_in_store(store, directory, '')
}

fn resolve_session_project_context_with_query_in_store(store &Store, directory string, query_hint string) string {
	scope := resolve_directory_scope(store, directory)
	if !scope.matched || scope.project_id.len == 0 {
		return ''
	}
	mut mutable_store := unsafe { store }
	proj := mutable_store.get_universal_project(scope.project_id) or { return '' }
	return combine_project_context_and_memories(mut mutable_store, proj, directory, query_hint)
}

fn resolve_project_context_by_id_in_store(store &Store, project_id string, active_dir string) string {
	return resolve_project_context_by_id_with_query_in_store(store, project_id, active_dir, '')
}

fn resolve_project_context_by_id_with_query_in_store(store &Store, project_id string, active_dir string, query_hint string) string {
	clean_pid := project_id.trim_space()
	if clean_pid.len == 0 || store == unsafe { nil } {
		return ''
	}
	mut mutable_store := unsafe { store }
	proj := mutable_store.get_universal_project(clean_pid) or { return '' }
	return combine_project_context_and_memories(mut mutable_store, proj, active_dir, query_hint)
}

fn resolve_session_project_context_for_session_in_store(store &Store, session Session) string {
	return resolve_session_project_context_for_session_with_query_in_store(store, session, '')
}

fn resolve_session_project_context_for_session_with_query_in_store(store &Store, session Session, query_hint string) string {
	ctx := resolve_session_project_context_with_query_in_store(store, session.directory, query_hint)
	if ctx.len > 0 {
		return ctx
	}
	clean_session_id := session.id.trim_space()
	if clean_session_id.len == 0 || store == unsafe { nil } {
		return ''
	}
	mut mutable_store := unsafe { store }
	mutable_store.mu.lock()
	rows := mutable_store.db.exec_param("SELECT project_id FROM person_sessions WHERE session_id = ? AND project_id != '' ORDER BY started_at DESC LIMIT 1",
		clean_session_id) or {
		mutable_store.mu.unlock()
		return ''
	}
	mutable_store.mu.unlock()
	if rows.len == 0 {
		return ''
	}
	return resolve_project_context_by_id_with_query_in_store(store, rows[0].val(0), session.directory,
		query_hint)
}

fn (app &App) resolve_session_project_context(directory string) string {
	return resolve_session_project_context_in_store(app.store, directory)
}

fn (app &App) resolve_project_context_by_id(project_id string, active_dir string) string {
	return resolve_project_context_by_id_in_store(app.store, project_id, active_dir)
}

fn (app &App) resolve_session_project_context_for_session(session Session) string {
	return resolve_session_project_context_for_session_in_store(app.store, session)
}

fn (app &App) resolve_session_project_context_for_session_with_query(session Session, query_hint string) string {
	return resolve_session_project_context_for_session_with_query_in_store(app.store, session,
		query_hint)
}

fn has_veasel_project_context_block(text string) bool {
	if start := text.index('<veasel_project_context>') {
		if end := text.index_after('</veasel_project_context>', start) {
			if end > start {
				return true
			}
		}
	}
	return has_veasel_project_memories_block(text)
}

// append_universal_project_context appends a formatted <veasel_project_context>
// block to a prompt string unless it is empty or already present.
fn append_universal_project_context(prompt string, project_context string) string {
	clean_ctx := project_context.trim_space()
	if clean_ctx.len == 0 {
		return prompt
	}
	if has_veasel_project_context_block(prompt) {
		return prompt
	}
	if prompt.trim_space().len == 0 {
		return clean_ctx
	}
	return prompt + '\n\n' + clean_ctx
}

// inject_universal_project_context_into_messages attaches a formatted
// <veasel_project_context> block to the system message unless any message
// already carries project context.
fn inject_universal_project_context_into_messages(mut messages []ChatMessage, project_context string) {
	clean_ctx := project_context.trim_space()
	if clean_ctx.len == 0 {
		return
	}
	for msg in messages {
		if has_veasel_project_context_block(msg.content) {
			return
		}
	}
	if messages.len > 0 && messages[0].role == 'system' {
		messages[0] = ChatMessage{
			role:    'system'
			content: append_universal_project_context(messages[0].content, clean_ctx)
		}
		return
	}
	messages.prepend(ChatMessage{
		role:    'system'
		content: clean_ctx
	})
}

fn resolve_session_git_directory_in_store(store &Store, session Session, raw_requested string) !string {
	trimmed := raw_requested.trim_space()
	if trimmed.len == 0 {
		if os.exists(os.join_path(session.directory, '.git')) {
			return session.directory
		}
		scope := resolve_directory_scope(store, session.directory)
		if scope.matched && scope.project_id.len > 0 {
			mut mutable_store := unsafe { store }
			if proj := mutable_store.get_universal_project(scope.project_id) {
				for repo in proj.repositories {
					rp := repo.path.trim_space()
					if rp.len == 0 || !os.exists(rp) {
						continue
					}
					if verified := mutable_store.verify_project_path_access(proj.id, rp, false) {
						return verified
					}
				}
			}
		}
		return session.directory
	}
	if trimmed.len > 4096 || trimmed.contains('\0') {
		return error('directory must contain 1 to 4096 characters')
	}
	requested := canonical_workspace_root(trimmed) or {
		return error('directory must resolve to an existing directory')
	}
	session_dir := canonical_workspace_root(session.directory) or { session.directory }
	if requested == session_dir {
		return requested
	}
	scope := resolve_directory_scope(store, session.directory)
	if !scope.matched || scope.project_id.len == 0 {
		return error('access denied: directory is outside the session project scope')
	}
	mut mutable_store := unsafe { store }
	return mutable_store.verify_project_path_access(scope.project_id, requested, false)!
}

fn (app &App) resolve_session_git_directory(session Session, raw_requested string) !string {
	return resolve_session_git_directory_in_store(app.store, session, raw_requested)
}
