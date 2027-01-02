module main

import os
import time
import vulpi.ipc
import json2

fn witty_dispatch_cmd(mut router ipc.Router, cmd string, payload string) string {
	return router.dispatch(ipc.Message{
		command: cmd
		payload: payload
	}) or { panic('command ${cmd} failed: ${err.msg()}') }
}

fn new_witty_test_emu(cols int, rows int, write_cb PtyVtWriteBackFn) &PtyVtEmulator {
	return new_pty_vt_emulator_with_options(cols, rows, write_cb, PtyVtOptions{
		engine:              .witty
		allow_builtin_witty: true
	})
}

fn new_native_test_emu(cols int, rows int, write_cb PtyVtWriteBackFn) &PtyVtEmulator {
	return new_pty_vt_emulator_with_options(cols, rows, write_cb, PtyVtOptions{
		engine: .native
	})
}

fn test_pty_vt_engine_mode_parsing_and_graceful_fallback() {
	assert parse_pty_vt_engine_mode('') == .auto
	assert parse_pty_vt_engine_mode('auto') == .auto
	assert parse_pty_vt_engine_mode('AUTO') == .auto
	assert parse_pty_vt_engine_mode('witty') == .witty
	assert parse_pty_vt_engine_mode('witty-vt') == .witty
	assert parse_pty_vt_engine_mode('libwitty-vt') == .witty
	assert parse_pty_vt_engine_mode('native') == .native
	assert parse_pty_vt_engine_mode('witty-vt-native') == .native
	assert parse_pty_vt_engine_mode('legacy') == .native
	assert parse_pty_vt_engine_mode('fallback') == .native
	assert parse_pty_vt_engine_mode('libghostty-vt') == .native
	assert parse_pty_vt_engine_mode('unknown-value') == .auto

	// Explicit native mode must always select built-in pure-V witty-vt-native backend.
	mut native_emu := new_native_test_emu(80, 24, unsafe { nil })
	defer { native_emu.close() }
	assert native_emu.backend_name() == 'witty-vt-native'

	// Missing libwitty-vt library must never crash and must fall back cleanly to witty-vt-native.
	mut missing_auto := new_pty_vt_emulator_with_options(80, 24, unsafe { nil }, PtyVtOptions{
		engine:              .auto
		witty_lib_path:      '/nonexistent/path/to/libwitty-vt.so'
		allow_builtin_witty: false
	})
	defer { missing_auto.close() }
	assert missing_auto.backend_name() == 'witty-vt-native'
	assert missing_auto.fallback_reason() != ''
	missing_auto.write('fallback-still-works\r\n')
	assert missing_auto.snapshot(false).plain_text.contains('fallback-still-works')

	// Explicit disabled value via witty_lib_path='none' also falls back cleanly to witty-vt-native.
	mut disabled_witty := new_pty_vt_emulator_with_options(80, 24, unsafe { nil }, PtyVtOptions{
		engine:              .witty
		witty_lib_path:      'none'
		allow_builtin_witty: false
	})
	defer { disabled_witty.close() }
	assert disabled_witty.backend_name() == 'witty-vt-native'
	assert disabled_witty.fallback_reason().contains('disabled')

	// Engine status diagnostics serialize cleanly to JSON.
	status_missing := pty_vt_engine_status_with_env(.auto, 'none')
	assert !status_missing.witty_available
	assert !status_missing.witty_terminal_abi
	assert status_missing.witty_version == ''
	assert status_missing.witty_abi_version == ''
	assert status_missing.active_engine == 'witty-vt-native'
	status_decoded := (json2.decode[json2.Any](status_missing.to_json()) or { panic(err) }).as_map()
	assert !(status_decoded['wittyAvailable'] or { json2.Any(true) }).bool()
	assert !(status_decoded['wittyTerminalAbi'] or { json2.Any(true) }).bool()
	assert (status_decoded['wittyVersion'] or { json2.Any('unexpected') }).str() == ''
	assert (status_decoded['wittyAbiVersion'] or { json2.Any('unexpected') }).str() == ''
	assert (status_decoded['activeEngine'] or { json2.Any('') }).str() == 'witty-vt-native'

	status_native := pty_vt_engine_status_with_env(.native, '')
	assert status_native.configured_mode == 'native'
	assert status_native.active_engine == 'witty-vt-native'

	// ABI version packing formats as major.minor.patch.
	assert format_witty_abi_version(0) == ''
	assert format_witty_abi_version(u32(1) << 16) == '1.0.0'
	assert format_witty_abi_version((u32(1) << 16) | (u32(2) << 8) | u32(3)) == '1.2.3'

	// Candidate discovery always probes executable-adjacent/bundled paths before system paths.
	$if windows {
		cands := witty_vt_candidates_for_exe_dir('C:\\Program Files\\Veasel')
		adj_idx := cands.index(os.join_path('C:\\Program Files\\Veasel', 'libwitty-vt.dll'))
		bundle_idx := cands.index(os.join_path('C:\\Program Files\\Veasel', 'resources', 'dist',
			'lib', 'libwitty-vt.dll'))
		sys_idx := cands.index('libwitty-vt.dll')
		assert adj_idx >= 0 && bundle_idx > adj_idx && sys_idx > bundle_idx
	} $else $if darwin {
		cands := witty_vt_candidates_for_exe_dir('/Applications/Veasel.app/Contents/MacOS')
		adj_idx := cands.index('/Applications/Veasel.app/Contents/MacOS/libwitty-vt.dylib')
		bundle_idx := cands.index('/Applications/Veasel.app/Contents/MacOS/../Resources/dist/lib/libwitty-vt.dylib')
		sys_idx := cands.index('/opt/homebrew/lib/libwitty-vt.dylib')
		assert adj_idx >= 0 && bundle_idx > adj_idx && sys_idx > bundle_idx
	} $else {
		cands := witty_vt_candidates_for_exe_dir('/opt/veasel/bin')
		adj_idx := cands.index('/opt/veasel/bin/libwitty-vt.so')
		bundle_idx := cands.index('/opt/veasel/bin/../share/veasel-desktop/dist/lib/libwitty-vt.so')
		sys_idx := cands.index('/usr/lib/libwitty-vt.so')
		assert adj_idx >= 0 && bundle_idx > adj_idx && sys_idx > bundle_idx
	}
}

