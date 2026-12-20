module main

import json2
import os
import uuid

struct MultiToolkitTestEnv {
	root              string
	data_dir          string
	home_dir          string
	plugin_dir        string
	ext_dir           string
	nanlabs_real      string
	nanlabs_symlink   string
	nanlabs_special   string
	personal_dir      string
	oss_public_dir    string
	oss_no_social_dir string
	unassigned_dir    string
	prior_home        string
	prior_userprofile string
	had_userprofile   bool
	prior_data_dir    string
	had_data_dir      bool
	prior_skills_dirs string
	had_skills_dirs   bool
	prior_inc_legacy  string
	had_inc_legacy    bool
	prior_leg_sources string
	had_leg_sources   bool
}

fn setup_multi_toolkit_test_env() MultiToolkitTestEnv {
	root := os.join_path(os.temp_dir(), 'veasel-scoping-e2e-${uuid.new_v4().str()}')
	data_dir := os.join_path(root, 'data')
	home_dir := os.join_path(root, 'home')
	plugin_dir := os.join_path(data_dir, 'plugins')
	ext_dir := os.join_path(root, 'external-plugins')
	nanlabs_real := os.join_path(root, 'workspaces', 'nanlabs-real')
	nanlabs_symlink := os.join_path(root, 'workspaces', 'nanlabs-link')
	nanlabs_special := os.join_path(root, 'workspaces', 'nanlabs-special')
	personal_dir := os.join_path(root, 'workspaces', 'personal-notes')
	oss_public_dir := os.join_path(root, 'workspaces', 'oss-public')
	oss_no_social_dir := os.join_path(root, 'workspaces', 'oss-no-social')
	unassigned_dir := os.join_path(root, 'workspaces', 'unassigned-scratch')

	for d in [data_dir, home_dir, plugin_dir, ext_dir, os.join_path(nanlabs_real, 'services', 'api'),
		nanlabs_special, personal_dir, os.join_path(oss_public_dir, '.audit-private', 'draft'),
		oss_no_social_dir, unassigned_dir] {
		os.mkdir_all(d, mode: 0o700) or { panic(err) }
	}
	os.symlink(nanlabs_real, nanlabs_symlink) or { panic(err) }

	prior_home := os.getenv('HOME')
	prior_userprofile := os.getenv('USERPROFILE')
	had_userprofile := 'USERPROFILE' in os.environ()
	prior_data_dir := os.getenv('VEASEL_DATA_DIR')
	had_data_dir := 'VEASEL_DATA_DIR' in os.environ()
	prior_skills_dirs := os.getenv('VEASEL_SKILLS_DIRS')
	had_skills_dirs := 'VEASEL_SKILLS_DIRS' in os.environ()
	prior_inc_legacy := os.getenv('VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS')
	had_inc_legacy := 'VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS' in os.environ()
	prior_leg_sources := os.getenv('VEASEL_LEGACY_SKILL_SOURCES')
	had_leg_sources := 'VEASEL_LEGACY_SKILL_SOURCES' in os.environ()

	os.setenv('HOME', home_dir, true)
	os.setenv('USERPROFILE', home_dir, true)
	os.setenv('VEASEL_DATA_DIR', data_dir, true)
	os.unsetenv('VEASEL_SKILLS_DIRS')
	os.unsetenv('VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS')
	os.unsetenv('VEASEL_LEGACY_SKILL_SOURCES')

	return MultiToolkitTestEnv{
		root:              root
		data_dir:          data_dir
		home_dir:          home_dir
		plugin_dir:        plugin_dir
		ext_dir:           ext_dir
		nanlabs_real:      nanlabs_real
		nanlabs_symlink:   nanlabs_symlink
		nanlabs_special:   nanlabs_special
		personal_dir:      personal_dir
		oss_public_dir:    oss_public_dir
		oss_no_social_dir: oss_no_social_dir
		unassigned_dir:    unassigned_dir
		prior_home:        prior_home
		prior_userprofile: prior_userprofile
		had_userprofile:   had_userprofile
		prior_data_dir:    prior_data_dir
		had_data_dir:      had_data_dir
		prior_skills_dirs: prior_skills_dirs
		had_skills_dirs:   had_skills_dirs
		prior_inc_legacy:  prior_inc_legacy
		had_inc_legacy:    had_inc_legacy
		prior_leg_sources: prior_leg_sources
		had_leg_sources:   had_leg_sources
	}
}

fn (env MultiToolkitTestEnv) cleanup() {
	os.setenv('HOME', env.prior_home, true)
	if env.had_userprofile {
		os.setenv('USERPROFILE', env.prior_userprofile, true)
	} else {
		os.unsetenv('USERPROFILE')
	}
	if env.had_data_dir {
		os.setenv('VEASEL_DATA_DIR', env.prior_data_dir, true)
	} else {
		os.unsetenv('VEASEL_DATA_DIR')
	}
	if env.had_skills_dirs {
		os.setenv('VEASEL_SKILLS_DIRS', env.prior_skills_dirs, true)
	} else {
		os.unsetenv('VEASEL_SKILLS_DIRS')
	}
	if env.had_inc_legacy {
		os.setenv('VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS', env.prior_inc_legacy, true)
	} else {
		os.unsetenv('VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS')
	}
	if env.had_leg_sources {
		os.setenv('VEASEL_LEGACY_SKILL_SOURCES', env.prior_leg_sources, true)
	} else {
		os.unsetenv('VEASEL_LEGACY_SKILL_SOURCES')
	}
	os.rmdir_all(env.root) or {}
}

