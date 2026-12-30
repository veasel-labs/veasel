module main

import crypto.sha256
import db.sqlite
import net.http
import net.urllib
import os
import time
import json2

const max_plugin_packages = 128
const max_session_skill_context_bytes = 64_000

pub struct PluginCatalog {
pub:
	plugins     []PluginCatalogEntry
	diagnostics []PluginDiagnostic
}

pub struct VeaselCodeExtension {
pub:
	display_name  string @[json: 'display_name']
	has_directory bool   @[json: 'has_directory']
}

pub struct PluginCatalogEntry {
pub:
	name             string
	version          string
	description      string
	skills           []PluginSkillSummary
	mcp_servers      []PluginMCPServerSummary
	agents           []PluginAgentSummary @[json: 'agents']
	diagnostics      []PluginDiagnostic
	veasel_extension VeaselCodeExtension @[json: 'veasel_extension'; omitempty]
	origin           string              @[omitempty]
	scope            PluginLinkScope     @[json: 'scope'; omitempty]
}

pub struct PluginSkillSummary {
pub:
	name                     string
	description              string
	location                 string @[omitempty]
	allowed_tools_declared   bool
	allowed_tools            []string
	source                   string @[omitempty]
	scope                    string @[omitempty]
	enabled                  bool = true
	disable_model_invocation bool   @[json: 'disable_model_invocation'; omitempty]
	schedule_hint            string @[json: 'schedule_hint'; omitempty]
}

pub struct PluginMCPServerSummary {
pub:
	name         string
	transport    string
	command      string
	url_origin   string
	header_count int
	header_names []string
	enabled      bool = true
}

fn discover_agent_plugins(directory string) !PluginCatalog {
	return discover_agent_plugins_internal(directory, false, '', ResolvedDirectoryScope{})
}

fn discover_agent_plugins_scoped(plugin_directory string, registry_path string, resolved ResolvedDirectoryScope) !PluginCatalog {
	return discover_agent_plugins_internal(plugin_directory, true, registry_path, resolved)
}

fn discover_agent_plugins_internal(directory string, use_scope bool, registry_path string, resolved ResolvedDirectoryScope) !PluginCatalog {
	root := canonical_plugin_root(directory)!
	entries := os.ls(root) or { return error('unable to list the plugin directory') }
	if entries.len > max_plugin_packages {
		return error('plugin directory exceeds the ${max_plugin_packages} package limit')
	}
	registry := if use_scope {
		load_persisted_plugin_links(registry_path)
	} else {
		PersistedPluginLinks{}
	}
	mut plugins := []PluginCatalogEntry{cap: entries.len}
	mut diagnostics := []PluginDiagnostic{}
	mut names := map[string]bool{}
	for entry in entries.sorted() {
		package_path := resolve_plugin_package_directory(root, entry) or {
			diagnostics << PluginDiagnostic{
				component: entry
				message:   'Skipping package outside the plugin directory'
			}
			continue
		}
		if !os.is_dir(package_path) {
			continue
		}
		plugin := load_agent_plugin(package_path) or {
			diagnostics << PluginDiagnostic{
				component: entry
				message:   'Skipping invalid plugin package: ${err.msg()}'
			}
			continue
		}
		if plugin.manifest.name in names {
			diagnostics << PluginDiagnostic{
				component: entry
				message:   'Skipping duplicate plugin name `${plugin.manifest.name}`'
			}
			continue
		}
		names[plugin.manifest.name] = true
		link_scope := if use_scope {
			plugin_scope_for_registry(registry, plugin.manifest.name)
		} else {
			PluginLinkScope{
				scope: 'global'
			}
		}
		if use_scope && !plugin_scope_matches_directory(plugin.manifest.name, link_scope, resolved) {
			continue
		}
		mut skills := []PluginSkillSummary{cap: plugin.skills.len}
		for skill in plugin.skills {
			skills << PluginSkillSummary{
				name:                     skill.name
				description:              skill.description
				location:                 skill.directory
				allowed_tools_declared:   skill.allowed_tools_declared
				allowed_tools:            agent_skill_allowed_tool_names(skill.allowed_tools)
				enabled:                  true
				disable_model_invocation: skill.disable_model_invocation
				schedule_hint:            skill.schedule_hint
			}
		}
		mut mcp_servers := []PluginMCPServerSummary{cap: plugin.mcp_servers.len}
		for server in plugin.mcp_servers {
			header_names := plugin_mcp_header_names(server.headers)
			mcp_servers << PluginMCPServerSummary{
				name:         server.name
				transport:    server.transport
				command:      server.command
				url_origin:   plugin_mcp_url_origin(server.url)
				header_count: server.headers.len
				header_names: header_names
				enabled:      true
			}
		}
		mut agents := []PluginAgentSummary{cap: plugin.agents.len}
		for agent in plugin.agents {
			agents << PluginAgentSummary{
				name:        agent.name
				description: agent.description
				kind:        agent.kind
				tools:       agent.tools
				skills:      agent.skills
				model_tier:  agent.model_tier
				effort:      agent.effort
				enabled:     true
			}
		}
		mut extension := VeaselCodeExtension{}
		if plugin.manifest.veasel_display_name.len > 0 || plugin.veasel_has_directory {
			extension = VeaselCodeExtension{
				display_name:  plugin.manifest.veasel_display_name
				has_directory: plugin.veasel_has_directory
			}
		}
		origin := plugin_package_origin(root, entry)
		plugins << PluginCatalogEntry{
			name:             plugin.manifest.name
			version:          plugin.manifest.version
			description:      plugin.manifest.description
			skills:           skills
			mcp_servers:      mcp_servers
			agents:           agents
			diagnostics:      plugin.diagnostics
			veasel_extension: extension
			origin:           origin
			scope:            link_scope
		}
	}
	return PluginCatalog{
		plugins:     plugins
		diagnostics: diagnostics
	}
}

