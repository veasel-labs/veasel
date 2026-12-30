module main

import encoding.utf8
import json2
import os
import yaml

const plugin_manifest_schema = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json'
const plugin_mcp_schema = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json'
const plugin_schema_key = '$' + 'schema'
const veasel_extension_namespace = 'com.veasel.code'
const max_veasel_extension_display_name_len = 64
const max_plugin_manifest_bytes = 1_000_000
const max_plugin_skill_bytes = 1_000_000
const max_plugin_skill_resource_bytes = 512_000
const max_plugin_skill_frontmatter_bytes = 64_000
const max_plugin_skills = 256
const max_plugin_agents = 256
const max_agent_skill_listed_resources = 10
const max_agent_skill_list_scan_entries = 256
const max_plugin_mcp_servers = 128
const max_plugin_mcp_args = 4096
const max_plugin_mcp_env = 256
const max_plugin_mcp_env_key_len = 256
const max_plugin_mcp_headers = 128
const max_plugin_mcp_header_value_bytes = 4096
const max_plugin_mcp_server_name_len = 64

struct AgentPlugin {
pub:
	root     string
	manifest PluginManifest
pub mut:
	skills               []PluginSkill
	mcp_servers          []PluginMCPServer
	agents               []PluginAgent
	diagnostics          []PluginDiagnostic
	veasel_has_directory bool
}

pub struct PluginAgent {
pub:
	name              string
	description       string
	path              string
	tools             []string
	kind              string
	skills            []string
	collaborates_with []string
	model_tier        string
	effort            string
}

pub struct PluginAgentSummary {
pub:
	name        string
	description string
	kind        string   @[omitempty]
	tools       []string @[omitempty]
	skills      []string @[omitempty]
	model_tier  string   @[json: 'model_tier'; omitempty]
	effort      string   @[omitempty]
	enabled     bool = true
}

pub struct PluginAgentView {
pub:
	id          string
	plugin_name string @[json: 'plugin_name']
	name        string
	description string
	kind        string          @[omitempty]
	tools       []string        @[omitempty]
	skills      []string        @[omitempty]
	model_tier  string          @[json: 'model_tier'; omitempty]
	effort      string          @[omitempty]
	scope       PluginLinkScope @[json: 'scope']
	enabled     bool = true
}

pub struct PluginAgentCatalog {
pub:
	ok        bool
	directory string
	agents    []PluginAgentView
}

struct PluginManifest {
pub:
	name                string
	version             string
	description         string
	license             string
	veasel_display_name string
	root_fields         map[string]json2.Any
}

struct PluginSkill {
pub:
	name        string
	description string
	path        string
	// Agent Skills hint only; it must never grant authority beyond user policy.
	allowed_tools            string
	allowed_tools_declared   bool
	disable_model_invocation bool
	// Inert advisory schedule metadata only; never auto-scheduled.
	schedule_hint string
mut:
	directory string
}

struct PluginMCPServer {
pub:
	name       string
	transport  string
	command    string
	args       []string
	url        string
	headers    map[string]string
	cwd        string
	env        map[string]string
	credential string // named HTTP credential; enables one OAuth refresh retry on 401
pub mut:
	plugin_name string
	// workspace is the active session directory only when a separate
	// session-level write grant was recorded for this trusted server.
	workspace string
}

struct PluginDiagnostic {
pub:
	component string
	message   string
}

fn canonical_plugin_root(path string) !string {
	if path.len == 0 || path.len > os.max_path_len {
		return error('invalid plugin directory')
	}
	root := os.real_path(path)
	if !os.is_abs_path(root) || !os.is_dir(root) {
		return error('plugin directory does not exist')
	}
	return root
}

fn plugin_path(root string, relative string) !string {
	if relative.len == 0 || os.is_abs_path(relative) {
		return error('invalid plugin-relative path')
	}
	for segment in relative.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('plugin-relative path must not ascend from its root')
		}
	}
	joined := os.join_path(root, relative)
	if !os.exists(joined) {
		return error('plugin-relative path does not exist')
	}
	resolved := os.real_path(joined)
	if !os.is_abs_path(resolved) {
		return error('plugin-relative path could not be resolved')
	}
	if !path_is_within(root, resolved) {
		return error('plugin path escapes its package root')
	}
	return resolved
}

// read_plugin_file bounds allocation even if a package changes after a size
// check. The extra byte detects growth beyond the supported limit.
fn read_plugin_file(path string, limit int) !string {
	if limit < 0 {
		return error('invalid plugin file size limit')
	}
	mut file := os.open(path)!
	defer {
		file.close()
	}
	mut bytes := []u8{len: limit + 1}
	count := file.read_bytes_into(0, mut bytes)!
	if count > limit {
		return error('plugin file exceeds the size limit')
	}
	return bytes[..count].bytestr()
}