fn test_pty_vt_witty_real_dso_c_abi_when_present() {
	info := witty_vt_runtime_info('')
	if !info.available {
		// Host does not have libwitty-vt installed (e.g. CI runner); fallback path is tested above.
		return
	}

	assert info.sgr_tag_layout in ['ghostty-c-header', 'witty-compact']
	status_live := pty_vt_engine_status_with_env(.auto, '')
	assert status_live.witty_available
	assert status_live.active_engine == 'witty-vt'
	assert status_live.witty_version == info.witty_version
	assert status_live.witty_abi_version == info.witty_abi_version
	assert status_live.witty_terminal_abi == info.witty_terminal_abi
	live_decoded := (json2.decode[json2.Any](status_live.to_json()) or { panic(err) }).as_map()
	assert (live_decoded['wittyVersion'] or { json2.Any('') }).str() == info.witty_version
	assert (live_decoded['wittyAbiVersion'] or { json2.Any('') }).str() == info.witty_abi_version
	assert (live_decoded['wittyTerminalAbi'] or { json2.Any(false) }).bool() == info.witty_terminal_abi

	// Witty C ABI v1.0.0 libraries expose introspection and full terminal/render/formatter APIs.
	if info.witty_abi_version != '' {
		assert info.witty_abi_version == '1.0.0'
		assert info.witty_version != ''
		assert info.witty_terminal_abi
	}

	mut emu := new_pty_vt_emulator_with_options(80, 24, unsafe { nil }, PtyVtOptions{
		engine:              .witty
		allow_builtin_witty: false
	})
	defer { emu.close() }

	assert emu.backend_name() == 'witty-vt'
	assert emu.fallback_reason() == ''

	// Colon-separated SGR (curly underline 4:3, direct RGB 38:2::12:34:56) via libwitty-vt.
	emu.write('\x1b[4:3;38:2::12:34:56mW\x1b[0m\x1b]0;Witty DSO Title\x07')
	snap := emu.snapshot(true)
	assert snap.backend == 'witty-vt'
	assert snap.title == 'Witty DSO Title'
	assert snap.rows_data[0].cells[0].text == 'W'
	assert snap.rows_data[0].cells[0].underline
	assert snap.rows_data[0].cells[0].fg == '#0c2238'

	// Paste safety via ghostty_paste_is_safe.
	assert emu.is_safe_paste('echo hello')
	assert !emu.is_safe_paste('echo a\nrm -rf /')
	assert !emu.is_safe_paste('bad\x1b[201~inject')

	// Key encoding via ghostty_key_encoder_encode (legacy + DECCKM + Kitty protocol).
	ctrl_c := emu.encode_key(PtyVtKeyInput{
		key:  'key_c'
		mods: ['ctrl']
		utf8: 'c'
	}) or { panic(err) }
	assert ctrl_c == [u8(0x03)]

	emu.write('\x1b[?1h')
	up_app := emu.encode_key(PtyVtKeyInput{
		key: 'ArrowUp'
	}) or { panic(err) }
	assert up_app == '\x1bOA'.bytes()

	// Enable Kitty keyboard disambiguate mode (CSI > 1 u): Escape encodes as CSI 27 u.
	emu.write('\x1b[>1u')
	esc_kitty := emu.encode_key(PtyVtKeyInput{
		key: 'Escape'
	}) or { panic(err) }
	assert esc_kitty == '\x1b[27u'.bytes()

	// Pop Kitty flags (CSI < 1 u): Escape returns to 0x1b.
	emu.write('\x1b[<1u')
	esc_legacy := emu.encode_key(PtyVtKeyInput{
		key: 'Escape'
	}) or { panic(err) }
	assert esc_legacy == [u8(0x1b)]
}

