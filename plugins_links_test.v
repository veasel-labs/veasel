module main

import os
import uuid

const plugin_link_test_manifest = '{"' + plugin_schema_key + '":"' + plugin_manifest_schema +
	'","name":"review-tools","version":"1.2.3","description":"Review helpers.","extensions":{"com.veasel.code":{"display_name":"Review Tools"}},"future":true}'

fn test_plugin_links_add_list_remove_and_catalog_origin() {
	plugin_dir := os.join_path(os.temp_dir(), 'veasel-plugin-links-dir-${uuid.new_v4().str()}')
	package := os.join_path(os.temp_dir(), 'veasel-plugin-links-pkg-${uuid.new_v4().str()}')
	registry := os.join_path(os.temp_dir(), 'veasel-plugin-links-registry-${uuid.new_v4().str()}.json')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(os.join_path(package, 'skills', 'review')) or { panic(err) }
	defer {
		os.rmdir_all(plugin_dir) or {}
		os.rmdir_all(package) or {}
		os.rm(registry) or {}
	}
	os.write_file(os.join_path(package, 'plugin.json'), plugin_link_test_manifest) or { panic(err) }
	os.write_file(os.join_path(package, 'skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: Review changes.\n---\n\nLinked body.') or {
		panic(err)
	}

	link := add_plugin_link(plugin_dir, registry, package, false) or { panic(err) }
	assert link.name == 'review-tools'
	assert link.path == os.real_path(package)
	assert link.version == '1.2.3'
	assert link.description == 'Review helpers.'
	assert link.display_name == 'Review Tools'
	assert link.skill_count == 1
	assert link.mcp_server_count == 0
	again := add_plugin_link(plugin_dir, registry, package, false) or { panic(err) }
	assert again.path == link.path
	assert again.version == '1.2.3'
	assert again.skill_count == 1
	persisted := load_persisted_plugin_links(registry)
	assert persisted.links['review-tools'] == os.real_path(package)

	listed := list_plugin_links(plugin_dir, registry) or { panic(err) }
	assert listed.links.len == 1
	assert listed.links[0].name == 'review-tools'
	assert listed.links[0].path == link.path
	assert listed.links[0].version == '1.2.3'
	assert listed.links[0].description == 'Review helpers.'
	assert listed.links[0].display_name == 'Review Tools'
	assert listed.links[0].skill_count == 1
	assert listed.links[0].mcp_server_count == 0

	catalog := discover_agent_plugins(plugin_dir) or { panic(err) }
	assert catalog.plugins.len == 1
	assert catalog.plugins[0].name == 'review-tools'
	assert catalog.plugins[0].origin == 'link'
	assert catalog.plugins[0].skills.len == 1
	root, skill := find_agent_skill(plugin_dir, 'review-tools', 'review') or { panic(err) }
	assert load_skill_instructions(root, skill) or { panic(err) }.contains('Linked body.')

	remove_plugin_link(plugin_dir, registry, 'review-tools') or { panic(err) }
	empty := list_plugin_links(plugin_dir, registry) or { panic(err) }
	assert empty.links.len == 0
	after := discover_agent_plugins(plugin_dir) or { panic(err) }
	assert after.plugins.len == 0
	assert load_persisted_plugin_links(registry).links.len == 0
}

fn test_plugin_links_refuse_inside_directory_and_non_link_removal() {
	plugin_dir := os.join_path(os.temp_dir(), 'veasel-plugin-links-refuse-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(plugin_dir, 'nested-pkg', 'skills', 'review')) or { panic(err) }
	defer {
		os.rmdir_all(plugin_dir) or {}
	}
	os.write_file(os.join_path(plugin_dir, 'nested-pkg', 'plugin.json'), plugin_link_test_manifest) or {
		panic(err)
	}
	_ := add_plugin_link(plugin_dir, '', os.join_path(plugin_dir, 'nested-pkg'), false) or {
		assert err.msg().contains('outside the plugin directory')
		remove_plugin_link(plugin_dir, '', 'nested-pkg') or {
			assert err.msg().contains('non-link')
			return
		}
		assert false, 'should refuse removing a real package directory'
		return
	}
	assert false, 'should refuse linking a package already inside the plugin directory'
}

fn test_plugin_links_replace_and_restore_from_durable_registry() {
	plugin_dir := os.join_path(os.temp_dir(), 'veasel-plugin-links-replace-${uuid.new_v4().str()}')
	first := os.join_path(os.temp_dir(), 'veasel-plugin-links-first-${uuid.new_v4().str()}')
	second := os.join_path(os.temp_dir(), 'veasel-plugin-links-second-${uuid.new_v4().str()}')
	registry := os.join_path(os.temp_dir(), 'veasel-plugin-links-reg-${uuid.new_v4().str()}.json')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(os.join_path(first, 'skills', 'review')) or { panic(err) }
	os.mkdir_all(os.join_path(second, 'skills', 'review')) or { panic(err) }
	defer {
		os.rmdir_all(plugin_dir) or {}
		os.rmdir_all(first) or {}
		os.rmdir_all(second) or {}
		os.rm(registry) or {}
	}
	os.write_file(os.join_path(first, 'plugin.json'), plugin_link_test_manifest) or { panic(err) }
	os.write_file(os.join_path(first, 'skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: First package.\n---\n\nFirst body.') or {
		panic(err)
	}
	os.write_file(os.join_path(second, 'plugin.json'), plugin_link_test_manifest) or { panic(err) }
	os.write_file(os.join_path(second, 'skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: Second package.\n---\n\nSecond body.') or {
		panic(err)
	}

	_ := add_plugin_link(plugin_dir, registry, first, false) or { panic(err) }
	_ := add_plugin_link(plugin_dir, registry, second, false) or {
		assert err.msg().contains('already points elsewhere')
		replaced := add_plugin_link(plugin_dir, registry, second, true) or { panic(err) }
		assert replaced.path == os.real_path(second)
		assert load_persisted_plugin_links(registry).links['review-tools'] == os.real_path(second)

		// Windows directory junctions reject os.rm; use the shared unlink helper.
		remove_plugin_symlink(os.join_path(plugin_dir, 'review-tools')) or { panic(err) }
		assert !os.exists(os.join_path(plugin_dir, 'review-tools'))
		restored := list_plugin_links(plugin_dir, registry) or { panic(err) }
		assert restored.links.len == 1
		assert restored.links[0].path == os.real_path(second)
		assert os.is_link(os.join_path(plugin_dir, 'review-tools'))
		assert restored.diagnostics.any(it.message.contains('Restored plugin link'))
		root, skill := find_agent_skill(plugin_dir, 'review-tools', 'review') or { panic(err) }
		assert load_skill_instructions(root, skill) or { panic(err) }.contains('Second body.')
		return
	}
	assert false, 'should refuse replacing without replace=true'
}

fn test_plugin_link_scope_persistence_pruning_and_healing() {
	plugin_dir := os.join_path(os.temp_dir(), 'veasel-plugin-scope-dir-${uuid.new_v4().str()}')
	package := os.join_path(os.temp_dir(), 'veasel-plugin-scope-pkg-${uuid.new_v4().str()}')
	registry := os.join_path(os.temp_dir(), 'veasel-plugin-scope-reg-${uuid.new_v4().str()}.json')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(os.join_path(package, 'skills', 'review')) or { panic(err) }
	os.mkdir_all(os.join_path(package, 'agents')) or { panic(err) }
	defer {
		os.rmdir_all(plugin_dir) or {}
		os.rmdir_all(package) or {}
		os.rm(registry) or {}
	}
	os.write_file(os.join_path(package, 'plugin.json'), '{"' + plugin_schema_key + '":"' +
		plugin_manifest_schema + '","name":"nanlabs-core","version":"1.0.0"}') or { panic(err) }
	os.write_file(os.join_path(package, 'skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: Review.\n---\nBody') or {
		panic(err)
	}
	os.write_file(os.join_path(package, 'agents', 'lead.md'), '---\nname: lead\ndescription: Lead agent.\n---\nBody') or {
		panic(err)
	}

	// Legacy plugin-links.json without scopes loads cleanly and defaults to global.
	escaped_pkg := os.real_path(package).replace('\\', '\\\\')
	os.write_file(registry, '{"links":{"nanlabs-core":"${escaped_pkg}"},"scopes":{"orphan-plugin":{"scope":"group","group_ids":["client-engineering"]}}}') or {
		panic(err)
	}
	loaded := load_persisted_plugin_links(registry)
	assert 'nanlabs-core' in loaded.links
	assert 'orphan-plugin' !in loaded.scopes
	assert plugin_scope_for_registry(loaded, 'nanlabs-core').scope == 'global'

	// Linking with group scope writes scopes and preserves it across symlink healing.
	linked := add_plugin_link_with_scope(plugin_dir, registry, package, true, PluginLinkScope{
		scope:     'group'
		group_ids: ['Client-Engineering', 'client-engineering']
	}, unsafe { nil }) or { panic(err) }
	assert linked.scope.scope == 'group'
	assert linked.scope.group_ids == ['client-engineering']
	assert linked.agent_count == 1

	remove_plugin_symlink(os.join_path(plugin_dir, 'nanlabs-core')) or { panic(err) }
	healed := list_plugin_links(plugin_dir, registry) or { panic(err) }
	assert healed.links.len == 1
	assert healed.links[0].scope.scope == 'group'
	assert healed.links[0].scope.group_ids == ['client-engineering']
	assert healed.links[0].agent_count == 1

	// Re-linking same canonical path with updated project scope updates scope idempotently.
	inferred_proj := decode_plugin_link_scope_input('{"project_ids":["my-proj"]}') or {
		panic(err)
	}
	updated := add_plugin_link_with_scope(plugin_dir, registry, package, false, inferred_proj,
		unsafe { nil }) or { panic(err) }
	assert updated.scope.scope == 'project'
	assert updated.scope.project_ids == ['my-proj']

	// update_plugin_link_scope updates existing link without path re-submission.
	patched := update_plugin_link_scope(plugin_dir, registry, 'nanlabs-core', PluginLinkScope{
		scope:     'group'
		group_ids: ['eng-team']
	}, unsafe { nil }) or { panic(err) }
	assert patched.scope.scope == 'group'
	assert patched.scope.group_ids == ['eng-team']

	// Saving prunes orphan scopes and forget_plugin_link removes both links and scopes.
	save_persisted_plugin_links(registry, PersistedPluginLinks{
		links:  {
			'nanlabs-core': os.real_path(package)
		}
		scopes: {
			'nanlabs-core': patched.scope
			'stale':        PluginLinkScope{
				scope: 'global'
			}
		}
	}) or { panic(err) }
	assert !os.read_file(registry)!.contains('stale')

	forget_plugin_link(registry, 'nanlabs-core') or { panic(err) }
	after_forget := load_persisted_plugin_links(registry)
	assert after_forget.links.len == 0
	assert after_forget.scopes.len == 0
}

fn test_plugin_link_scope_normalization_social_guard_and_symlink_resolution() {
	// Scope normalization & validation failures.
	if _ := normalize_plugin_link_scope(PluginLinkScope{
		scope: 'unknown'
	}) {
		assert false, 'unknown scope must be rejected'
	}
	if _ := normalize_plugin_link_scope(PluginLinkScope{
		scope: 'group'
	}) {
		assert false, 'group scope without group_ids must be rejected'
	}
	if _ := normalize_plugin_link_scope(PluginLinkScope{
		scope: 'project'
	}) {
		assert false, 'project scope without project_ids must be rejected'
	}
	if _ := normalize_plugin_link_scope(PluginLinkScope{
		scope:     'global'
		group_ids: ['client-engineering']
	}) {
		assert false, 'global scope with group_ids must be rejected'
	}
	if _ := normalize_plugin_link_scope(PluginLinkScope{
		scope:                  'global'
		require_social_enabled: true
	}) {
		assert false, 'global scope with require_social_enabled must be rejected'
	}
	if _ := normalize_plugin_link_scope(PluginLinkScope{
		scope:     'group'
		group_ids: ['Invalid Slug!']
	}) {
		assert false, 'invalid group slug must be rejected'
	}
	social_norm := normalize_plugin_link_scope(PluginLinkScope{
		scope: 'social'
	}) or { panic(err) }
	assert social_norm.require_social_enabled

	// Social-studio validation against nil store and real Store.
	if _ := validate_plugin_link_scope(social_studio_plugin_name, PluginLinkScope{}, unsafe { nil }) {
		assert false, 'social-studio must reject global scope'
	}
	if _ := validate_plugin_link_scope(social_studio_plugin_name, PluginLinkScope{
		scope:       'project'
		project_ids: ['nanlabs-portal']
	}, unsafe { nil }) {
		assert false, 'social-studio must reject private project patterns and missing require_social_enabled'
	}

	root := os.join_path(os.temp_dir(), 'veasel-scope-store-${uuid.new_v4().str()}')
	public_dir := os.join_path(root, 'oss-real')
	symlink_root := os.join_path(root, 'oss-link')
	private_dir := os.join_path(root, 'nanlabs-repo')
	nested_dir := os.join_path(public_dir, 'packages', 'web')
	os.mkdir_all(nested_dir) or { panic(err) }
	os.mkdir_all(private_dir) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	os.symlink(public_dir, symlink_root) or { panic(err) }

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	store.upsert_universal_project(UniversalProject{
		id:                'oss-public'
		name:              'OSS Public'
		target:            symlink_root
		public_visibility: 'public'
		social_enabled:    true
		group_id:          'oss'
	}) or { panic(err) }
	store.upsert_universal_project(UniversalProject{
		id:                'personal-private'
		name:              'Personal Private'
		target:            private_dir
		public_visibility: 'private'
		social_enabled:    false
		group_id:          'client-engineering'
	}) or { panic(err) }

	// Reject attaching social-studio to private project or group containing a private project.
	if _ := validate_plugin_link_scope(social_studio_plugin_name, PluginLinkScope{
		scope:                  'project'
		project_ids:            ['personal-private']
		require_social_enabled: true
	}, store) {
		assert false, 'social-studio must reject private/non-social SQLite project'
	}
	if _ := validate_plugin_link_scope(social_studio_plugin_name, PluginLinkScope{
		scope:                  'group'
		group_ids:              ['client-engineering']
		require_social_enabled: true
	}, store) {
		assert false, 'social-studio must reject group containing private/non-social project'
	}
	allowed := validate_plugin_link_scope(social_studio_plugin_name, PluginLinkScope{
		scope: 'social'
	}, store) or { panic(err) }
	assert allowed.scope == 'social'
	assert allowed.require_social_enabled

	// Directory resolution handles symlinks and empty/unassigned directories.
	assert !resolve_directory_scope(store, '').matched
	assert !resolve_directory_scope(store, '   ').matched
	resolved_public := resolve_directory_scope(store, nested_dir)
	assert resolved_public.matched
	assert resolved_public.project_id == 'oss-public'
	assert resolved_public.group_id == 'oss'
	assert resolved_public.public_social
	assert !resolved_public.private_pattern

	resolved_private := resolve_directory_scope(store, private_dir)
	assert resolved_private.matched
	assert resolved_private.project_id == 'personal-private'
	assert resolved_private.group_id == 'client-engineering'
	assert !resolved_private.public_social
	assert resolved_private.private_pattern

	// Matching semantics.
	assert plugin_scope_matches_directory(social_studio_plugin_name, allowed, resolved_public)
	assert !plugin_scope_matches_directory(social_studio_plugin_name, allowed, resolved_private)
	assert !plugin_scope_matches_directory(social_studio_plugin_name, PluginLinkScope{
		scope: 'global'
	}, resolved_private)
	assert !plugin_scope_matches_directory(social_studio_plugin_name, allowed, ResolvedDirectoryScope{})
	group_scope := PluginLinkScope{
		scope:     'group'
		group_ids: ['client-engineering']
	}
	assert plugin_scope_matches_directory('nanlabs-core', group_scope, resolved_private)
	assert !plugin_scope_matches_directory('nanlabs-core', group_scope, resolved_public)
	assert !plugin_scope_matches_directory('nanlabs-core', group_scope, ResolvedDirectoryScope{})

	// Non-existent traversal path under oss-public must not match oss-public.
	traversal_dir := os.join_path(public_dir, 'nonexistent-subdir', '..', '..', 'personal-notes')
	resolved_traversal := resolve_directory_scope(store, traversal_dir)
	assert !resolved_traversal.matched
	assert !resolved_traversal.public_social

	// Non-existent subdir directly under symlinked root resolves to oss-public.
	future_sub := os.join_path(symlink_root, 'future-subdir')
	resolved_future := resolve_directory_scope(store, future_sub)
	assert resolved_future.matched
	assert resolved_future.project_id == 'oss-public'

	// Symlinked package path with trailing slash must still be rejected.
	pkg_real := os.join_path(root, 'pkg-real')
	pkg_sym := os.join_path(root, 'pkg-sym')
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(pkg_real) or { panic(err) }
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.write_file(os.join_path(pkg_real, 'plugin.json'), '{"' + plugin_schema_key + '":"' +
		plugin_manifest_schema + '","name":"pkg-real"}') or { panic(err) }
	os.symlink(pkg_real, pkg_sym) or { panic(err) }
	if _ := add_plugin_link_with_scope(plugin_dir, '', pkg_sym + '/', false, PluginLinkScope{},
		unsafe { nil }) {
		assert false, 'symlink package path with trailing slash must be rejected'
	}
}