fn path_is_within(root string, path string) bool {
	canonical_root := os.real_path(root).trim_right(os.path_separator)
	canonical_path := os.real_path(path)
	if canonical_root == '' {
		return canonical_path.starts_with(os.path_separator)
	}
	if canonical_path == canonical_root {
		return true
	}
	return canonical_path.starts_with(canonical_root + os.path_separator)
}

fn load_agent_plugin(directory string) !AgentPlugin {
	root := canonical_plugin_root(directory)!
	mut manifest_rel := 'plugin.json'
	mut require_schema := true
	if _ := os.lstat(os.join_path(root, 'plugin.json')) {
		manifest_rel = 'plugin.json'
		require_schema = true
	} else {
		manifest_rel = '.claude-plugin/plugin.json'
		require_schema = false
	}
	manifest_path := plugin_path(root, manifest_rel) or {
		return error('plugin.json must be a regular file in the plugin root')
	}
	if !os.is_file(manifest_path) {
		return error('plugin.json must be a regular file in the plugin root')
	}
	manifest_text := read_plugin_file(manifest_path, max_plugin_manifest_bytes)!
	fields := json2.decode[map[string]json2.Any](manifest_text) or {
		return error('plugin.json must be a JSON object')
	}
	manifest, diagnostics := if require_schema {
		parse_plugin_manifest(fields)!
	} else {
		parse_claude_plugin_manifest(fields)!
	}
	mut plugin := AgentPlugin{
		root:        root
		manifest:    manifest
		diagnostics: diagnostics
	}
	load_veasel_code_directory(root, mut plugin)
	load_plugin_skills(root, mut plugin)
	load_plugin_mcp_with_options(root, fields, require_schema, mut plugin)
	load_plugin_agents(root, fields, mut plugin)
	for index in 0 .. plugin.mcp_servers.len {
		plugin.mcp_servers[index].plugin_name = plugin.manifest.name
	}
	return plugin
}

fn parse_plugin_manifest(fields map[string]json2.Any) !(PluginManifest, []PluginDiagnostic) {
	return parse_plugin_manifest_with_options(fields, true)
}

fn parse_claude_plugin_manifest(fields map[string]json2.Any) !(PluginManifest, []PluginDiagnostic) {
	return parse_plugin_manifest_with_options(fields, false)
}

fn parse_plugin_manifest_with_options(fields map[string]json2.Any, require_schema bool) !(PluginManifest, []PluginDiagnostic) {
	mut diagnostics := []PluginDiagnostic{}
	allowed_fields := [plugin_schema_key, 'name', 'version', 'description', 'author', 'homepage',
		'repository', 'license', 'keywords', 'extensions']
	for key, _ in fields {
		if key !in allowed_fields {
			diagnostics << PluginDiagnostic{
				component: 'plugin.json'
				message:   'Ignoring unknown top-level field `${key}`'
			}
		}
	}
	if require_schema {
		schema := plugin_required_string(fields, plugin_schema_key)!
		if schema != plugin_manifest_schema {
			return error('unsupported Agent Plugins manifest schema')
		}
	} else if schema_val := fields[plugin_schema_key] {
		if schema_val !is string || (schema_val as string).trim_space().len == 0 {
			return error('plugin field `${plugin_schema_key}` must be a non-empty string')
		}
		if (schema_val as string) != plugin_manifest_schema {
			return error('unsupported Agent Plugins manifest schema')
		}
	}
	name := plugin_required_string(fields, 'name')!
	if !is_valid_plugin_name(name) {
		return error('plugin name does not satisfy the Agent Plugins v1.0.0 name rules')
	}
	mut optional := map[string]string{}
	for key in ['version', 'description', 'homepage', 'repository', 'license'] {
		if value := fields[key] {
			if value is string {
				text := value as string
				if plugin_text_has_unsafe_controls(text) {
					return error('plugin field `${key}` must not contain control bytes')
				}
				optional[key] = text
			} else {
				return error('plugin field `${key}` must be a string')
			}
		}
	}
	if author := fields['author'] {
		if author is map[string]json2.Any {
			for key, value in author {
				if key !in ['name', 'email', 'url'] || value !is string {
					return error('plugin author fields are invalid')
				}
				if plugin_text_has_unsafe_controls(value as string) {
					return error('plugin author fields must not contain control bytes')
				}
			}
		} else {
			return error('plugin author must be an object')
		}
	}
	if keywords := fields['keywords'] {
		if keywords is []json2.Any {
			for keyword in keywords {
				if keyword !is string {
					return error('plugin keywords must be strings')
				}
				if plugin_text_has_unsafe_controls(keyword as string) {
					return error('plugin keywords must not contain control bytes')
				}
			}
		} else {
			return error('plugin keywords must be an array')
		}
	}
	mut veasel_display_name := ''
	if extensions := fields['extensions'] {
		if extensions !is map[string]json2.Any {
			diagnostics << PluginDiagnostic{
				component: 'plugin.json'
				message:   'Ignoring non-object extensions field'
			}
		} else {
			for namespace, value in extensions {
				if namespace != veasel_extension_namespace {
					continue
				}
				if value !is map[string]json2.Any {
					diagnostics << PluginDiagnostic{
						component: veasel_extension_namespace
						message:   'Ignoring invalid Veasel extension data'
					}
					continue
				}
				label, label_diagnostics := veasel_extension_display_name(value as map[string]json2.Any)
				veasel_display_name = label
				diagnostics << label_diagnostics
			}
		}
	}
	return PluginManifest{
		name:                name
		version:             optional['version']
		description:         optional['description']
		license:             optional['license']
		veasel_display_name: veasel_display_name
		root_fields:         fields
	}, diagnostics
}

