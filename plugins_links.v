module main

import json2
import os

// PluginLink is one operator-managed symlink under the plugin directory that
// points at an external Agent Plugin package. PLUGIN_DATA remains keyed by
// plugin name and is preserved across relinks. Summary fields come from the
// validated package manifest/components so install UX can preview without a
// separate catalog round-trip; they never expose secrets or nested paths.
// Intended targets are also recorded in `$VEASEL_DATA_DIR/plugin-links.json`
// so a missing symlink can be restored from the durable registry on list/add.
pub struct PluginLinkScope {
pub:
	scope                  string = 'global' // 'global' | 'group' | 'project' | 'social'
	group_ids              []string @[json: 'group_ids'; omitempty]
	project_ids            []string @[json: 'project_ids'; omitempty]
	require_social_enabled bool     @[json: 'require_social_enabled'; omitempty]
}

pub struct PluginLink {
pub:
	name             string
	path             string
	version          string
	description      string
	display_name     string
	skill_count      int
	mcp_server_count int
	agent_count      int             @[json: 'agent_count']
	scope            PluginLinkScope @[json: 'scope']
}

pub struct PluginLinkCatalog {
pub:
	links       []PluginLink
	diagnostics []PluginDiagnostic
}

pub struct PluginLinkRemoval {
pub:
	removed string
}

struct PluginLinkInput {
pub:
	path                   string
	replace                bool
	scope                  string   @[omitempty]
	group_ids              []string @[json: 'group_ids'; omitempty]
	project_ids            []string @[json: 'project_ids'; omitempty]
	require_social_enabled bool     @[json: 'require_social_enabled'; omitempty]
}

struct PersistedPluginLinks {
mut:
	links  map[string]string
	scopes map[string]PluginLinkScope @[omitempty]
}

struct ResolvedDirectoryScope {
	matched         bool
	project_id      string
	group_id        string
	public_social   bool
	private_pattern bool
}

const max_plugin_link_registry_entries = 128
const max_plugin_link_scope_ids = 32
const social_studio_plugin_name = 'agent-toolkit-social-studio'

// resolve_plugin_package_directory resolves an immediate child of the plugin
// directory. Ordinary directories must stay inside the plugin root. A single
// symlink child may point at an external package directory so operators can
// link local checkouts without copying them; nested package paths still use
// plugin_path containment against that package root.
fn resolve_plugin_package_directory(plugin_directory string, entry string) !string {
	if entry.len == 0 || entry.contains('/') || entry.contains('\\') || entry.contains('\x00')
		|| entry in ['.', '..'] {
		return error('invalid plugin package entry')
	}
	root := canonical_plugin_root(plugin_directory)!
	joined := os.join_path(root, entry)
	if !os.exists(joined) {
		return error('plugin package does not exist')
	}
	if os.is_link(joined) {
		target := os.real_path(joined)
		if !os.is_abs_path(target) || !os.is_dir(target) || os.is_link(target) {
			return error('plugin link must resolve to a directory')
		}
		return target
	}
	return plugin_path(root, entry)!
}

fn (store &Store) plugin_links_path() string {
	if store.path == ':memory:' {
		return ''
	}
	return os.join_path(os.dir(store.path), 'plugin-links.json')
}

fn load_persisted_plugin_links(registry_path string) PersistedPluginLinks {
	mut empty := PersistedPluginLinks{
		links:  map[string]string{}
		scopes: map[string]PluginLinkScope{}
	}
	if registry_path.len == 0 || !os.is_file(registry_path) {
		return empty
	}
	raw := os.read_file(registry_path) or { return empty }
	loaded := json2.decode[PersistedPluginLinks](raw) or { return empty }
	mut links := map[string]string{}
	for name, path in loaded.links {
		if links.len >= max_plugin_link_registry_entries {
			break
		}
		if !is_valid_plugin_name(name) {
			continue
		}
		trimmed := path.trim_space()
		if trimmed.len == 0 || !os.is_abs_path(trimmed) || trimmed.contains('\x00') {
			continue
		}
		links[name] = trimmed
	}
	mut scopes := map[string]PluginLinkScope{}
	for name, raw_scope in loaded.scopes {
		if name !in links {
			continue
		}
		if normalized := normalize_plugin_link_scope(raw_scope) {
			scopes[name] = normalized
		} else if raw_scope.scope.trim_space().len > 0 {
			scopes[name] = raw_scope
		}
	}
	return PersistedPluginLinks{
		links:  links
		scopes: scopes
	}
}

