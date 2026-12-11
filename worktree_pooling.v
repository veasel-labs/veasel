module main

import crypto.sha256
import json2
import os

const default_worktree_base_port = 4200
const default_worktree_port_span = 800
const max_preserved_env_file_bytes = 1024 * 1024

struct WorktreePoolConfig {
	loaded            bool
	preserve_patterns []string
	reflink_paths     []string
	base_port         int = default_worktree_base_port
	port_span         int = default_worktree_port_span
}

struct WorktreeSeedReceipt {
	config_loaded   bool
	assigned_port   int
	preserved_files []string
	seeded_reflinks []string
	skipped_paths   []string
}

fn safe_worktree_relative_path(raw string) !string {
	cleaned := raw.trim_space().replace('\\', '/')
	if cleaned.len == 0 || cleaned.starts_with('/') || cleaned.contains(':') {
		return error('worktree config path must be relative: ${raw}')
	}
	parts := cleaned.split('/')
	mut normalized := []string{cap: parts.len}
	for part in parts {
		if part.len == 0 || part == '.' {
			continue
		}
		if part == '..' {
			return error('worktree config path cannot traverse parent directories: ${raw}')
		}
		normalized << part
	}
	if normalized.len == 0 {
		return error('worktree config path cannot be empty: ${raw}')
	}
	if normalized[0] == '.git' {
		return error('worktree config path cannot target .git metadata: ${raw}')
	}
	return normalized.join('/')
}

fn load_worktree_pool_config(repo_root string) !WorktreePoolConfig {
	cfg_path := os.join_path(repo_root, '.veasel.json')
	if !os.is_file(cfg_path) || os.is_link(cfg_path) {
		return WorktreePoolConfig{}
	}
	raw := os.read_file(cfg_path) or { return error('unable to read .veasel.json: ${err}') }
	doc := json2.decode[map[string]json2.Any](raw) or {
		return error('invalid .veasel.json: ${err}')
	}
	wt_any := doc['worktree'] or { return WorktreePoolConfig{} }
	wt := wt_any.as_map()

	mut preserve := []string{}
	if p_any := wt['preserve_patterns'] {
		for item in p_any.as_array() {
			s := item.str().trim_space()
			if s.len > 0 {
				preserve << s
			}
		}
	}
	mut reflinks := []string{}
	if r_any := wt['reflink_paths'] {
		for item in r_any.as_array() {
			s := item.str().trim_space()
			if s.len > 0 {
				reflinks << safe_worktree_relative_path(s)!
			}
		}
	}
	base_port := if bp := wt['base_port'] {
		v := bp.int()
		if v >= 1024 && v <= 60000 { v } else { default_worktree_base_port }
	} else {
		default_worktree_base_port
	}
	port_span := if ps := wt['port_span'] {
		v := ps.int()
		if v >= 16 && v <= 5000 { v } else { default_worktree_port_span }
	} else {
		default_worktree_port_span
	}

	return WorktreePoolConfig{
		loaded:            true
		preserve_patterns: preserve
		reflink_paths:     reflinks
		base_port:         base_port
		port_span:         port_span
	}
}

fn deterministic_worktree_port(identity string, base_port int, span int) int {
	effective_base := if base_port >= 1024 && base_port <= 60000 {
		base_port
	} else {
		default_worktree_base_port
	}
	effective_span := if span >= 16 && span <= 5000 { span } else { default_worktree_port_span }
	digest := sha256.sum(identity.bytes())
	mut hash_val := u32(0)
	for i in 0 .. 4 {
		hash_val = (hash_val << 8) | u32(digest[i])
	}
	return effective_base + int(hash_val % u32(effective_span))
}

fn worktree_pattern_matches(name string, pattern string) bool {
	p := pattern.trim_space()
	if p.len == 0 {
		return false
	}
	if p == name {
		return true
	}
	if p.ends_with('*') && !p[..p.len - 1].contains('*') {
		prefix := p[..p.len - 1]
		return name.starts_with(prefix)
	}
	if p.starts_with('*') && !p[1..].contains('*') {
		suffix := p[1..]
		return name.ends_with(suffix)
	}
	return false
}