// veasel_extension_display_name reads only the documented label. Other keys in
// the owned namespace are ignored so a future field cannot change loading.
fn veasel_extension_display_name(value map[string]json2.Any) (string, []PluginDiagnostic) {
	mut diagnostics := []PluginDiagnostic{}
	mut display_name := ''
	for key, raw in value {
		if key != 'display_name' {
			diagnostics << PluginDiagnostic{
				component: veasel_extension_namespace
				message:   'Ignoring unsupported Veasel extension field `${key}`'
			}
			continue
		}
		if raw !is string || !is_safe_veasel_extension_label((raw as string).trim_space()) {
			diagnostics << PluginDiagnostic{
				component: veasel_extension_namespace
				message:   'Ignoring invalid Veasel extension display_name'
			}
			continue
		}
		display_name = (raw as string).trim_space()
	}
	return display_name, diagnostics
}

fn is_safe_veasel_extension_label(value string) bool {
	if value.len < 1 || value.len > max_veasel_extension_display_name_len {
		return false
	}
	for character in value {
		if character < ` ` || character == 0x7f {
			return false
		}
	}
	return true
}

// load_veasel_code_directory records whether the exact client directory is
// contained in the package. It does not list, read, or execute the contents.
fn load_veasel_code_directory(root string, mut plugin AgentPlugin) {
	candidate := os.join_path(root, veasel_extension_namespace)
	if !os.exists(candidate) {
		return
	}
	resolved := plugin_path(root, veasel_extension_namespace) or {
		plugin.diagnostics << PluginDiagnostic{
			component: veasel_extension_namespace
			message:   'Ignoring Veasel extension directory outside the plugin root'
		}
		return
	}
	if !os.is_dir(resolved) {
		plugin.diagnostics << PluginDiagnostic{
			component: veasel_extension_namespace
			message:   'Ignoring Veasel extension path that is not a directory'
		}
		return
	}
	plugin.veasel_has_directory = true
}

fn plugin_required_string(fields map[string]json2.Any, key string) !string {
	value := fields[key] or { return error('plugin field `${key}` is required') }
	if value is string {
		text := value as string
		if text.trim_space().len > 0 {
			return text
		}
	}
	return error('plugin field `${key}` must be a non-empty string')
}

fn is_valid_plugin_name(name string) bool {
	if name.len < 1 || name.len > 64 || name[0] !in `a` .. `z` && name[0] !in `0` .. `9`
		|| name[name.len - 1] !in `a` .. `z` && name[name.len - 1] !in `0` .. `9`
		|| name.contains('--') || name.contains('..') {
		return false
	}
	for c in name {
		if c !in `a` .. `z` && c !in `0` .. `9` && c !in [`-`, `.`] {
			return false
		}
	}
	return true
}

fn load_plugin_skills(root string, mut plugin AgentPlugin) {
	_ := os.lstat(os.join_path(root, 'skills')) or { return }
	skills_path := plugin_path(root, 'skills') or {
		plugin.diagnostics << PluginDiagnostic{
			component: 'skills'
			message:   'Ignoring skills directory outside the plugin root'
		}
		return
	}
	if !os.is_dir(skills_path) {
		plugin.diagnostics << PluginDiagnostic{
			component: 'skills'
			message:   'Ignoring invalid skills component: expected a directory'
		}
		return
	}
	entries := os.ls(skills_path) or {
		plugin.diagnostics << PluginDiagnostic{
			component: 'skills'
			message:   'Unable to list skills directory'
		}
		return
	}
	if entries.len > max_plugin_skills {
		plugin.diagnostics << PluginDiagnostic{
			component: 'skills'
			message:   'Ignoring skills directory with more than ${max_plugin_skills} entries'
		}
		return
	}
	for entry in entries {
		resolved_candidate := plugin_path(root, os.join_path('skills', entry)) or {
			plugin.diagnostics << PluginDiagnostic{
				component: 'skills/${entry}'
				message:   'Skipping skill outside the plugin root'
			}
			continue
		}
		if !os.is_dir(resolved_candidate) {
			continue
		}
		_ := os.lstat(os.join_path(root, 'skills', entry, 'SKILL.md')) or { continue }
		resolved_skill := plugin_path(root, os.join_path('skills', entry, 'SKILL.md')) or {
			plugin.diagnostics << PluginDiagnostic{
				component: 'skills/${entry}'
				message:   'Skipping skill file outside the plugin root'
			}
			continue
		}
		if !os.is_file(resolved_skill) {
			continue
		}
		content := read_plugin_file(resolved_skill, max_plugin_skill_bytes) or {
			plugin.diagnostics << PluginDiagnostic{
				component: 'skills/${entry}'
				message:   'Unable to read skill file'
			}
			continue
		}
		mut skill := parse_agent_skill(entry, resolved_skill, content) or {
			plugin.diagnostics << PluginDiagnostic{
				component: 'skills/${entry}'
				message:   'Skipping invalid Agent Skill: ${err.msg()}'
			}
			continue
		}
		skill.directory = resolved_candidate
		plugin.skills << skill
	}
}