fn write_scoping_plugin_manifest(pkg_dir string, name string, use_claude_fallback bool, extra_json string) {
	if use_claude_fallback {
		meta_dir := os.join_path(pkg_dir, '.claude-plugin')
		os.mkdir_all(meta_dir) or { panic(err) }
		body := if extra_json.len > 0 {
			'{"name":"${name}","version":"1.0.0",${extra_json}}'
		} else {
			'{"name":"${name}","version":"1.0.0"}'
		}
		os.write_file(os.join_path(meta_dir, 'plugin.json'), body) or { panic(err) }
		return
	}
	os.mkdir_all(pkg_dir) or { panic(err) }
	body := if extra_json.len > 0 {
		'{"' + plugin_schema_key + '":"' + plugin_manifest_schema +
			'","name":"${name}","version":"1.0.0",${extra_json}}'
	} else {
		'{"' + plugin_schema_key + '":"' + plugin_manifest_schema +
			'","name":"${name}","version":"1.0.0"}'
	}
	os.write_file(os.join_path(pkg_dir, 'plugin.json'), body) or { panic(err) }
}

fn write_scoping_skill(skills_root string, name string, desc string, body string) {
	dir := os.join_path(skills_root, name)
	os.mkdir_all(dir) or { panic(err) }
	os.write_file(os.join_path(dir, 'SKILL.md'), '---\nname: ${name}\ndescription: ${desc}\n---\n\n${body}') or {
		panic(err)
	}
}

fn write_scoping_mcp_json(pkg_dir string, server_name string) {
	os.write_file(os.join_path(pkg_dir, 'mcp.json'), '{"' + plugin_schema_key + '":"' +
		plugin_mcp_schema + '","mcpServers":{"${server_name}":{"type":"stdio","command":"true"}}}') or {
		panic(err)
	}
}

fn write_scoping_agent_md(path string, name string, desc string, kind string, skills []string, body string) {
	os.mkdir_all(os.dir(path)) or { panic(err) }
	mut skill_block := ''
	if skills.len > 0 {
		skill_block = 'skills:\n'
		for s in skills {
			skill_block += '  - ${s}\n'
		}
	}
	kind_line := if kind.len > 0 { 'kind: ${kind}\n' } else { '' }
	content := '---\nname: ${name}\ndescription: ${desc}\n${kind_line}${skill_block}tools: Read, Grep\n---\n\n${body}'
	os.write_file(path, content) or { panic(err) }
}

fn register_scoping_projects(mut store Store, env MultiToolkitTestEnv) {
	projects := [
		UniversalProject{
			id:                'nanlabs'
			name:              'Nanlabs Platform'
			target:            env.nanlabs_symlink
			public_visibility: 'private'
			social_enabled:    false
			group_id:          'client-engineering'
		},
		UniversalProject{
			id:                'nanlabs-special'
			name:              'Nanlabs Special'
			target:            env.nanlabs_special
			public_visibility: 'private'
			social_enabled:    false
			group_id:          'client-engineering'
		},
		UniversalProject{
			id:                'personal-notes'
			name:              'Personal Notes'
			target:            env.personal_dir
			public_visibility: 'private'
			social_enabled:    false
			group_id:          'personal'
		},
		UniversalProject{
			id:                'oss-public'
			name:              'OSS Public'
			target:            env.oss_public_dir
			public_visibility: 'public'
			social_enabled:    true
			group_id:          'oss'
		},
		UniversalProject{
			id:                'oss-no-social'
			name:              'OSS No Social'
			target:            env.oss_no_social_dir
			public_visibility: 'public'
			social_enabled:    false
			group_id:          'oss'
		},
	]
	for proj in projects {
		store.upsert_universal_project(proj) or { panic(err) }
	}
}