fn check_plugin_scope_access(plugin_name string, registry_path string, resolved ResolvedDirectoryScope) ! {
	clean := plugin_name.trim_space().to_lower()
	registry := load_persisted_plugin_links(registry_path)
	link_scope := plugin_scope_for_registry(registry, clean)
	if plugin_scope_matches_directory(clean, link_scope, resolved) {
		return
	}
	if clean == social_studio_plugin_name || link_scope.require_social_enabled
		|| link_scope.scope == 'social' {
		return error('plugin ${clean} requires a public, social-enabled project')
	}
	return error('plugin ${clean} is outside current project scope')
}

fn is_agent_plugin_package_name(plugin_directory string, plugin_name string) bool {
	if !is_valid_plugin_name(plugin_name) {
		return false
	}
	root := canonical_plugin_root(plugin_directory) or { return false }
	entries := os.ls(root) or { return false }
	if entries.len > max_plugin_packages {
		return false
	}
	for entry in entries {
		package_path := resolve_plugin_package_directory(root, entry) or { continue }
		if !os.is_dir(package_path) {
			continue
		}
		plugin := load_agent_plugin(package_path) or { continue }
		if plugin.manifest.name == plugin_name {
			return true
		}
	}
	return false
}

fn (app &App) check_plugin_scope_for_directory(plugin_name string, directory string) ! {
	clean := plugin_name.trim_space().to_lower()
	if clean.len == 0 || clean == configured_mcp_plugin_name {
		return
	}
	registry_path := app.store.plugin_links_path()
	registry := load_persisted_plugin_links(registry_path)
	is_known_plugin := clean == social_studio_plugin_name || clean in registry.links
		|| clean in registry.scopes || is_agent_plugin_package_name(app.plugin_directory, clean)
	if !is_known_plugin {
		return
	}
	resolved := app.resolve_directory_scope(directory)
	check_plugin_scope_access(clean, registry_path, resolved)!
}

fn find_agent_plugin_agent(directory string, plugin_name string, agent_name string) !(string, PluginAgent) {
	if !is_valid_plugin_name(plugin_name) || !is_valid_skill_name(agent_name) {
		return error('plugin or agent name is invalid')
	}
	root := canonical_plugin_root(directory)!
	entries := os.ls(root)!
	if entries.len > max_plugin_packages {
		return error('plugin directory exceeds the ${max_plugin_packages} package limit')
	}
	for entry in entries.sorted() {
		package_path := resolve_plugin_package_directory(root, entry) or { continue }
		if !os.is_dir(package_path) {
			continue
		}
		plugin := load_agent_plugin(package_path) or { continue }
		if plugin.manifest.name != plugin_name {
			continue
		}
		for agent in plugin.agents {
			if agent.name == agent_name {
				return plugin.root, agent
			}
		}
		return error('agent not found in plugin')
	}
	return error('plugin not found')
}

fn (app &App) list_scoped_plugin_agents(project_directory string) !PluginAgentCatalog {
	clean_dir := project_directory_for_skills(project_directory)
	catalog := app.plugin_catalog_for_directory(clean_dir)!
	mut views := []PluginAgentView{}
	for plugin in catalog.plugins {
		for agent in plugin.agents {
			views << PluginAgentView{
				id:          '${plugin.name}/${agent.name}'
				plugin_name: plugin.name
				name:        agent.name
				description: agent.description
				kind:        agent.kind
				tools:       agent.tools
				skills:      agent.skills
				model_tier:  agent.model_tier
				effort:      agent.effort
				scope:       plugin.scope
				enabled:     agent.enabled
			}
		}
	}
	views.sort(a.id < b.id)
	return PluginAgentCatalog{
		ok:        true
		directory: clean_dir
		agents:    views
	}
}

