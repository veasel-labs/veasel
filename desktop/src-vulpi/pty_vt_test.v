module main

import encoding.utf8
import os
import sync
import vulpi.ipc
import x.json2

fn test_pty_vt_sgr_colors_and_cursor() {
	mut vt := new_pty_vt_emulator(40, 10, unsafe { nil })
	defer { vt.close() }

	vt.write('ab\r\n\x1b[1;31mX\x1b[0m\x1b[48;2;1;2;3mY\x1b[0m')
	snap := vt.snapshot(true)

	assert snap.cols == 40
	assert snap.rows == 10
	assert snap.screen == 'primary'
	assert snap.seq == 1
	assert snap.plain_text.contains('ab')
	assert snap.plain_text.contains('XY')
	assert snap.rows_data.len == 10
	assert snap.rows_data[0].text == 'ab'
	assert snap.rows_data[1].text == 'XY'

	row1 := snap.rows_data[1]
	assert row1.cells.len == 40
	assert row1.cells[0].text == 'X'
	assert row1.cells[0].bold
	assert row1.cells[0].fg.starts_with('#')
	assert row1.cells[1].text == 'Y'
	assert row1.cells[1].bg == '#010203'

	// Cursor positioning & visibility
	vt.write('\x1b[4;7H\x1b[?25l')
	snap2 := vt.snapshot(false)
	assert snap2.cursor.y == 3
	assert snap2.cursor.x == 6
	assert !snap2.cursor.visible

	vt.write('\x1b[?25h')
	snap3 := vt.snapshot(false)
	assert snap3.cursor.visible
}

fn test_pty_vt_scrollback_alt_screen_and_resize() {
	mut vt := new_pty_vt_emulator(20, 4, unsafe { nil })
	defer { vt.close() }

	for i in 0 .. 8 {
		vt.write('line-${i}\r\n')
	}
	snap := vt.snapshot(false)
	assert snap.scrollback_rows > 0
	assert snap.total_rows > snap.rows
	assert snap.plain_text.contains('line-0')
	assert snap.plain_text.contains('line-7')

	// Alternate screen
	vt.write('\x1b[?1049halt-content')
	alt_snap := vt.snapshot(false)
	assert alt_snap.screen == 'alternate'
	assert alt_snap.plain_text.contains('alt-content')

	vt.write('\x1b[?1049l')
	pri_snap := vt.snapshot(false)
	assert pri_snap.screen == 'primary'

	// Resize & reflow
	assert vt.resize(32, 6)
	resized := vt.snapshot(true)
	assert resized.cols == 32
	assert resized.rows == 6
	assert resized.rows_data.len == 6
	assert !vt.resize(0, 10)
	assert !vt.resize(10, 0)
}

fn test_pty_vt_osc_metadata_and_da_replies() {
	mut replies := &[][]u8{}
	mut vt := new_pty_vt_emulator(80, 24, fn [mut replies] (data []u8) {
		replies << data
	})
	defer { vt.close() }

	vt.write('\x1b]0;Initial Title\x07')
	assert vt.title() == 'Initial Title'

	vt.write('\x1b]2;Veasel Terminal\x1b\\')
	assert vt.title() == 'Veasel Terminal'

	vt.write('\x1b]7;file://localhost/tmp/veasel-repo\x07')
	assert vt.pwd() == 'file://localhost/tmp/veasel-repo'

	events := vt.osc_events()
	assert events.len >= 3
	assert events.any(it.kind == 'title' && it.value == 'Veasel Terminal')
	assert events.any(it.kind == 'pwd' && it.value == 'file://localhost/tmp/veasel-repo')

	// DA1, DA2, XTVERSION replies
	vt.write('\x1b[c\x1b[>c\x1b[>q')
	combined := replies.map(it.bytestr()).join('')
	assert combined.contains('\x1b[?')
	assert combined.contains('c')
	assert combined.contains('\x1b[>')
	assert combined.contains('veasel-vt(1.1.0)')
}

