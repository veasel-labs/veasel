module main

import sync
import x.json2

pub const max_pty_vt_osc_events = 64
pub const default_vt_cols = 120
pub const default_vt_rows = 30

pub type PtyVtWriteBackFn = fn (data []u8)

pub struct PtyVtCell {
pub:
	x             int
	text          string
	fg            string
	bg            string
	bold          bool
	italic        bool
	underline     bool
	faint         bool
	inverse       bool
	strikethrough bool
	selected      bool
}

pub fn sanitize_utf8_string(raw string) string {
	if raw.len == 0 {
		return raw
	}
	mut i := 0
	mut valid := true
	for i < raw.len {
		b0 := raw[i]
		if b0 < 0x80 {
			i++
			continue
		}
		if b0 >= 0xc2 && b0 <= 0xdf {
			if i + 1 < raw.len && (raw[i + 1] & 0xc0) == 0x80 {
				i += 2
				continue
			}
		} else if b0 >= 0xe0 && b0 <= 0xef {
			if i + 2 < raw.len {
				b1 := raw[i + 1]
				b2 := raw[i + 2]
				ok_b1 := if b0 == 0xe0 {
					b1 >= 0xa0 && b1 <= 0xbf
				} else if b0 == 0xed {
					b1 >= 0x80 && b1 <= 0x9f
				} else {
					(b1 & 0xc0) == 0x80
				}
				if ok_b1 && (b2 & 0xc0) == 0x80 {
					i += 3
					continue
				}
			}
		} else if b0 >= 0xf0 && b0 <= 0xf4 {
			if i + 3 < raw.len {
				b1 := raw[i + 1]
				b2 := raw[i + 2]
				b3 := raw[i + 3]
				ok_b1 := if b0 == 0xf0 {
					b1 >= 0x90 && b1 <= 0xbf
				} else if b0 == 0xf4 {
					b1 >= 0x80 && b1 <= 0x8f
				} else {
					(b1 & 0xc0) == 0x80
				}
				if ok_b1 && (b2 & 0xc0) == 0x80 && (b3 & 0xc0) == 0x80 {
					i += 4
					continue
				}
			}
		}
		valid = false
		break
	}
	if valid {
		return raw
	}
	mut out := []u8{cap: raw.len + 16}
	i = 0
	for i < raw.len {
		b0 := raw[i]
		if b0 < 0x80 {
			out << b0
			i++
			continue
		}
		if b0 >= 0xc2 && b0 <= 0xdf && i + 1 < raw.len && (raw[i + 1] & 0xc0) == 0x80 {
			out << b0
			out << raw[i + 1]
			i += 2
			continue
		}
		if b0 >= 0xe0 && b0 <= 0xef && i + 2 < raw.len {
			b1 := raw[i + 1]
			b2 := raw[i + 2]
			ok_b1 := if b0 == 0xe0 {
				b1 >= 0xa0 && b1 <= 0xbf
			} else if b0 == 0xed {
				b1 >= 0x80 && b1 <= 0x9f
			} else {
				(b1 & 0xc0) == 0x80
			}
			if ok_b1 && (b2 & 0xc0) == 0x80 {
				out << b0
				out << b1
				out << b2
				i += 3
				continue
			}
		}
		if b0 >= 0xf0 && b0 <= 0xf4 && i + 3 < raw.len {
			b1 := raw[i + 1]
			b2 := raw[i + 2]
			b3 := raw[i + 3]
			ok_b1 := if b0 == 0xf0 {
				b1 >= 0x90 && b1 <= 0xbf
			} else if b0 == 0xf4 {
				b1 >= 0x80 && b1 <= 0x8f
			} else {
				(b1 & 0xc0) == 0x80
			}
			if ok_b1 && (b2 & 0xc0) == 0x80 && (b3 & 0xc0) == 0x80 {
				out << b0
				out << b1
				out << b2
				out << b3
				i += 4
				continue
			}
		}
		out << u8(0xef)
		out << u8(0xbf)
		out << u8(0xbd)
		i++
	}
	return out.bytestr()
}

pub fn (c PtyVtCell) to_json() string {
	return '{"x":${c.x},"text":${json2.encode(sanitize_utf8_string(c.text))},"fg":${json2.encode(c.fg)},"bg":${json2.encode(c.bg)},"bold":${c.bold},"italic":${c.italic},"underline":${c.underline},"faint":${c.faint},"inverse":${c.inverse},"strikethrough":${c.strikethrough},"selected":${c.selected}}'
}

pub struct PtyVtRow {
pub:
	y     int
	text  string
	cells []PtyVtCell
}

