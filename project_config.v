module main

import crypto.sha256
import db.sqlite
import json2
import os
import time

const project_config_rel_path = '.veasel/project.json'
const max_project_config_bytes = 64 * 1024
const max_project_copy_file_bytes = 4 * 1024 * 1024
const max_project_copy_files = 128
const max_project_hooks_per_phase = 16
const max_project_hook_command_bytes = 2048

pub struct ProjectDevServerConfig {
pub:
	command           string @[omitempty]
	preview_url       string @[json: 'preview_url'; omitempty]
	auto_open_preview bool   @[json: 'auto_open_preview']
	stop_on_settle    bool   @[json: 'stop_on_settle']
}

pub struct ProjectConfig {
pub:
	version                int = 1
	copy_files             []string               @[json: 'copy_files']
	run_on_worktree_create []string               @[json: 'run_on_worktree_create']
	run_on_settle          []string               @[json: 'run_on_settle']
	stop_on_settle         bool                   @[json: 'stop_on_settle']
	verify                 []string               @[omitempty]
	dev_preview_url        string                 @[json: 'dev_preview_url'; omitempty]
	dev_server             ProjectDevServerConfig @[json: 'dev_server']
	multi_repo_roots       []string               @[json: 'multi_repo_roots']
	submodules             string = 'none' // none | top-level | recursive
	sparse_checkout_file   string   @[json: 'sparse_checkout_file'; omitempty]
	ignore_repos           []string @[json: 'ignore_repos']
}

pub struct LoadedProjectConfig {
pub:
	exists      bool
	repo_root   string @[json: 'repo_root']
	config_path string @[json: 'config_path']
	sha256      string @[json: 'sha256']
	has_hooks   bool   @[json: 'has_hooks']
	config      ProjectConfig
}

pub struct ProjectConfigTrustRecord {
pub:
	repo_root     string @[json: 'repo_root']
	config_sha256 string @[json: 'config_sha256']
	trusted_by    string @[json: 'trusted_by']
	trusted_at    string @[json: 'trusted_at']
}

pub struct ProjectConfigResponse {
pub:
	ok          bool
	exists      bool
	path        string
	config_path string @[json: 'config_path'; omitempty]
	sha256      string @[omitempty]
	trusted     bool
	has_hooks   bool @[json: 'has_hooks']
	config      ProjectConfig
}

pub struct ProjectConfigTrustInput {
pub:
	path       string
	sha256     string @[omitempty]
	trusted_by string @[json: 'trusted_by'; omitempty]
	revoke     bool   @[omitempty]
}

pub struct ProjectConfigTrustResponse {
pub:
	ok            bool
	path          string
	config_sha256 string @[json: 'config_sha256']
	trusted       bool
	trusted_by    string @[json: 'trusted_by'; omitempty]
	trusted_at    string @[json: 'trusted_at'; omitempty]
}

pub struct ProjectHookRunRecord {
pub:
	command   string
	exit_code int    @[json: 'exit_code']
	stdout    string @[omitempty]
	stderr    string @[omitempty]
}

pub struct ProjectHookExecutionResult {
pub:
	phase             string
	config_sha256     string @[json: 'config_sha256']
	trusted           bool
	blocked_untrusted bool                   @[json: 'blocked_untrusted']
	hooks_executed    []ProjectHookRunRecord @[json: 'hooks_executed']
}

pub struct ProjectWorktreeApplyResult {
pub:
	config_loaded     bool                   @[json: 'config_loaded']
	config_sha256     string                 @[json: 'config_sha256']
	copied_files      []string               @[json: 'copied_files']
	skipped_files     []string               @[json: 'skipped_files']
	hooks_trusted     bool                   @[json: 'hooks_trusted']
	blocked_untrusted bool                   @[json: 'blocked_untrusted']
	hooks_executed    []ProjectHookRunRecord @[json: 'hooks_executed']
}