fn (app &App) find_scoped_plugin_agent(project_directory string, plugin_name string, agent_name string) !(string, PluginAgent, PluginLinkScope) {
	if !is_valid_plugin_name(plugin_name) || !is_valid_skill_name(agent_name) {
		return error('plugin or agent name is invalid')
	}
	clean_dir := project_directory_for_skills(project_directory)
	resolved := app.resolve_directory_scope(clean_dir)
	registry_path := app.store.plugin_links_path()
	check_plugin_scope_access(plugin_name, registry_path, resolved)!
	mut components := app.plugin_components
	if !components.is_enabled(plugin_name, plugin_component_kind_agent, agent_name) {
		return error('plugin agent is disabled')
	}
	root, agent := find_agent_plugin_agent(app.plugin_directory, plugin_name, agent_name)!
	registry := load_persisted_plugin_links(registry_path)
	return root, agent, plugin_scope_for_registry(registry, plugin_name)
}

fn plugin_mcp_header_names(headers map[string]string) []string {
	return headers.keys().sorted()
}

fn plugin_mcp_url_origin(value string) string {
	if value.len == 0 {
		return ''
	}
	parsed := urllib.parse(value) or { return '' }
	if parsed.scheme.len == 0 || parsed.host.len == 0 {
		return ''
	}
	return '${parsed.scheme.to_lower()}://${parsed.host.to_lower()}'
}

fn find_agent_skill(directory string, plugin_name string, skill_name string) !(string, PluginSkill) {
	if !is_valid_plugin_name(plugin_name) || !is_valid_skill_name(skill_name) {
		return error('plugin or skill name is invalid')
	}
	root := canonical_plugin_root(directory)!
	entries := os.ls(root)!
	if entries.len > max_plugin_packages {
		return error('plugin directory exceeds the ${max_plugin_packages} package limit')
	}
	for entry in entries.sorted() {
		package_path := resolve_plugin_package_directory(root, entry) or { continue }
		if !os.is_dir(package_path) {
			continue
		}
		plugin := load_agent_plugin(package_path) or { continue }
		if plugin.manifest.name != plugin_name {
			continue
		}
		for skill in plugin.skills {
			if skill.name == skill_name {
				return plugin.root, skill
			}
		}
		return error('skill not found in plugin')
	}
	return error('plugin not found')
}

fn find_agent_mcp_server(directory string, plugin_name string, server_name string) !(string, PluginMCPServer) {
	if !is_valid_plugin_name(plugin_name) || server_name.trim_space().len == 0 || server_name.len > 256
		|| server_name.contains('\0') {
		return error('plugin or MCP server name is invalid')
	}
	root := canonical_plugin_root(directory)!
	entries := os.ls(root)!
	if entries.len > max_plugin_packages {
		return error('plugin directory exceeds the ${max_plugin_packages} package limit')
	}
	for entry in entries.sorted() {
		package_path := resolve_plugin_package_directory(root, entry) or { continue }
		if !os.is_dir(package_path) {
			continue
		}
		plugin := load_agent_plugin(package_path) or { continue }
		if plugin.manifest.name != plugin_name {
			continue
		}
		for server in plugin.mcp_servers {
			if server.name == server_name {
				if server.transport !in ['stdio', 'streamable-http'] {
					return error('Agent Plugin MCP transport is not supported')
				}
				return plugin.root, server
			}
		}
		return error('MCP server not found in plugin')
	}
	return error('plugin not found')
}

struct AgentToolPolicy {
mut:
	restricted    bool
	allowed_tools map[string]bool
}

struct WorkerAttributionContext {
pub:
	active              bool
	worker_token        string
	worker_token_id     string
	session_id          string
	parent_session_id   string
	teamwork_run_id     string
	worker_id           string
	allowed_mcp_servers []string
}

fn canonical_mcp_server_key(plugin_name string, server_name string) string {
	p := plugin_name.trim_space()
	s := server_name.trim_space()
	if p.len == 0 {
		return s
	}
	return '${p}/${s}'
}

fn worker_attribution_allows_server(attr WorkerAttributionContext, plugin_name string,
	server_name string) bool {
	if !attr.active {
		return true
	}
	key := canonical_mcp_server_key(plugin_name, server_name)
	mut in_list := false
	for allowed in attr.allowed_mcp_servers {
		if allowed == key || (plugin_name.trim_space().len > 0 && allowed == server_name) {
			in_list = true
			break
		}
	}
	if !in_list {
		return false
	}
	if attr.worker_token.len > 0 {
		mut wa := worker_auth_state()
		ok, claims := wa.verify(attr.worker_token)
		if !ok {
			return false
		}
		if key !in claims.allowed_mcp_servers
			&& !(plugin_name.trim_space().len > 0 && server_name in claims.allowed_mcp_servers) {
			return false
		}
	}
	return true
}