fn save_persisted_plugin_links(registry_path string, registry PersistedPluginLinks) ! {
	if registry_path.len == 0 {
		return
	}
	mut pruned_scopes := map[string]PluginLinkScope{}
	for name, scope in registry.scopes {
		if name in registry.links {
			pruned_scopes[name] = scope
		}
	}
	clean := PersistedPluginLinks{
		links:  registry.links
		scopes: pruned_scopes
	}
	parent := os.dir(registry_path)
	if parent.len > 0 {
		ensure_directory(parent) or { return error('unable to create plugin link registry directory') }
	}
	os.write_file(registry_path, json2.encode(clean)) or {
		return error('unable to write plugin link registry')
	}
}

fn plugin_scope_for_registry(registry PersistedPluginLinks, name string) PluginLinkScope {
	if existing := registry.scopes[name] {
		return existing
	}
	return PluginLinkScope{
		scope: 'global'
	}
}

fn remember_plugin_link(registry_path string, name string, package_path string) ! {
	if registry_path.len == 0 {
		return
	}
	mut registry := load_persisted_plugin_links(registry_path)
	if name !in registry.links && registry.links.len >= max_plugin_link_registry_entries {
		return error('plugin link registry is full')
	}
	registry.links[name] = package_path
	if name !in registry.scopes {
		registry.scopes[name] = PluginLinkScope{
			scope: 'global'
		}
	}
	save_persisted_plugin_links(registry_path, registry)!
}

fn remember_plugin_link_with_scope(registry_path string, name string, package_path string, scope PluginLinkScope) ! {
	if registry_path.len == 0 {
		return
	}
	mut registry := load_persisted_plugin_links(registry_path)
	if name !in registry.links && registry.links.len >= max_plugin_link_registry_entries {
		return error('plugin link registry is full')
	}
	registry.links[name] = package_path
	registry.scopes[name] = scope
	save_persisted_plugin_links(registry_path, registry)!
}

fn forget_plugin_link(registry_path string, name string) ! {
	if registry_path.len == 0 {
		return
	}
	mut registry := load_persisted_plugin_links(registry_path)
	if name !in registry.links && name !in registry.scopes {
		return
	}
	registry.links.delete(name)
	registry.scopes.delete(name)
	save_persisted_plugin_links(registry_path, registry)!
}

fn normalize_plugin_scope_id_list(values []string, field_name string) ![]string {
	if values.len > max_plugin_link_scope_ids {
		return error('${field_name} cannot exceed ${max_plugin_link_scope_ids} entries')
	}
	mut out := []string{cap: values.len}
	for raw in values {
		if has_control_or_nul(raw) {
			return error('${field_name} entries must not contain control bytes')
		}
		trimmed := raw.trim_space().to_lower()
		if trimmed.len == 0 || !is_valid_person_slug(trimmed) {
			return error('${field_name} entry `${raw}` is not a valid slug')
		}
		if trimmed !in out {
			out << trimmed
		}
	}
	return out
}