fn test_pty_vt_parity_dense_ascii_and_sgr_flood() {
	mut witty := new_witty_test_emu(80, 24, unsafe { nil })
	defer { witty.close() }
	mut legacy := new_native_test_emu(80, 24, unsafe { nil })
	defer { legacy.close() }

	// Dense multi-line ASCII + SGR color flood across 16-color, 256-color, and 24-bit RGB.
	for i in 0 .. 120 {
		chunk := 'row-${i:03d} \x1b[1;31mRED\x1b[0m \x1b[38;5;46mG256\x1b[0m \x1b[38;2;17;34;51;48;2;68;85;102mRGB\x1b[0m\r\n'
		witty.write(chunk)
		legacy.write(chunk)
	}

	ws := witty.snapshot(true)
	ls := legacy.snapshot(true)

	assert ws.cols == ls.cols
	assert ws.rows == ls.rows
	assert ws.screen == ls.screen
	assert ws.scrollback_rows > 0
	assert ls.scrollback_rows > 0
	assert ws.plain_text.contains('row-000')
	assert ws.plain_text.contains('row-119')
	assert ls.plain_text.contains('row-000')
	assert ls.plain_text.contains('row-119')

	// Last visible non-empty row must match between both engines.
	mut last_w := ''
	for r in ws.rows_data {
		if r.text != '' {
			last_w = r.text
		}
	}
	mut last_l := ''
	for r in ls.rows_data {
		if r.text != '' {
			last_l = r.text
		}
	}
	assert last_w == last_l
	assert last_w.contains('row-119 RED G256 RGB')

	// Verify RGB styling on a freshly written line matches across both engines.
	styled := '\x1b[2J\x1b[1;1H\x1b[1;3;4;9;38;2;10;20;30;48;2;40;50;60mZ\x1b[0m'
	witty.write(styled)
	legacy.write(styled)
	ws2 := witty.snapshot(true)
	ls2 := legacy.snapshot(true)
	wc := ws2.rows_data[0].cells[0]
	lc := ls2.rows_data[0].cells[0]
	assert wc.text == lc.text && wc.text == 'Z'
	assert wc.fg == lc.fg && wc.fg == '#0a141e'
	assert wc.bg == lc.bg && wc.bg == '#28323c'
	assert wc.bold == lc.bold && wc.bold
	assert wc.italic == lc.italic && wc.italic
	assert wc.underline == lc.underline && wc.underline
	assert wc.strikethrough == lc.strikethrough && wc.strikethrough
}