fn normalize_skill_frontmatter_for_yaml(raw_lines []string) string {
	mut out := []string{cap: raw_lines.len}
	mut i := 0
	for i < raw_lines.len {
		line := raw_lines[i]
		// Fold multiline wrapped plain scalars on top-level `description:` into a single JSON-quoted line
		// so standard YAML 1.2 wrapped scalars (common in upstream Agent Skills) parse reliably.
		if line.starts_with('description:') {
			first_val := line['description:'.len..].trim_space()
			is_block := first_val in ['>', '>-', '|', '|-']
			mut parts := []string{}
			if !is_block && first_val.len > 0 {
				parts << first_val
			}
			mut j := i + 1
			for j < raw_lines.len {
				next := raw_lines[j]
				if next.trim_space().len == 0 {
					if is_block {
						j++
						continue
					}
					break
				}
				if !next.starts_with(' ') && !next.starts_with('\t') {
					break
				}
				trimmed_next := next.trim_space()
				if trimmed_next.starts_with('- ') {
					break
				}
				parts << trimmed_next
				j++
			}
			if j > i + 1 || is_block {
				joined := parts.join(' ').trim_space()
				// Unwrap outer single/double quotes if the original already had them across lines.
				cleaned := if joined.len >= 2
					&& ((joined.starts_with('"') && joined.ends_with('"'))
						|| (joined.starts_with("'") && joined.ends_with("'"))) {
					joined[1..joined.len - 1]
				} else {
					joined
				}
				out << 'description: ${json2.encode(cleaned)}'
				i = j
				continue
			}
		}
		out << line
		i++
	}
	return out.join('\n')
}

