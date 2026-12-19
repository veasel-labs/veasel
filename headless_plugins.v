module main

import json2
import net.http
import net.urllib

// Headless Agent Plugin management. Calls /v1/plugins/components and
// /v1/plugins/links. Does not trust MCP servers or execute skill scripts.

enum HeadlessPluginsAction {
	components_list
	components_enable
	components_disable
	links_list
	links_add
	links_scope
	links_remove
	library_list
	library_install
	library_remove
}

struct HeadlessPluginsOptions {
mut:
	action                 HeadlessPluginsAction
	plugin                 string
	kind                   string
	name                   string
	path                   string
	replace                bool
	scope                  string
	group_ids              []string
	project_ids            []string
	require_social_enabled bool
	json                   bool
	allow_community        bool
	accept_dangerous       bool
}

fn print_headless_plugins_help() {
	println('Usage: veasel plugins <components|links|library> ...\n\nCommands:\n  components list [--json]\n  components enable <plugin> <skill|mcp|agent> <name>\n  components disable <plugin> <skill|mcp|agent> <name>\n  links list [--json]\n  links add [--replace] [--scope <global|group|project|social>] [--group <id>] [--project <id>] [--social-only] <absolute-package-path>\n  links scope <name> [--scope <global|group|project|social>] [--group <id>] [--project <id>] [--social-only]\n  links remove <name>\n  library list [--json]\n  library install [--opt-in] [--accept-dangerous] [--replace] <catalog-id>\n  library remove <catalog-id>\n\nOptions:\n      --replace          Retarget an existing managed link that points elsewhere\n      --scope <kind>     Plugin scope: global, group, project, or social\n      --group <id>       Group identifier (repeatable or comma-separated)\n      --project <id>     Project identifier (repeatable or comma-separated)\n      --social-only      Require a public, social-enabled project\n      --opt-in           Explicitly opt in to a community Library entry\n      --accept-dangerous Acknowledge a Library entry declaring dangerous permissions\n      --json             Emit machine-readable JSON\n  -h, --help             Show this help\n\nComponents persist in \$VEASEL_DATA_DIR/plugin-components.json.\nLinks create symlinks under \$VEASEL_PLUGIN_DIR and record targets in \$VEASEL_DATA_DIR/plugin-links.json; list restores a missing symlink when the registered package still validates. PLUGIN_DATA stays keyed by plugin name.\nLibrary reads the generated catalog at \$VEASEL_CATALOG_PATH and installs through the same plugin-link loader; pending/revoked entries fail closed.')
}

fn append_headless_scope_ids(mut target []string, raw string, flag string) ! {
	trimmed_raw := raw.trim_space()
	if trimmed_raw.len == 0 {
		return error('${flag} expects at least one identifier')
	}
	for part in trimmed_raw.split(',') {
		cleaned := part.trim_space()
		if cleaned.len == 0 {
			return error('${flag} expects non-empty comma-separated identifiers')
		}
		target << cleaned
	}
}

