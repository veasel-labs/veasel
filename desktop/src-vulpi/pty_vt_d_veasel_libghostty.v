module main

import libghostty

fn legacy_pty_vt_backend_name() string {
	return 'libghostty-vt'
}

@[heap]
struct LegacyPtyVtBackend {
mut:
	term            &libghostty.Terminal    = unsafe { nil }
	render_state    &libghostty.RenderState = unsafe { nil }
	key_encoder     &libghostty.KeyEncoder  = unsafe { nil }
	cols            int
	rows            int
	title           string
	pwd             string
	osc_events      []PtyVtOscEvent
	pending_replies [][]u8
}

fn new_legacy_pty_vt_backend(cols int, rows int) &LegacyPtyVtBackend {
	mut b := &LegacyPtyVtBackend{
		cols: cols
		rows: rows
	}
	b.term = libghostty.Terminal.new(
		cols:                    u16(cols)
		rows:                    u16(rows)
		max_scrollback_bytes:    uint(4 * 1024 * 1024)
		max_scrollback_lines:    uint(10_000)
		on_write_pty:            fn [mut b] (mut _ libghostty.Terminal, data []u8) {
			if data.len > 0 {
				b.pending_replies << data.clone()
			}
		}
		on_title_changed:        fn [mut b] (mut t libghostty.Terminal) {
			title := t.title() or { '' }
			b.title = title
			b.push_osc_event(PtyVtOscEvent{
				kind:  'title'
				value: title
			})
		}
		on_pwd_changed:          fn [mut b] (mut t libghostty.Terminal) {
			pwd := t.pwd() or { '' }
			b.pwd = pwd
			b.push_osc_event(PtyVtOscEvent{
				kind:  'pwd'
				value: pwd
			})
		}
		on_desktop_notification: fn [mut b] (mut _ libghostty.Terminal, n libghostty.DesktopNotification) {
			b.push_osc_event(PtyVtOscEvent{
				kind:  'notification'
				title: n.title
				body:  n.body
				value: if n.title != '' { '${n.title}: ${n.body}' } else { n.body }
			})
		}
		on_device_attributes:    fn (mut _ libghostty.Terminal) ?libghostty.DeviceAttributes {
			return libghostty.DeviceAttributes{
				conformance_level: libghostty.da_conformance_vt220
				features:          [
					libghostty.da_feature_columns_132,
					libghostty.da_feature_ansi_color,
					libghostty.da_feature_clipboard,
				]
				device_type:       libghostty.da_device_type_vt220
				firmware_version:  100
				rom_cartridge:     0
				unit_id:           0
			}
		}
		on_xtversion:            fn (mut _ libghostty.Terminal) string {
			return 'veasel-vt(1.1.0)'
		}
	) or { panic('failed to initialize libghostty Terminal: ${err.msg()}') }

	b.render_state = libghostty.RenderState.new() or {
		panic('failed to initialize libghostty RenderState: ${err.msg()}')
	}
	b.key_encoder = libghostty.KeyEncoder.new() or {
		panic('failed to initialize libghostty KeyEncoder: ${err.msg()}')
	}
	return b
}

fn (b &LegacyPtyVtBackend) backend_name() string {
	return legacy_pty_vt_backend_name()
}

fn (b &LegacyPtyVtBackend) osc_events_list() []PtyVtOscEvent {
	return b.osc_events.clone()
}

fn (b &LegacyPtyVtBackend) is_safe_paste(data string) bool {
	return !data.contains('\n') && !data.contains('\x1b[201~')
}

fn (mut b LegacyPtyVtBackend) push_osc_event(ev PtyVtOscEvent) {
	if b.osc_events.len >= max_pty_vt_osc_events {
		b.osc_events.delete(0)
	}
	b.osc_events << ev
}

fn (mut b LegacyPtyVtBackend) write_bytes(data []u8) {
	if b.term != unsafe { nil } && data.len > 0 {
		b.term.vt_write(data)
	}
}

fn (mut b LegacyPtyVtBackend) drain_pty_replies() [][]u8 {
	if b.pending_replies.len == 0 {
		return [][]u8{}
	}
	out := b.pending_replies.clone()
	b.pending_replies.clear()
	return out
}

fn (mut b LegacyPtyVtBackend) resize(cols int, rows int) bool {
	if b.term == unsafe { nil } {
		return false
	}
	b.term.resize(u16(cols), u16(rows), 0, 0) or { return false }
	b.cols = cols
	b.rows = rows
	return true
}

fn (b &LegacyPtyVtBackend) current_title() string {
	if b.term != unsafe { nil } {
		return b.term.title() or { b.title }
	}
	return b.title
}

fn (b &LegacyPtyVtBackend) current_pwd() string {
	if b.term != unsafe { nil } {
		return b.term.pwd() or { b.pwd }
	}
	return b.pwd
}

fn (mut b LegacyPtyVtBackend) format(fmt string) string {
	if b.term == unsafe { nil } {
		return ''
	}
	if fmt == 'vt' {
		extras := libghostty.FormatterExtras.modes | .scrolling_region | .cursor | .style | .hyperlink
		mut f := libghostty.Formatter.new(b.term,
			format: .vt
			unwrap: false
			trim:   true
			extras: extras
		) or { return '' }
		defer { f.free() }
		return f.format_string() or { '' }
	}
	mut f := libghostty.Formatter.new(b.term,
		format: .plain
		unwrap: false
		trim:   true
	) or { return '' }
	defer { f.free() }
	return f.format_string() or { '' }
}