fn parse_agent_skill(directory_name string, path string, content string) !PluginSkill {
	lines := content.replace('\r\n', '\n').replace('\r', '\n').split('\n')
	if lines.len < 3 || lines[0].trim_space() != '---' {
		return error('missing YAML frontmatter')
	}
	mut closing := -1
	for index in 1 .. lines.len {
		if lines[index].trim_space() == '---' {
			closing = index
			break
		}
	}
	if closing < 0 {
		return error('unterminated YAML frontmatter')
	}
	frontmatter := normalize_skill_frontmatter_for_yaml(lines[1..closing])
	if frontmatter.len > max_plugin_skill_frontmatter_bytes {
		return error('YAML frontmatter exceeds the size limit')
	}
	doc := yaml.parse_text(frontmatter) or { return error('invalid YAML frontmatter') }
	if doc.root !is map[string]yaml.Any {
		return error('frontmatter must be a YAML mapping')
	}
	fields := doc.root as map[string]yaml.Any
	// Unknown top-level fields are ignored, mirroring parse_plugin_manifest.
	// Distribution ecosystems annotate skills with inert provenance and
	// routing metadata (`origin`, `tools`, `triggers`, `requires`, trust
	// blocks, ...) that is never executed; allow-listing individual keys
	// silently dropped every such skill (`origin` alone needed a fix).
	// Only the fields parsed below influence behavior, and each of those
	// is still type- and content-checked.
	name := skill_required_string(fields, 'name')!
	description := skill_required_string(fields, 'description')!
	if !is_valid_skill_name(name) || name != directory_name {
		return error('skill name must be valid and match its directory')
	}
	if description.runes().len > 1024 {
		return error('skill description exceeds 1024 characters')
	}
	if description.trim_space().len == 0 {
		return error('skill description must not be empty')
	}
	if skill_text_has_unsafe_controls(description) {
		return error('skill description must not contain control bytes')
	}
	mut allowed_tools := ''
	mut allowed_tools_declared := false
	for key in ['license', 'compatibility', 'allowed-tools'] {
		if value := fields[key] {
			if value !is string {
				return error('skill field `${key}` must be a string')
			}
			text := value as string
			if skill_text_has_unsafe_controls(text) {
				return error('skill field `${key}` must not contain control bytes')
			}
			if key == 'compatibility' && (text.runes().len == 0 || text.runes().len > 500) {
				return error('skill compatibility must contain 1 to 500 characters')
			}
			if key == 'allowed-tools' {
				if text.trim_space().len == 0 {
					return error('skill allowed-tools must not be empty when declared')
				}
				allowed_tools = text
				allowed_tools_declared = true
			}
		}
	}
	mut disable_model_invocation := false
	if value := fields['disable-model-invocation'] {
		disable_model_invocation = skill_truthy_flag(value, 'disable-model-invocation')!
	}
	mut schedule_hint := ''
	for key in ['schedule_hint', 'schedule-hint', 'schedule'] {
		if value := fields[key] {
			if value !is string {
				return error('skill field `${key}` must be a string')
			}
			text := (value as string).trim_space()
			if skill_text_has_unsafe_controls(text) {
				return error('skill field `${key}` must not contain control bytes')
			}
			if text.runes().len > 256 {
				return error('skill field `${key}` exceeds 256 characters')
			}
			if schedule_hint.len == 0 && text.len > 0 {
				schedule_hint = text
			}
		}
	}
	if metadata := fields['metadata'] {
		if metadata !is map[string]yaml.Any {
			return error('skill metadata must be a mapping')
		}
		meta := metadata as map[string]yaml.Any
		for _, value in meta {
			if value !is string {
				return error('skill metadata values must be strings')
			}
			if skill_text_has_unsafe_controls(value as string) {
				return error('skill metadata values must not contain control bytes')
			}
		}
		if value := meta['disable-model-invocation'] {
			if skill_truthy_flag(value, 'metadata.disable-model-invocation')! {
				disable_model_invocation = true
			}
		}
		// OpenCode hides skills from the model catalog when autoinvoke is false.
		if value := meta['opencode/autoinvoke'] {
			if !skill_truthy_flag(value, 'metadata.opencode/autoinvoke')! {
				disable_model_invocation = true
			}
		}
	}
	return PluginSkill{
		name:                     name
		description:              description
		path:                     path
		allowed_tools:            allowed_tools
		allowed_tools_declared:   allowed_tools_declared
		disable_model_invocation: disable_model_invocation
		schedule_hint:            schedule_hint
	}
}

fn skill_truthy_flag(value yaml.Any, field string) !bool {
	if value is bool {
		return value as bool
	}
	if value is string {
		text := (value as string).trim_space().to_lower()
		if text in ['true', 'yes', '1'] {
			return true
		}
		if text in ['false', 'no', '0'] {
			return false
		}
		return error('skill field `${field}` must be a boolean')
	}
	return error('skill field `${field}` must be a boolean')
}

fn skill_text_has_unsafe_controls(value string) bool {
	return plugin_text_has_unsafe_controls(value)
}

fn plugin_text_has_unsafe_controls(value string) bool {
	for c in value {
		// Reject C0 controls and DEL so plugin/skill metadata cannot hide review-breaking bytes.
		// YAML already rejects many of these at parse time; catch survivors like TAB.
		if c < 32 || c == 127 {
			return true
		}
	}
	return false
}

// load_skill_instructions implements Agent Skills progressive disclosure: the
// host keeps metadata available for discovery and reads the body only when the
// user enables the skill for the session or the model calls agent_skill_load.
fn load_skill_instructions(plugin_root string, skill PluginSkill) !string {
	root := canonical_plugin_root(plugin_root)!
	path := os.real_path(skill.path)
	if !path_is_within(root, path) {
		return error('skill path escapes its plugin root')
	}
	if !os.is_file(path) {
		return error('skill file is missing or exceeds the size limit')
	}
	content := read_plugin_file(path, max_plugin_skill_bytes)!
	current := parse_agent_skill(skill.name, path, content)!
	if current.name != skill.name || current.description != skill.description {
		return error('skill metadata changed after discovery')
	}
	return extract_agent_skill_body(content)
}

fn load_agent_skill_resource(skill_root string, relative_path string) !string {
	if relative_path.len == 0 || relative_path.len > os.max_path_len || relative_path.contains('\0') {
		return error('invalid Agent Skill resource path')
	}
	root := canonical_plugin_root(skill_root)!
	if root != skill_root {
		return error('Agent Skill resource root changed after activation')
	}
	path := plugin_path(root, relative_path)!
	if !os.is_file(path) {
		return error('Agent Skill resource is not a regular file')
	}
	content := read_plugin_file(path, max_plugin_skill_resource_bytes)!
	if os.real_path(root) != root || os.real_path(path) != path {
		return error('Agent Skill resource path changed while reading')
	}
	content_bytes := content.bytes()
	if content.contains('\0') || (content_bytes.len > 0 && !utf8.validate(&content_bytes[0], content_bytes.len)) {
		return error('Agent Skill resource must be UTF-8 text')
	}
	return content
}