struct SessionSkillContext {
	instructions       string
	tool_policy        AgentToolPolicy
	worker_attribution WorkerAttributionContext
mut:
	resource_access []AgentSkillResourceAccess
}

struct AgentSkillResourceAccess {
	plugin_name string
	skill_name  string
	skill_root  string
}

fn (policy AgentToolPolicy) allows(tool_name string) bool {
	return !policy.restricted || policy.allowed_tools[tool_name]
}

fn agent_skill_allowed_tool_names(value string) []string {
	mut names := []string{}
	mut seen := map[string]bool{}
	for token in value.split_any('\t\r\n ') {
		if token.len > 0 && !seen[token] {
			names << token
			seen[token] = true
		}
	}
	return names.sorted()
}

fn agent_tool_policy_for_skills(skills []PluginSkill) AgentToolPolicy {
	mut policy := AgentToolPolicy{
		allowed_tools: map[string]bool{}
	}
	for skill in skills {
		if !skill.allowed_tools_declared {
			continue
		}
		policy.restricted = true
		for name in agent_skill_allowed_tool_names(skill.allowed_tools) {
			policy.allowed_tools[name] = true
		}
	}
	return policy
}

fn load_session_skill_context(directory string, skills []SessionPluginSkill) !SessionSkillContext {
	return load_session_skill_context_for_project(directory, os.getwd(), skills)
}

pub struct SkillUrlImportInput {
pub:
	url               string
	ref               string @[omitempty]
	sha               string @[omitempty]
	accept_unreviewed bool   @[json: 'accept_unreviewed']
}

pub struct ImportedUrlSkillPermissions {
pub:
	shell                 bool
	network               bool
	filesystem            string   @[omitempty]
	allowed_tools         []string @[json: 'allowed_tools'; omitempty]
	dangerous_permissions []string @[json: 'dangerous_permissions'; omitempty]
}

pub struct ImportedUrlSkillProvenance {
pub:
	imported_at         string @[json: 'imported_at']
	imported_by         string @[json: 'imported_by'; omitempty]
	review_status       string @[json: 'review_status']
	unreviewed_accepted bool   @[json: 'unreviewed_accepted']
	refreshed_at        string @[json: 'refreshed_at'; omitempty]
}

struct StoredSkillImportManifestProvenance {
	imported_at         string @[json: 'imported_at']
	imported_by         string @[json: 'imported_by'; omitempty]
	review_status       string @[json: 'review_status']
	unreviewed_accepted bool   @[json: 'unreviewed_accepted']
}

struct StoredSkillImportManifestFile {
	schema_version   int    @[json: 'schema_version']
	source_url       string @[json: 'source_url']
	ref              string
	resolved_sha     string @[json: 'resolved_sha']
	skill_name       string @[json: 'skill_name']
	content_sha256   string @[json: 'content_sha256']
	permissions      ImportedUrlSkillPermissions
	script_execution string @[json: 'script_execution']
	provenance       StoredSkillImportManifestProvenance
}

pub struct ImportedUrlSkillRecord {
pub:
	id               string
	schema_version   int    @[json: 'schema_version']
	source_url       string @[json: 'source_url']
	ref              string
	resolved_sha     string @[json: 'resolved_sha']
	skill_name       string @[json: 'skill_name']
	description      string
	content_sha256   string @[json: 'content_sha256']
	permissions      ImportedUrlSkillPermissions
	script_execution string @[json: 'script_execution']
	local_path       string @[json: 'local_path']
	provenance       ImportedUrlSkillProvenance
}

pub struct ImportedUrlSkillResponse {
pub:
	ok    bool
	skill ImportedUrlSkillRecord
}

pub type SkillHttpFetcher = fn (url string) !string

fn default_skill_http_fetch(url string) !string {
	resp := http.fetch(http.FetchConfig{
		url:            url
		method:         .get
		max_retries:    1
		allow_redirect: false
	})!
	if resp.status_code < 200 || resp.status_code >= 300 {
		return error('skill download failed with HTTP ${resp.status_code}')
	}
	if resp.body.len == 0 || resp.body.len > 512 * 1024 {
		return error('downloaded skill payload size is out of bounds')
	}
	return resp.body
}

fn ensure_imported_skills_tables_unlocked(mut db sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS imported_url_skills (
		id TEXT PRIMARY KEY,
		schema_version TEXT NOT NULL DEFAULT '1',
		source_url TEXT NOT NULL,
		git_ref TEXT NOT NULL DEFAULT '',
		resolved_sha TEXT NOT NULL DEFAULT '',
		skill_name TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		content_sha256 TEXT NOT NULL,
		permissions_json TEXT NOT NULL DEFAULT '{}',
		script_execution TEXT NOT NULL DEFAULT 'denied',
		local_path TEXT NOT NULL,
		unreviewed INTEGER NOT NULL DEFAULT 0,
		imported_by TEXT NOT NULL DEFAULT '',
		imported_at TEXT NOT NULL,
		refreshed_at TEXT NOT NULL DEFAULT ''
	)")!
}