fn normalize_plugin_link_scope(raw PluginLinkScope) !PluginLinkScope {
	if has_control_or_nul(raw.scope) {
		return error('plugin link scope must not contain control bytes')
	}
	group_ids := normalize_plugin_scope_id_list(raw.group_ids, 'group_ids')!
	project_ids := normalize_plugin_scope_id_list(raw.project_ids, 'project_ids')!
	mut scope := raw.scope.trim_space().to_lower()
	explicit_global := scope == 'global'
	if scope.len == 0 {
		if project_ids.len > 0 {
			scope = 'project'
		} else if group_ids.len > 0 {
			scope = 'group'
		} else if raw.require_social_enabled {
			scope = 'social'
		} else {
			scope = 'global'
		}
	} else if scope !in ['global', 'group', 'project', 'social'] {
		return error('plugin link scope must be global, group, project, or social')
	}
	if scope == 'group' && group_ids.len == 0 {
		return error('group scope requires at least one group_id')
	}
	if scope == 'project' && project_ids.len == 0 {
		return error('project scope requires at least one project_id')
	}
	if explicit_global && (group_ids.len > 0 || project_ids.len > 0 || raw.require_social_enabled) {
		return error('global scope cannot be combined with group_ids, project_ids, or require_social_enabled')
	}
	require_social := raw.require_social_enabled || scope == 'social'
	return PluginLinkScope{
		scope:                  scope
		group_ids:              group_ids
		project_ids:            project_ids
		require_social_enabled: require_social
	}
}

fn validate_social_studio_scope(plugin_name string, normalized PluginLinkScope, store &Store) ! {
	clean_plugin := plugin_name.trim_space().to_lower()
	if clean_plugin != social_studio_plugin_name && !normalized.require_social_enabled {
		return
	}
	if normalized.scope == 'global' || !normalized.require_social_enabled {
		return error('${social_studio_plugin_name} cannot use global scope and requires social-enabled public projects')
	}
	for pid in normalized.project_ids {
		if is_private_project_pattern(pid) {
			return error('${social_studio_plugin_name} cannot be scoped to private project `${pid}`')
		}
	}
	for gid in normalized.group_ids {
		if is_private_project_pattern(gid) {
			return error('${social_studio_plugin_name} cannot be scoped to private group `${gid}`')
		}
	}
	if store == unsafe { nil } {
		return
	}
	mut mutable_store := unsafe { store }
	for pid in normalized.project_ids {
		if proj := mutable_store.get_universal_project(pid) {
			if proj.public_visibility != 'public' || !proj.social_enabled
				|| is_private_project_pattern(proj.id) || is_private_project_pattern(proj.name)
				|| is_private_project_pattern(proj.target) {
				return error('${social_studio_plugin_name} cannot be attached to private or non-social project `${pid}`')
			}
		}
	}
	if normalized.group_ids.len > 0 {
		projects := mutable_store.list_universal_projects('') or { []UniversalProject{} }
		for proj in projects {
			if proj.group_id in normalized.group_ids {
				if proj.public_visibility != 'public' || !proj.social_enabled
					|| is_private_project_pattern(proj.id)
					|| is_private_project_pattern(proj.name)
					|| is_private_project_pattern(proj.target) {
					return error('${social_studio_plugin_name} cannot be attached to group `${proj.group_id}` containing private or non-social project `${proj.id}`')
				}
			}
		}
	}
}

fn validate_plugin_link_scope(plugin_name string, raw PluginLinkScope, store &Store) !PluginLinkScope {
	normalized := normalize_plugin_link_scope(raw)!
	validate_social_studio_scope(plugin_name, normalized, store)!
	return normalized
}

fn canonicalize_scope_path(raw string) ?string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed.contains('\0') {
		return none
	}
	if !os.is_abs_path(trimmed) {
		if os.exists(trimmed) {
			return os.real_path(trimmed).trim_right('/\\')
		}
		return none
	}
	norm := os.norm_path(trimmed)
	for seg in norm.replace('\\', '/').split('/') {
		if seg == '..' {
			return none
		}
	}
	if os.exists(norm) {
		return os.real_path(norm).trim_right('/\\')
	}
	mut cur := norm
	mut tail := []string{}
	for cur.len > 1 {
		parent := os.dir(cur)
		if parent == cur {
			break
		}
		tail << os.file_name(cur)
		cur = parent
		if os.exists(cur) {
			mut resolved := os.real_path(cur).trim_right('/\\')
			for i := tail.len - 1; i >= 0; i-- {
				resolved = os.join_path(resolved, tail[i])
			}
			return resolved.trim_right('/\\')
		}
	}
	return norm.trim_right('/\\')
}