fn build_realistic_multi_toolkit_fixtures(env MultiToolkitTestEnv, mut store Store) {
	registry := store.plugin_links_path()

	// All 10 nanlabs-* plugins (54 skills total, 18 agents in nanlabs-agents, 3 MCP configs).
	nanlabs_skill_counts := {
		'nanlabs-core':         8
		'nanlabs-data':         5
		'nanlabs-delivery':     5
		'nanlabs-design':       5
		'nanlabs-forge':        6
		'nanlabs-integrations': 5
		'nanlabs-ops':          5
		'nanlabs-tooling':      5
		'nanlabs-workflow':     5
		'nanlabs-agents':       5
	}
	nanlabs_mcps := {
		'nanlabs-integrations': 'linear'
		'nanlabs-forge':        'github-enterprise'
		'nanlabs-design':       'figma-corp'
	}

	for plugin_name, count in nanlabs_skill_counts {
		pkg_dir := os.join_path(env.ext_dir, plugin_name)
		use_claude := plugin_name == 'nanlabs-agents'
		write_scoping_plugin_manifest(pkg_dir, plugin_name, use_claude, '')
		short := plugin_name.replace('nanlabs-', '')
		for idx in 0 .. count {
			skill_name := 'nl-${short}-skill-${idx:02}'
			write_scoping_skill(os.join_path(pkg_dir, 'skills'), skill_name,
				'Nanlabs ${short} skill ${idx}.', 'CONFIDENTIAL NANLABS BODY ${plugin_name}/${skill_name}')
		}
		if plugin_name == 'nanlabs-core' {
			// Overlapping skill name for precedence testing against global and legacy roots.
			write_scoping_skill(os.join_path(pkg_dir, 'skills'), 'shared-precedence',
				'Nanlabs scoped copy wins.', 'NANLABS SCOPED PRECEDENCE')
		}
		if mcp_name := nanlabs_mcps[plugin_name] {
			write_scoping_mcp_json(pkg_dir, mcp_name)
		}
		if plugin_name == 'nanlabs-agents' {
			agents_dir := os.join_path(pkg_dir, 'agents')
			os.mkdir_all(agents_dir) or { panic(err) }
			os.write_file(os.join_path(agents_dir, 'README.md'), '# Nanlabs Agents\n\nDocs only.') or {
				panic(err)
			}
			for a_idx in 0 .. 18 {
				aname := 'nanlabs-specialist-${a_idx:02}'
				if a_idx % 3 == 0 {
					// Dual-format .md and .agent.md must deduplicate to 1 agent.
					write_scoping_agent_md(os.join_path(agents_dir, '${aname}.md'), aname,
						'Canonical md agent ${a_idx}.', 'specialist', ['nl-agents-skill-00'],
						'CANONICAL NANLABS AGENT ${aname}')
					write_scoping_agent_md(os.join_path(agents_dir, '${aname}.agent.md'), aname,
						'Duplicate dot-agent ${a_idx}.', 'specialist', [], 'DUPLICATE AGENT')
				} else if a_idx % 3 == 1 {
					write_scoping_agent_md(os.join_path(agents_dir, aname, 'AGENT.md'), aname,
						'Folder AGENT.md ${a_idx}.', 'holistic', [], 'FOLDER AGENT ${aname}')
				} else {
					write_scoping_agent_md(os.join_path(agents_dir, '${aname}.agent.md'), aname,
						'Dot-agent file ${a_idx}.', 'specialist', [], 'DOT AGENT ${aname}')
				}
			}
		}
		add_plugin_link_with_scope(env.plugin_dir, registry, pkg_dir, true, PluginLinkScope{
			scope:     'group'
			group_ids: ['client-engineering']
		}, store) or { panic(err) }
	}

	// Extra project-scoped plugin bound only to nanlabs-special.
	special_pkg := os.join_path(env.ext_dir, 'nanlabs-special-tools')
	write_scoping_plugin_manifest(special_pkg, 'nanlabs-special-tools', false, '')
	write_scoping_skill(os.join_path(special_pkg, 'skills'), 'special-audit',
		'Special project audit.', 'SPECIAL PROJECT BODY')
	write_scoping_agent_md(os.join_path(special_pkg, 'agents', 'special-lead.md'), 'special-lead',
		'Special project lead.', 'specialist', [], 'SPECIAL LEAD BODY')
	write_scoping_mcp_json(special_pkg, 'special-vault')
	add_plugin_link_with_scope(env.plugin_dir, registry, special_pkg, true, PluginLinkScope{
		scope:       'project'
		project_ids: ['nanlabs-special']
	}, store) or { panic(err) }

	// Global ulises-jeremias/agent-toolkit plugins + veasel-essentials.
	for global_idx, gname in ['agent-toolkit-core', 'agent-toolkit-forge', 'agent-toolkit-craft'] {
		pkg_dir := os.join_path(env.ext_dir, gname)
		write_scoping_plugin_manifest(pkg_dir, gname, false, '')
		for s_idx in 0 .. 10 {
			sname := 'atk-${global_idx}-${s_idx:02}'
			write_scoping_skill(os.join_path(pkg_dir, 'skills'), sname,
				'Global toolkit skill ${sname}.', 'GLOBAL ATK BODY ${sname}')
		}
		if gname == 'agent-toolkit-core' {
			write_scoping_skill(os.join_path(pkg_dir, 'skills'), 'shared-precedence',
				'Global plugin copy loses to scoped.', 'GLOBAL PRECEDENCE')
			write_scoping_skill(os.join_path(pkg_dir, 'skills'), 'global-vs-legacy',
				'Global plugin copy wins over legacy user.', 'GLOBAL WINS LEGACY')
		}
		add_plugin_link_with_scope(env.plugin_dir, registry, pkg_dir, true, PluginLinkScope{
			scope: 'global'
		}, store) or { panic(err) }
	}

	// Global agent-toolkit-agents using com.anthropic.claude-code/agents/ extension.
	atk_agents_dir := os.join_path(env.ext_dir, 'agent-toolkit-agents')
	write_scoping_plugin_manifest(atk_agents_dir, 'agent-toolkit-agents', false,
		'"extensions":{"com.anthropic.claude-code":{"agents":"com.anthropic.claude-code/agents/"}}')
	write_scoping_agent_md(os.join_path(atk_agents_dir, 'com.anthropic.claude-code', 'agents',
		'architect', 'AGENT.md'), 'architect', 'Global software architect.', 'holistic', [],
		'GLOBAL ARCHITECT BODY')
	write_scoping_agent_md(os.join_path(atk_agents_dir, 'agents', 'reviewer.md'), 'reviewer',
		'Global reviewer.', 'specialist', [], 'GLOBAL REVIEWER BODY')
	add_plugin_link_with_scope(env.plugin_dir, registry, atk_agents_dir, true, PluginLinkScope{
		scope: 'global'
	}, store) or { panic(err) }

	// veasel-essentials (.claude-plugin/plugin.json).
	essentials_dir := os.join_path(env.ext_dir, 'veasel-essentials')
	write_scoping_plugin_manifest(essentials_dir, 'veasel-essentials', true, '')
	write_scoping_skill(os.join_path(essentials_dir, 'skills'), 'output-handshake',
		'Confirm deliverable output location.', 'HANDSHAKE BODY')
	add_plugin_link_with_scope(env.plugin_dir, registry, essentials_dir, true, PluginLinkScope{
		scope: 'global'
	}, store) or { panic(err) }

	// agent-toolkit-social-studio with x MCP, community-manager dual-format agent, and social skills.
	social_dir := os.join_path(env.ext_dir, social_studio_plugin_name)
	write_scoping_plugin_manifest(social_dir, social_studio_plugin_name, false, '')
	write_scoping_skill(os.join_path(social_dir, 'skills'), 'social-studio',
		'Social studio copy and review.', 'SOCIAL STUDIO BODY')
	write_scoping_mcp_json(social_dir, 'x')
	write_scoping_agent_md(os.join_path(social_dir, 'agents', 'community-manager.agent.md'),
		'community-manager', 'Social studio community manager.', 'specialist', ['social/social-studio'],
		'COMMUNITY MANAGER BODY')
	write_scoping_agent_md(os.join_path(social_dir, 'agents', 'community-manager', 'AGENT.md'),
		'community-manager', 'Canonical community manager.', 'specialist', ['social/social-studio'],
		'CANONICAL COMMUNITY MANAGER BODY')
	add_plugin_link_with_scope(env.plugin_dir, registry, social_dir, true, PluginLinkScope{
		scope: 'social'
	}, store) or { panic(err) }
}