fn is_valid_hex_sha(raw string, expected_len int) bool {
	trimmed := raw.trim_space().to_lower()
	if trimmed.len != expected_len {
		return false
	}
	mut has_nonzero := false
	for ch in trimmed {
		if !((ch >= `0` && ch <= `9`) || (ch >= `a` && ch <= `f`)) {
			return false
		}
		if ch != `0` {
			has_nonzero = true
		}
	}
	return has_nonzero
}

fn is_numeric_or_hex_ip_label(label string) bool {
	if label.len == 0 {
		return false
	}
	if label.starts_with('0x') && label.len > 2 {
		for ch in label[2..] {
			if !((ch >= `0` && ch <= `9`) || (ch >= `a` && ch <= `f`)) {
				return false
			}
		}
		return true
	}
	for ch in label {
		if ch < `0` || ch > `9` {
			return false
		}
	}
	return true
}

fn is_disallowed_skill_import_ip_or_host(raw_host string) bool {
	host := raw_host.trim_space().to_lower().trim('[]')
	if host.len == 0 {
		return true
	}
	if host in ['localhost', '0.0.0.0', '::', '::1', 'metadata.google.internal']
		|| host.ends_with('.localhost') || host.ends_with('.local')
		|| host.ends_with('.internal') {
		return true
	}
	// Reject all IPv6 literals (loopback, unspecified, ULA fc/fd, link-local fe80, IPv4-mapped ::ffff, etc.).
	if host.contains(':') {
		return true
	}
	// Reject numeric / octal / hex IP literals (e.g. 127.0.0.1, 0177.0.0.1, 0x7f000001, 2130706433, 127.1).
	labels := host.trim_right('.').split('.')
	if labels.len > 0 && labels.all(is_numeric_or_hex_ip_label(it)) {
		return true
	}
	if host.starts_with('127.') || host.starts_with('10.') || host.starts_with('192.168.')
		|| host.starts_with('169.254.') || host.starts_with('0.') {
		return true
	}
	if host.starts_with('172.') && labels.len >= 2 {
		second := labels[1].int()
		if second >= 16 && second <= 31 {
			return true
		}
	}
	return false
}

fn validate_skill_import_url(raw_url string) !urllib.URL {
	trimmed := raw_url.trim_space()
	if trimmed.len == 0 || trimmed.len > 2048 || trimmed.contains('\0') {
		return error('skill import url must be 1 to 2048 characters')
	}
	if scheme_sep := trimmed.index('://') {
		after := trimmed[scheme_sep + 3..]
		mut auth_end := after.len
		for delim in ['/', '?', '#'] {
			if pos := after.index(delim) {
				if pos < auth_end {
					auth_end = pos
				}
			}
		}
		authority := after[..auth_end]
		if authority.contains('@') || authority.to_lower().contains('%40') {
			return error('skill import URL must not contain userinfo credentials')
		}
	}
	parsed := urllib.parse(trimmed) or { return error('invalid skill import URL') }
	scheme := parsed.scheme.to_lower()
	allow_local := os.getenv('VEASEL_ALLOW_LOCALHOST_SKILL_IMPORT') == '1'
	if scheme != 'https' && !(allow_local && scheme == 'http') {
		return error('skill import URL must use https')
	}
	if u := parsed.user {
		if u.username.len > 0 || u.password.len > 0 {
			return error('skill import URL must not contain userinfo credentials')
		}
	}
	host := parsed.hostname().to_lower().trim('[]')
	if host.len == 0 || host.contains('@') {
		return error('skill import URL must include a valid host')
	}
	if !allow_local && is_disallowed_skill_import_ip_or_host(host) {
		return error('refusing private, loopback, or literal-IP skill import host: ${host}')
	}
	return parsed
}

fn extract_commit_sha_from_url_path(path string) string {
	for seg in path.split('/') {
		clean := seg.trim_space().to_lower()
		if is_valid_hex_sha(clean, 40) {
			return clean
		}
	}
	return ''
}