fn resolve_directory_scope(store &Store, directory string) ResolvedDirectoryScope {
	trimmed := directory.trim_space()
	if trimmed.len == 0 {
		return ResolvedDirectoryScope{}
	}
	canonical_dir := canonicalize_scope_path(trimmed) or {
		return ResolvedDirectoryScope{
			matched:         false
			private_pattern: is_private_project_pattern(trimmed)
		}
	}
	if canonical_dir.len == 0 {
		return ResolvedDirectoryScope{}
	}
	private_pattern := is_private_project_pattern(canonical_dir)
	if store == unsafe { nil } {
		return ResolvedDirectoryScope{
			matched:         false
			private_pattern: private_pattern
		}
	}
	mut mutable_store := unsafe { store }
	projects := mutable_store.list_universal_projects('') or {
		return ResolvedDirectoryScope{
			matched:         false
			private_pattern: private_pattern
		}
	}
	norm_dir := canonical_dir.trim_right('/\\')
	mut matched := false
	mut best_len := -1
	mut best_project := UniversalProject{}
	for proj in projects {
		mut candidates := []string{cap: 3 + proj.repositories.len + proj.directories.len}
		ws_root := project_expected_workspace_root(store, proj)
		if ws_root.len > 0 {
			candidates << ws_root
		}
		if proj.target.trim_space().len > 0 {
			candidates << proj.target.trim_space()
		}
		for repo in proj.repositories {
			if repo.path.trim_space().len > 0 {
				candidates << repo.path.trim_space()
			}
		}
		for dir in proj.directories {
			if dir.trim_space().len > 0 {
				candidates << dir.trim_space()
			}
		}
		for candidate in candidates {
			canonical_root := canonicalize_scope_path(candidate) or { continue }
			if canonical_root.len == 0 {
				continue
			}
			is_match := norm_dir == canonical_root
				|| norm_dir.starts_with(canonical_root + '/')
				|| norm_dir.starts_with(canonical_root + '\\')
			if !is_match {
				continue
			}
			if canonical_root.len > best_len
				|| (canonical_root.len == best_len && proj.id < best_project.id) {
				matched = true
				best_len = canonical_root.len
				best_project = proj
			}
		}
	}
	if !matched {
		return ResolvedDirectoryScope{
			matched:         false
			private_pattern: private_pattern
		}
	}
	public_social := !private_pattern && !is_private_project_pattern(best_project.id)
		&& !is_private_project_pattern(best_project.name)
		&& !is_private_project_pattern(best_project.target)
		&& best_project.public_visibility == 'public' && best_project.social_enabled
	return ResolvedDirectoryScope{
		matched:         true
		project_id:      best_project.id.trim_space().to_lower()
		group_id:        best_project.group_id.trim_space().to_lower()
		public_social:   public_social
		private_pattern: private_pattern
	}
}

fn (app &App) resolve_directory_scope(directory string) ResolvedDirectoryScope {
	return resolve_directory_scope(app.store, directory)
}

fn plugin_scope_matches_directory(plugin_name string, link_scope PluginLinkScope, resolved ResolvedDirectoryScope) bool {
	clean_plugin := plugin_name.trim_space().to_lower()
	scope := link_scope.scope.trim_space().to_lower()
	if clean_plugin == social_studio_plugin_name || link_scope.require_social_enabled
		|| scope == 'social' {
		if !resolved.matched || !resolved.public_social || resolved.private_pattern {
			return false
		}
	}
	return match scope {
		'', 'global' {
			true
		}
		'social' {
			if link_scope.project_ids.len > 0 && resolved.project_id !in link_scope.project_ids {
				return false
			}
			if link_scope.group_ids.len > 0 && resolved.group_id !in link_scope.group_ids {
				return false
			}
			true
		}
		'group' {
			resolved.matched && resolved.group_id.len > 0 && resolved.group_id in link_scope.group_ids
		}
		'project' {
			resolved.matched && resolved.project_id.len > 0
				&& resolved.project_id in link_scope.project_ids
		}
		else {
			false
		}
	}
}