fn migrate_project_config_trusts(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS project_config_trusts (
		repo_root TEXT PRIMARY KEY NOT NULL,
		config_sha256 TEXT NOT NULL,
		trusted_by TEXT NOT NULL DEFAULT 'user',
		trusted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (65)')!
	db.commit()!
}

fn is_valid_sha256_hex(raw string) bool {
	if raw.len != 64 {
		return false
	}
	for ch in raw {
		is_digit := ch >= `0` && ch <= `9`
		is_hex := ch >= `a` && ch <= `f`
		if !is_digit && !is_hex {
			return false
		}
	}
	return true
}

fn validate_project_config_relative_path(raw string, allow_glob bool) !string {
	if raw.contains('\0') || raw.contains('\n') || raw.contains('\r') {
		return error('project config path contains control characters')
	}
	cleaned := raw.trim_space().replace('\\', '/')
	if cleaned.len == 0 || cleaned.starts_with('/') || cleaned.contains(':') {
		return error('project config path must be relative: ${raw}')
	}
	parts := cleaned.split('/')
	mut normalized := []string{cap: parts.len}
	for part in parts {
		if part.len == 0 || part == '.' {
			continue
		}
		if part == '..' {
			return error('project config path cannot traverse parent directories: ${raw}')
		}
		normalized << part
	}
	if normalized.len == 0 {
		return error('project config path cannot be empty: ${raw}')
	}
	if normalized[0] == '.git' {
		return error('project config path cannot target .git metadata: ${raw}')
	}
	for i, seg in normalized {
		has_wild := seg.contains('*') || seg.contains('?') || seg.contains('[') || seg.contains(']')
		if has_wild {
			if !allow_glob {
				return error('project config path does not allow wildcards: ${raw}')
			}
			if i != normalized.len - 1 {
				return error('project config copy_files wildcard is only allowed in the final path segment: ${raw}')
			}
			if seg.contains('**') || seg.contains('?') || seg.contains('[') || seg.contains(']') {
				return error('project config copy_files supports only simple * wildcards: ${raw}')
			}
		}
	}
	return normalized.join('/')
}

fn validate_project_preview_url(raw string) !string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	if trimmed.contains('\0') || trimmed.contains('\n') || trimmed.contains('\r')
		|| trimmed.contains(' ') {
		return error('dev_preview_url must not contain whitespace or control characters')
	}
	if !trimmed.starts_with('http://') && !trimmed.starts_with('https://') {
		return error('dev_preview_url must use http:// or https:// scheme')
	}
	return trimmed
}

fn parse_project_hook_list(m map[string]json2.Any, keys []string) ![]string {
	mut out := []string{}
	for key in keys {
		if raw_any := m[key] {
			if raw_any is string {
				cmd := (raw_any as string).trim_space()
				if cmd.len > 0 {
					if cmd.contains('\0') {
						return error('hook command contains NUL byte')
					}
					if cmd.len > max_project_hook_command_bytes {
						return error('hook command exceeds ${max_project_hook_command_bytes} byte limit')
					}
					out << cmd
				}
			} else if raw_any is []json2.Any {
				for item in raw_any as []json2.Any {
					if item !is string {
						return error('hook entry in ${key} must be a string')
					}
					cmd := (item as string).trim_space()
					if cmd.len == 0 {
						continue
					}
					if cmd.contains('\0') {
						return error('hook command contains NUL byte')
					}
					if cmd.len > max_project_hook_command_bytes {
						return error('hook command exceeds ${max_project_hook_command_bytes} byte limit')
					}
					out << cmd
				}
			} else {
				return error('${key} must be a string or array of strings')
			}
		}
	}
	if out.len > max_project_hooks_per_phase {
		return error('too many hooks configured (max ${max_project_hooks_per_phase})')
	}
	return out
}

