module main

import json2
import os

const max_extension_manifest_bytes = 2 * 1024 * 1024 // 2 MiB
const max_extensions_per_root = 512

pub const extension_compat_static_compatible = 'static_compatible'
pub const extension_compat_requires_exthost = 'requires_exthost'
pub const extension_compat_unsupported_webview = 'unsupported_webview'
pub const extension_compat_incompatible = 'incompatible'

pub struct ExtensionLanguageContribution {
pub:
	id            string
	aliases       []string
	extensions    []string
	filenames     []string
	configuration string
}

pub struct ExtensionGrammarContribution {
pub:
	language   string
	scope_name string @[json: 'scope_name']
	path       string
}

pub struct ExtensionThemeContribution {
pub:
	id       string
	label    string
	ui_theme string @[json: 'ui_theme']
	path     string
}

pub struct ExtensionSnippetContribution {
pub:
	language string
	path     string
}

pub struct ExtensionCommandContribution {
pub:
	command  string
	title    string
	category string
}

pub struct ExtensionConfigurationContribution {
pub:
	title          string
	property_keys  []string @[json: 'property_keys']
	property_count int      @[json: 'property_count']
}

pub struct ExtensionContributes {
pub:
	languages          []ExtensionLanguageContribution
	grammars           []ExtensionGrammarContribution
	themes             []ExtensionThemeContribution
	snippets           []ExtensionSnippetContribution
	commands           []ExtensionCommandContribution
	configuration      []ExtensionConfigurationContribution
	has_custom_editors bool @[json: 'has_custom_editors']
	has_webview_views  bool @[json: 'has_webview_views']
}

pub struct ExtensionManifest {
pub:
	id                    string
	name                  string
	publisher             string
	display_name          string @[json: 'display_name']
	description           string
	version               string
	engines_vscode        string @[json: 'engines_vscode']
	main                  string
	browser               string
	activation_events     []string @[json: 'activation_events']
	contributes           ExtensionContributes
	compatibility         string
	compatibility_reasons []string @[json: 'compatibility_reasons']
	path                  string
	source                string
}

pub struct ExtensionScanRoot {
pub:
	path   string
	source string
}

pub struct ExtensionRootSummary {
pub:
	path   string
	source string
	exists bool
}

pub struct ExtensionScanDiagnostic {
pub:
	path    string
	message string
}

pub struct ExtensionCatalog {
pub:
	extensions  []ExtensionManifest
	roots       []ExtensionRootSummary
	diagnostics []ExtensionScanDiagnostic
}

fn json_string_field(obj map[string]json2.Any, key string) string {
	val := obj[key] or { return '' }
	if val is string {
		return val.trim_space()
	}
	return ''
}

fn json_string_array_field(obj map[string]json2.Any, key string) []string {
	val := obj[key] or { return []string{} }
	if val !is []json2.Any {
		return []string{}
	}
	mut out := []string{}
	for item in val as []json2.Any {
		if item is string {
			trimmed := item.trim_space()
			if trimmed.len > 0 {
				out << trimmed
			}
		}
	}
	return out
}

fn is_safe_extension_relative_path(raw string) bool {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return true
	}
	if trimmed.contains('\0') {
		return false
	}
	if os.is_abs_path(trimmed) || trimmed.starts_with('/') || trimmed.starts_with('\\') {
		return false
	}
	normalized := trimmed.replace('\\', '/')
	parts := normalized.split('/')
	mut depth := 0
	for part in parts {
		if part.len == 0 || part == '.' {
			continue
		}
		if part == '..' {
			depth--
			if depth < 0 {
				return false
			}
		} else {
			depth++
		}
	}
	return true
}

fn parse_configuration_entry(entry map[string]json2.Any) ExtensionConfigurationContribution {
	title := json_string_field(entry, 'title')
	mut keys := []string{}
	if props_val := entry['properties'] {
		if props_val is map[string]json2.Any {
			for k, _ in props_val as map[string]json2.Any {
				keys << k
			}
		}
	}
	keys.sort()
	return ExtensionConfigurationContribution{
		title:          title
		property_keys:  keys
		property_count: keys.len
	}
}