fn test_pty_vt_formatter_snapshot_json_and_key_encoder() {
	mut vt := new_pty_vt_emulator(80, 24, unsafe { nil })
	defer { vt.close() }

	vt.write('prompt$ \x1b[32mls -la\x1b[0m')
	plain := vt.format('plain')
	vt_seq := vt.format('vt')
	assert plain.contains('prompt$ ls -la')
	assert vt_seq.contains('prompt$')
	assert vt_seq.contains('ls -la')

	// Snapshot JSON encodes cleanly
	snap_json := vt.snapshot(true).to_json()
	decoded := json2.decode[json2.Any](snap_json) or { panic(err) }
	m := decoded.as_map()
	assert (m['cols'] or { json2.Any(0) }).int() == 80
	assert (m['rows'] or { json2.Any(0) }).int() == 24
	assert (m['plainText'] or { json2.Any('') }).str().contains('prompt$ ls -la')

	// Key encoding: Ctrl+C -> 0x03, Enter -> \r, ArrowUp normal vs DECCKM
	ctrl_c := vt.encode_key(PtyVtKeyInput{
		key:  'key_c'
		mods: ['ctrl']
		utf8: 'c'
	}) or { panic(err) }
	assert ctrl_c == [u8(0x03)]

	enter_bytes := vt.encode_key(PtyVtKeyInput{
		key: 'Enter'
	}) or { panic(err) }
	assert enter_bytes == [u8(`\r`)]

	up_normal := vt.encode_key(PtyVtKeyInput{
		key: 'ArrowUp'
	}) or { panic(err) }
	assert up_normal == '\x1b[A'.bytes()

	vt.write('\x1b[?1h')
	up_app := vt.encode_key(PtyVtKeyInput{
		key: 'ArrowUp'
	}) or { panic(err) }
	assert up_app == '\x1bOA'.bytes()
}

fn test_pty_vt_concurrent_mutex_safety() {
	mut vt := new_pty_vt_emulator(80, 24, unsafe { nil })
	defer { vt.close() }

	mut wg := sync.new_waitgroup()
	wg.add(1)
	spawn fn [mut vt, mut wg] () {
		defer { wg.done() }
		for i in 0 .. 100 {
			vt.write('chunk-${i} \x1b[33mcolor\x1b[0m\r\n')
		}
	}()

	for i in 0 .. 50 {
		_ = vt.snapshot(i % 2 == 0)
		_ = vt.resize(80 + (i % 5), 24 + (i % 3))
		_ = vt.encode_key(PtyVtKeyInput{ key: 'ArrowDown' }) or { []u8{} }
	}
	wg.wait()
	snap := vt.snapshot(false)
	assert snap.seq == 100
	assert snap.plain_text.contains('chunk-99')
}

fn vt_dispatch_cmd(mut router ipc.Router, cmd string, payload string) string {
	res := router.dispatch(ipc.Message{
		command: cmd
		payload: payload
	}) or { panic('command ${cmd} failed: ${err.msg()}') }
	return res
}