fn parse_project_config_json(raw string) !ProjectConfig {
	if raw.len > max_project_config_bytes {
		return error('.veasel/project.json exceeds ${max_project_config_bytes} byte limit')
	}
	doc := json2.decode[map[string]json2.Any](raw) or {
		return error('invalid .veasel/project.json: ${err}')
	}
	version := if v_any := doc['version'] {
		v := v_any.int()
		if v != 1 {
			return error('unsupported .veasel/project.json version: ${v}')
		}
		v
	} else {
		1
	}

	mut copy_files := []string{}
	if cf_any := doc['copy_files'] {
		if cf_any !is []json2.Any {
			return error('copy_files must be an array of relative path strings')
		}
		for item in cf_any as []json2.Any {
			if item !is string {
				return error('copy_files entries must be strings')
			}
			validated := validate_project_config_relative_path(item as string, true)!
			if validated !in copy_files {
				copy_files << validated
			}
		}
		if copy_files.len > max_project_copy_files {
			return error('copy_files exceeds limit of ${max_project_copy_files} entries')
		}
	}

	run_on_create := parse_project_hook_list(doc, ['run_on_worktree_create', 'on_worktree_create'])!
	run_on_settle := parse_project_hook_list(doc, ['run_on_settle', 'on_worktree_settle'])!
	verify_hooks := parse_project_hook_list(doc, ['verify'])!

	mut dev_server := ProjectDevServerConfig{}
	if ds_any := doc['dev_server'] {
		if ds_any !is map[string]json2.Any {
			return error('dev_server must be an object')
		}
		ds := ds_any as map[string]json2.Any
		ds_cmd := json_any_string(ds, 'command')
		if ds_cmd.contains('\0') || ds_cmd.len > max_project_hook_command_bytes {
			return error('dev_server.command is invalid or too long')
		}
		ds_url := validate_project_preview_url(json_any_string(ds, 'preview_url'))!
		dev_server = ProjectDevServerConfig{
			command:           ds_cmd
			preview_url:       ds_url
			auto_open_preview: json_any_bool(ds, 'auto_open_preview', false)
			stop_on_settle:    json_any_bool(ds, 'stop_on_settle', true)
		}
	}

	mut dev_preview_url := validate_project_preview_url(json_any_string(doc, 'dev_preview_url'))!
	if dev_preview_url.len == 0 && dev_server.preview_url.len > 0 {
		dev_preview_url = dev_server.preview_url
	}
	top_stop_on_settle := json_any_bool(doc, 'stop_on_settle', dev_server.stop_on_settle)

	mut multi_repo_roots := []string{}
	if mr_any := doc['multi_repo_roots'] {
		if mr_any !is []json2.Any {
			return error('multi_repo_roots must be an array')
		}
		for item in mr_any as []json2.Any {
			mut root_val := ''
			if item is string {
				root_val = (item as string).trim_space()
			} else if item is map[string]json2.Any {
				root_val = json_any_string(item as map[string]json2.Any, 'path')
			} else {
				return error('multi_repo_roots entries must be strings or objects with a path field')
			}
			if root_val.len == 0 {
				continue
			}
			if root_val.contains('\0') || root_val.contains('\n') || root_val.contains('\r') {
				return error('multi_repo_roots entry contains control characters')
			}
			if root_val !in multi_repo_roots {
				multi_repo_roots << root_val
			}
		}
	}

	submodules := if sub_raw := doc['submodules'] {
		s := sub_raw.str().trim_space().to_lower()
		if s !in ['none', 'top-level', 'recursive'] {
			return error('submodules must be one of: none, top-level, recursive')
		}
		s
	} else {
		'none'
	}

	sparse_file_raw := json_any_string(doc, 'sparse_checkout_file')
	sparse_file := if sparse_file_raw.len > 0 {
		validate_project_config_relative_path(sparse_file_raw, false)!
	} else {
		''
	}

	mut ignore_repos := []string{}
	if ir_any := doc['ignore_repos'] {
		if ir_any !is []json2.Any {
			return error('ignore_repos must be an array of strings')
		}
		ignore_repos = json_any_string_list(ir_any)
	}

	return ProjectConfig{
		version:                version
		copy_files:             copy_files
		run_on_worktree_create: run_on_create
		run_on_settle:          run_on_settle
		stop_on_settle:         top_stop_on_settle
		verify:                 verify_hooks
		dev_preview_url:        dev_preview_url
		dev_server:             dev_server
		multi_repo_roots:       multi_repo_roots
		submodules:             submodules
		sparse_checkout_file:   sparse_file
		ignore_repos:           ignore_repos
	}
}