fn sanitize_imported_skill_id(name string, source_url string) string {
	mut slug := []u8{}
	for ch in name.to_lower() {
		if (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `-` {
			slug << ch
		} else if ch == `_` || ch == ` ` {
			slug << `-`
		}
		if slug.len >= 40 {
			break
		}
	}
	base := slug.bytestr().trim('-')
	prefix := if base.len > 0 { base } else { 'skill' }
	url_hash := sha256.hexhash(source_url)[..8]
	return 'url-${prefix}-${url_hash}'
}

fn build_skill_permissions_from_tools(tools []string) ImportedUrlSkillPermissions {
	mut shell := false
	mut network := false
	mut has_read := false
	mut has_write := false
	mut dangerous := []string{}
	for tool in tools {
		lower := tool.trim_space().to_lower()
		if lower in ['bash', 'sh', 'shell', 'exec', 'terminal', 'run_command']
			|| lower.contains('shell') {
			shell = true
			if lower !in dangerous {
				dangerous << lower
			}
		}
		if lower in ['web_fetch', 'search_web', 'fetch', 'http', 'curl']
			|| lower.contains('network') || lower.contains('http') {
			network = true
		}
		if lower in ['write_file', 'edit_file', 'apply_patch', 'delete_file', 'fs_create', 'fs_rename',
			'fs_delete'] || lower.contains('write') || lower.contains('edit') {
			has_write = true
		} else if lower in ['read_file', 'list_files', 'search_workspace', 'grep', 'glob']
			|| lower.contains('read') || lower.contains('search') {
			has_read = true
		}
	}
	fs_scope := if has_write {
		'workspace-write'
	} else if has_read {
		'workspace-read'
	} else {
		'none'
	}
	return ImportedUrlSkillPermissions{
		shell:                 shell
		network:               network
		filesystem:            fs_scope
		allowed_tools:         tools
		dangerous_permissions: dangerous
	}
}

fn decode_imported_skill_permissions(raw_json string) ImportedUrlSkillPermissions {
	trimmed := raw_json.trim_space()
	if trimmed.starts_with('{') {
		if decoded := json2.decode[ImportedUrlSkillPermissions](trimmed) {
			return decoded
		}
	}
	if trimmed.starts_with('[') {
		if tools := json2.decode[[]string](trimmed) {
			return build_skill_permissions_from_tools(tools)
		}
	}
	return ImportedUrlSkillPermissions{
		filesystem: 'none'
	}
}

fn import_url_skill_with_fetcher(mut store Store, data_dir string, actor string, input SkillUrlImportInput,
	fetcher SkillHttpFetcher) !ImportedUrlSkillRecord {
	parsed := validate_skill_import_url(input.url)!
	clean_url := parsed.str()
	requested_sha := input.sha.trim_space().to_lower()
	if requested_sha.len > 0 && !is_valid_hex_sha(requested_sha, 40) {
		return error('sha must be a 40-character hexadecimal git commit SHA')
	}

	raw_payload := fetcher(clean_url)!
	mut skill_md := ''
	mut skill_name := ''
	mut skill_desc := ''
	mut resolved_sha := extract_commit_sha_from_url_path(parsed.path)
	mut resolved_ref := input.ref.trim_space()
	mut schema_version := 1
	mut has_manifest_permissions := false
	mut permissions := ImportedUrlSkillPermissions{
		filesystem: 'none'
	}
	mut expected_content_sha256 := ''

	trimmed_payload := raw_payload.trim_space()
	if trimmed_payload.starts_with('{') {
		manifest := json2.decode[map[string]json2.Any](trimmed_payload) or {
			return error('invalid JSON skill import manifest: ${err.msg()}')
		}
		if sv_any := manifest['schema_version'] {
			sv_int := sv_any.int()
			if sv_int != 1 && sv_any.str().trim_space() !in ['1', '1.0.0'] {
				return error('unsupported skill import manifest schema_version')
			}
			schema_version = 1
		}
		script_exec := (manifest['script_execution'] or { json2.Any('denied') }).str().trim_space().to_lower()
		if script_exec != '' && script_exec != 'denied' {
			return error('refusing imported skill with script_execution="${script_exec}" (must be "denied")')
		}
		m_sha := (manifest['resolved_sha'] or { json2.Any('') }).str().trim_space().to_lower()
		if m_sha.len > 0 {
			if !is_valid_hex_sha(m_sha, 40) {
				return error('manifest resolved_sha must be a 40-character hex commit SHA')
			}
			resolved_sha = m_sha
		}
		m_ref := (manifest['ref'] or { json2.Any('') }).str().trim_space()
		if m_ref.len > 0 && resolved_ref.len == 0 {
			resolved_ref = m_ref
		}
		skill_name = (manifest['skill_name'] or { json2.Any('') }).str().trim_space()
		skill_desc = (manifest['description'] or { json2.Any('') }).str().trim_space()
		expected_content_sha256 = (manifest['content_sha256'] or { json2.Any('') }).str().trim_space().to_lower()
		if expected_content_sha256.len > 0 && !is_valid_hex_sha(expected_content_sha256, 64) {
			return error('manifest content_sha256 must be a 64-character SHA-256 hex digest')
		}
		if perms_any := manifest['permissions'] {
			if perms_any is map[string]json2.Any {
				has_manifest_permissions = true
				permissions = decode_imported_skill_permissions(json2.encode(perms_any))
			} else if perms_any is []json2.Any {
				mut tools := []string{}
				for p in perms_any {
					ps := p.str().trim_space()
					if ps.len > 0 {
						tools << ps
					}
				}
				has_manifest_permissions = true
				permissions = build_skill_permissions_from_tools(tools)
			}
		}
		skill_source := (manifest['skill_url'] or { manifest['source_url'] or { json2.Any('') } }).str().trim_space()
		if embedded_md := manifest['skill_markdown'] {
			skill_md = embedded_md.str()
		} else if skill_source.len > 0 && skill_source != clean_url {
			_ = validate_skill_import_url(skill_source)!
			skill_md = fetcher(skill_source)!
		} else if skill_name.len > 0 {
			skill_md = '---\nname: ${skill_name}\ndescription: ${skill_desc}\n---\n\nImported from ${clean_url}\n'
		} else {
			return error('skill import manifest missing skill_url or skill_markdown')
		}
	} else {
		skill_md = raw_payload
	}

	content_sha := sha256.hexhash(skill_md).to_lower()
	if expected_content_sha256.len > 0 && expected_content_sha256 != content_sha {
		return error('imported skill content SHA-256 mismatch (expected ${expected_content_sha256}, got ${content_sha})')
	}
	if requested_sha.len > 0 {
		if resolved_sha.len > 0 && resolved_sha != requested_sha {
			return error('pinned commit sha mismatch (expected ${requested_sha}, resolved ${resolved_sha})')
		}
		resolved_sha = requested_sha
	}
	if resolved_sha.len == 0 && !input.accept_unreviewed {
		return error('unpinned skill URL import requires a 40-char commit sha or accept_unreviewed: true')
	}
	if resolved_ref.len == 0 {
		resolved_ref = if resolved_sha.len > 0 { resolved_sha } else { 'HEAD' }
	}

	dir_hint := if skill_name.len > 0 {
		skill_name
	} else {
		base_name := os.file_name(parsed.path.trim_right('/'))
		if base_name.len > 0 && base_name.to_lower() != 'skill.md' {
			base_name.trim_string_right('.json').trim_string_right('.md')
		} else {
			parent_name := os.file_name(os.dir(parsed.path.trim_right('/')))
			if parent_name.len > 0 { parent_name } else { 'imported-skill' }
		}
	}
	parsed_skill := parse_agent_skill(dir_hint, 'SKILL.md', skill_md) or {
		return error('invalid imported SKILL.md: ${err.msg()}')
	}
	final_name := if skill_name.len > 0 { skill_name } else { parsed_skill.name }
	final_desc := if skill_desc.len > 0 { skill_desc } else { parsed_skill.description }
	if parsed_skill.allowed_tools_declared && !has_manifest_permissions {
		permissions = build_skill_permissions_from_tools(agent_skill_allowed_tool_names(parsed_skill.allowed_tools))
	}

	id := sanitize_imported_skill_id(final_name, clean_url)
	base_dir := os.join_path(data_dir, 'imported-skills', id)
	os.mkdir_all(base_dir, mode: 0o700)!
	skill_path := os.join_path(base_dir, 'SKILL.md')
	os.write_file(skill_path, skill_md)!
	now := time.utc().format_rfc3339()
	unreviewed := resolved_sha.len == 0
	review_status := if unreviewed { 'unreviewed' } else { 'pending-initial-review' }
	unreviewed_accepted := input.accept_unreviewed || unreviewed
	record := ImportedUrlSkillRecord{
		id:               id
		schema_version:   schema_version
		source_url:       clean_url
		ref:              resolved_ref
		resolved_sha:     resolved_sha
		skill_name:       final_name
		description:      final_desc
		content_sha256:   content_sha
		permissions:      permissions
		script_execution: 'denied'
		local_path:       skill_path
		provenance:       ImportedUrlSkillProvenance{
			imported_at:         now
			imported_by:         actor
			review_status:       review_status
			unreviewed_accepted: unreviewed_accepted
		}
	}
	stored_manifest := StoredSkillImportManifestFile{
		schema_version:   schema_version
		source_url:       clean_url
		ref:              resolved_ref
		resolved_sha:     resolved_sha
		skill_name:       final_name
		content_sha256:   content_sha
		permissions:      permissions
		script_execution: 'denied'
		provenance:       StoredSkillImportManifestProvenance{
			imported_at:         now
			imported_by:         actor
			review_status:       review_status
			unreviewed_accepted: unreviewed_accepted
		}
	}
	manifest_path := os.join_path(base_dir, 'import-manifest.json')
	os.write_file(manifest_path, json2.encode(stored_manifest))!

	store.mu.@lock()
	defer {
		store.mu.unlock()
	}
	ensure_imported_skills_tables_unlocked(mut store.db)!
	perms_json := json2.encode(permissions)
	_ = store.db.exec_param_many('INSERT INTO imported_url_skills (id, schema_version, source_url, git_ref, resolved_sha, skill_name, description, content_sha256, permissions_json, script_execution, local_path, unreviewed, imported_by, imported_at, refreshed_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			schema_version = excluded.schema_version,
			source_url = excluded.source_url,
			git_ref = excluded.git_ref,
			resolved_sha = excluded.resolved_sha,
			skill_name = excluded.skill_name,
			description = excluded.description,
			content_sha256 = excluded.content_sha256,
			permissions_json = excluded.permissions_json,
			script_execution = excluded.script_execution,
			local_path = excluded.local_path,
			unreviewed = excluded.unreviewed,
			refreshed_at = excluded.imported_at',
		[id, schema_version.str(), clean_url, resolved_ref, resolved_sha, final_name, final_desc,
			content_sha, perms_json, 'denied', skill_path, if unreviewed_accepted {
				'1'
			} else {
				'0'
			}, actor, now, now])!
	return record
}

pub fn import_url_skill(mut store Store, data_dir string, actor string, input SkillUrlImportInput) !ImportedUrlSkillRecord {
	return import_url_skill_with_fetcher(mut store, data_dir, actor, input, default_skill_http_fetch)
}

pub fn refresh_imported_url_skill_with_fetcher(mut store Store, data_dir string, id string,
	fetcher SkillHttpFetcher) !ImportedUrlSkillRecord {
	clean_id := id.trim_space()
	if clean_id.len == 0 {
		return error('skill id is required')
	}
	mut source_url := ''
	mut git_ref := ''
	mut resolved_sha := ''
	mut unreviewed := false
	mut imported_by := ''
	mut imported_at := ''
	{
		store.mu.@lock()
		ensure_imported_skills_tables_unlocked(mut store.db) or {
			store.mu.unlock()
			return err
		}
		rows := store.db.exec_param('SELECT source_url, git_ref, resolved_sha, unreviewed, imported_by, imported_at FROM imported_url_skills WHERE id = ?',
			clean_id) or {
			store.mu.unlock()
			return err
		}
		store.mu.unlock()
		if rows.len == 0 || rows[0].vals.len < 6 {
			return error('imported skill not found')
		}
		source_url = rows[0].vals[0]
		git_ref = rows[0].vals[1]
		resolved_sha = rows[0].vals[2]
		unreviewed = rows[0].vals[3] == '1'
		imported_by = rows[0].vals[4]
		imported_at = rows[0].vals[5]
	}
	rec := import_url_skill_with_fetcher(mut store, data_dir, imported_by, SkillUrlImportInput{
		url:               source_url
		ref:               git_ref
		sha:               resolved_sha
		accept_unreviewed: unreviewed
	}, fetcher)!
	return ImportedUrlSkillRecord{
		...rec
		provenance: ImportedUrlSkillProvenance{
			imported_at:         if imported_at.len > 0 {
				imported_at
			} else {
				rec.provenance.imported_at
			}
			imported_by:         rec.provenance.imported_by
			review_status:       rec.provenance.review_status
			unreviewed_accepted: rec.provenance.unreviewed_accepted
			refreshed_at:        rec.provenance.imported_at
		}
	}
}

pub fn refresh_imported_url_skill(mut store Store, data_dir string, id string) !ImportedUrlSkillRecord {
	return refresh_imported_url_skill_with_fetcher(mut store, data_dir, id, default_skill_http_fetch)
}

pub fn list_imported_url_skills(mut store Store) ![]ImportedUrlSkillRecord {
	store.mu.@lock()
	defer {
		store.mu.unlock()
	}
	ensure_imported_skills_tables_unlocked(mut store.db)!
	rows := store.db.exec('SELECT id, schema_version, source_url, git_ref, resolved_sha, skill_name, description, content_sha256, permissions_json, script_execution, local_path, unreviewed, imported_by, imported_at, refreshed_at FROM imported_url_skills ORDER BY imported_at DESC') or {
		[]sqlite.Row{}
	}
	mut out := []ImportedUrlSkillRecord{cap: rows.len}
	for row in rows {
		if row.vals.len < 15 {
			continue
		}
		perms := decode_imported_skill_permissions(row.vals[8])
		sv := if row.vals[1].int() > 0 { row.vals[1].int() } else { 1 }
		unrev := row.vals[4].len == 0
		out << ImportedUrlSkillRecord{
			id:               row.vals[0]
			schema_version:   sv
			source_url:       row.vals[2]
			ref:              row.vals[3]
			resolved_sha:     row.vals[4]
			skill_name:       row.vals[5]
			description:      row.vals[6]
			content_sha256:   row.vals[7]
			permissions:      perms
			script_execution: row.vals[9]
			local_path:       row.vals[10]
			provenance:       ImportedUrlSkillProvenance{
				imported_at:         row.vals[13]
				imported_by:         row.vals[12]
				review_status:       if unrev { 'unreviewed' } else { 'pending-initial-review' }
				unreviewed_accepted: row.vals[11] == '1'
				refreshed_at:        row.vals[14]
			}
		}
	}
	return out
}
