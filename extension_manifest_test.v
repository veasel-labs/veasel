module main

import json2
import os

fn test_parse_static_theme_extension_manifest() {
	manifest_json := '{
  "name": "tokyo-night",
  "publisher": "enkia",
  "displayName": "Tokyo Night",
  "description": "A clean Visual Studio Code theme that celebrates the lights of Downtown Tokyo at night.",
  "version": "1.0.9",
  "engines": { "vscode": "^1.43.0" },
  "contributes": {
    "themes": [
      {
        "id": "Tokyo Night",
        "label": "Tokyo Night",
        "uiTheme": "vs-dark",
        "path": "./themes/tokyo-night-color-theme.json"
      },
      {
        "id": "Tokyo Night Light",
        "label": "Tokyo Night Light",
        "uiTheme": "vs",
        "path": "./themes/tokyo-night-light-color-theme.json"
      }
    ]
  }
}'
	m := parse_extension_manifest(manifest_json) or { panic(err) }
	assert m.id == 'enkia.tokyo-night'
	assert m.name == 'tokyo-night'
	assert m.publisher == 'enkia'
	assert m.display_name == 'Tokyo Night'
	assert m.version == '1.0.9'
	assert m.engines_vscode == '^1.43.0'
	assert m.main == ''
	assert m.contributes.themes.len == 2
	assert m.contributes.themes[0].ui_theme == 'vs-dark'
	assert m.contributes.themes[0].path == './themes/tokyo-night-color-theme.json'
	assert m.compatibility == extension_compat_static_compatible
}

fn test_parse_static_textmate_grammar_and_language_extension() {
	manifest_json := '{
  "name": "vscode-vlang",
  "publisher": "vlanguage",
  "displayName": "V Language",
  "version": "0.1.20",
  "engines": { "vscode": "^1.75.0" },
  "contributes": {
    "languages": [
      {
        "id": "v",
        "aliases": ["V", "vlang"],
        "extensions": [".v", ".vsh"],
        "filenames": ["v.mod"],
        "configuration": "./language-configuration.json"
      }
    ],
    "grammars": [
      {
        "language": "v",
        "scopeName": "source.v",
        "path": "./syntaxes/v.tmLanguage.json"
      }
    ],
    "snippets": [
      {
        "language": "v",
        "path": "./snippets/v.json"
      }
    ]
  }
}'
	m := parse_extension_manifest(manifest_json) or { panic(err) }
	assert m.id == 'vlanguage.vscode-vlang'
	assert m.contributes.languages.len == 1
	assert m.contributes.languages[0].id == 'v'
	assert m.contributes.languages[0].extensions == ['.v', '.vsh']
	assert m.contributes.languages[0].filenames == ['v.mod']
	assert m.contributes.grammars.len == 1
	assert m.contributes.grammars[0].scope_name == 'source.v'
	assert m.contributes.snippets.len == 1
	assert m.contributes.snippets[0].path == './snippets/v.json'
	assert m.compatibility == extension_compat_static_compatible
}

fn test_parse_lsp_language_server_extension_requires_exthost() {
	manifest_json := '{
  "name": "rust-analyzer",
  "publisher": "rust-lang",
  "displayName": "rust-analyzer",
  "version": "0.3.2100",
  "engines": { "vscode": "^1.85.0" },
  "main": "./out/main.js",
  "activationEvents": ["onLanguage:rust", "workspaceContains:Cargo.toml"],
  "contributes": {
    "commands": [
      {
        "command": "rust-analyzer.reloadWorkspace",
        "title": "Reload Workspace",
        "category": "rust-analyzer"
      }
    ],
    "configuration": {
      "title": "rust-analyzer",
      "properties": {
        "rust-analyzer.check.command": { "type": "string", "default": "check" },
        "rust-analyzer.cargo.allFeatures": { "type": "boolean", "default": false }
      }
    }
  }
}'
	m := parse_extension_manifest(manifest_json) or { panic(err) }
	assert m.id == 'rust-lang.rust-analyzer'
	assert m.main == './out/main.js'
	assert m.activation_events == ['onLanguage:rust', 'workspaceContains:Cargo.toml']
	assert m.contributes.commands.len == 1
	assert m.contributes.commands[0].command == 'rust-analyzer.reloadWorkspace'
	assert m.contributes.configuration.len == 1
	assert m.contributes.configuration[0].title == 'rust-analyzer'
	assert m.contributes.configuration[0].property_count == 2
	assert m.contributes.configuration[0].property_keys == [
		'rust-analyzer.cargo.allFeatures',
		'rust-analyzer.check.command',
	]
	assert m.compatibility == extension_compat_requires_exthost
}

fn test_parse_webview_extension_classified_unsupported_webview() {
	manifest_json := '{
  "name": "hexeditor",
  "publisher": "ms-vscode",
  "version": "1.11.0",
  "engines": { "vscode": "^1.80.0" },
  "main": "./dist/extension.js",
  "contributes": {
    "customEditors": [
      { "viewType": "hexEditor.hexedit", "displayName": "Hex Editor" }
    ]
  }
}'
	m := parse_extension_manifest(manifest_json) or { panic(err) }
	assert m.contributes.has_custom_editors
	assert m.compatibility == extension_compat_unsupported_webview

	webview_view_json := '{
  "name": "graph-view",
  "publisher": "demo",
  "version": "0.1.0",
  "engines": { "vscode": "^1.80.0" },
  "main": "./dist/index.js",
  "contributes": {
    "views": {
      "explorer": [
        { "id": "demo.graph", "name": "Graph", "type": "webview" }
      ]
    }
  }
}'
	m2 := parse_extension_manifest(webview_view_json) or { panic(err) }
	assert m2.contributes.has_webview_views
	assert m2.compatibility == extension_compat_unsupported_webview
}