struct AgentSkillResourceLister {
mut:
	root      string
	files     []string
	scanned   int
	truncated bool
}

fn (mut lister AgentSkillResourceLister) visit(path string, entry os.WalkDirEntry) os.WalkDirAction {
	if entry.err != none {
		lister.truncated = true
		return .proceed
	}
	if entry.is_dir {
		return .proceed
	}
	if entry.typ != .regular || os.is_link(path) {
		return .proceed
	}
	lister.scanned++
	if lister.scanned > max_agent_skill_list_scan_entries {
		lister.truncated = true
		return .stop
	}
	if entry.name == 'SKILL.md' && os.dir(path) == lister.root {
		return .proceed
	}
	relative_path := os.path_rel(lister.root, path) or {
		lister.truncated = true
		return .proceed
	}
	normalized := relative_path.replace('\\', '/')
	if normalized.len == 0 || normalized.contains('\0') || normalized.contains('..') {
		return .proceed
	}
	lister.files << normalized
	if lister.files.len >= max_agent_skill_listed_resources {
		lister.truncated = lister.scanned < max_agent_skill_list_scan_entries
		return .stop
	}
	return .proceed
}

// list_agent_skill_resource_paths samples relative files inside a skill folder
// for model guidance. It never reads file contents and never follows symlinks.
fn list_agent_skill_resource_paths(skill_root string) !([]string, bool) {
	root := canonical_plugin_root(skill_root)!
	if root != skill_root {
		return error('Agent Skill resource root changed after discovery')
	}
	mut lister := AgentSkillResourceLister{
		root:  root
		files: []string{cap: max_agent_skill_listed_resources}
	}
	os.walk_dir(root, lister.visit)!
	lister.files.sort()
	if lister.files.len > max_agent_skill_listed_resources {
		lister.files = lister.files[..max_agent_skill_listed_resources]
		lister.truncated = true
	}
	return lister.files, lister.truncated
}

fn extract_agent_skill_body(content string) !string {
	lines := content.replace('\r\n', '\n').replace('\r', '\n').split('\n')
	if lines.len < 3 || lines[0].trim_space() != '---' {
		return error('skill frontmatter changed after discovery')
	}
	mut closing := -1
	for index in 1 .. lines.len {
		if lines[index].trim_space() == '---' {
			closing = index
			break
		}
	}
	if closing < 0 {
		return error('skill frontmatter changed after discovery')
	}
	mut position := 0
	mut line_index := 0
	for position < content.len {
		if line_index == closing + 1 {
			return content[position..]
		}
		if content[position] == `\r` {
			position++
			if position < content.len && content[position] == `\n` {
				position++
			}
			line_index++
		} else if content[position] == `\n` {
			position++
			line_index++
		} else {
			position++
		}
	}
	if line_index == closing {
		return ''
	}
	return error('skill frontmatter changed after discovery')
}

fn skill_required_string(fields map[string]yaml.Any, key string) !string {
	value := fields[key] or { return error('`${key}` is required') }
	if value is string {
		text := value as string
		if text.trim_space().len > 0 {
			return text
		}
	}
	return error('`${key}` must be a non-empty string')
}

fn is_valid_skill_name(name string) bool {
	if name.len == 0 {
		return false
	}
	mut rune_count := 0
	mut previous_was_hyphen := false
	for c in name.runes_iterator() {
		rune_count++
		if rune_count > 64 {
			return false
		}
		if c == `-` {
			if rune_count == 1 || previous_was_hyphen {
				return false
			}
			previous_was_hyphen = true
			continue
		}
		previous_was_hyphen = false
		if (!utf8.is_letter(c) && !utf8.is_number(c)) || c.to_lower() != c {
			return false
		}
	}
	return rune_count > 0 && !previous_was_hyphen
}

struct PluginAgentCandidate {
	rel_path      string
	expected_stem string
}

fn trim_plugin_relative_dir(raw string) string {
	mut clean := raw.trim_space().replace('\\', '/')
	for clean.starts_with('./') {
		clean = clean[2..]
	}
	return clean.trim_right('/')
}