fn parse_extension_contributes(obj map[string]json2.Any) ExtensionContributes {
	mut languages := []ExtensionLanguageContribution{}
	if langs_val := obj['languages'] {
		if langs_val is []json2.Any {
			for item in langs_val as []json2.Any {
				if item is map[string]json2.Any {
					m := item as map[string]json2.Any
					languages << ExtensionLanguageContribution{
						id:            json_string_field(m, 'id')
						aliases:       json_string_array_field(m, 'aliases')
						extensions:    json_string_array_field(m, 'extensions')
						filenames:     json_string_array_field(m, 'filenames')
						configuration: json_string_field(m, 'configuration')
					}
				}
			}
		}
	}

	mut grammars := []ExtensionGrammarContribution{}
	if grammars_val := obj['grammars'] {
		if grammars_val is []json2.Any {
			for item in grammars_val as []json2.Any {
				if item is map[string]json2.Any {
					m := item as map[string]json2.Any
					grammars << ExtensionGrammarContribution{
						language:   json_string_field(m, 'language')
						scope_name: json_string_field(m, 'scopeName')
						path:       json_string_field(m, 'path')
					}
				}
			}
		}
	}

	mut themes := []ExtensionThemeContribution{}
	if themes_val := obj['themes'] {
		if themes_val is []json2.Any {
			for item in themes_val as []json2.Any {
				if item is map[string]json2.Any {
					m := item as map[string]json2.Any
					themes << ExtensionThemeContribution{
						id:       json_string_field(m, 'id')
						label:    json_string_field(m, 'label')
						ui_theme: json_string_field(m, 'uiTheme')
						path:     json_string_field(m, 'path')
					}
				}
			}
		}
	}

	mut snippets := []ExtensionSnippetContribution{}
	if snippets_val := obj['snippets'] {
		if snippets_val is []json2.Any {
			for item in snippets_val as []json2.Any {
				if item is map[string]json2.Any {
					m := item as map[string]json2.Any
					snippets << ExtensionSnippetContribution{
						language: json_string_field(m, 'language')
						path:     json_string_field(m, 'path')
					}
				}
			}
		}
	}

	mut commands := []ExtensionCommandContribution{}
	if commands_val := obj['commands'] {
		if commands_val is []json2.Any {
			for item in commands_val as []json2.Any {
				if item is map[string]json2.Any {
					m := item as map[string]json2.Any
					commands << ExtensionCommandContribution{
						command:  json_string_field(m, 'command')
						title:    json_string_field(m, 'title')
						category: json_string_field(m, 'category')
					}
				}
			}
		}
	}

	mut configuration := []ExtensionConfigurationContribution{}
	if config_val := obj['configuration'] {
		if config_val is map[string]json2.Any {
			configuration << parse_configuration_entry(config_val as map[string]json2.Any)
		} else if config_val is []json2.Any {
			for item in config_val as []json2.Any {
				if item is map[string]json2.Any {
					configuration << parse_configuration_entry(item as map[string]json2.Any)
				}
			}
		}
	}

	mut has_custom_editors := false
	if ce_val := obj['customEditors'] {
		if ce_val is []json2.Any && (ce_val as []json2.Any).len > 0 {
			has_custom_editors = true
		}
	}

	mut has_webview_views := false
	if wv_val := obj['webviewViews'] {
		if wv_val is []json2.Any && (wv_val as []json2.Any).len > 0 {
			has_webview_views = true
		}
	}
	if !has_webview_views {
		if views_val := obj['views'] {
			if views_val is map[string]json2.Any {
				for _, container in views_val as map[string]json2.Any {
					if container is []json2.Any {
						for view_item in container as []json2.Any {
							if view_item is map[string]json2.Any {
								vm := view_item as map[string]json2.Any
								if json_string_field(vm, 'type') == 'webview' {
									has_webview_views = true
								}
							}
						}
					}
				}
			}
		}
	}

	return ExtensionContributes{
		languages:          languages
		grammars:           grammars
		themes:             themes
		snippets:           snippets
		commands:           commands
		configuration:      configuration
		has_custom_editors: has_custom_editors
		has_webview_views:  has_webview_views
	}
}