pub fn (r PtyVtRow) to_json() string {
	mut cell_parts := []string{cap: r.cells.len}
	for cell in r.cells {
		cell_parts << cell.to_json()
	}
	return '{"y":${r.y},"text":${json2.encode(sanitize_utf8_string(r.text))},"cells":[${cell_parts.join(',')}]}'
}

pub struct PtyVtCursor {
pub:
	x        int
	y        int
	visible  bool = true
	blinking bool
	style    string = 'block'
}

pub fn (c PtyVtCursor) to_json() string {
	return '{"x":${c.x},"y":${c.y},"visible":${c.visible},"blinking":${c.blinking},"style":${json2.encode(c.style)}}'
}

pub struct PtyVtOscEvent {
pub:
	kind  string
	value string
	title string
	body  string
}

pub fn (ev PtyVtOscEvent) to_json() string {
	return '{"kind":${json2.encode(sanitize_utf8_string(ev.kind))},"value":${json2.encode(sanitize_utf8_string(ev.value))},"title":${json2.encode(sanitize_utf8_string(ev.title))},"body":${json2.encode(sanitize_utf8_string(ev.body))}}'
}

pub struct PtyVtSnapshot {
pub mut:
	backend         string
	seq             u64
	cols            int
	rows            int
	screen          string = 'primary'
	scrollback_rows int
	total_rows      int
	title           string
	pwd             string
	fg_default      string
	bg_default      string
	cursor          PtyVtCursor
	plain_text      string
	vt_sequence     string
	rows_data       []PtyVtRow
	osc_events      []PtyVtOscEvent
}

pub fn (s PtyVtSnapshot) to_json() string {
	mut row_parts := []string{cap: s.rows_data.len}
	for r in s.rows_data {
		row_parts << r.to_json()
	}
	mut osc_parts := []string{cap: s.osc_events.len}
	for ev in s.osc_events {
		osc_parts << ev.to_json()
	}
	mut fields := []string{cap: 16}
	fields << '"backend":${json2.encode(s.backend)}'
	fields << '"seq":${s.seq}'
	fields << '"cols":${s.cols}'
	fields << '"rows":${s.rows}'
	fields << '"screen":${json2.encode(s.screen)}'
	fields << '"scrollbackRows":${s.scrollback_rows}'
	fields << '"totalRows":${s.total_rows}'
	fields << '"title":${json2.encode(sanitize_utf8_string(s.title))}'
	fields << '"pwd":${json2.encode(sanitize_utf8_string(s.pwd))}'
	fields << '"fgDefault":${json2.encode(s.fg_default)}'
	fields << '"bgDefault":${json2.encode(s.bg_default)}'
	fields << '"cursor":${s.cursor.to_json()}'
	fields << '"plainText":${json2.encode(sanitize_utf8_string(s.plain_text))}'
	fields << '"vtSequence":${json2.encode(sanitize_utf8_string(s.vt_sequence))}'
	fields << '"rowsData":[${row_parts.join(',')}]'
	fields << '"oscEvents":[${osc_parts.join(',')}]'
	return '{${fields.join(',')}}'
}

pub struct PtyVtKeyInput {
pub:
	key                 string
	action              string = 'press'
	mods                []string
	utf8                string
	composing           bool
	unshifted_codepoint int
}

@[heap]
pub struct PtyVtEmulator {
pub mut:
	mu       &sync.Mutex      = sync.new_mutex()
	backend  &PtyVtBackend    = unsafe { nil }
	write_cb PtyVtWriteBackFn = unsafe { nil }
	seq      u64
	closed   bool
}

pub fn new_pty_vt_emulator(cols int, rows int, write_cb PtyVtWriteBackFn) &PtyVtEmulator {
	c := clamp_vt_dim(cols, default_vt_cols, 500)
	r := clamp_vt_dim(rows, default_vt_rows, 200)
	return &PtyVtEmulator{
		backend:  new_pty_vt_backend(c, r)
		write_cb: write_cb
	}
}

pub fn (mut e PtyVtEmulator) write(data string) u64 {
	return e.write_bytes(data.bytes())
}

pub fn (mut e PtyVtEmulator) write_bytes(data []u8) u64 {
	if data.len == 0 {
		e.mu.lock()
		seq := e.seq
		e.mu.unlock()
		return seq
	}
	e.mu.lock()
	if e.closed || e.backend == unsafe { nil } {
		seq := e.seq
		e.mu.unlock()
		return seq
	}
	e.backend.write_bytes(data)
	e.seq++
	seq := e.seq
	replies := e.backend.drain_pty_replies()
	cb := e.write_cb
	e.mu.unlock()
	if cb != unsafe { nil } {
		for reply in replies {
			if reply.len > 0 {
				cb(reply)
			}
		}
	}
	return seq
}