fn test_ipc_pty_snapshot_and_encode_key() {
	tmp := os.join_path(os.temp_dir(), 'veasel-vt-ipc-${os.getpid()}')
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

	// Missing / unknown session
	assert vt_dispatch_cmd(mut router, 'desktop.pty.snapshot', '{"id":""}') == 'null'
	assert vt_dispatch_cmd(mut router, 'desktop.pty.snapshot', '{"id":"missing"}') == 'null'
	assert vt_dispatch_cmd(mut router, 'desktop.pty.encode_key', '{"id":"missing","key":"Enter"}').contains('"ok":false')
	assert vt_dispatch_cmd(mut router, 'desktop.pty.encode_key', '{"id":"x","key":""}').contains('"ok":false')

	$if !windows {
		info := pty.create(PtyCreateOptions{
			agent: 'shell'
			cmd:   '/bin/sh'
			cols:  90
			rows:  28
		}) or { panic(err) }

		// Snapshot via IPC
		snap_res := vt_dispatch_cmd(mut router, 'desktop.pty.snapshot', '{"id":"${info.id}","includeCells":true}')
		snap_map := (json2.decode[json2.Any](snap_res) or { panic(err) }).as_map()
		assert (snap_map['cols'] or { json2.Any(0) }).int() == 90
		assert (snap_map['rows'] or { json2.Any(0) }).int() == 28

		// Encode key via IPC (and invalid action rejected)
		bad_act := vt_dispatch_cmd(mut router, 'desktop.pty.encode_key', '{"id":"${info.id}","key":"Enter","action":"bogus"}')
		assert bad_act.contains('"ok":false')

		enc_res := vt_dispatch_cmd(mut router, 'desktop.pty.encode_key', '{"id":"${info.id}","key":"c","mods":["ctrl"],"utf8":"c"}')
		enc_map := (json2.decode[json2.Any](enc_res) or { panic(err) }).as_map()
		assert (enc_map['ok'] or { json2.Any(false) }).bool()
		assert (enc_map['data'] or { json2.Any('') }).str() == '\x03'
	}
}

fn test_pty_vt_snapshot_sanitizes_partial_and_invalid_utf8_in_json() {
	mut vt := new_pty_vt_emulator(40, 10, unsafe { nil })
	defer { vt.close() }

	// Incomplete 3-byte sequence for U+20AC ('€' = E2 82 AC) plus ASCII prefix.
	vt.write_bytes([u8(`p`), `r`, `e`, `:`, 0xe2, 0x82])
	mid_snap := vt.snapshot(false)
	assert utf8.validate_str(mid_snap.vt_sequence)
	assert utf8.validate_str(mid_snap.plain_text)
	mid_json := mid_snap.to_json()
	assert utf8.validate_str(mid_json)
	mid_decoded := (json2.decode[json2.Any](mid_json) or { panic(err) }).as_map()
	mid_vt_seq := (mid_decoded['vtSequence'] or { json2.Any('') }).str()
	assert utf8.validate_str(mid_vt_seq)
	assert mid_vt_seq.contains('pre:')
	if mid_snap.backend == 'fallback-vt' {
		assert mid_vt_seq.contains('\ufffd')
	}

	// Completing the 3-byte sequence reconstructs the valid Euro character.
	vt.write_bytes([u8(0xac), `!`])
	done_snap := vt.snapshot(false)
	assert utf8.validate_str(done_snap.vt_sequence)
	assert done_snap.vt_sequence.contains('pre:€!')
	if done_snap.backend == 'fallback-vt' {
		assert done_snap.vt_sequence == 'pre:€!'
	}
	done_json := done_snap.to_json()
	assert utf8.validate_str(done_json)
	done_decoded := (json2.decode[json2.Any](done_json) or { panic(err) }).as_map()
	assert (done_decoded['vtSequence'] or { json2.Any('') }).str().contains('pre:€!')

	// Direct snapshot JSON serialization also sanitizes invalid bytes/overlongs.
	raw_bad := PtyVtSnapshot{
		title:       [u8(`t`), 0xff, 0x80].bytestr()
		plain_text:  [u8(`a`), 0xc0, 0xaf, `b`].bytestr()
		vt_sequence: [u8(0xf4), 0x90, 0x80, 0x80, `Z`].bytestr()
	}
	bad_json := raw_bad.to_json()
	assert utf8.validate_str(bad_json)
	bad_decoded := (json2.decode[json2.Any](bad_json) or { panic(err) }).as_map()
	assert (bad_decoded['title'] or { json2.Any('') }).str() == 't\ufffd\ufffd'
	assert (bad_decoded['plainText'] or { json2.Any('') }).str() == 'a\ufffd\ufffdb'
	assert (bad_decoded['vtSequence'] or { json2.Any('') }).str() == '\ufffd\ufffd\ufffd\ufffdZ'
}