fn classify_extension_manifest(name string, version string, engines_vscode string, main_entry string, browser_entry string, activation_events []string, contributes ExtensionContributes) (string, []string) {
	mut incompat_reasons := []string{}
	if name.len == 0 {
		incompat_reasons << 'missing required "name" field'
	}
	if version.len == 0 {
		incompat_reasons << 'missing required "version" field'
	}
	if engines_vscode.len == 0 {
		incompat_reasons << 'missing required "engines.vscode" compatibility range'
	}
	if !is_safe_extension_relative_path(main_entry) {
		incompat_reasons << 'unsafe "main" entry path escapes extension root'
	}
	if !is_safe_extension_relative_path(browser_entry) {
		incompat_reasons << 'unsafe "browser" entry path escapes extension root'
	}
	for g in contributes.grammars {
		if !is_safe_extension_relative_path(g.path) {
			incompat_reasons << 'unsafe grammar path escapes extension root'
			break
		}
	}
	for t in contributes.themes {
		if !is_safe_extension_relative_path(t.path) {
			incompat_reasons << 'unsafe theme path escapes extension root'
			break
		}
	}
	for s in contributes.snippets {
		if !is_safe_extension_relative_path(s.path) {
			incompat_reasons << 'unsafe snippet path escapes extension root'
			break
		}
	}
	for l in contributes.languages {
		if !is_safe_extension_relative_path(l.configuration) {
			incompat_reasons << 'unsafe language configuration path escapes extension root'
			break
		}
	}
	if incompat_reasons.len > 0 {
		return extension_compat_incompatible, incompat_reasons
	}

	mut webview_reasons := []string{}
	if contributes.has_custom_editors {
		webview_reasons << 'declares contributes.customEditors (requires WebView support)'
	}
	if contributes.has_webview_views {
		webview_reasons << 'declares webview views (requires WebView support)'
	}
	for ev in activation_events {
		if ev.starts_with('onWebviewPanel:') || ev.starts_with('onCustomEditor:') {
			webview_reasons << 'declares webview activation event "${ev}"'
			break
		}
	}
	if webview_reasons.len > 0 {
		return extension_compat_unsupported_webview, webview_reasons
	}

	mut exthost_reasons := []string{}
	if main_entry.len > 0 {
		exthost_reasons << 'declares Node/Bun runtime entry point "${main_entry}"'
	}
	if browser_entry.len > 0 {
		exthost_reasons << 'declares browser runtime entry point "${browser_entry}"'
	}
	if contributes.commands.len > 0 {
		exthost_reasons << 'contributes ${contributes.commands.len} command(s) requiring runtime registration'
	}
	if activation_events.len > 0 {
		exthost_reasons << 'declares ${activation_events.len} activation event(s)'
	}
	if exthost_reasons.len > 0 {
		return extension_compat_requires_exthost, exthost_reasons
	}

	return extension_compat_static_compatible, ['purely declarative manifest; no extension host runtime required']
}

// parse_extension_manifest parses a VS Code extension package.json string and
// classifies its Veasel compatibility honestly without executing any code.
pub fn parse_extension_manifest(raw_json string) !ExtensionManifest {
	return parse_extension_manifest_with_origin(raw_json, '', '')
}

fn parse_extension_manifest_with_origin(raw_json string, dir_path string, source string) !ExtensionManifest {
	if raw_json.len > max_extension_manifest_bytes {
		return error('extension manifest exceeds ${max_extension_manifest_bytes} byte limit')
	}
	fields := json2.decode[map[string]json2.Any](raw_json) or {
		return error('invalid extension manifest JSON: ${err.msg()}')
	}
	name := json_string_field(fields, 'name')
	publisher := json_string_field(fields, 'publisher')
	display_name := json_string_field(fields, 'displayName')
	description := json_string_field(fields, 'description')
	version := json_string_field(fields, 'version')
	main_entry := json_string_field(fields, 'main')
	browser_entry := json_string_field(fields, 'browser')
	activation_events := json_string_array_field(fields, 'activationEvents')

	mut engines_vscode := ''
	if engines_val := fields['engines'] {
		if engines_val is map[string]json2.Any {
			engines_vscode = json_string_field(engines_val as map[string]json2.Any, 'vscode')
		}
	}

	mut contributes := ExtensionContributes{}
	if contributes_val := fields['contributes'] {
		if contributes_val is map[string]json2.Any {
			contributes = parse_extension_contributes(contributes_val as map[string]json2.Any)
		}
	}

	compatibility, reasons := classify_extension_manifest(name, version, engines_vscode, main_entry,
		browser_entry, activation_events, contributes)

	id := if publisher.len > 0 && name.len > 0 {
		'${publisher}.${name}'
	} else {
		name
	}

	return ExtensionManifest{
		id:                    id
		name:                  name
		publisher:             publisher
		display_name:          display_name
		description:           description
		version:               version
		engines_vscode:        engines_vscode
		main:                  main_entry
		browser:               browser_entry
		activation_events:     activation_events
		contributes:           contributes
		compatibility:         compatibility
		compatibility_reasons: reasons
		path:                  dir_path
		source:                source
	}
}

fn is_path_within_root(canonical_root string, candidate string) bool {
	real_candidate := os.real_path(candidate)
	if real_candidate == canonical_root {
		return true
	}
	sep := os.path_separator
	prefix := if canonical_root.ends_with(sep) {
		canonical_root
	} else {
		canonical_root + sep
	}
	return real_candidate.starts_with(prefix)
}

fn resolve_extension_package_json(canonical_root string, entry_dir string) ?(string, string) {
	direct := os.join_path(entry_dir, 'package.json')
	if os.is_file(direct) && is_path_within_root(canonical_root, direct) {
		return os.real_path(direct), os.real_path(entry_dir)
	}
	// Extracted VSIX archives nest extension contents under extension/package.json.
	vsix_dir := os.join_path(entry_dir, 'extension')
	vsix_pkg := os.join_path(vsix_dir, 'package.json')
	if os.is_file(vsix_pkg) && is_path_within_root(canonical_root, vsix_pkg) {
		return os.real_path(vsix_pkg), os.real_path(vsix_dir)
	}
	return none
}