fn parse_headless_plugins_args(args []string) !HeadlessPluginsOptions {
	mut options := HeadlessPluginsOptions{}
	if args.len == 0 {
		return error('help')
	}
	mut index := 0
	group := args[index]
	index++
	if group in ['--help', '-h', 'help'] {
		return error('help')
	}
	if group !in ['components', 'links', 'library'] {
		return error('unknown plugins command: ${group}')
	}
	if index >= args.len {
		return error('plugins ${group} expects a subcommand')
	}
	action := args[index]
	index++
	match group {
		'components' {
			match action {
				'list' {
					options.action = .components_list
				}
				'enable' {
					options.action = .components_enable
				}
				'disable' {
					options.action = .components_disable
				}
				'--help', '-h', 'help' {
					return error('help')
				}
				else {
					return error('unknown plugins components command: ${action}')
				}
			}
		}
		'links' {
			match action {
				'list' {
					options.action = .links_list
				}
				'add' {
					options.action = .links_add
				}
				'scope' {
					options.action = .links_scope
				}
				'remove' {
					options.action = .links_remove
				}
				'--help', '-h', 'help' {
					return error('help')
				}
				else {
					return error('unknown plugins links command: ${action}')
				}
			}
		}
		'library' {
			match action {
				'list' {
					options.action = .library_list
				}
				'install' {
					options.action = .library_install
				}
				'remove' {
					options.action = .library_remove
				}
				'--help', '-h', 'help' {
					return error('help')
				}
				else {
					return error('unknown plugins library command: ${action}')
				}
			}
		}
		else {
			return error('unknown plugins command: ${group}')
		}
	}
	mut positional := []string{}
	for index < args.len {
		arg := args[index]
		match arg {
			'--json' {
				options.json = true
			}
			'--replace' {
				if options.action !in [.links_add, .library_install] {
					return error('--replace is only valid for plugins links add or library install')
				}
				options.replace = true
			}
			'--scope' {
				if options.action !in [.links_add, .links_scope] {
					return error('--scope is only valid for plugins links add or links scope')
				}
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--scope expects a scope value (global, group, project, or social)')
				}
				options.scope = args[index].trim_space()
			}
			'--group' {
				if options.action !in [.links_add, .links_scope] {
					return error('--group is only valid for plugins links add or links scope')
				}
				index++
				if index >= args.len {
					return error('--group expects a group identifier')
				}
				append_headless_scope_ids(mut options.group_ids, args[index], '--group')!
			}
			'--project' {
				if options.action !in [.links_add, .links_scope] {
					return error('--project is only valid for plugins links add or links scope')
				}
				index++
				if index >= args.len {
					return error('--project expects a project identifier')
				}
				append_headless_scope_ids(mut options.project_ids, args[index], '--project')!
			}
			'--social-only' {
				if options.action !in [.links_add, .links_scope] {
					return error('--social-only is only valid for plugins links add or links scope')
				}
				options.require_social_enabled = true
			}
			'--opt-in' {
				if options.action != .library_install {
					return error('--opt-in is only valid for plugins library install')
				}
				options.allow_community = true
			}
			'--accept-dangerous' {
				if options.action != .library_install {
					return error('--accept-dangerous is only valid for plugins library install')
				}
				options.accept_dangerous = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				if arg.starts_with('--scope=') {
					if options.action !in [.links_add, .links_scope] {
						return error('--scope is only valid for plugins links add or links scope')
					}
					val := arg.all_after('--scope=').trim_space()
					if val.len == 0 {
						return error('--scope expects a scope value (global, group, project, or social)')
					}
					options.scope = val
				} else if arg.starts_with('--group=') {
					if options.action !in [.links_add, .links_scope] {
						return error('--group is only valid for plugins links add or links scope')
					}
					append_headless_scope_ids(mut options.group_ids, arg.all_after('--group='),
						'--group')!
				} else if arg.starts_with('--project=') {
					if options.action !in [.links_add, .links_scope] {
						return error('--project is only valid for plugins links add or links scope')
					}
					append_headless_scope_ids(mut options.project_ids, arg.all_after('--project='),
						'--project')!
				} else if arg.starts_with('-') {
					return error('unknown plugins option: ${arg}')
				} else {
					positional << arg
				}
			}
		}
		index++
	}
	match options.action {
		.components_list, .links_list, .library_list {
			if positional.len > 0 {
				return error('plugins list does not take positional arguments')
			}
		}
		.library_install {
			if positional.len != 1 {
				return error('plugins library install expects <catalog-id>')
			}
			options.name = positional[0]
		}
		.library_remove {
			if positional.len != 1 {
				return error('plugins library remove expects <catalog-id>')
			}
			options.name = positional[0]
		}
		.components_enable, .components_disable {
			if positional.len != 3 {
				return error('plugins components enable|disable expects <plugin> <skill|mcp|agent> <name>')
			}
			options.plugin = positional[0]
			options.kind = positional[1]
			options.name = positional[2]
			if options.kind !in [plugin_component_kind_skill, plugin_component_kind_mcp,
				plugin_component_kind_agent] {
				return error('component kind must be skill, mcp, or agent')
			}
		}
		.links_add {
			if positional.len != 1 {
				return error('plugins links add expects [--replace] [--scope ...] [--group ...] [--project ...] [--social-only] <absolute-package-path>')
			}
			options.path = positional[0]
			normalized := normalize_plugin_link_scope(PluginLinkScope{
				scope:                  options.scope
				group_ids:              options.group_ids
				project_ids:            options.project_ids
				require_social_enabled: options.require_social_enabled
			})!
			options.scope = normalized.scope
			options.group_ids = normalized.group_ids
			options.project_ids = normalized.project_ids
			options.require_social_enabled = normalized.require_social_enabled
		}
		.links_scope {
			if positional.len != 1 {
				return error('plugins links scope expects <name> [--scope ...] [--group ...] [--project ...] [--social-only]')
			}
			options.name = positional[0]
			if options.scope.len == 0 && options.group_ids.len == 0 && options.project_ids.len == 0
				&& !options.require_social_enabled {
				return error('plugins links scope expects at least one of --scope, --group, --project, or --social-only')
			}
			normalized := normalize_plugin_link_scope(PluginLinkScope{
				scope:                  options.scope
				group_ids:              options.group_ids
				project_ids:            options.project_ids
				require_social_enabled: options.require_social_enabled
			})!
			options.scope = normalized.scope
			options.group_ids = normalized.group_ids
			options.project_ids = normalized.project_ids
			options.require_social_enabled = normalized.require_social_enabled
		}
		.links_remove {
			if positional.len != 1 {
				return error('plugins links remove expects <name>')
			}
			options.name = positional[0]
		}
	}
	return options
}

