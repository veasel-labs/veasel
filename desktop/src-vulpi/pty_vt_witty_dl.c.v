module main

import os
import sync

#flag linux -ldl -rdynamic
#insert "witty_vt_dl.h"

struct C.VeaselWittyLib {}

struct C.VeaselWittyKeyCtx {}

struct C.VeaselWittySgrOut {
	kind i32
	a    u8
	b    u8
	c    u8
	pad  u8
}

fn C.veasel_witty_dl_open(path &char, err_buf &char, err_cap int) &C.VeaselWittyLib
fn C.veasel_witty_dl_close(lib &C.VeaselWittyLib)
fn C.veasel_witty_dl_sgr_has_reset_ul_slot(lib &C.VeaselWittyLib) int
fn C.veasel_witty_dl_abi_version(lib &C.VeaselWittyLib) u32
fn C.veasel_witty_dl_version_string(lib &C.VeaselWittyLib) &char
fn C.veasel_witty_dl_terminal_abi_available(lib &C.VeaselWittyLib) int

fn C.veasel_witty_sgr_new(lib &C.VeaselWittyLib) voidptr
fn C.veasel_witty_sgr_free(lib &C.VeaselWittyLib, parser voidptr)
fn C.veasel_witty_sgr_parse(lib &C.VeaselWittyLib, parser voidptr, params &u16, seps &char, len u32, out &C.VeaselWittySgrOut, max_out int) int

fn C.veasel_witty_osc_new(lib &C.VeaselWittyLib) voidptr
fn C.veasel_witty_osc_free(lib &C.VeaselWittyLib, parser voidptr)
fn C.veasel_witty_osc_parse(lib &C.VeaselWittyLib, parser voidptr, data &u8, len u32, terminator u8, title_buf &char, title_cap u32, out_title_len &u32) i32

fn C.veasel_witty_key_ctx_new(lib &C.VeaselWittyLib) &C.VeaselWittyKeyCtx
fn C.veasel_witty_key_ctx_free(lib &C.VeaselWittyLib, ctx &C.VeaselWittyKeyCtx)
fn C.veasel_witty_key_encode(lib &C.VeaselWittyLib, ctx &C.VeaselWittyKeyCtx, cursor_app bool, alt_esc_prefix bool, modify_other_keys bool, kitty_flags u8, action i32, key_code i32, mods u16, composing bool, utf8 &char, utf8_len u32, unshifted_cp u32, out_buf &u8, out_cap u32, out_written &u32) i32

fn C.veasel_witty_paste_is_safe(lib &C.VeaselWittyLib, data &char, len u32) bool

pub struct WittyVtRuntimeInfo {
pub:
	available          bool
	library_path       string
	error_message      string
	sgr_tag_layout     string
	witty_version      string
	witty_abi_version  string
	witty_terminal_abi bool
}

fn format_witty_abi_version(packed u32) string {
	if packed == 0 {
		return ''
	}
	major := (packed >> 16) & 0xff
	minor := (packed >> 8) & 0xff
	patch := packed & 0xff
	return '${major}.${minor}.${patch}'
}

fn witty_vt_info_from_lib(lib &C.VeaselWittyLib, path string) WittyVtRuntimeInfo {
	layout := if C.veasel_witty_dl_sgr_has_reset_ul_slot(lib) != 0 {
		'ghostty-c-header'
	} else {
		'witty-compact'
	}
	ver_ptr := C.veasel_witty_dl_version_string(lib)
	ver := if ver_ptr != unsafe { nil } {
		unsafe { cstring_to_vstring(ver_ptr) }
	} else {
		''
	}
	return WittyVtRuntimeInfo{
		available:          true
		library_path:       path
		sgr_tag_layout:     layout
		witty_version:      ver
		witty_abi_version:  format_witty_abi_version(C.veasel_witty_dl_abi_version(lib))
		witty_terminal_abi: C.veasel_witty_dl_terminal_abi_available(lib) != 0
	}
}

struct WittyVtLoaderCache {
mut:
	mu       &sync.Mutex = sync.new_mutex()
	probed   bool
	lib      &C.VeaselWittyLib = unsafe { nil }
	lib_path string
	last_err string
}

const witty_vt_cache = &WittyVtLoaderCache{}