fn list_plugin_links(plugin_directory string, registry_path string) !PluginLinkCatalog {
	root := canonical_plugin_root(plugin_directory)!
	entries := os.ls(root) or { return error('unable to list the plugin directory') }
	mut links := []PluginLink{}
	mut diagnostics := []PluginDiagnostic{}
	mut seen := map[string]bool{}
	for entry in entries.sorted() {
		joined := os.join_path(root, entry)
		if !os.is_link(joined) {
			continue
		}
		target := resolve_plugin_package_directory(root, entry) or {
			diagnostics << PluginDiagnostic{
				component: entry
				message:   'Skipping broken plugin link: ${err.msg()}'
			}
			continue
		}
		plugin := load_agent_plugin(target) or {
			diagnostics << PluginDiagnostic{
				component: entry
				message:   'Skipping invalid linked plugin package: ${err.msg()}'
			}
			continue
		}
		links << plugin_link_from_package(plugin, target)
		seen[plugin.manifest.name] = true
		remember_plugin_link(registry_path, plugin.manifest.name, target) or {}
	}
	registry := load_persisted_plugin_links(registry_path)
	for name, package_path in registry.links {
		if seen[name] {
			continue
		}
		restored := restore_plugin_link_from_registry(root, name, package_path) or {
			diagnostics << PluginDiagnostic{
				component: name
				message:   'Durable plugin link `${name}` could not be restored: ${err.msg()}'
			}
			continue
		}
		links << restored
		seen[name] = true
		diagnostics << PluginDiagnostic{
			component: name
			message:   'Restored plugin link `${name}` from durable registry'
		}
	}
	final_registry := load_persisted_plugin_links(registry_path)
	mut scoped_links := []PluginLink{cap: links.len}
	for link in links {
		link_scope := plugin_scope_for_registry(final_registry, link.name)
		scoped_links << PluginLink{
			name:             link.name
			path:             link.path
			version:          link.version
			description:      link.description
			display_name:     link.display_name
			skill_count:      link.skill_count
			mcp_server_count: link.mcp_server_count
			agent_count:      link.agent_count
			scope:            link_scope
		}
	}
	scoped_links.sort(a.name < b.name)
	return PluginLinkCatalog{
		links:       scoped_links
		diagnostics: diagnostics
	}
}

fn restore_plugin_link_from_registry(plugin_root string, name string, package_path string) !PluginLink {
	if !is_valid_plugin_name(name) {
		return error('plugin name is invalid')
	}
	trimmed_path := package_path.trim_space()
	absolute := if trimmed_path.len > 1 { trimmed_path.trim_right('/\\') } else { trimmed_path }
	if absolute.len == 0 || !os.is_abs_path(absolute) {
		return error('registered path must be an absolute directory')
	}
	if os.is_link(absolute) || !os.is_dir(absolute) {
		return error('registered path must be an existing directory')
	}
	canonical_package := os.real_path(absolute)
	if path_is_within(plugin_root, canonical_package) {
		return error('registered path must stay outside the plugin directory')
	}
	plugin := load_agent_plugin(canonical_package)!
	if plugin.manifest.name != name {
		return error('registered package name does not match `${name}`')
	}
	link_path := os.join_path(plugin_root, name)
	if os.exists(link_path) {
		if os.is_link(link_path) {
			existing := os.real_path(link_path)
			if existing == canonical_package {
				return plugin_link_from_package(plugin, canonical_package)
			}
			return error('a conflicting plugin link already exists')
		}
		return error('a non-link plugin entry already exists')
	}
	os.symlink(canonical_package, link_path) or {
		return error('unable to recreate plugin link: ${err.msg()}')
	}
	return plugin_link_from_package(plugin, canonical_package)
}