fn headless_plugins_api_error(response http.Response) string {
	decoded := json2.decode[APIError](response.body) or { return 'HTTP ${response.status_code}' }
	if decoded.error.len > 0 {
		return decoded.error
	}
	return 'HTTP ${response.status_code}'
}

fn execute_headless_plugins_components_list(port int, options HeadlessPluginsOptions) !string {
	response := headless_json_request(port, .get, '/v1/plugins/components', '', false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	catalog := json2.decode[PluginComponentCatalog](response.body)!
	mut lines := []string{cap: catalog.components.len + 2}
	lines << 'Plugin component overrides (${catalog.components.len})'
	if catalog.path.len > 0 {
		lines << 'path  ${catalog.path}'
	}
	if catalog.components.len == 0 {
		lines << '(none: all discovered components default to enabled)'
	}
	for component in catalog.components {
		state := if component.enabled { 'enabled' } else { 'disabled' }
		lines << '${component.plugin}/${component.kind}/${component.name}  ${state}'
	}
	return lines.join('\n')
}

fn execute_headless_plugins_components_toggle(port int, options HeadlessPluginsOptions, enabled bool) !string {
	payload := PluginComponentToggleInput{
		plugin:  options.plugin
		kind:    options.kind
		name:    options.name
		enabled: enabled
	}
	response := headless_json_request(port, .patch, '/v1/plugins/components', json2.encode(payload),
		false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	view := json2.decode[PluginComponentView](response.body)!
	state := if view.enabled { 'enabled' } else { 'disabled' }
	return '${view.plugin}/${view.kind}/${view.name}  ${state}'
}

fn format_headless_plugin_link_scope(scope PluginLinkScope) string {
	kind := if scope.scope.trim_space().len > 0 { scope.scope.trim_space() } else { 'global' }
	mut parts := []string{}
	if scope.group_ids.len > 0 {
		parts << 'groups=${scope.group_ids.join(',')}'
	}
	if scope.project_ids.len > 0 {
		parts << 'projects=${scope.project_ids.join(',')}'
	}
	if scope.require_social_enabled && kind != 'social' {
		parts << 'social-only'
	}
	if parts.len == 0 {
		return kind
	}
	return '${kind}(${parts.join(',')})'
}

fn execute_headless_plugins_links_list(port int, options HeadlessPluginsOptions) !string {
	response := headless_json_request(port, .get, '/v1/plugins/links', '', false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	catalog := json2.decode[PluginLinkCatalog](response.body)!
	mut lines := []string{cap: catalog.links.len + catalog.diagnostics.len + 2}
	lines << 'Plugin links (${catalog.links.len})'
	if catalog.links.len == 0 {
		lines << '(none)'
	}
	for link in catalog.links {
		mut summary := '${link.name}  ->  ${link.path}'
		if link.version.len > 0 {
			summary += '  v${link.version}'
		}
		if link.display_name.len > 0 {
			summary += '  (${link.display_name})'
		}
		summary += '  skills=${link.skill_count} mcp=${link.mcp_server_count} agents=${link.agent_count} scope=${format_headless_plugin_link_scope(link.scope)}'
		lines << summary
	}
	for diagnostic in catalog.diagnostics {
		lines << 'diagnostic  ${diagnostic.message}'
	}
	return lines.join('\n')
}

fn execute_headless_plugins_links_add(port int, options HeadlessPluginsOptions) !string {
	payload := PluginLinkInput{
		path:                   options.path
		replace:                options.replace
		scope:                  options.scope
		group_ids:              options.group_ids
		project_ids:            options.project_ids
		require_social_enabled: options.require_social_enabled
	}
	response := headless_json_request(port, .post, '/v1/plugins/links', json2.encode(payload),
		false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	link := json2.decode[PluginLink](response.body)!
	mut line := if options.replace {
		'Replaced ${link.name}  ->  ${link.path}'
	} else {
		'Linked ${link.name}  ->  ${link.path}'
	}
	if link.version.len > 0 {
		line += '  v${link.version}'
	}
	if link.display_name.len > 0 {
		line += '  (${link.display_name})'
	}
	line += '  skills=${link.skill_count} mcp=${link.mcp_server_count} agents=${link.agent_count} scope=${format_headless_plugin_link_scope(link.scope)}'
	return line
}

fn execute_headless_plugins_links_scope(port int, options HeadlessPluginsOptions) !string {
	payload := PluginLinkScope{
		scope:                  options.scope
		group_ids:              options.group_ids
		project_ids:            options.project_ids
		require_social_enabled: options.require_social_enabled
	}
	path := '/v1/plugins/links/${urllib.path_escape(options.name)}/scope'
	response := headless_json_request(port, .patch, path, json2.encode(payload), false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	link := json2.decode[PluginLink](response.body)!
	return 'Updated scope for ${link.name}  scope=${format_headless_plugin_link_scope(link.scope)}'
}

fn execute_headless_plugins_links_remove(port int, options HeadlessPluginsOptions) !string {
	path := '/v1/plugins/links/${urllib.path_escape(options.name)}'
	response := headless_json_request(port, .delete, path, '', false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	removal := json2.decode[PluginLinkRemoval](response.body)!
	return 'Removed plugin link ${removal.removed}'
}

fn execute_headless_plugins_library_list(port int, options HeadlessPluginsOptions) !string {
	response := headless_json_request(port, .get, '/v1/plugins/library', '', false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	view := json2.decode[LibraryCatalogView](response.body)!
	mut lines := []string{cap: view.entries.len + 1}
	lines << 'Plugin library (${view.entries.len})'
	for entry in view.entries {
		state := if entry.installed {
			'installed'
		} else if entry.installable {
			'available'
		} else {
			'not-installable (${entry.installable_reason})'
		}
		lines << '${entry.id}  v${entry.version}  ${entry.trust}/${entry.review}  ${state}  ${entry.permissions_summary}'
	}
	return lines.join('\n')
}

fn execute_headless_plugins_library_install(port int, options HeadlessPluginsOptions) !string {
	payload := LibraryInstallInput{
		allow_community:  options.allow_community
		accept_dangerous: options.accept_dangerous
		update:           options.replace
	}
	path := '/v1/plugins/library/${urllib.path_escape(options.name)}/install'
	response := headless_json_request(port, .post, path, json2.encode(payload), false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	link := json2.decode[PluginLink](response.body)!
	return 'Installed ${link.name}  ->  ${link.path}  skills=${link.skill_count} mcp=${link.mcp_server_count}'
}

fn execute_headless_plugins_library_remove(port int, options HeadlessPluginsOptions) !string {
	path := '/v1/plugins/library/${urllib.path_escape(options.name)}'
	response := headless_json_request(port, .delete, path, '', false, '')!
	if response.status_code != 200 {
		return error(headless_plugins_api_error(response))
	}
	if options.json {
		return response.body
	}
	removal := json2.decode[PluginLinkRemoval](response.body)!
	return 'Removed library plugin ${removal.removed}'
}

fn execute_headless_plugins_command(port int, args []string) {
	options := parse_headless_plugins_args(args) or {
		if err.msg() == 'help' {
			print_headless_plugins_help()
			return
		}
		eprintln('veasel: ${err.msg()}')
		print_headless_plugins_help()
		exit(2)
	}
	ensure_backend(port, '') or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	output := match options.action {
		.components_list {
			execute_headless_plugins_components_list(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.components_enable {
			execute_headless_plugins_components_toggle(port, options, true) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.components_disable {
			execute_headless_plugins_components_toggle(port, options, false) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.links_list {
			execute_headless_plugins_links_list(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.links_add {
			execute_headless_plugins_links_add(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.links_scope {
			execute_headless_plugins_links_scope(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.links_remove {
			execute_headless_plugins_links_remove(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.library_list {
			execute_headless_plugins_library_list(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.library_install {
			execute_headless_plugins_library_install(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
		.library_remove {
			execute_headless_plugins_library_remove(port, options) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
		}
	}
	println(output)
}