fn seed_worktree_reflink(src string, dst string) bool {
	if os.exists(dst) || os.is_link(src) {
		return false
	}
	os.mkdir_all(os.dir(dst)) or { return false }
	$if linux {
		mut p := os.new_process('/usr/bin/env')
		p.set_args(['cp', '-a', '--reflink=auto', src, dst])
		p.set_redirect_stdio()
		p.wait()
		code := p.code
		p.close()
		return code == 0
	} $else $if macos {
		mut p := os.new_process('/bin/cp')
		p.set_args(['-cR', src, dst])
		p.set_redirect_stdio()
		p.wait()
		code := p.code
		p.close()
		if code == 0 {
			return true
		}
		// Fallback to regular recursive copy on filesystems without clonefile
		mut fb := os.new_process('/bin/cp')
		fb.set_args(['-R', src, dst])
		fb.set_redirect_stdio()
		fb.wait()
		fb_code := fb.code
		fb.close()
		return fb_code == 0
	} $else {
		os.cp_all(src, dst, false) or { return false }
		return true
	}
}

fn apply_worktree_pool_seeding(source_root string, target_worktree string, branch_or_id string) !WorktreeSeedReceipt {
	cfg := load_worktree_pool_config(source_root)!
	if !cfg.loaded {
		return WorktreeSeedReceipt{
			config_loaded: false
			assigned_port: deterministic_worktree_port(branch_or_id, default_worktree_base_port,
				default_worktree_port_span)
		}
	}
	assigned_port := deterministic_worktree_port(branch_or_id, cfg.base_port, cfg.port_span)
	real_src := os.real_path(source_root)
	real_dst := os.real_path(target_worktree)

	mut preserved := []string{}
	mut reflinks := []string{}
	mut skipped := []string{}

	// 1. Preserve matched top-level local env/config files (never symlinks, bounded size)
	if cfg.preserve_patterns.len > 0 {
		entries := os.ls(real_src) or { []string{} }
		mut sorted := entries.clone()
		sorted.sort()
		for entry in sorted {
			if entry == '.git' || entry == '.veasel.json' {
				continue
			}
			mut matched := false
			for pat in cfg.preserve_patterns {
				if worktree_pattern_matches(entry, pat) {
					matched = true
					break
				}
			}
			if !matched {
				continue
			}
			src_file := os.join_path(real_src, entry)
			dst_file := os.join_path(real_dst, entry)
			if !os.is_file(src_file) || os.is_link(src_file) || os.exists(dst_file) {
				continue
			}
			if os.file_size(src_file) > u64(max_preserved_env_file_bytes) {
				skipped << entry
				continue
			}
			bytes := os.read_bytes(src_file) or {
				skipped << entry
				continue
			}
			os.write_file_array(dst_file, bytes) or {
				skipped << entry
				continue
			}
			$if !windows {
				if entry.starts_with('.env') {
					os.chmod(dst_file, 0o600) or {}
				}
			}
			preserved << entry
		}
	}

	// 2. Seed CoW reflink dependency caches (node_modules, target, etc.)
	for rel in cfg.reflink_paths {
		src_path := os.join_path(real_src, rel)
		dst_path := os.join_path(real_dst, rel)
		if !os.exists(src_path) || os.is_link(src_path) || os.exists(dst_path) {
			skipped << rel
			continue
		}
		if seed_worktree_reflink(src_path, dst_path) {
			reflinks << rel
		} else {
			skipped << rel
		}
	}

	return WorktreeSeedReceipt{
		config_loaded:   true
		assigned_port:   assigned_port
		preserved_files: preserved
		seeded_reflinks: reflinks
		skipped_paths:   skipped
	}
}