fn plugin_link_from_package(plugin AgentPlugin, package_path string) PluginLink {
	return plugin_link_from_package_with_scope(plugin, package_path, PluginLinkScope{
		scope: 'global'
	})
}

fn plugin_link_from_package_with_scope(plugin AgentPlugin, package_path string, scope PluginLinkScope) PluginLink {
	return PluginLink{
		name:             plugin.manifest.name
		path:             package_path
		version:          plugin.manifest.version
		description:      plugin.manifest.description
		display_name:     plugin.manifest.veasel_display_name
		skill_count:      plugin.skills.len
		mcp_server_count: plugin.mcp_servers.len
		agent_count:      plugin.agents.len
		scope:            scope
	}
}

fn add_plugin_link(plugin_directory string, registry_path string, package_path string, replace bool) !PluginLink {
	return add_plugin_link_with_scope(plugin_directory, registry_path, package_path, replace,
		PluginLinkScope{}, unsafe { nil })
}

fn add_plugin_link_with_scope(plugin_directory string, registry_path string, package_path string, replace bool, raw_scope PluginLinkScope, store &Store) !PluginLink {
	root := canonical_plugin_root(plugin_directory)!
	trimmed_path := package_path.trim_space()
	absolute := if trimmed_path.len > 1 { trimmed_path.trim_right('/\\') } else { trimmed_path }
	if absolute.len == 0 || !os.is_abs_path(absolute) {
		return error('plugin link path must be an absolute directory')
	}
	if os.is_link(absolute) {
		return error('plugin link path must not itself be a symbolic link')
	}
	if !os.is_dir(absolute) {
		return error('plugin link path must be an existing directory')
	}
	canonical_package := os.real_path(absolute)
	if path_is_within(root, canonical_package) {
		return error('plugin link path must be outside the plugin directory; place packages there directly instead')
	}
	plugin := load_agent_plugin(canonical_package)!
	if !is_valid_plugin_name(plugin.manifest.name) {
		return error('plugin package name is invalid')
	}
	scope := validate_plugin_link_scope(plugin.manifest.name, raw_scope, store)!
	link_path := os.join_path(root, plugin.manifest.name)
	if os.exists(link_path) || os.is_link(link_path) {
		if !os.is_link(link_path) {
			return error('a non-link plugin entry named `${plugin.manifest.name}` already exists')
		}
		existing := os.real_path(link_path)
		if existing == canonical_package {
			remember_plugin_link_with_scope(registry_path, plugin.manifest.name, canonical_package,
				scope)!
			return plugin_link_from_package_with_scope(plugin, canonical_package, scope)
		}
		if !replace {
			return error('plugin link `${plugin.manifest.name}` already points elsewhere')
		}
		remove_plugin_symlink(link_path) or {
			return error('unable to replace plugin link: ${err.msg()}')
		}
	}
	os.symlink(canonical_package, link_path) or {
		return error('unable to create plugin link: ${err.msg()}')
	}
	remember_plugin_link_with_scope(registry_path, plugin.manifest.name, canonical_package, scope)!
	return plugin_link_from_package_with_scope(plugin, canonical_package, scope)
}

fn update_plugin_link_scope(plugin_directory string, registry_path string, name string, raw_scope PluginLinkScope, store &Store) !PluginLink {
	if !is_valid_plugin_name(name) {
		return error('plugin name is invalid')
	}
	root := canonical_plugin_root(plugin_directory)!
	mut target := ''
	link_path := os.join_path(root, name)
	if os.exists(link_path) {
		if !os.is_link(link_path) {
			return error('plugin link not found')
		}
		target = resolve_plugin_package_directory(root, name) or {
			return error('plugin link not found')
		}
	} else {
		registry := load_persisted_plugin_links(registry_path)
		if registered := registry.links[name] {
			target = registered
		} else {
			return error('plugin link not found')
		}
	}
	plugin := load_agent_plugin(target)!
	if plugin.manifest.name != name {
		return error('plugin package name does not match `${name}`')
	}
	scope := validate_plugin_link_scope(name, raw_scope, store)!
	remember_plugin_link_with_scope(registry_path, name, target, scope)!
	return plugin_link_from_package_with_scope(plugin, target, scope)
}