fn plugin_agent_candidate_dirs(root string, fields map[string]json2.Any, mut plugin AgentPlugin) []string {
	mut rel_candidates := []string{}
	if _ := os.lstat(os.join_path(root, 'agents')) {
		rel_candidates << 'agents'
	}
	if extensions := fields['extensions'] {
		if extensions is map[string]json2.Any {
			if claude_ext := extensions['com.anthropic.claude-code'] {
				if claude_ext is map[string]json2.Any {
					if agents_val := claude_ext['agents'] {
						if agents_val is string {
							trimmed := trim_plugin_relative_dir(agents_val as string)
							if trimmed.len > 0 && !os.is_abs_path(trimmed) && trimmed !in rel_candidates {
								rel_candidates << trimmed
							} else if trimmed.len > 0 && os.is_abs_path(trimmed) {
								plugin.diagnostics << PluginDiagnostic{
									component: 'agents'
									message:   'Ignoring claude-code agents path outside the plugin root'
								}
							}
						}
					}
				}
			}
		}
	}
	if _ := os.lstat(os.join_path(root, '.claude-plugin', 'agents')) {
		if '.claude-plugin/agents' !in rel_candidates {
			rel_candidates << '.claude-plugin/agents'
		}
	}
	mut resolved_dirs := []string{}
	mut seen_dirs := map[string]bool{}
	for rel in rel_candidates {
		resolved := plugin_path(root, rel) or {
			plugin.diagnostics << PluginDiagnostic{
				component: rel
				message:   'Ignoring agents directory outside the plugin root'
			}
			continue
		}
		if !os.is_dir(resolved) {
			plugin.diagnostics << PluginDiagnostic{
				component: rel
				message:   'Ignoring invalid agents component: expected a directory'
			}
			continue
		}
		if resolved in seen_dirs {
			continue
		}
		seen_dirs[resolved] = true
		resolved_dirs << rel
	}
	return resolved_dirs
}

fn collect_plugin_agent_candidates(rel_dir string, dir_abs string) ![]PluginAgentCandidate {
	entries := os.ls(dir_abs)!
	if entries.len > max_plugin_agents {
		return error('agents directory exceeds ${max_plugin_agents} entries')
	}
	sorted := entries.sorted()
	mut plain_md := []PluginAgentCandidate{}
	mut dir_agent_md := []PluginAgentCandidate{}
	mut dir_same_md := []PluginAgentCandidate{}
	mut dot_agent_md := []PluginAgentCandidate{}
	for entry in sorted {
		if entry.to_lower() == 'readme.md' {
			continue
		}
		rel_entry := '${rel_dir}/${entry}'
		if entry.ends_with('.agent.md') && entry.len > '.agent.md'.len {
			stem := entry[..entry.len - '.agent.md'.len]
			dot_agent_md << PluginAgentCandidate{
				rel_path:      rel_entry
				expected_stem: stem
			}
			continue
		}
		if entry.ends_with('.md') && entry.len > '.md'.len {
			stem := entry[..entry.len - '.md'.len]
			plain_md << PluginAgentCandidate{
				rel_path:      rel_entry
				expected_stem: stem
			}
			continue
		}
		child_abs := os.join_path(dir_abs, entry)
		if os.is_dir(child_abs) {
			if _ := os.lstat(os.join_path(child_abs, 'AGENT.md')) {
				dir_agent_md << PluginAgentCandidate{
					rel_path:      '${rel_entry}/AGENT.md'
					expected_stem: entry
				}
			}
			if _ := os.lstat(os.join_path(child_abs, '${entry}.md')) {
				dir_same_md << PluginAgentCandidate{
					rel_path:      '${rel_entry}/${entry}.md'
					expected_stem: entry
				}
			}
		}
	}
	mut ordered := []PluginAgentCandidate{cap: plain_md.len + dir_agent_md.len + dir_same_md.len + dot_agent_md.len}
	ordered << plain_md
	ordered << dir_agent_md
	ordered << dir_same_md
	ordered << dot_agent_md
	return ordered
}

fn load_plugin_agents(root string, fields map[string]json2.Any, mut plugin AgentPlugin) {
	rel_dirs := plugin_agent_candidate_dirs(root, fields, mut plugin)
	if rel_dirs.len == 0 {
		return
	}
	mut seen_agent_names := map[string]bool{}
	for rel_dir in rel_dirs {
		dir_abs := plugin_path(root, rel_dir) or { continue }
		candidates := collect_plugin_agent_candidates(rel_dir, dir_abs) or {
			plugin.diagnostics << PluginDiagnostic{
				component: rel_dir
				message:   'Ignoring agents directory: ${err.msg()}'
			}
			continue
		}
		for candidate in candidates {
			if plugin.agents.len >= max_plugin_agents {
				break
			}
			if candidate.expected_stem in seen_agent_names {
				continue
			}
			resolved_file := plugin_path(root, candidate.rel_path) or {
				plugin.diagnostics << PluginDiagnostic{
					component: candidate.rel_path
					message:   'Skipping agent file outside the plugin root'
				}
				continue
			}
			if !os.is_file(resolved_file) {
				continue
			}
			content := read_plugin_file(resolved_file, max_plugin_skill_bytes) or {
				plugin.diagnostics << PluginDiagnostic{
					component: candidate.rel_path
					message:   'Unable to read agent file'
				}
				continue
			}
			agent := parse_plugin_agent(candidate.expected_stem, resolved_file, content) or {
				plugin.diagnostics << PluginDiagnostic{
					component: candidate.rel_path
					message:   'Skipping invalid plugin agent: ${err.msg()}'
				}
				continue
			}
			if agent.name in seen_agent_names {
				continue
			}
			seen_agent_names[agent.name] = true
			plugin.agents << agent
		}
	}
}