fn witty_vt_candidates_for_exe_dir(exe_dir string) []string {
	mut cands := []string{}
	$if windows {
		if exe_dir != '' {
			cands << os.join_path(exe_dir, 'libwitty-vt.dll')
			cands << os.join_path(exe_dir, 'witty-vt.dll')
			cands << os.join_path(exe_dir, 'resources', 'dist', 'lib', 'libwitty-vt.dll')
			cands << os.join_path(exe_dir, 'resources', 'lib', 'libwitty-vt.dll')
			cands << os.join_path(exe_dir, 'lib', 'libwitty-vt.dll')
		}
		cands << ['libwitty-vt.dll', 'witty-vt.dll']
	} $else $if darwin {
		if exe_dir != '' {
			cands << os.join_path(exe_dir, 'libwitty-vt.dylib')
			cands << os.join_path(exe_dir, '..', 'Resources', 'dist', 'lib', 'libwitty-vt.dylib')
			cands << os.join_path(exe_dir, '..', 'Resources', 'lib', 'libwitty-vt.dylib')
			cands << os.join_path(exe_dir, '..', 'Frameworks', 'libwitty-vt.dylib')
			cands << os.join_path(exe_dir, '..', 'lib', 'libwitty-vt.dylib')
		}
		cands << [
			'libwitty-vt.dylib',
			'libwitty-vt.0.dylib',
			'/opt/homebrew/lib/libwitty-vt.dylib',
			'/usr/local/lib/libwitty-vt.dylib',
		]
	} $else {
		if exe_dir != '' {
			cands << os.join_path(exe_dir, 'libwitty-vt.so')
			cands << os.join_path(exe_dir, 'lib', 'libwitty-vt.so')
			cands << os.join_path(exe_dir, '..', 'lib', 'libwitty-vt.so')
			cands << os.join_path(exe_dir, '..', 'share', 'veasel-desktop', 'dist', 'lib',
				'libwitty-vt.so')
		}
		cands << [
			'/usr/share/veasel-desktop/dist/lib/libwitty-vt.so',
			'libwitty-vt.so',
			'libwitty-vt.so.0',
			'/usr/lib/libwitty-vt.so',
			'/usr/local/lib/libwitty-vt.so',
		]
	}
	return cands
}

fn witty_vt_default_candidates() []string {
	exe_path := os.executable()
	exe_dir := if exe_path != '' { os.dir(exe_path) } else { '' }
	return witty_vt_candidates_for_exe_dir(exe_dir)
}

fn witty_vt_is_disabled_value(raw string) bool {
	lower := raw.trim_space().to_lower()
	return lower in ['none', 'off', 'disabled', 'false', '0']
}

fn witty_vt_try_open_path(path string) (&C.VeaselWittyLib, string) {
	mut err_buf := [256]u8{}
	lib := C.veasel_witty_dl_open(path.str, unsafe { &char(&err_buf[0]) }, 256)
	if lib != unsafe { nil } {
		return lib, ''
	}
	err_msg := unsafe { cstring_to_vstring(&char(&err_buf[0])) }
	return unsafe { nil }, if err_msg != '' { err_msg } else { 'failed to open ${path}' }
}

// witty_vt_probe_runtime probes `libwitty-vt` using either `explicit_path`
// (when non-empty), `VEASEL_WITTY_VT_LIB`, or OS default library search paths.
// When `explicit_path` is empty and `VEASEL_WITTY_VT_LIB` is unset, the default
// handle is cached for the lifetime of the process so repeated PTY opens do not
// repeatedly dlopen/dlclose.
fn witty_vt_acquire_lib(explicit_path string) (&C.VeaselWittyLib, WittyVtRuntimeInfo, bool) {
	req := if explicit_path != '' {
		explicit_path.trim_space()
	} else {
		os.getenv('VEASEL_WITTY_VT_LIB').trim_space()
	}

	if req != '' {
		if witty_vt_is_disabled_value(req) {
			return unsafe { nil }, WittyVtRuntimeInfo{
				available:     false
				error_message: 'libwitty-vt disabled via VEASEL_WITTY_VT_LIB'
			}, false
		}
		lib, err_msg := witty_vt_try_open_path(req)
		if lib != unsafe { nil } {
			return lib, witty_vt_info_from_lib(lib, req), true
		}
		return unsafe { nil }, WittyVtRuntimeInfo{
			available:     false
			library_path:  req
			error_message: err_msg
		}, false
	}

	mut cache := unsafe { &WittyVtLoaderCache(witty_vt_cache) }
	cache.mu.lock()
	defer {
		cache.mu.unlock()
	}
	if cache.probed {
		if cache.lib != unsafe { nil } {
			return cache.lib, witty_vt_info_from_lib(cache.lib, cache.lib_path), false
		}
		return unsafe { nil }, WittyVtRuntimeInfo{
			available:     false
			error_message: cache.last_err
		}, false
	}

	cache.probed = true
	mut last_err := 'libwitty-vt shared library not found'
	for cand in witty_vt_default_candidates() {
		lib, err_msg := witty_vt_try_open_path(cand)
		if lib != unsafe { nil } {
			cache.lib = lib
			cache.lib_path = cand
			cache.last_err = ''
			return lib, witty_vt_info_from_lib(lib, cand), false
		}
		if err_msg != '' {
			last_err = err_msg
		}
	}
	cache.last_err = last_err
	return unsafe { nil }, WittyVtRuntimeInfo{
		available:     false
		error_message: last_err
	}, false
}

pub fn witty_vt_runtime_info(explicit_path string) WittyVtRuntimeInfo {
	lib, info, owned := witty_vt_acquire_lib(explicit_path)
	if owned && lib != unsafe { nil } {
		C.veasel_witty_dl_close(lib)
	}
	return info
}