fn resolve_project_config_file_path(real_root string) !(string, bool) {
	veasel_dir := os.join_path(real_root, '.veasel')
	if os.is_link(veasel_dir) {
		return error('.veasel directory must not be a symlink')
	}
	primary := os.join_path(veasel_dir, 'project.json')
	if os.is_link(primary) {
		return error('.veasel/project.json must not be a symlink')
	}
	if os.is_file(primary) {
		return primary, true
	}
	for alt_name in ['veasel.json', '.veasel.json'] {
		alt := os.join_path(real_root, alt_name)
		if os.is_link(alt) {
			return error('${alt_name} must not be a symlink')
		}
		if os.is_file(alt) {
			return alt, true
		}
	}
	return primary, false
}

fn load_project_config(repo_root string) !LoadedProjectConfig {
	trimmed := repo_root.trim_space()
	if trimmed.len == 0 {
		return error('repository path is required')
	}
	if !os.is_dir(trimmed) {
		return error('repository path does not exist or is not a directory')
	}
	real_root := os.real_path(trimmed)
	cfg_path, found := resolve_project_config_file_path(real_root)!
	if !found {
		return LoadedProjectConfig{
			exists:      false
			repo_root:   real_root
			config_path: cfg_path
		}
	}
	if os.file_size(cfg_path) > u64(max_project_config_bytes) {
		return error('.veasel/project.json exceeds ${max_project_config_bytes} byte limit')
	}
	raw := os.read_file(cfg_path) or { return error('unable to read .veasel/project.json: ${err}') }
	digest := sha256.hexhash(raw)
	cfg := parse_project_config_json(raw)!
	has_hooks := cfg.run_on_worktree_create.len > 0 || cfg.run_on_settle.len > 0
		|| cfg.verify.len > 0 || cfg.dev_server.command.len > 0
	return LoadedProjectConfig{
		exists:      true
		repo_root:   real_root
		config_path: cfg_path
		sha256:      digest
		has_hooks:   has_hooks
		config:      cfg
	}
}

fn (mut store Store) trust_project_config(repo_root string, config_sha256 string, trusted_by string) !ProjectConfigTrustRecord {
	real_root := os.real_path(repo_root.trim_space())
	if !os.is_dir(real_root) {
		return error('repository path does not exist')
	}
	norm_hash := config_sha256.trim_space().to_lower()
	if !is_valid_sha256_hex(norm_hash) {
		return error('config_sha256 must be a valid 64-character lowercase SHA-256 hex digest')
	}
	actor := if trusted_by.trim_space().len > 0 { trusted_by.trim_space() } else { 'user' }
	now := time.utc().format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO project_config_trusts (repo_root, config_sha256, trusted_by, trusted_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(repo_root) DO UPDATE SET config_sha256 = excluded.config_sha256, trusted_by = excluded.trusted_by, trusted_at = excluded.trusted_at',
		[real_root, norm_hash, actor, now])!
	return ProjectConfigTrustRecord{
		repo_root:     real_root
		config_sha256: norm_hash
		trusted_by:    actor
		trusted_at:    now
	}
}

fn (mut store Store) is_project_config_trusted(repo_root string, config_sha256 string) !bool {
	real_root := os.real_path(repo_root.trim_space())
	norm_hash := config_sha256.trim_space().to_lower()
	if !is_valid_sha256_hex(norm_hash) {
		return false
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT config_sha256 FROM project_config_trusts WHERE repo_root = ?',
		real_root)!
	if rows.len != 1 {
		return false
	}
	return rows[0].val(0) == norm_hash
}

fn (mut store Store) revoke_project_config_trust(repo_root string) ! {
	real_root := os.real_path(repo_root.trim_space())
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param('DELETE FROM project_config_trusts WHERE repo_root = ?', real_root)!
}

fn ensure_symlink_free_within_root(root_real string, rel_path string) !string {
	parts := rel_path.split('/')
	mut cur := root_real
	for part in parts {
		cur = os.join_path(cur, part)
		if os.is_link(cur) {
			return error('symlink escape rejected in copy_files: ${rel_path}')
		}
	}
	resolved := os.real_path(cur)
	prefix := if root_real.ends_with(os.path_separator) {
		root_real
	} else {
		root_real + os.path_separator
	}
	if resolved != root_real && !resolved.starts_with(prefix) {
		return error('path escapes repository root: ${rel_path}')
	}
	return cur
}