fn test_parse_incompatible_manifests_and_path_traversal_guard() {
	// Missing engines.vscode
	no_engine := parse_extension_manifest('{"name":"plain-pkg","version":"1.0.0"}') or {
		panic(err)
	}
	assert no_engine.compatibility == extension_compat_incompatible
	assert no_engine.compatibility_reasons.any(it.contains('engines.vscode'))

	// Path traversal in main entry
	traversal := parse_extension_manifest('{
  "name": "evil-ext",
  "publisher": "attacker",
  "version": "1.0.0",
  "engines": { "vscode": "^1.80.0" },
  "main": "../../outside/pwn.js"
}') or { panic(err) }
	assert traversal.compatibility == extension_compat_incompatible
	assert traversal.compatibility_reasons.any(it.contains('escapes extension root'))
}

fn test_scan_extension_roots_flat_vsix_dedup_and_diagnostics() {
	tmp := os.join_path(os.temp_dir(), 'veasel-ext-scan-${os.getpid()}')
	os.rmdir_all(tmp) or {}
	defer {
		os.rmdir_all(tmp) or {}
	}
	root_primary := os.join_path(tmp, 'primary')
	root_secondary := os.join_path(tmp, 'secondary')
	os.mkdir_all(os.join_path(root_primary, 'enkia.tokyo-night-1.0.9')) or { panic(err) }
	os.mkdir_all(os.join_path(root_primary, 'vlanguage.vscode-vlang', 'extension')) or {
		panic(err)
	}
	os.mkdir_all(os.join_path(root_primary, 'broken-ext')) or { panic(err) }
	os.mkdir_all(os.join_path(root_secondary, 'enkia.tokyo-night-0.9.0')) or { panic(err) }
	os.mkdir_all(os.join_path(root_secondary, 'rust-lang.rust-analyzer')) or { panic(err) }

	// Flat layout in primary
	os.write_file(os.join_path(root_primary, 'enkia.tokyo-night-1.0.9', 'package.json'),
		'{"name":"tokyo-night","publisher":"enkia","version":"1.0.9","engines":{"vscode":"^1.43.0"},"contributes":{"themes":[{"label":"Tokyo Night","uiTheme":"vs-dark","path":"./theme.json"}]}}') or {
		panic(err)
	}
	// Extracted VSIX layout (extension/package.json) in primary
	os.write_file(os.join_path(root_primary, 'vlanguage.vscode-vlang', 'extension', 'package.json'),
		'{"name":"vscode-vlang","publisher":"vlanguage","version":"0.1.20","engines":{"vscode":"^1.75.0"},"contributes":{"grammars":[{"language":"v","scopeName":"source.v","path":"./v.tmLanguage.json"}]}}') or {
		panic(err)
	}
	// Broken JSON in primary (must produce diagnostic without aborting scan)
	os.write_file(os.join_path(root_primary, 'broken-ext', 'package.json'), '{not valid json') or {
		panic(err)
	}
	// Duplicate ID in secondary (primary version 1.0.9 must win)
	os.write_file(os.join_path(root_secondary, 'enkia.tokyo-night-0.9.0', 'package.json'),
		'{"name":"tokyo-night","publisher":"enkia","version":"0.9.0","engines":{"vscode":"^1.43.0"}}') or {
		panic(err)
	}
	// Unique extension in secondary
	os.write_file(os.join_path(root_secondary, 'rust-lang.rust-analyzer', 'package.json'),
		'{"name":"rust-analyzer","publisher":"rust-lang","version":"0.3.2100","engines":{"vscode":"^1.85.0"},"main":"./out/main.js"}') or {
		panic(err)
	}

	catalog := scan_extension_roots([
		ExtensionScanRoot{
			path:   root_primary
			source: 'veasel'
		},
		ExtensionScanRoot{
			path:   root_secondary
			source: 'vscode'
		},
		ExtensionScanRoot{
			path:   os.join_path(tmp, 'does-not-exist')
			source: 'missing'
		},
	])

	assert catalog.roots.len == 3
	assert catalog.roots[0].exists
	assert catalog.roots[1].exists
	assert !catalog.roots[2].exists
	assert catalog.diagnostics.len == 1
	assert catalog.diagnostics[0].path.contains('broken-ext')
	assert catalog.extensions.len == 3
	// Sorted by id: enkia.tokyo-night, rust-lang.rust-analyzer, vlanguage.vscode-vlang
	assert catalog.extensions[0].id == 'enkia.tokyo-night'
	assert catalog.extensions[0].version == '1.0.9'
	assert catalog.extensions[0].source == 'veasel'
	assert catalog.extensions[0].compatibility == extension_compat_static_compatible

	assert catalog.extensions[1].id == 'rust-lang.rust-analyzer'
	assert catalog.extensions[1].source == 'vscode'
	assert catalog.extensions[1].compatibility == extension_compat_requires_exthost

	assert catalog.extensions[2].id == 'vlanguage.vscode-vlang'
	assert catalog.extensions[2].compatibility == extension_compat_static_compatible

	// Verify JSON serialization for GET /v1/extensions response shape.
	encoded := json2.encode(catalog)
	assert encoded.contains('"enkia.tokyo-night"')
	assert encoded.contains('"static_compatible"')
	assert encoded.contains('"requires_exthost"')
}
