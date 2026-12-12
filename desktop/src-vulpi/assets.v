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