fn project_copy_glob_matches(name string, pattern string) bool {
	if pattern == name {
		return true
	}
	if !pattern.contains('*') {
		return false
	}
	idx := pattern.index('*') or { return false }
	prefix := pattern[..idx]
	suffix := pattern[idx + 1..]
	if suffix.contains('*') {
		return false
	}
	return name.len >= prefix.len + suffix.len && name.starts_with(prefix) && name.ends_with(suffix)
}

fn copy_project_config_files_loaded(loaded LoadedProjectConfig, target_worktree string) !([]string, []string) {
	if !loaded.exists || loaded.config.copy_files.len == 0 {
		return []string{}, []string{}
	}
	real_src := os.real_path(loaded.repo_root)
	real_dst := os.real_path(target_worktree)
	if !os.is_dir(real_dst) {
		return error('target worktree directory does not exist')
	}

	mut copied := []string{}
	mut skipped := []string{}

	for raw_pat in loaded.config.copy_files {
		rel_pat := validate_project_config_relative_path(raw_pat, true)!
		slash_idx := rel_pat.last_index('/') or { -1 }
		dir_rel := if slash_idx >= 0 { rel_pat[..slash_idx] } else { '' }
		name_pat := if slash_idx >= 0 { rel_pat[slash_idx + 1..] } else { rel_pat }

		mut candidates := []string{}
		if name_pat.contains('*') {
			search_dir := if dir_rel.len > 0 {
				ensure_symlink_free_within_root(real_src, dir_rel) or {
					skipped << rel_pat
					continue
				}
			} else {
				real_src
			}
			if !os.is_dir(search_dir) {
				continue
			}
			entries := os.ls(search_dir) or { []string{} }
			mut sorted := entries.clone()
			sorted.sort()
			for entry in sorted {
				if entry == '.git' {
					continue
				}
				if project_copy_glob_matches(entry, name_pat) {
					candidates << if dir_rel.len > 0 { '${dir_rel}/${entry}' } else { entry }
				}
			}
		} else {
			candidates << rel_pat
		}

		for rel_file in candidates {
			if copied.len >= max_project_copy_files {
				skipped << rel_file
				continue
			}
			if rel_file in copied {
				continue
			}
			src_file := ensure_symlink_free_within_root(real_src, rel_file) or {
				skipped << rel_file
				continue
			}
			if !os.is_file(src_file) || os.is_link(src_file) {
				continue
			}
			if os.file_size(src_file) > u64(max_project_copy_file_bytes) {
				skipped << rel_file
				continue
			}
			dst_file := os.join_path(real_dst, rel_file)
			if os.exists(dst_file) || os.is_link(dst_file) {
				skipped << rel_file
				continue
			}
			dst_parent := os.dir(dst_file)
			if dst_parent != real_dst {
				os.mkdir_all(dst_parent) or {
					skipped << rel_file
					continue
				}
			}
			_ = ensure_symlink_free_within_root(real_dst, rel_file) or {
				skipped << rel_file
				continue
			}
			bytes := os.read_bytes(src_file) or {
				skipped << rel_file
				continue
			}
			os.write_file_array(dst_file, bytes) or {
				skipped << rel_file
				continue
			}
			$if !windows {
				base_name := os.file_name(dst_file)
				if base_name.starts_with('.env') {
					os.chmod(dst_file, 0o600) or {}
				}
			}
			copied << rel_file
		}
	}
	return copied, skipped
}

fn apply_project_config_copy_files(source_root string, target_worktree string) !([]string, []string) {
	loaded := load_project_config(source_root)!
	return copy_project_config_files_loaded(loaded, target_worktree)
}

