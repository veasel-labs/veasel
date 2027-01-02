module main

import os

// resolve_dist_assets loads frontend `dist/` assets from embedded `$embed_file`
// data when compiled with `-d vulpi_embedded`, or from disk (`VULPI_RESOURCES_DIR`,
// adjacent `resources/dist`, macOS `../Resources/dist`, Linux `../share/veasel-desktop/dist`,
// or `<cwd>/dist`) as fallback.
pub fn resolve_dist_assets() map[string][]u8 {
	embedded := embedded_dist_assets()
	if embedded.len > 0 {
		return embedded
	}
	for root in dist_dir_candidates() {
		if os.is_dir(root) && os.is_file(os.join_path(root, 'index.html')) {
			loaded := load_dist_dir(root) or { continue }
			if loaded.len > 0 {
				return loaded
			}
		}
	}
	return map[string][]u8{}
}

// dist_dir_candidates returns candidate `dist/` directories in search order.
pub fn dist_dir_candidates() []string {
	mut cands := []string{}
	env_dir := os.getenv('VULPI_RESOURCES_DIR').trim_space()
	if env_dir != '' {
		cands << env_dir
	}
	exe := os.executable()
	if exe != '' {
		exe_dir := os.dir(os.real_path(exe))
		cands << os.join_path(exe_dir, 'resources', 'dist')
		cands << os.join_path(exe_dir, '..', 'Resources', 'dist')
		cands << os.join_path(exe_dir, '..', 'share', 'veasel-desktop', 'dist')
		cands << os.join_path(exe_dir, '..', '..', 'dist')
	}
	cwd := os.getwd()
	cands << os.join_path(cwd, 'dist')
	cands << os.join_path(cwd, 'desktop', 'dist')
	return cands
}

// load_dist_dir walks `root` (skipping symlinks escaping `root`) into an in-memory map.
pub fn load_dist_dir(root string) !map[string][]u8 {
	real_root := os.real_path(root)
	if !os.is_dir(real_root) {
		return error('dist directory not found: ${root}')
	}
	mut assets := map[string][]u8{}
	walk_dist_tree(real_root, real_root, '', mut assets)!
	return assets
}

fn walk_dist_tree(real_root string, dir string, rel string, mut out map[string][]u8) ! {
	entries := os.ls(dir)!
	for entry in entries {
		full := os.join_path(dir, entry)
		key := if rel == '' { entry } else { '${rel}/${entry}' }
		real := os.real_path(full)
		if os.is_dir(real) {
			if !path_within_root(real_root, real) {
				continue
			}
			walk_dist_tree(real_root, real, key, mut out)!
			continue
		}
		if !os.is_file(real) || !path_within_root(real_root, real) {
			continue
		}
		data := os.read_bytes(real) or { continue }
		out[key] = data
	}
}

fn path_within_root(real_root string, candidate string) bool {
	norm_root := real_root.replace('\\', '/').trim_right('/')
	norm_cand := candidate.replace('\\', '/')
	return norm_cand == norm_root || norm_cand.starts_with(norm_root + '/')
}

// parse_extract_web_dir_arg extracts `--extract-web-dir <dir>` or
// `--extract-web-dir=<dir>` from CLI arguments.
pub fn parse_extract_web_dir_arg(args []string) !(bool, string) {
	mut i := 0
	for i < args.len {
		arg := args[i]
		if arg == '--extract-web-dir' {
			if i + 1 >= args.len || args[i + 1].trim_space() == '' {
				return error('--extract-web-dir requires a destination directory')
			}
			return true, args[i + 1].trim_space()
		}
		if arg.starts_with('--extract-web-dir=') {
			val := arg['--extract-web-dir='.len..].trim_space()
			if val == '' {
				return error('--extract-web-dir requires a non-empty destination directory')
			}
			return true, val
		}
		i++
	}
	return false, ''
}

// validate_extract_asset_path rejects path traversal, absolute paths,
// Windows drive prefixes, backslashes, and NUL bytes.
pub fn validate_extract_asset_path(rel_path string) !string {
	if rel_path == '' || rel_path.contains('\0') || rel_path.contains('\\') {
		return error('unsafe asset path: ${rel_path}')
	}
	if rel_path.starts_with('/') {
		return error('asset path must be relative: ${rel_path}')
	}
	if rel_path.len >= 2 && rel_path[1] == `:` {
		return error('asset path must not include drive prefix: ${rel_path}')
	}
	mut clean_segs := []string{}
	for seg in rel_path.split('/') {
		if seg == '' || seg == '.' || seg == '..' {
			return error('unsafe asset path segment in: ${rel_path}')
		}
		clean_segs << seg
	}
	if clean_segs.len == 0 {
		return error('empty asset path')
	}
	return clean_segs.join('/')
}

// extract_web_assets_to_dir safely writes all embedded/resolved SPA assets
// into dest_dir after validating every relative path upfront.
pub fn extract_web_assets_to_dir(assets map[string][]u8, dest_dir string) !int {
	trimmed_dest := dest_dir.trim_space()
	if trimmed_dest == '' || trimmed_dest.contains('\0') {
		return error('invalid destination directory')
	}
	if assets.len == 0 || 'index.html' !in assets {
		return error('web assets missing index.html')
	}
	mut validated := map[string]string{}
	for key, _ in assets {
		clean_rel := validate_extract_asset_path(key)!
		validated[key] = clean_rel
	}
	os.mkdir_all(trimmed_dest)!
	real_dest := os.real_path(trimmed_dest)
	if !os.is_dir(real_dest) {
		return error('destination is not a directory: ${trimmed_dest}')
	}
	mut count := 0
	for key, data in assets {
		clean_rel := validated[key]
		native_rel := clean_rel.replace('/', os.path_separator)
		target := os.join_path(real_dest, native_rel)
		parent := os.dir(target)
		os.mkdir_all(parent)!
		real_parent := os.real_path(parent)
		if !path_within_root(real_dest, real_parent) {
			return error('asset parent escapes destination directory: ${clean_rel}')
		}
		if os.is_link(target) {
			return error('refusing to overwrite symlink: ${clean_rel}')
		}
		os.write_file_array(target, data)!
		count++
	}
	return count
}