fn test_pty_vt_witty_unicode_wide_chars_and_combining_marks() {
	mut witty := new_witty_test_emu(20, 6, unsafe { nil })
	defer { witty.close() }

	// CJK wide glyphs (2 cols each) + ASCII + combining acute accent + emoji.
	witty.write('A日本語B\r\n')
	witty.write('e\xcc\x81🚀ok')

	snap := witty.snapshot(true)
	assert snap.rows_data[0].text == 'A日本語B'
	// 'A' at col 0, '日' at col 1 (spacer at 2), '本' at col 3 (spacer at 4), '語' at col 5 (spacer at 6), 'B' at col 7.
	assert snap.rows_data[0].cells[0].text == 'A'
	assert snap.rows_data[0].cells[1].text == '日'
	assert snap.rows_data[0].cells[2].text == ''
	assert snap.rows_data[0].cells[3].text == '本'
	assert snap.rows_data[0].cells[5].text == '語'
	assert snap.rows_data[0].cells[7].text == 'B'

	// Combining acute attaches to 'e' at col 0; emoji occupies col 1..2; 'o' at col 3, 'k' at col 4.
	assert snap.rows_data[1].cells[0].text == 'e\xcc\x81'
	assert snap.rows_data[1].cells[1].text == '🚀'
	assert snap.rows_data[1].cells[2].text == ''
	assert snap.rows_data[1].cells[3].text == 'o'
	assert snap.rows_data[1].cells[4].text == 'k'
	assert snap.rows_data[1].text == 'e\xcc\x81🚀ok'
}

fn test_pty_vt_witty_alt_screen_scroll_region_and_reflow() {
	mut witty := new_witty_test_emu(12, 6, unsafe { nil })
	defer { witty.close() }

	// Write a 20-char line that soft-wraps across 2 rows at width 12.
	witty.write('0123456789abcdefghij')
	before_resize := witty.snapshot(true)
	assert before_resize.rows_data[0].text == '0123456789ab'
	assert before_resize.rows_data[1].text == 'cdefghij'

	// Widening to 24 cols reflows the soft-wrapped line back onto a single row.
	assert witty.resize(24, 6)
	after_widen := witty.snapshot(true)
	assert after_widen.rows_data[0].text == '0123456789abcdefghij'

	// Shrinking to 10 cols reflows into 2 rows of 10 chars without losing bytes.
	assert witty.resize(10, 6)
	after_shrink := witty.snapshot(true)
	assert after_shrink.rows_data[0].text == '0123456789'
	assert after_shrink.rows_data[1].text == 'abcdefghij'

	// Alternate screen with DECSTBM scroll region (rows 2..4 in 1-based indexing).
	witty.write('\x1b[?1049h\x1b[1;1HHEADER\x1b[6;1HFOOTER\x1b[2;4r\x1b[2;1HL1\r\nL2\r\nL3\r\nL4')
	alt_snap := witty.snapshot(true)
	assert alt_snap.screen == 'alternate'
	assert alt_snap.rows_data[0].text == 'HEADER'
	assert alt_snap.rows_data[1].text == 'L2'
	assert alt_snap.rows_data[2].text == 'L3'
	assert alt_snap.rows_data[3].text == 'L4'
	assert alt_snap.rows_data[5].text == 'FOOTER'

	// Leaving alt screen restores primary screen intact.
	witty.write('\x1b[?1049l')
	restored := witty.snapshot(true)
	assert restored.screen == 'primary'
	assert restored.rows_data[0].text == '0123456789'
	assert restored.rows_data[1].text == 'abcdefghij'
}