fn test_scoping_group_project_isolation_across_all_surfaces() {
	env := setup_multi_toolkit_test_env()
	defer { env.cleanup() }

	mut store := open_store(os.join_path(env.data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	register_scoping_projects(mut store, env)
	build_realistic_multi_toolkit_fixtures(env, mut store)

	mut app := new_app(store, env.plugin_dir)
	defer { app.close() }

	// Matching directories (real path, symlink root, nested subdir) see all 10 group plugins + globals, never project-only or social-studio.
	for matching_dir in [env.nanlabs_real, env.nanlabs_symlink, os.join_path(env.nanlabs_symlink,
		'services', 'api')] {
		cat := app.plugin_catalog_for_directory(matching_dir) or { panic(err) }
		names := cat.plugins.map(it.name)
		assert 'nanlabs-core' in names
		assert 'nanlabs-forge' in names
		assert 'nanlabs-agents' in names
		assert 'nanlabs-integrations' in names
		assert 'agent-toolkit-core' in names
		assert 'agent-toolkit-agents' in names
		assert 'veasel-essentials' in names
		assert 'nanlabs-special-tools' !in names
		assert social_studio_plugin_name !in names

		disclosure := app.available_skills_for_turn(matching_dir, '')
		assert !disclosure.truncated
		assert disclosure.entries.any(it.plugin_name == 'nanlabs-core'
			&& it.skill_name == 'nl-core-skill-00')
		assert !disclosure.entries.any(it.plugin_name == 'nanlabs-special-tools')
		assert !disclosure.entries.any(it.plugin_name == social_studio_plugin_name)

		_, nl_skill := find_scoped_session_skill(env.plugin_dir, store.plugin_links_path(),
			app.resolve_directory_scope(matching_dir), matching_dir, 'nanlabs-core', 'nl-core-skill-00') or {
			panic(err)
		}
		assert nl_skill.name == 'nl-core-skill-00'

		_, lin := app.find_session_mcp_server('nanlabs-integrations', 'linear', matching_dir) or {
			panic(err)
		}
		assert lin.name == 'linear'
		_, fg := app.find_session_mcp_server('nanlabs-forge', 'github-enterprise', matching_dir) or {
			panic(err)
		}
		assert fg.name == 'github-enterprise'
		if _, _ := app.find_session_mcp_server('nanlabs-special-tools', 'special-vault', matching_dir) {
			assert false, 'project-scoped MCP must not resolve in sibling group project'
		}

		agents := app.list_scoped_plugin_agents(matching_dir) or { panic(err) }
		assert agents.agents.filter(it.plugin_name == 'nanlabs-agents').len == 18
		assert agents.agents.any(it.id == 'agent-toolkit-agents/architect')
		assert !agents.agents.any(it.plugin_name == 'nanlabs-special-tools')
		assert !agents.agents.any(it.plugin_name == social_studio_plugin_name)
	}

	// Project-scoped nanlabs-special-tools appears ONLY in nanlabs-special.
	special_cat := app.plugin_catalog_for_directory(env.nanlabs_special) or { panic(err) }
	assert special_cat.plugins.any(it.name == 'nanlabs-special-tools')
	assert special_cat.plugins.any(it.name == 'nanlabs-core')
	assert !special_cat.plugins.any(it.name == social_studio_plugin_name)
	_, vault := app.find_session_mcp_server('nanlabs-special-tools', 'special-vault', env.nanlabs_special) or {
		panic(err)
	}
	assert vault.name == 'special-vault'
	_, lead, _ := app.find_scoped_plugin_agent(env.nanlabs_special, 'nanlabs-special-tools',
		'special-lead') or { panic(err) }
	assert lead.name == 'special-lead'

	// Personal, OSS, unassigned, and empty directories NEVER see any nanlabs-* plugin on any surface.
	for isolated_dir in [env.personal_dir, env.oss_public_dir, env.oss_no_social_dir,
		env.unassigned_dir, ''] {
		cat := app.plugin_catalog_for_directory(isolated_dir) or { panic(err) }
		for p in cat.plugins {
			assert !p.name.starts_with('nanlabs-'), 'isolated dir `${isolated_dir}` leaked ${p.name}'
		}
		assert cat.plugins.any(it.name == 'agent-toolkit-core')

		disclosure := app.available_skills_for_turn(isolated_dir, '')
		assert !disclosure.entries.any(it.plugin_name.starts_with('nanlabs-'))

		resolved := app.resolve_directory_scope(isolated_dir)
		if _, _ := find_scoped_session_skill(env.plugin_dir, store.plugin_links_path(), resolved,
			isolated_dir, 'nanlabs-core', 'nl-core-skill-00') {
			assert false, 'find_scoped_session_skill leaked nanlabs-core in `${isolated_dir}`'
		}
		if _ := load_scoped_session_skill_context(env.plugin_dir, store.plugin_links_path(), resolved,
			isolated_dir, [
				SessionPluginSkill{
					plugin_name: 'nanlabs-core'
					skill_name:  'nl-core-skill-00'
				},
			]) {
			assert false, 'load_scoped_session_skill_context leaked nanlabs-core in `${isolated_dir}`'
		}
		tool_out, granted, _ := execute_agent_skill_load(env.plugin_dir, store.plugin_links_path(),
			resolved, isolated_dir, ProviderToolCall{
				id:       'blocked-nl'
				function: ProviderFunctionCall{
					name:      'agent_skill_load'
					arguments: '{"plugin_name":"nanlabs-core","skill_name":"nl-core-skill-00"}'
				}
			}, [])
		assert !granted
		assert tool_out.contains('not found')

		if _, _ := app.find_session_mcp_server('nanlabs-integrations', 'linear', isolated_dir) {
			assert false, 'MCP linear leaked in `${isolated_dir}`'
		}

		agents := app.list_scoped_plugin_agents(isolated_dir) or { panic(err) }
		assert !agents.agents.any(it.plugin_name.starts_with('nanlabs-'))
		if _, _, _ := app.find_scoped_plugin_agent(isolated_dir, 'nanlabs-agents', 'nanlabs-specialist-00') {
			assert false, 'find_scoped_plugin_agent leaked nanlabs agent in `${isolated_dir}`'
		}
	}
}

fn test_scoping_social_studio_invariant_and_fail_closed_enforcement() {
	env := setup_multi_toolkit_test_env()
	defer { env.cleanup() }

	mut store := open_store(os.join_path(env.data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	register_scoping_projects(mut store, env)

	social_dir := os.join_path(env.ext_dir, social_studio_plugin_name)
	write_scoping_plugin_manifest(social_dir, social_studio_plugin_name, false, '')
	write_scoping_skill(os.join_path(social_dir, 'skills'), 'social-studio',
		'Social studio copy.', 'SOCIAL STUDIO BODY')
	write_scoping_mcp_json(social_dir, 'x')
	write_scoping_agent_md(os.join_path(social_dir, 'agents', 'community-manager.agent.md'),
		'community-manager', 'Community manager.', 'specialist', ['social/social-studio'],
		'COMMUNITY MANAGER BODY')

	registry := store.plugin_links_path()
	// Reject invalid/unsafe scopes for social-studio.
	invalid_scopes := [
		PluginLinkScope{},
		PluginLinkScope{
			scope: 'global'
		},
		PluginLinkScope{
			scope:                  'project'
			project_ids:            ['oss-public']
			require_social_enabled: false
		},
		PluginLinkScope{
			scope:                  'project'
			project_ids:            ['nanlabs']
			require_social_enabled: true
		},
		PluginLinkScope{
			scope:                  'project'
			project_ids:            ['personal-notes']
			require_social_enabled: true
		},
		PluginLinkScope{
			scope:                  'project'
			project_ids:            ['oss-no-social']
			require_social_enabled: true
		},
		PluginLinkScope{
			scope:                  'group'
			group_ids:              ['client-engineering']
			require_social_enabled: true
		},
		PluginLinkScope{
			scope:                  'group'
			group_ids:              ['oss']
			require_social_enabled: true
		},
	]
	for bad_scope in invalid_scopes {
		if _ := add_plugin_link_with_scope(env.plugin_dir, registry, social_dir, true, bad_scope,
			store) {
			assert false, 'social-studio must reject unsafe scope ${bad_scope}'
		}
	}

	// Linking with --social-only (scope: 'social') succeeds, and downgrading scope fails closed.
	linked := add_plugin_link_with_scope(env.plugin_dir, registry, social_dir, true, PluginLinkScope{
		scope: 'social'
	}, store) or { panic(err) }
	assert linked.scope.scope == 'social'
	assert linked.scope.require_social_enabled

	if _ := update_plugin_link_scope(env.plugin_dir, registry, social_studio_plugin_name,
		PluginLinkScope{
			scope: 'global'
		}, store) {
		assert false, 'must reject updating social-studio to global'
	}
	if _ := update_plugin_link_scope(env.plugin_dir, registry, social_studio_plugin_name,
		PluginLinkScope{
			scope:                  'project'
			project_ids:            ['oss-no-social']
			require_social_enabled: true
		}, store) {
		assert false, 'must reject updating social-studio to non-social project'
	}

	mut app := new_app(store, env.plugin_dir)
	defer { app.close() }

	// Allowed ONLY in non-private public social-enabled project (oss-public).
	pub_cat := app.plugin_catalog_for_directory(env.oss_public_dir) or { panic(err) }
	assert pub_cat.plugins.any(it.name == social_studio_plugin_name)
	pub_disc := app.available_skills_for_turn(env.oss_public_dir, '')
	assert pub_disc.entries.any(it.plugin_name == social_studio_plugin_name
		&& it.skill_name == 'social-studio')
	_, x_srv := app.find_session_mcp_server(social_studio_plugin_name, 'x', env.oss_public_dir) or {
		panic(err)
	}
	assert x_srv.name == 'x'
	pub_agents := app.list_scoped_plugin_agents(env.oss_public_dir) or { panic(err) }
	assert pub_agents.agents.any(it.id == '${social_studio_plugin_name}/community-manager')
	_, cm_agent, _ := app.find_scoped_plugin_agent(env.oss_public_dir, social_studio_plugin_name,
		'community-manager') or { panic(err) }
	assert cm_agent.name == 'community-manager'

	// Strictly blocked in private, non-social, .audit-private subdir, unassigned, and empty directories.
	audit_priv_dir := os.join_path(env.oss_public_dir, '.audit-private', 'draft')
	for blocked_dir in [env.nanlabs_real, env.nanlabs_symlink, env.personal_dir, env.oss_no_social_dir,
		audit_priv_dir, env.unassigned_dir, ''] {
		cat := app.plugin_catalog_for_directory(blocked_dir) or { panic(err) }
		assert !cat.plugins.any(it.name == social_studio_plugin_name), 'social-studio leaked in catalog for `${blocked_dir}`'

		disc := app.available_skills_for_turn(blocked_dir, '')
		assert !disc.entries.any(it.plugin_name == social_studio_plugin_name), 'social-studio skill leaked in `${blocked_dir}`'

		resolved := app.resolve_directory_scope(blocked_dir)
		if _, _ := find_scoped_session_skill(env.plugin_dir, registry, resolved, blocked_dir,
			social_studio_plugin_name, 'social-studio') {
			assert false, 'social-studio skill load succeeded in `${blocked_dir}`'
		}
		tool_out, granted, _ := execute_agent_skill_load(env.plugin_dir, registry, resolved,
			blocked_dir, ProviderToolCall{
				id:       'blocked-social'
				function: ProviderFunctionCall{
					name:      'agent_skill_load'
					arguments: '{"plugin_name":"${social_studio_plugin_name}","skill_name":"social-studio"}'
				}
			}, [])
		assert !granted
		assert tool_out.contains('not found')

		if _, _ := app.find_session_mcp_server(social_studio_plugin_name, 'x', blocked_dir) {
			assert false, 'social-studio x MCP resolved in `${blocked_dir}`'
		}
		agents := app.list_scoped_plugin_agents(blocked_dir) or { panic(err) }
		assert !agents.agents.any(it.plugin_name == social_studio_plugin_name)
		if _, _, _ := app.find_scoped_plugin_agent(blocked_dir, social_studio_plugin_name,
			'community-manager') {
			assert false, 'community-manager agent resolved in `${blocked_dir}`'
		}
	}
}

fn test_scoping_no_truncation_past_64_precedence_dedup_and_legacy_settings() {
	env := setup_multi_toolkit_test_env()
	defer { env.cleanup() }

	mut store := open_store(os.join_path(env.data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	register_scoping_projects(mut store, env)
	build_realistic_multi_toolkit_fixtures(env, mut store)

	// Populate legacy user skill roots (~/.agents/skills, ~/.claude/skills, ~/.codex/skills) with 12+ skills,
	// including duplicates of plugin skills and project skills.
	legacy_agents_root := os.join_path(env.home_dir, '.agents', 'skills')
	legacy_claude_root := os.join_path(env.home_dir, '.claude', 'skills')
	legacy_codex_root := os.join_path(env.home_dir, '.codex', 'skills')
	proj_skills_root := os.join_path(env.nanlabs_real, '.agents', 'skills')

	write_scoping_skill(legacy_agents_root, 'shared-precedence', 'Legacy agents duplicate.',
		'LEGACY AGENTS PRECEDENCE')
	write_scoping_skill(legacy_agents_root, 'legacy-agents-only', 'Legacy agents unique.',
		'LEGACY AGENTS UNIQUE')
	write_scoping_skill(legacy_claude_root, 'global-vs-legacy', 'Legacy claude duplicate.',
		'LEGACY CLAUDE DUPLICATE')
	write_scoping_skill(legacy_claude_root, 'unenabled-proj-shadow',
		'Valid legacy copy survives unenabled project.', 'LEGACY CLAUDE SURVIVES')
	for idx in 0 .. 8 {
		write_scoping_skill(legacy_claude_root, 'legacy-claude-${idx:02}',
			'Legacy claude skill ${idx}.', 'LEGACY CLAUDE ${idx}')
		write_scoping_skill(legacy_codex_root, 'legacy-codex-${idx:02}',
			'Legacy codex skill ${idx}.', 'LEGACY CODEX ${idx}')
	}

	write_scoping_skill(proj_skills_root, 'proj-enabled-wins',
		'Enabled project skill wins over global.', 'PROJECT ENABLED')
	write_scoping_skill(proj_skills_root, 'unenabled-proj-shadow',
		'Unenabled project skill must not shadow legacy.', 'PROJECT UNENABLED')
	// Also put a global plugin copy of proj-enabled-wins so we confirm enabled project beats global.
	write_scoping_skill(os.join_path(env.ext_dir, 'agent-toolkit-core', 'skills'),
		'proj-enabled-wins', 'Global copy loses to enabled project.', 'GLOBAL LOSES TO PROJECT')

	mut app := new_app(store, env.plugin_dir)
	defer { app.close() }

	sess := store.create_session(SessionInput{
		title:     'Nanlabs scoping session'
		directory: env.nanlabs_real
	}) or { panic(err) }
	store.set_session_plugin_skill(sess.id, 'agents', 'proj-enabled-wins', true) or { panic(err) }

	disclosure := app.available_skills_for_turn(env.nanlabs_real, sess.id)
	assert !disclosure.truncated
	// 54 nanlabs + 1 shared-precedence + 30 atk + 1 global-vs-legacy + 1 proj-enabled-wins + 1 veasel-essentials + 18 legacy unique = 106 unique skills (> 64).
	assert disclosure.entries.len >= 90

	shared := disclosure.entries.filter(it.skill_name == 'shared-precedence')
	assert shared.len == 1
	assert shared[0].plugin_name == 'nanlabs-core'

	gvl := disclosure.entries.filter(it.skill_name == 'global-vs-legacy')
	assert gvl.len == 1
	assert gvl[0].plugin_name == 'agent-toolkit-core'

	proj_row := disclosure.entries.filter(it.skill_name == 'proj-enabled-wins')
	assert proj_row.len == 1
	assert proj_row[0].plugin_name == 'agents'

	shadow_row := disclosure.entries.filter(it.skill_name == 'unenabled-proj-shadow')
	assert shadow_row.len == 1
	assert shadow_row[0].plugin_name == 'claude'

	// Legacy sources filter via RuntimeSettingsState: allow only 'claude'.
	_ := app.runtime_settings.update(RuntimeSettingsInput{
		include_legacy_user_skill_roots: true
		legacy_skill_sources:            ['claude']
	}) or { panic(err) }
	filtered_disc := app.available_skills_for_turn(env.nanlabs_real, sess.id)
	assert filtered_disc.entries.any(it.skill_name == 'legacy-claude-00')
	assert !filtered_disc.entries.any(it.skill_name == 'legacy-agents-only')
	assert !filtered_disc.entries.any(it.skill_name == 'legacy-codex-00')
	assert filtered_disc.entries.any(it.plugin_name == 'nanlabs-core')

	// Disable legacy user skill roots completely while keeping plugin & project skills.
	_ := app.runtime_settings.update(RuntimeSettingsInput{
		include_legacy_user_skill_roots: false
	}) or { panic(err) }
	no_legacy_disc := app.available_skills_for_turn(env.nanlabs_real, sess.id)
	assert !no_legacy_disc.truncated
	assert no_legacy_disc.entries.len >= 85
	assert !no_legacy_disc.entries.any(it.skill_name == 'legacy-claude-00')
	assert !no_legacy_disc.entries.any(it.skill_name == 'legacy-agents-only')
	assert no_legacy_disc.entries.any(it.skill_name == 'proj-enabled-wins')
	assert no_legacy_disc.entries.any(it.plugin_name == 'nanlabs-core')
	assert no_legacy_disc.entries.any(it.plugin_name == 'agent-toolkit-core')
}

fn test_scoping_agents_loading_dual_format_and_real_checkouts() {
	env := setup_multi_toolkit_test_env()
	defer { env.cleanup() }

	mut store := open_store(os.join_path(env.data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	register_scoping_projects(mut store, env)
	build_realistic_multi_toolkit_fixtures(env, mut store)

	// Verify fixture nanlabs-agents (.claude-plugin/plugin.json, README.md ignored, 18 deduplicated agents).
	nl_agents := load_agent_plugin(os.join_path(env.ext_dir, 'nanlabs-agents')) or { panic(err) }
	assert nl_agents.manifest.name == 'nanlabs-agents'
	assert nl_agents.agents.len == 18
	assert nl_agents.diagnostics.len == 0
	nl_agent_00 := nl_agents.agents.filter(it.name == 'nanlabs-specialist-00')[0]
	assert nl_agent_00.description == 'Canonical md agent 0.'
	nl_body := load_plugin_agent_instructions(nl_agents.root, nl_agent_00) or { panic(err) }
	assert nl_body.contains('CANONICAL NANLABS AGENT nanlabs-specialist-00')

	// Verify fixture agent-toolkit-social-studio deduplicates community-manager.agent.md + AGENT.md.
	ss_plugin := load_agent_plugin(os.join_path(env.ext_dir, social_studio_plugin_name)) or {
		panic(err)
	}
	assert ss_plugin.agents.len == 1
	assert ss_plugin.agents[0].name == 'community-manager'
	ss_body := load_plugin_agent_instructions(ss_plugin.root, ss_plugin.agents[0]) or {
		panic(err)
	}
	assert ss_body.contains('COMMUNITY MANAGER BODY')

	// Verify catalog JSON never leaks agent prompt bodies.
	mut app := new_app(store, env.plugin_dir)
	defer { app.close() }
	cat := app.plugin_catalog_for_directory(env.nanlabs_real) or { panic(err) }
	encoded := json2.encode(cat)
	assert !encoded.contains('CANONICAL NANLABS AGENT')
	assert !encoded.contains('GLOBAL ARCHITECT BODY')

	// When real local agent-toolkit checkouts exist on disk, verify loading them directly as well.
	real_atk_agents := '/home/ulisesjcf/.local/share/veasel/repos/github.com/ulises-jeremias/agent-toolkit/plugins/agent-toolkit-agents'
	if os.is_dir(real_atk_agents) {
		loaded := load_agent_plugin(real_atk_agents) or { panic(err) }
		assert loaded.manifest.name == 'agent-toolkit-agents'
		assert loaded.agents.len >= 18
		arch := loaded.agents.filter(it.name == 'architect')
		assert arch.len == 1
		body := load_plugin_agent_instructions(loaded.root, arch[0]) or { panic(err) }
		assert body.trim_space().len > 0
	}

	real_social := '/home/ulisesjcf/.local/share/veasel/repos/github.com/ulises-jeremias/agent-toolkit/plugins/agent-toolkit-social-studio'
	if os.is_dir(real_social) {
		loaded := load_agent_plugin(real_social) or { panic(err) }
		assert loaded.manifest.name == social_studio_plugin_name
		assert loaded.agents.len == 1
		assert loaded.agents[0].name == 'community-manager'
		assert loaded.mcp_servers.any(it.name == 'x')
		body := load_plugin_agent_instructions(loaded.root, loaded.agents[0]) or { panic(err) }
		assert body.contains('Community Manager')
	}

	real_essentials := '/home/ulisesjcf/.local/share/veasel/repos/github.com/veasel-labs/agent-toolkit/plugins/veasel-essentials'
	if os.is_dir(real_essentials) {
		loaded := load_agent_plugin(real_essentials) or { panic(err) }
		assert loaded.manifest.name == 'veasel-essentials'
		assert loaded.skills.any(it.name == 'output-handshake')
	}
}