pub fn (mut e PtyVtEmulator) resize(cols int, rows int) bool {
	if cols <= 0 || rows <= 0 {
		return false
	}
	c := clamp_vt_dim(cols, default_vt_cols, 500)
	r := clamp_vt_dim(rows, default_vt_rows, 200)
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return false
	}
	return e.backend.resize(c, r)
}

pub fn (mut e PtyVtEmulator) snapshot(include_cells bool) PtyVtSnapshot {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return PtyVtSnapshot{
			backend: pty_vt_backend_name()
			seq:     e.seq
		}
	}
	mut snap := e.backend.snapshot(include_cells)
	snap.seq = e.seq
	return snap
}

pub fn (mut e PtyVtEmulator) format(fmt string) string {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return ''
	}
	return e.backend.format(fmt)
}

pub fn (mut e PtyVtEmulator) encode_key(input PtyVtKeyInput) ![]u8 {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return error('terminal emulator is closed')
	}
	return e.backend.encode_key(input)
}

pub fn (mut e PtyVtEmulator) title() string {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return ''
	}
	return e.backend.current_title()
}

pub fn (mut e PtyVtEmulator) pwd() string {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return ''
	}
	return e.backend.current_pwd()
}

pub fn (mut e PtyVtEmulator) osc_events() []PtyVtOscEvent {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed || e.backend == unsafe { nil } {
		return []PtyVtOscEvent{}
	}
	return e.backend.osc_events.clone()
}

pub fn (mut e PtyVtEmulator) current_seq() u64 {
	e.mu.lock()
	defer { e.mu.unlock() }
	return e.seq
}

pub fn (mut e PtyVtEmulator) close() {
	e.mu.lock()
	defer { e.mu.unlock() }
	if e.closed {
		return
	}
	e.closed = true
	if e.backend != unsafe { nil } {
		e.backend.free()
		e.backend = unsafe { nil }
	}
}

fn clamp_vt_dim(val int, fallback int, max_val int) int {
	if val <= 0 {
		return fallback
	}
	if val > max_val {
		return max_val
	}
	return val
}

pub fn normalize_vt_key_name(raw string) string {
	trimmed := raw.trim_space()
	if trimmed == '' {
		return ''
	}
	if raw == ' ' {
		return 'space'
	}
	lower := trimmed.to_lower()
	match lower {
		'enter', 'return', '\r', '\n' { return 'enter' }
		'escape', 'esc' { return 'escape' }
		'backspace' { return 'backspace' }
		'tab' { return 'tab' }
		'space' { return 'space' }
		'delete', 'del' { return 'delete' }
		'insert', 'ins' { return 'insert' }
		'home' { return 'home' }
		'end' { return 'end' }
		'pageup', 'page_up' { return 'page_up' }
		'pagedown', 'page_down' { return 'page_down' }
		'arrowup', 'arrow_up', 'up' { return 'arrow_up' }
		'arrowdown', 'arrow_down', 'down' { return 'arrow_down' }
		'arrowleft', 'arrow_left', 'left' { return 'arrow_left' }
		'arrowright', 'arrow_right', 'right' { return 'arrow_right' }
		'minus', '-' { return 'minus' }
		'equal', '=' { return 'equal' }
		'bracketleft', '[' { return 'bracket_left' }
		'bracketright', ']' { return 'bracket_right' }
		'backslash', '\\' { return 'backslash' }
		'semicolon', ';' { return 'semicolon' }
		'quote', "'" { return 'quote' }
		'backquote', '`' { return 'backquote' }
		'comma', ',' { return 'comma' }
		'period', '.' { return 'period' }
		'slash', '/' { return 'slash' }
		else {}
	}
	if lower.len == 1 {
		ch := lower[0]
		if ch >= `a` && ch <= `z` {
			return 'key_${lower}'
		}
		if ch >= `0` && ch <= `9` {
			return 'digit_${lower}'
		}
	}
	if lower.len == 4 && lower.starts_with('key') {
		ch := lower[3]
		if ch >= `a` && ch <= `z` {
			return 'key_${lower[3..4]}'
		}
	}
	if lower.len == 6 && lower.starts_with('digit') {
		ch := lower[5]
		if ch >= `0` && ch <= `9` {
			return 'digit_${lower[5..6]}'
		}
	}
	return lower
}

pub fn normalize_vt_mod_name(raw string) string {
	lower := raw.trim_space().to_lower()
	match lower {
		'shift' { return 'shift' }
		'ctrl', 'control' { return 'ctrl' }
		'alt', 'opt', 'option' { return 'alt' }
		'super', 'meta', 'cmd', 'command', 'win' { return 'super' }
		'caps_lock', 'capslock' { return 'caps_lock' }
		'num_lock', 'numlock' { return 'num_lock' }
		else { return lower }
	}
}