fn test_pty_vt_witty_screen_diff_and_ipc_engine_status() {
	mut witty := new_witty_test_emu(40, 10, unsafe { nil })
	defer { witty.close() }

	s1 := witty.write('line0\r\nline1\r\nline2')
	// Now mutate ONLY row 2.
	witty.write('\x1b[3;1Hline2-updated')
	diff := witty.snapshot_diff(s1, true)
	assert diff.diff_only
	assert diff.dirty_rows == [2]
	assert diff.rows_data.len == 1
	assert diff.rows_data[0].y == 2
	assert diff.rows_data[0].text == 'line2-updated'

	diff_json := diff.to_json()
	decoded := (json2.decode[json2.Any](diff_json) or { panic(err) }).as_map()
	assert (decoded['diffOnly'] or { json2.Any(false) }).bool()
	dirty_arr := (decoded['dirtyRows'] or { json2.Any([]json2.Any{}) }).as_array()
	assert dirty_arr.len == 1 && dirty_arr[0].int() == 2

	// Verify IPC desktop.pty.engine_status and sinceSeq diff snapshot.
	tmp := os.join_path(os.temp_dir(), 'veasel-witty-ipc-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	mut pty := new_pty_service(fn [tmp] () string {
		return tmp
	}, tmp)
	defer { pty.dispose() }

	mut ctx := &DesktopIpcContext{
		pty:      pty
		home_dir: tmp
	}
	mut router := ipc.new_router()
	register_desktop_ipc(mut router, mut ctx)

	eng_res := witty_dispatch_cmd(mut router, 'desktop.pty.engine_status', '{}')
	eng_map := (json2.decode[json2.Any](eng_res) or { panic(err) }).as_map()
	assert (eng_map['configuredMode'] or { json2.Any('') }).str() in ['auto', 'witty', 'native']
	assert (eng_map['activeEngine'] or { json2.Any('') }).str() != ''

	$if !windows {
		info := pty.create(PtyCreateOptions{
			agent:  'agent-test'
			cmd:    '/bin/sh'
			cols:   80
			rows:   20
			engine: 'auto'
		}) or { panic(err) }

		time.sleep(100 * time.millisecond)
		assert pty.write(info.id, 'printf "\\033]0;AgentBuild\\007\\033[32mPASS\\033[0m stream-ok\\n"; exit 0\n')

		deadline := time.now().unix_milli() + 5000
		mut saw_output := false
		for time.now().unix_milli() < deadline {
			if snap := pty.snapshot(info.id, false) {
				if snap.plain_text.contains('PASS stream-ok') {
					saw_output = true
					break
				}
			}
			time.sleep(25 * time.millisecond)
		}
		assert saw_output

		full_snap := pty.snapshot(info.id, true) or { panic('missing snapshot') }
		assert full_snap.plain_text.contains('PASS stream-ok')
		assert full_snap.title == 'AgentBuild'

		diff_res := witty_dispatch_cmd(mut router, 'desktop.pty.snapshot', '{"id":"${info.id}","includeCells":true,"sinceSeq":1}')
		diff_map := (json2.decode[json2.Any](diff_res) or { panic(err) }).as_map()
		assert (diff_map['diffOnly'] or { json2.Any(false) }).bool()
		assert pty.close(info.id)
	}
}