fn run_trusted_project_hook_command(cmd string, repo_root string, worktree_path string, phase string) !ProjectHookRunRecord {
	mut env_map := os.environ()
	env_map['VEASEL_PROJECT_ROOT'] = repo_root
	env_map['VEASEL_WORKTREE_PATH'] = worktree_path
	env_map['VEASEL_HOOK_PHASE'] = phase

	$if windows {
		mut p := os.new_process('cmd.exe')
		p.set_args(['/C', cmd])
		p.set_work_folder(worktree_path)
		p.set_environment(env_map)
		p.set_redirect_stdio()
		p.run()
		p.wait()
		code := p.code
		out := p.stdout_slurp()
		err_out := p.stderr_slurp()
		p.close()
		return ProjectHookRunRecord{
			command:   cmd
			exit_code: code
			stdout:    out
			stderr:    err_out
		}
	} $else {
		mut p := os.new_process('/bin/sh')
		p.set_args(['-c', cmd])
		p.set_work_folder(worktree_path)
		p.set_environment(env_map)
		p.set_redirect_stdio()
		p.run()
		p.wait()
		code := p.code
		out := p.stdout_slurp()
		err_out := p.stderr_slurp()
		p.close()
		return ProjectHookRunRecord{
			command:   cmd
			exit_code: code
			stdout:    out
			stderr:    err_out
		}
	}
}

fn execute_project_config_hooks(mut store Store, repo_root string, worktree_path string, phase string) !ProjectHookExecutionResult {
	if phase !in ['worktree_create', 'settle'] {
		return error('unsupported project hook phase: ${phase}')
	}
	loaded := load_project_config(repo_root)!
	if !loaded.exists {
		return ProjectHookExecutionResult{
			phase: phase
		}
	}
	hooks := if phase == 'worktree_create' {
		loaded.config.run_on_worktree_create
	} else {
		loaded.config.run_on_settle
	}
	trusted := store.is_project_config_trusted(loaded.repo_root, loaded.sha256)!
	if hooks.len == 0 {
		return ProjectHookExecutionResult{
			phase:         phase
			config_sha256: loaded.sha256
			trusted:       trusted
		}
	}
	// Fail-closed trust gate: refuse to run shell hooks unless this exact repo + sha256 is trusted.
	if !trusted {
		return error('untrusted .veasel/project.json hooks for ${loaded.repo_root} (sha256: ${loaded.sha256}): explicit user trust required')
	}
	real_wt := os.real_path(worktree_path)
	if !os.is_dir(real_wt) {
		return error('worktree directory does not exist: ${worktree_path}')
	}
	mut executed := []ProjectHookRunRecord{cap: hooks.len}
	for cmd in hooks {
		rec := run_trusted_project_hook_command(cmd, loaded.repo_root, real_wt, phase)!
		executed << rec
		if rec.exit_code != 0 {
			return error('project hook failed (${phase}, exit ${rec.exit_code}): ${cmd}')
		}
	}
	return ProjectHookExecutionResult{
		phase:          phase
		config_sha256:  loaded.sha256
		trusted:        true
		hooks_executed: executed
	}
}

fn apply_project_config_on_worktree_create(mut store Store, source_root string, target_worktree string) !ProjectWorktreeApplyResult {
	loaded := load_project_config(source_root)!
	if !loaded.exists {
		return ProjectWorktreeApplyResult{
			config_loaded: false
		}
	}
	copied, skipped := copy_project_config_files_loaded(loaded, target_worktree)!
	trusted := store.is_project_config_trusted(loaded.repo_root, loaded.sha256)!
	if loaded.config.run_on_worktree_create.len == 0 {
		return ProjectWorktreeApplyResult{
			config_loaded: true
			config_sha256: loaded.sha256
			copied_files:  copied
			skipped_files: skipped
			hooks_trusted: trusted
		}
	}
	if !trusted {
		return ProjectWorktreeApplyResult{
			config_loaded:     true
			config_sha256:     loaded.sha256
			copied_files:      copied
			skipped_files:     skipped
			hooks_trusted:     false
			blocked_untrusted: true
		}
	}
	exec_res := execute_project_config_hooks(mut store, source_root, target_worktree, 'worktree_create')!
	return ProjectWorktreeApplyResult{
		config_loaded:  true
		config_sha256:  loaded.sha256
		copied_files:   copied
		skipped_files:  skipped
		hooks_trusted:  true
		hooks_executed: exec_res.hooks_executed
	}
}