// default_extension_roots returns the local extension directories to scan.
// When VEASEL_EXTENSIONS_DIR is set, only those configured paths are scanned.
pub fn default_extension_roots(plugin_directory string) []ExtensionScanRoot {
	configured := os.getenv_opt('VEASEL_EXTENSIONS_DIR') or { '' }
	if configured.trim_space().len > 0 {
		mut roots := []ExtensionScanRoot{}
		for raw_part in configured.split(os.path_delimiter) {
			trimmed := raw_part.trim_space()
			if trimmed.len > 0 {
				roots << ExtensionScanRoot{
					path:   trimmed
					source: 'configured'
				}
			}
		}
		return roots
	}
	mut roots := []ExtensionScanRoot{}
	if plugin_directory.trim_space().len > 0 {
		roots << ExtensionScanRoot{
			path:   os.join_path(os.dir(plugin_directory), 'extensions')
			source: 'veasel'
		}
	}
	home := os.home_dir()
	if home.len > 0 {
		roots << ExtensionScanRoot{
			path:   os.join_path(home, '.vscode', 'extensions')
			source: 'vscode'
		}
		roots << ExtensionScanRoot{
			path:   os.join_path(home, '.vscode-oss', 'extensions')
			source: 'vscode-oss'
		}
	}
	return roots
}

// scan_extension_roots safely scans local extension directories for VS Code
// package.json manifests (both flat and extracted VSIX extension/ layouts).
pub fn scan_extension_roots(roots []ExtensionScanRoot) ExtensionCatalog {
	mut summaries := []ExtensionRootSummary{}
	mut extensions := []ExtensionManifest{}
	mut diagnostics := []ExtensionScanDiagnostic{}
	mut seen_roots := map[string]bool{}
	mut seen_ids := map[string]bool{}

	for root in roots {
		trimmed := root.path.trim_space()
		if trimmed.len == 0 {
			continue
		}
		if !os.is_dir(trimmed) {
			summaries << ExtensionRootSummary{
				path:   trimmed
				source: root.source
				exists: false
			}
			continue
		}
		canonical_root := os.real_path(trimmed)
		if canonical_root in seen_roots {
			continue
		}
		seen_roots[canonical_root] = true
		summaries << ExtensionRootSummary{
			path:   canonical_root
			source: root.source
			exists: true
		}

		mut entries := os.ls(canonical_root) or {
			diagnostics << ExtensionScanDiagnostic{
				path:    canonical_root
				message: 'unable to list extension directory: ${err.msg()}'
			}
			continue
		}
		entries.sort()
		mut scanned := 0
		for entry in entries {
			if scanned >= max_extensions_per_root {
				diagnostics << ExtensionScanDiagnostic{
					path:    canonical_root
					message: 'extension directory exceeded scan limit of ${max_extensions_per_root} entries'
				}
				break
			}
			if entry.starts_with('.') {
				continue
			}
			entry_path := os.join_path(canonical_root, entry)
			if !os.is_dir(entry_path) {
				continue
			}
			if !is_path_within_root(canonical_root, entry_path) {
				diagnostics << ExtensionScanDiagnostic{
					path:    entry_path
					message: 'skipped extension directory escaping root via symlink'
				}
				continue
			}
			pkg_path, ext_dir := resolve_extension_package_json(canonical_root, entry_path) or {
				continue
			}
			scanned++
			size := os.file_size(pkg_path)
			if size > u64(max_extension_manifest_bytes) {
				diagnostics << ExtensionScanDiagnostic{
					path:    pkg_path
					message: 'skipped manifest exceeding ${max_extension_manifest_bytes} bytes'
				}
				continue
			}
			raw := os.read_file(pkg_path) or {
				diagnostics << ExtensionScanDiagnostic{
					path:    pkg_path
					message: 'unable to read manifest: ${err.msg()}'
				}
				continue
			}
			manifest := parse_extension_manifest_with_origin(raw, ext_dir, root.source) or {
				diagnostics << ExtensionScanDiagnostic{
					path:    pkg_path
					message: err.msg()
				}
				continue
			}
			dedup_key := if manifest.id.len > 0 { manifest.id } else { ext_dir }
			if dedup_key in seen_ids {
				continue
			}
			seen_ids[dedup_key] = true
			extensions << manifest
		}
	}

	extensions.sort_with_compare(fn (a &ExtensionManifest, b &ExtensionManifest) int {
		if a.id < b.id {
			return -1
		}
		if a.id > b.id {
			return 1
		}
		if a.version < b.version {
			return -1
		}
		if a.version > b.version {
			return 1
		}
		if a.path < b.path {
			return -1
		}
		if a.path > b.path {
			return 1
		}
		return 0
	})

	return ExtensionCatalog{
		extensions:  extensions
		roots:       summaries
		diagnostics: diagnostics
	}
}