// remove_plugin_symlink unlinks a package symlink/junction. On Windows, directory
// junctions reject os.rm with "Permission denied"; prefer os.rmdir there, then
// fall back to os.rm for file symlinks on other platforms.
fn remove_plugin_symlink(link_path string) ! {
	$if windows {
		os.rmdir(link_path) or {
			os.rm(link_path) or { return error(err.msg()) }
		}
		return
	}
	os.rm(link_path) or {
		os.rmdir(link_path) or { return error(err.msg()) }
	}
}

fn remove_plugin_link(plugin_directory string, registry_path string, name string) ! {
	if !is_valid_plugin_name(name) {
		return error('plugin name is invalid')
	}
	root := canonical_plugin_root(plugin_directory)!
	link_path := os.join_path(root, name)
	mut removed_link := false
	if os.exists(link_path) {
		if !os.is_link(link_path) {
			return error('refusing to remove a non-link plugin package; delete it outside Veasel')
		}
		remove_plugin_symlink(link_path) or {
			return error('unable to remove plugin link: ${err.msg()}')
		}
		removed_link = true
	}
	registry := load_persisted_plugin_links(registry_path)
	had_registry := name in registry.links
	forget_plugin_link(registry_path, name)!
	if !removed_link && !had_registry {
		return error('plugin link not found')
	}
}

fn plugin_package_origin(plugin_directory string, entry string) string {
	joined := os.join_path(plugin_directory, entry)
	if os.is_link(joined) {
		return 'link'
	}
	return ''
}

fn decode_plugin_link_string_array(fields map[string]json2.Any, key string) ![]string {
	val := fields[key] or { return []string{} }
	if val !is []json2.Any {
		return error('Expected ${key} to be an array of strings')
	}
	mut out := []string{}
	for item in val as []json2.Any {
		if item !is string {
			return error('Expected ${key} to be an array of strings')
		}
		out << item as string
	}
	return out
}

fn decode_plugin_link_scope_fields(fields map[string]json2.Any) !PluginLinkScope {
	mut scope := ''
	if scope_value := fields['scope'] {
		if scope_value !is string {
			return error('Expected scope to be a string')
		}
		scope = scope_value as string
	}
	group_ids := decode_plugin_link_string_array(fields, 'group_ids')!
	project_ids := decode_plugin_link_string_array(fields, 'project_ids')!
	mut require_social_enabled := false
	if social_value := fields['require_social_enabled'] {
		if social_value !is bool {
			return error('Expected require_social_enabled to be a boolean')
		}
		require_social_enabled = social_value as bool
	}
	return PluginLinkScope{
		scope:                  scope
		group_ids:              group_ids
		project_ids:            project_ids
		require_social_enabled: require_social_enabled
	}
}

fn decode_plugin_link_scope_input(raw string) !PluginLinkScope {
	fields := json2.decode[map[string]json2.Any](raw) or {
		return error('Expected a JSON object')
	}
	return decode_plugin_link_scope_fields(fields)
}

fn decode_plugin_link_input(raw string) !PluginLinkInput {
	fields := json2.decode[map[string]json2.Any](raw) or {
		return error('Expected a path field')
	}
	path_value := fields['path'] or { return error('Expected a path field') }
	if path_value !is string {
		return error('Expected a path field')
	}
	mut replace := false
	if replace_value := fields['replace'] {
		if replace_value is bool {
			replace = replace_value as bool
		} else {
			return error('Expected replace to be a boolean')
		}
	}
	scope_fields := decode_plugin_link_scope_fields(fields)!
	return PluginLinkInput{
		path:                   path_value as string
		replace:                replace
		scope:                  scope_fields.scope
		group_ids:              scope_fields.group_ids
		project_ids:            scope_fields.project_ids
		require_social_enabled: scope_fields.require_social_enabled
	}
}