fn collect_ghostty_render_rows(mut rs libghostty.RenderState) ![]PtyVtRow {
	mut rows_out := []PtyVtRow{}
	for row in rs.rows()! {
		row_text := row.text() or { '' }
		mut cells_out := []PtyVtCell{}
		for cell in row.cells()! {
			bg_hex := if c := cell.bg { c.hex() } else { '' }
			cells_out << PtyVtCell{
				x:             cell.x
				text:          cell.text
				fg:            cell.fg.hex()
				bg:            bg_hex
				bold:          cell.style.bold()
				italic:        cell.style.italic()
				underline:     cell.style.underline() != .none
				faint:         cell.style.faint()
				inverse:       cell.style.inverse()
				strikethrough: cell.style.strikethrough()
				selected:      cell.selected
			}
		}
		row.mark_clean() or {}
		rows_out << PtyVtRow{
			y:     row.y
			text:  row_text
			cells: cells_out
		}
	}
	return rows_out
}

fn (mut b LegacyPtyVtBackend) snapshot(include_cells bool) PtyVtSnapshot {
	if b.term == unsafe { nil } || b.render_state == unsafe { nil } {
		return PtyVtSnapshot{
			backend: legacy_pty_vt_backend_name()
			cols:    b.cols
			rows:    b.rows
		}
	}
	b.render_state.update(b.term) or {}
	colors := b.render_state.colors() or { libghostty.RenderColors{} }
	rcursor := b.render_state.cursor() or { libghostty.RenderCursor{} }
	cursor_style := match rcursor.visual_style {
		.bar { 'bar' }
		.underline { 'underline' }
		.block_hollow { 'block_hollow' }
		else { 'block' }
	}
	cx := if rcursor.viewport_has_value {
		int(rcursor.viewport_x)
	} else {
		int(b.term.cursor_x() or { 0 })
	}
	cy := if rcursor.viewport_has_value {
		int(rcursor.viewport_y)
	} else {
		int(b.term.cursor_y() or { 0 })
	}
	active_scr := b.term.active_screen() or { libghostty.Screen.primary }
	screen_str := if active_scr == .alternate { 'alternate' } else { 'primary' }
	scrollback_rows := int(b.term.scrollback_rows() or { 0 })
	total_rows := int(b.term.total_rows() or { uint(b.rows) })
	rows_data := if include_cells {
		collect_ghostty_render_rows(mut b.render_state) or { []PtyVtRow{} }
	} else {
		[]PtyVtRow{}
	}

	return PtyVtSnapshot{
		backend:         legacy_pty_vt_backend_name()
		cols:            int(b.term.cols() or { u16(b.cols) })
		rows:            int(b.term.rows() or { u16(b.rows) })
		screen:          screen_str
		scrollback_rows: scrollback_rows
		total_rows:      total_rows
		title:           b.current_title()
		pwd:             b.current_pwd()
		fg_default:      colors.foreground.hex()
		bg_default:      colors.background.hex()
		cursor:          PtyVtCursor{
			x:        cx
			y:        cy
			visible:  rcursor.visible
			blinking: rcursor.blinking
			style:    cursor_style
		}
		plain_text:      b.format('plain')
		vt_sequence:     b.format('vt')
		rows_data:       rows_data
		osc_events:      b.osc_events.clone()
	}
}

fn (mut b LegacyPtyVtBackend) snapshot_diff(since_seq u64, include_cells bool) PtyVtSnapshot {
	_ = since_seq
	mut snap := b.snapshot(include_cells)
	snap.diff_only = true
	mut dirty := []int{cap: snap.rows}
	for r in 0 .. snap.rows {
		dirty << r
	}
	snap.dirty_rows = dirty
	return snap
}

fn (mut b LegacyPtyVtBackend) encode_key(input PtyVtKeyInput) ![]u8 {
	if b.term == unsafe { nil } || b.key_encoder == unsafe { nil } {
		return error('libghostty key encoder unavailable')
	}
	b.key_encoder.set_from_terminal(b.term)!
	norm_key := normalize_vt_key_name(input.key)
	parsed_key := if norm_key != '' {
		libghostty.parse_key(norm_key) or { libghostty.Key.unidentified }
	} else {
		libghostty.Key.unidentified
	}
	action := match input.action {
		'release' { libghostty.KeyAction.release }
		'repeat' { libghostty.KeyAction.repeat }
		else { libghostty.KeyAction.press }
	}
	mut norm_mods := []string{}
	for m in input.mods {
		nm := normalize_vt_mod_name(m)
		if nm != '' {
			norm_mods << nm
		}
	}
	mods := if norm_mods.len > 0 {
		libghostty.parse_mods(norm_mods.join('+'))!
	} else {
		libghostty.Mods.empty()
	}
	mut ev := libghostty.KeyEvent.new(
		action:    action
		key:       parsed_key
		mods:      mods
		composing: input.composing
		utf8:      input.utf8
	)!
	defer { ev.free() }
	if input.unshifted_codepoint > 0 {
		ev.set_unshifted_codepoint(rune(input.unshifted_codepoint))!
	}
	return b.key_encoder.encode(ev)
}

fn (mut b LegacyPtyVtBackend) free() {
	if b.key_encoder != unsafe { nil } {
		b.key_encoder.free()
		b.key_encoder = unsafe { nil }
	}
	if b.render_state != unsafe { nil } {
		b.render_state.free()
		b.render_state = unsafe { nil }
	}
	if b.term != unsafe { nil } {
		b.term.free()
		b.term = unsafe { nil }
	}
	b.pending_replies.clear()
}