fn plugin_agent_string_list(fields map[string]yaml.Any, key string) ![]string {
	value := fields[key] or { return []string{} }
	if value is string {
		mut out := []string{}
		for item in (value as string).split(',') {
			trimmed := item.trim_space()
			if trimmed.len == 0 {
				continue
			}
			if plugin_text_has_unsafe_controls(trimmed) {
				return error('agent field `${key}` must not contain control bytes')
			}
			if trimmed !in out {
				out << trimmed
			}
		}
		return out
	}
	if value is []yaml.Any {
		mut out := []string{}
		for item in value as []yaml.Any {
			if item !is string {
				return error('agent field `${key}` entries must be strings')
			}
			trimmed := (item as string).trim_space()
			if trimmed.len == 0 {
				continue
			}
			if plugin_text_has_unsafe_controls(trimmed) {
				return error('agent field `${key}` must not contain control bytes')
			}
			if trimmed !in out {
				out << trimmed
			}
		}
		return out
	}
	return error('agent field `${key}` must be a string or string list')
}

fn plugin_agent_optional_string(fields map[string]yaml.Any, key string) !string {
	value := fields[key] or { return '' }
	if value !is string {
		return error('agent field `${key}` must be a string')
	}
	trimmed := (value as string).trim_space()
	if plugin_text_has_unsafe_controls(trimmed) {
		return error('agent field `${key}` must not contain control bytes')
	}
	return trimmed
}

fn parse_plugin_agent(expected_stem string, path string, content string) !PluginAgent {
	if content.len > max_plugin_skill_bytes {
		return error('agent file exceeds the size limit')
	}
	lines := content.replace('\r\n', '\n').replace('\r', '\n').split('\n')
	if lines.len < 3 || lines[0].trim_space() != '---' {
		return error('missing YAML frontmatter')
	}
	mut closing := -1
	for index in 1 .. lines.len {
		if lines[index].trim_space() == '---' {
			closing = index
			break
		}
	}
	if closing < 0 {
		return error('unterminated YAML frontmatter')
	}
	frontmatter := lines[1..closing].join('\n')
	if frontmatter.len > max_plugin_skill_frontmatter_bytes {
		return error('YAML frontmatter exceeds the size limit')
	}
	doc := yaml.parse_text(frontmatter) or { return error('invalid YAML frontmatter') }
	if doc.root !is map[string]yaml.Any {
		return error('frontmatter must be a YAML mapping')
	}
	fields := doc.root as map[string]yaml.Any
	name := skill_required_string(fields, 'name')!.trim_space()
	if !is_valid_skill_name(name) {
		return error('agent name must be a valid slug')
	}
	if expected_stem.len > 0 && name != expected_stem {
		return error('agent name `${name}` must match `${expected_stem}`')
	}
	raw_desc := skill_required_string(fields, 'description')!
	description := raw_desc.replace('\r\n', ' ').replace('\n', ' ').trim_space()
	if description.len == 0 {
		return error('agent description must not be empty')
	}
	if description.runes().len > 1024 {
		return error('agent description exceeds 1024 characters')
	}
	if plugin_text_has_unsafe_controls(description) {
		return error('agent description must not contain control bytes')
	}
	tools := plugin_agent_string_list(fields, 'tools')!
	kind := plugin_agent_optional_string(fields, 'kind')!.to_lower()
	model_tier := plugin_agent_optional_string(fields, 'model_tier')!
	effort := plugin_agent_optional_string(fields, 'effort')!
	skills := plugin_agent_string_list(fields, 'skills')!
	collaborates_with := plugin_agent_string_list(fields, 'collaborates_with')!
	_ := plugin_agent_string_list(fields, 'delegates')!
	return PluginAgent{
		name:              name
		description:       description
		path:              path
		tools:             tools
		kind:              kind
		skills:            skills
		collaborates_with: collaborates_with
		model_tier:        model_tier
		effort:            effort
	}
}

fn load_plugin_agent_instructions(plugin_root string, agent PluginAgent) !string {
	root := canonical_plugin_root(plugin_root)!
	path := os.real_path(agent.path)
	if !path_is_within(root, path) {
		return error('agent path escapes its plugin root')
	}
	if !os.is_file(path) {
		return error('agent file is missing or exceeds the size limit')
	}
	content := read_plugin_file(path, max_plugin_skill_bytes)!
	current := parse_plugin_agent(agent.name, path, content)!
	if current.name != agent.name || current.description != agent.description {
		return error('agent metadata changed after discovery')
	}
	return extract_agent_skill_body(content)
}
