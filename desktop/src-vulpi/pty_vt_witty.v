module main

import strings

const max_witty_raw_vt_bytes = 256 * 1024
const max_witty_scrollback_lines = 10_000
const max_witty_csi_params = 32
const max_witty_combining_bytes = 16

const witty_flag_bold = u16(1 << 0)
const witty_flag_italic = u16(1 << 1)
const witty_flag_underline = u16(1 << 2)
const witty_flag_faint = u16(1 << 3)
const witty_flag_inverse = u16(1 << 4)
const witty_flag_strikethrough = u16(1 << 5)
const witty_flag_overline = u16(1 << 6)
const witty_flag_blink = u16(1 << 7)
const witty_flag_invisible = u16(1 << 8)

const witty_color_tag_palette = u32(0x01000000)
const witty_color_tag_rgb = u32(0x02000000)
const witty_color_mask_tag = u32(0xff000000)
const witty_color_mask_val = u32(0x00ffffff)

const witty_default_fg_hex = '#e9e1cf'
const witty_default_bg_hex = '#161510'

const witty_ansi_16_palette = [
	'#161510',
	'#e07a62',
	'#39ff9b',
	'#d4a94b',
	'#7fa8c4',
	'#b894b8',
	'#7fb8ad',
	'#e9e1cf',
	'#6a6252',
	'#ec9a84',
	'#39ff9b',
	'#e6c070',
	'#9cc0d8',
	'#d0add0',
	'#9cd0c6',
	'#fcf7ec',
]

struct WittyStyle {
mut:
	fg       u32
	bg       u32
	flags    u16
	ul_style u8
}

struct WittyCell {
mut:
	cp    u32
	width u8
	style WittyStyle
}

struct WittyScrollbackLine {
	text    string
	wrapped bool
}

struct WittyScrollbackRing {
mut:
	items []WittyScrollbackLine
	head  int
	count int
	cap   int
}

fn new_witty_scrollback_ring(capacity int) WittyScrollbackRing {
	return WittyScrollbackRing{
		items: []WittyScrollbackLine{}
		cap:   if capacity > 0 { capacity } else { max_witty_scrollback_lines }
	}
}

fn (mut r WittyScrollbackRing) push(line WittyScrollbackLine) {
	if r.items.len < r.cap {
		r.items << line
		r.count = r.items.len
		return
	}
	r.items[r.head] = line
	r.head = (r.head + 1) % r.cap
	r.count = r.cap
}

fn (r &WittyScrollbackRing) len() int {
	return r.count
}

fn (r &WittyScrollbackRing) at(idx int) WittyScrollbackLine {
	if idx < 0 || idx >= r.count {
		return WittyScrollbackLine{}
	}
	if r.items.len < r.cap {
		return r.items[idx]
	}
	return r.items[(r.head + idx) % r.cap]
}

fn (mut r WittyScrollbackRing) pop_last() ?WittyScrollbackLine {
	if r.count == 0 {
		return none
	}
	if r.items.len < r.cap {
		line := r.items.pop()
		r.count = r.items.len
		return line
	}
	last_idx := (r.head + r.count - 1) % r.cap
	line := r.items[last_idx]
	r.items[last_idx] = WittyScrollbackLine{}
	r.count--
	return line
}

fn (mut r WittyScrollbackRing) clear() {
	r.items.clear()
	r.head = 0
	r.count = 0
}

struct WittyByteRing {
mut:
	buf   []u8
	write int
	count int
	cap   int
}

fn new_witty_byte_ring(capacity int) WittyByteRing {
	return WittyByteRing{
		buf: []u8{len: capacity}
		cap: capacity
	}
}

fn (mut r WittyByteRing) append(data []u8) {
	if data.len == 0 || r.cap <= 0 {
		return
	}
	if data.len >= r.cap {
		start := data.len - r.cap
		unsafe {
			vmemcpy(r.buf.data, &data[start], r.cap)
		}
		r.write = 0
		r.count = r.cap
		return
	}
	first := if r.cap - r.write < data.len { r.cap - r.write } else { data.len }
	unsafe {
		vmemcpy(&r.buf[r.write], data.data, first)
	}
	rem := data.len - first
	if rem > 0 {
		unsafe {
			vmemcpy(r.buf.data, &data[first], rem)
		}
	}
	r.write = (r.write + data.len) % r.cap
	if r.count + data.len >= r.cap {
		r.count = r.cap
	} else {
		r.count += data.len
	}
}

fn (r &WittyByteRing) to_sanitized_string() string {
	if r.count == 0 {
		return ''
	}
	mut out := []u8{len: r.count}
	if r.count < r.cap {
		unsafe {
			vmemcpy(out.data, r.buf.data, r.count)
		}
	} else {
		tail := r.cap - r.write
		unsafe {
			vmemcpy(out.data, &r.buf[r.write], tail)
			if r.write > 0 {
				vmemcpy(&out[tail], r.buf.data, r.write)
			}
		}
		// Skip leading UTF-8 continuation bytes if wrap split a codepoint.
		mut skip := 0
		for skip < out.len && (out[skip] & 0xc0) == 0x80 {
			skip++
		}
		if skip > 0 {
			return sanitize_utf8_string(out[skip..].bytestr())
		}
	}
	return sanitize_utf8_string(out.bytestr())
}

fn (mut r WittyByteRing) clear() {
	r.write = 0
	r.count = 0
}

enum WittyParseState {
	ground
	esc
	esc_intermediate
	csi
	osc
	osc_esc
	dcs_skip
	dcs_esc
}

struct WittyScreenState {
mut:
	cells         []WittyCell
	row_wrapped   []bool
	row_dirty_seq []u64
	combining     map[u64]string
	has_combining bool
}

fn new_witty_screen(cols int, rows int) WittyScreenState {
	return WittyScreenState{
		cells:         []WittyCell{len: cols * rows}
		row_wrapped:   []bool{len: rows}
		row_dirty_seq: []u64{len: rows}
	}
}

@[heap]
struct WittyVtBackend {
mut:
	lib                &C.VeaselWittyLib = unsafe { nil }
	owns_lib           bool
	lib_path           string
	sgr_parser         voidptr              = unsafe { nil }
	osc_parser         voidptr              = unsafe { nil }
	key_ctx            &C.VeaselWittyKeyCtx = unsafe { nil }
	cols               int
	rows               int
	seq                u64
	title              string
	pwd                string
	alt_screen         bool
	autowrap           bool = true
	pending_wrap       bool
	cursor_app_mode    bool
	bracketed_paste    bool
	sync_output        bool
	alt_esc_prefix     bool = true
	modify_other_keys  bool
	kitty_flags_stack  []u8
	cursor_visible     bool   = true
	cursor_style       string = 'block'
	cursor_x           int
	cursor_y           int
	saved_x            int
	saved_y            int
	saved_style        WittyStyle
	saved_pending_wrap bool
	scroll_top         int
	scroll_bottom      int
	primary            WittyScreenState
	alt                WittyScreenState
	scrollback         WittyScrollbackRing
	raw_vt             WittyByteRing
	style              WittyStyle
	parse_state        WittyParseState = .ground
	seq_buf            []u8
	utf8_buf           [4]u8
	utf8_len           int
	utf8_need          int
	osc_events         []PtyVtOscEvent
	pending_replies    [][]u8
}

fn new_witty_vt_backend(cols int, rows int, explicit_lib_path string, allow_builtin bool) !(WittyVtBackendPtr, string) {
	lib, info, owns := witty_vt_acquire_lib(explicit_lib_path)
	if lib == unsafe { nil } && !allow_builtin {
		return error(if info.error_message != '' {
			info.error_message
		} else {
			'libwitty-vt unavailable'
		})
	}
	mut b := &WittyVtBackend{
		lib:           lib
		owns_lib:      owns
		lib_path:      info.library_path
		cols:          cols
		rows:          rows
		scroll_top:    0
		scroll_bottom: rows - 1
		primary:       new_witty_screen(cols, rows)
		alt:           new_witty_screen(cols, rows)
		scrollback:    new_witty_scrollback_ring(max_witty_scrollback_lines)
		raw_vt:        new_witty_byte_ring(max_witty_raw_vt_bytes)
		seq_buf:       []u8{cap: 256}
	}
	if lib != unsafe { nil } {
		b.sgr_parser = C.veasel_witty_sgr_new(lib)
		b.osc_parser = C.veasel_witty_osc_new(lib)
		b.key_ctx = C.veasel_witty_key_ctx_new(lib)
		if b.sgr_parser == unsafe { nil } || b.osc_parser == unsafe { nil }
			|| b.key_ctx == unsafe { nil } {
			b.free()
			return error('failed to allocate libwitty-vt parser handles')
		}
	}
	return WittyVtBackendPtr{
		ptr: b
	}, info.library_path
}

struct WittyVtBackendPtr {
mut:
	ptr &WittyVtBackend
}

fn (b &WittyVtBackend) backend_name() string {
	return if b.lib != unsafe { nil } { 'witty-vt' } else { 'witty-vt-native' }
}

fn (b &WittyVtBackend) current_kitty_flags() u8 {
	if b.kitty_flags_stack.len == 0 {
		return 0
	}
	return b.kitty_flags_stack[b.kitty_flags_stack.len - 1]
}

fn witty_cell_key(row int, col int) u64 {
	return (u64(row) << 32) | u64(col)
}

fn witty_color_to_hex(packed u32, default_hex string) string {
	if packed == 0 {
		return default_hex
	}
	tag := packed & witty_color_mask_tag
	val := packed & witty_color_mask_val
	if tag == witty_color_tag_palette {
		return witty_xterm_256_hex(int(val))
	}
	if tag == witty_color_tag_rgb {
		r := u8((val >> 16) & 0xff)
		g := u8((val >> 8) & 0xff)
		bl := u8(val & 0xff)
		return '#${r:02x}${g:02x}${bl:02x}'
	}
	return default_hex
}

fn witty_xterm_256_hex(idx int) string {
	if idx >= 0 && idx < 16 {
		return witty_ansi_16_palette[idx]
	}
	if idx >= 16 && idx < 232 {
		v := idx - 16
		r := (v / 36) % 6
		g := (v / 6) % 6
		bl := v % 6
		steps := [0, 95, 135, 175, 215, 255]
		return '#${u8(steps[r]):02x}${u8(steps[g]):02x}${u8(steps[bl]):02x}'
	}
	if idx >= 232 && idx <= 255 {
		gray := u8(8 + (idx - 232) * 10)
		return '#${gray:02x}${gray:02x}${gray:02x}'
	}
	return ''
}

fn witty_encode_rgb(r u8, g u8, bl u8) u32 {
	return witty_color_tag_rgb | (u32(r) << 16) | (u32(g) << 8) | u32(bl)
}

fn witty_encode_palette(idx int) u32 {
	clamped := if idx < 0 {
		0
	} else if idx > 255 {
		255
	} else {
		idx
	}
	return witty_color_tag_palette | u32(clamped)
}

fn witty_rune_width(cp u32) int {
	if cp == 0 || cp < 0x20 || (cp >= 0x7f && cp < 0xa0) {
		return 0
	}
	if cp < 0x0300 {
		return if cp == 0x00ad { 0 } else { 1 }
	}
	// Combining marks, variation selectors, and zero-width formatters.
	if (cp >= 0x0300 && cp <= 0x036f) || (cp >= 0x1ab0 && cp <= 0x1aff)
		|| (cp >= 0x1dc0 && cp <= 0x1dff) || (cp >= 0x200b && cp <= 0x200f)
		|| (cp >= 0x20d0 && cp <= 0x20ff) || (cp >= 0xfe00 && cp <= 0xfe0f)
		|| (cp >= 0xfe20 && cp <= 0xfe2f) || cp == 0xfeff || (cp >= 0xe0100 && cp <= 0xe01ef) {
		return 0
	}
	// East Asian Wide / Fullwidth and Emoji presentation blocks.
	if (cp >= 0x1100 && cp <= 0x115f) || cp == 0x231a || cp == 0x231b
		|| (cp >= 0x23e9 && cp <= 0x23f3) || (cp >= 0x23f8 && cp <= 0x23fa)
		|| (cp >= 0x25fd && cp <= 0x25fe) || (cp >= 0x2600 && cp <= 0x27bf)
		|| cp == 0x2b50 || cp == 0x2b55 || (cp >= 0x2e80 && cp <= 0xa4cf && cp != 0x303f)
		|| (cp >= 0xac00 && cp <= 0xd7a3) || (cp >= 0xf900 && cp <= 0xfaff)
		|| (cp >= 0xfe10 && cp <= 0xfe19) || (cp >= 0xfe30 && cp <= 0xfe6f)
		|| (cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6)
		|| (cp >= 0x1f004 && cp <= 0x1f9ff) || (cp >= 0x1fa00 && cp <= 0x1faff)
		|| (cp >= 0x20000 && cp <= 0x3fffd) {
		return 2
	}
	return 1
}

fn witty_decode_utf8(buf [4]u8, n int) u32 {
	if n == 1 {
		return u32(buf[0])
	}
	if n == 2 {
		return ((u32(buf[0]) & 0x1f) << 6) | (u32(buf[1]) & 0x3f)
	}
	if n == 3 {
		return ((u32(buf[0]) & 0x0f) << 12) | ((u32(buf[1]) & 0x3f) << 6) | (u32(buf[2]) & 0x3f)
	}
	if n == 4 {
		return ((u32(buf[0]) & 0x07) << 18) | ((u32(buf[1]) & 0x3f) << 12) | ((u32(buf[2]) & 0x3f) << 6) | (u32(buf[3]) & 0x3f)
	}
	return 0xfffd
}

fn witty_utf8_expected(first u8) int {
	if first < 0x80 {
		return 1
	}
	if (first & 0xe0) == 0xc0 {
		return 2
	}
	if (first & 0xf0) == 0xe0 {
		return 3
	}
	if (first & 0xf8) == 0xf0 {
		return 4
	}
	return 1
}

fn witty_append_utf8(mut sb strings.Builder, cp u32) {
	if cp < 0x80 {
		sb.write_u8(u8(cp))
		return
	}
	if cp < 0x800 {
		sb.write_u8(u8(0xc0 | (cp >> 6)))
		sb.write_u8(u8(0x80 | (cp & 0x3f)))
		return
	}
	if cp < 0x10000 {
		sb.write_u8(u8(0xe0 | (cp >> 12)))
		sb.write_u8(u8(0x80 | ((cp >> 6) & 0x3f)))
		sb.write_u8(u8(0x80 | (cp & 0x3f)))
		return
	}
	if cp <= 0x10ffff {
		sb.write_u8(u8(0xf0 | (cp >> 18)))
		sb.write_u8(u8(0x80 | ((cp >> 12) & 0x3f)))
		sb.write_u8(u8(0x80 | ((cp >> 6) & 0x3f)))
		sb.write_u8(u8(0x80 | (cp & 0x3f)))
		return
	}
	sb.write_u8(0xef)
	sb.write_u8(0xbf)
	sb.write_u8(0xbd)
}

fn witty_cell_text(cell WittyCell, row int, col int, screen &WittyScreenState) string {
	if cell.cp == 0 {
		return ''
	}
	mut sb := strings.new_builder(8)
	witty_append_utf8(mut sb, cell.cp)
	if screen.has_combining {
		if extra := screen.combining[witty_cell_key(row, col)] {
			sb.write_string(extra)
		}
	}
	return sb.str()
}

fn witty_row_text(screen &WittyScreenState, cols int, row int) string {
	base := row * cols
	mut last_non_empty := -1
	mut ascii_only := !screen.has_combining
	for c in 0 .. cols {
		cp := screen.cells[base + c].cp
		if cp != 0 {
			last_non_empty = c
			if cp >= 0x80 {
				ascii_only = false
			}
		}
	}
	if last_non_empty < 0 {
		return ''
	}
	if ascii_only {
		// Trim trailing spaces directly before allocating.
		for last_non_empty >= 0 {
			cp := screen.cells[base + last_non_empty].cp
			if cp == 0 || cp == ` ` {
				last_non_empty--
			} else {
				break
			}
		}
		if last_non_empty < 0 {
			return ''
		}
		n := last_non_empty + 1
		mut buf := []u8{len: n}
		for c in 0 .. n {
			cp := screen.cells[base + c].cp
			buf[c] = if cp == 0 { ` ` } else { u8(cp) }
		}
		return buf.bytestr()
	}
	mut sb := strings.new_builder(last_non_empty + 8)
	for c in 0 .. last_non_empty + 1 {
		cell := screen.cells[base + c]
		if cell.cp == 0 {
			// Skip spacer cell immediately following a wide glyph.
			if c > 0 && screen.cells[base + c - 1].width == 2 {
				continue
			}
			sb.write_u8(` `)
		} else {
			witty_append_utf8(mut sb, cell.cp)
			if screen.has_combining {
				if extra := screen.combining[witty_cell_key(row, c)] {
					sb.write_string(extra)
				}
			}
		}
	}
	return sb.str().trim_right(' ')
}

fn (mut b WittyVtBackend) active_screen_mut() &WittyScreenState {
	return if b.alt_screen { &b.alt } else { &b.primary }
}

fn (b &WittyVtBackend) active_screen_ref() &WittyScreenState {
	return if b.alt_screen { &b.alt } else { &b.primary }
}

fn (mut b WittyVtBackend) mark_row_dirty(row int) {
	if row < 0 || row >= b.rows {
		return
	}
	mut scr := b.active_screen_mut()
	scr.row_dirty_seq[row] = b.seq
}

fn (mut b WittyVtBackend) mark_all_dirty() {
	mut scr := b.active_screen_mut()
	for r in 0 .. b.rows {
		scr.row_dirty_seq[r] = b.seq
	}
}

fn (mut b WittyVtBackend) clear_combining_range(row int, from_col int, to_col int) {
	mut scr := b.active_screen_mut()
	if !scr.has_combining {
		return
	}
	for c in from_col .. to_col {
		scr.combining.delete(witty_cell_key(row, c))
	}
	if scr.combining.len == 0 {
		scr.has_combining = false
	}
}

fn (mut b WittyVtBackend) clear_row_cells(row int, from_col int, to_col int) {
	if row < 0 || row >= b.rows {
		return
	}
	start := if from_col < 0 { 0 } else { from_col }
	end := if to_col > b.cols { b.cols } else { to_col }
	if start >= end {
		return
	}
	mut scr := b.active_screen_mut()
	base := row * b.cols
	if b.style.bg == 0 {
		unsafe {
			vmemset(&scr.cells[base + start], 0, (end - start) * int(sizeof(WittyCell)))
		}
	} else {
		blank := WittyCell{
			style: WittyStyle{
				bg: b.style.bg
			}
		}
		for c in start .. end {
			scr.cells[base + c] = blank
		}
	}
	if scr.has_combining {
		b.clear_combining_range(row, start, end)
	}
	if end == b.cols {
		scr.row_wrapped[row] = false
	}
	scr.row_dirty_seq[row] = b.seq
}

fn (mut b WittyVtBackend) scroll_region_up(top int, bottom int, count int) {
	if top < 0 || bottom >= b.rows || top > bottom || count <= 0 {
		return
	}
	n := if count > bottom - top + 1 { bottom - top + 1 } else { count }
	mut scr := b.active_screen_mut()
	full_screen := !b.alt_screen && top == 0 && bottom == b.rows - 1

	for i in 0 .. n {
		if full_screen {
			b.scrollback.push(WittyScrollbackLine{
				text:    witty_row_text(scr, b.cols, i)
				wrapped: scr.row_wrapped[i]
			})
		}
	}

	remaining := (bottom - top + 1) - n
	if remaining > 0 {
		dst_idx := top * b.cols
		src_idx := (top + n) * b.cols
		unsafe {
			C.memmove(&scr.cells[dst_idx], &scr.cells[src_idx], uint(remaining * b.cols) * sizeof(WittyCell))
		}
		for r in 0 .. remaining {
			scr.row_wrapped[top + r] = scr.row_wrapped[top + n + r]
		}
	}
	if scr.has_combining {
		mut next_comb := map[u64]string{}
		for k, v in scr.combining {
			r := int(k >> 32)
			c := int(k & 0xffffffff)
			if r < top || r > bottom {
				next_comb[k] = v
			} else if r >= top + n {
				next_comb[witty_cell_key(r - n, c)] = v
			}
		}
		scr.combining = next_comb.move()
		scr.has_combining = scr.combining.len > 0
	}
	for r in bottom - n + 1 .. bottom + 1 {
		b.clear_row_cells(r, 0, b.cols)
		scr.row_wrapped[r] = false
	}
	for r in top .. bottom + 1 {
		scr.row_dirty_seq[r] = b.seq
	}
}

fn (mut b WittyVtBackend) scroll_region_down(top int, bottom int, count int) {
	if top < 0 || bottom >= b.rows || top > bottom || count <= 0 {
		return
	}
	n := if count > bottom - top + 1 { bottom - top + 1 } else { count }
	mut scr := b.active_screen_mut()
	remaining := (bottom - top + 1) - n
	if remaining > 0 {
		dst_idx := (top + n) * b.cols
		src_idx := top * b.cols
		unsafe {
			C.memmove(&scr.cells[dst_idx], &scr.cells[src_idx], uint(remaining * b.cols) * sizeof(WittyCell))
		}
		for r := remaining - 1; r >= 0; r-- {
			scr.row_wrapped[top + n + r] = scr.row_wrapped[top + r]
		}
	}
	if scr.has_combining {
		mut next_comb := map[u64]string{}
		for k, v in scr.combining {
			r := int(k >> 32)
			c := int(k & 0xffffffff)
			if r < top || r > bottom {
				next_comb[k] = v
			} else if r <= bottom - n {
				next_comb[witty_cell_key(r + n, c)] = v
			}
		}
		scr.combining = next_comb.move()
		scr.has_combining = scr.combining.len > 0
	}
	for r in top .. top + n {
		b.clear_row_cells(r, 0, b.cols)
		scr.row_wrapped[r] = false
	}
	for r in top .. bottom + 1 {
		scr.row_dirty_seq[r] = b.seq
	}
}

fn (mut b WittyVtBackend) newline() {
	b.pending_wrap = false
	if b.cursor_y == b.scroll_bottom {
		b.scroll_region_up(b.scroll_top, b.scroll_bottom, 1)
	} else if b.cursor_y + 1 < b.rows {
		b.cursor_y++
	}
}

fn (mut b WittyVtBackend) reverse_index() {
	b.pending_wrap = false
	if b.cursor_y == b.scroll_top {
		b.scroll_region_down(b.scroll_top, b.scroll_bottom, 1)
	} else if b.cursor_y > 0 {
		b.cursor_y--
	}
}

fn (mut b WittyVtBackend) clear_overlapping_wide(row int, col int) {
	mut scr := b.active_screen_mut()
	base := row * b.cols
	cur := scr.cells[base + col]
	if cur.width == 2 && col + 1 < b.cols {
		scr.cells[base + col + 1] = WittyCell{}
	} else if cur.width == 0 && col > 0 && scr.cells[base + col - 1].width == 2 {
		scr.cells[base + col - 1] = WittyCell{}
	}
}

fn (mut b WittyVtBackend) put_codepoint(cp u32) {
	w := witty_rune_width(cp)
	if w == 0 {
		// Attach combining mark to preceding cell when possible.
		if cp < 0x20 || (cp >= 0x7f && cp < 0xa0) {
			return
		}
		mut target_x := b.cursor_x - 1
		if b.pending_wrap {
			target_x = b.cols - 1
		}
		if target_x >= 0 && target_x < b.cols && b.cursor_y >= 0 && b.cursor_y < b.rows {
			mut scr := b.active_screen_mut()
			base := b.cursor_y * b.cols
			if scr.cells[base + target_x].width == 0 && target_x > 0
				&& scr.cells[base + target_x - 1].width == 2 {
				target_x--
			}
			if scr.cells[base + target_x].cp != 0 {
				key := witty_cell_key(b.cursor_y, target_x)
				existing := scr.combining[key] or { '' }
				if existing.len < max_witty_combining_bytes {
					mut sb := strings.new_builder(existing.len + 4)
					sb.write_string(existing)
					witty_append_utf8(mut sb, cp)
					scr.combining[key] = sb.str()
					scr.has_combining = true
					scr.row_dirty_seq[b.cursor_y] = b.seq
				}
			}
		}
		return
	}

	if b.pending_wrap {
		if b.autowrap {
			mut scr_w := b.active_screen_mut()
			scr_w.row_wrapped[b.cursor_y] = true
			b.cursor_x = 0
			b.newline()
		} else {
			b.pending_wrap = false
			b.cursor_x = b.cols - 1
		}
	}

	if w == 2 && b.cursor_x == b.cols - 1 && b.cols > 1 {
		if b.autowrap {
			mut scr_w := b.active_screen_mut()
			scr_w.cells[b.cursor_y * b.cols + b.cursor_x] = WittyCell{}
			scr_w.row_wrapped[b.cursor_y] = true
			b.cursor_x = 0
			b.newline()
		}
	}

	b.clear_overlapping_wide(b.cursor_y, b.cursor_x)
	if w == 2 && b.cursor_x + 1 < b.cols {
		b.clear_overlapping_wide(b.cursor_y, b.cursor_x + 1)
	}
	mut scr := b.active_screen_mut()
	base := b.cursor_y * b.cols
	if scr.has_combining {
		scr.combining.delete(witty_cell_key(b.cursor_y, b.cursor_x))
	}
	scr.cells[base + b.cursor_x] = WittyCell{
		cp:    cp
		width: u8(w)
		style: b.style
	}
	scr.row_dirty_seq[b.cursor_y] = b.seq

	if w == 2 && b.cursor_x + 1 < b.cols {
		if scr.has_combining {
			scr.combining.delete(witty_cell_key(b.cursor_y, b.cursor_x + 1))
		}
		scr.cells[base + b.cursor_x + 1] = WittyCell{
			cp:    0
			width: 0
			style: b.style
		}
	}

	next_x := b.cursor_x + w
	if next_x >= b.cols {
		if b.autowrap {
			b.cursor_x = b.cols - 1
			b.pending_wrap = true
		} else {
			b.cursor_x = b.cols - 1
		}
	} else {
		b.cursor_x = next_x
	}
}

fn (mut b WittyVtBackend) write_bytes(data []u8) {
	if data.len == 0 {
		return
	}
	b.seq++
	b.raw_vt.append(data)

	mut i := 0
	for i < data.len {
		// Ultra-fast contiguous printable ASCII path when in ground state.
		if b.parse_state == .ground && b.utf8_len == 0 {
			mut scr := b.active_screen_mut()
			for i < data.len {
				byte_val := data[i]
				if byte_val >= 0x20 && byte_val <= 0x7e {
					if b.pending_wrap {
						if b.autowrap {
							scr.row_wrapped[b.cursor_y] = true
							b.cursor_x = 0
							b.newline()
							scr = b.active_screen_mut()
						} else {
							b.pending_wrap = false
							b.cursor_x = b.cols - 1
						}
					}
					idx := b.cursor_y * b.cols + b.cursor_x
					prev := scr.cells[idx]
					if prev.width != 1 {
						b.clear_overlapping_wide(b.cursor_y, b.cursor_x)
					}
					if scr.has_combining {
						scr.combining.delete(witty_cell_key(b.cursor_y, b.cursor_x))
					}
					scr.cells[idx] = WittyCell{
						cp:    u32(byte_val)
						width: 1
						style: b.style
					}
					scr.row_dirty_seq[b.cursor_y] = b.seq
					if b.cursor_x + 1 >= b.cols {
						if b.autowrap {
							b.pending_wrap = true
						}
					} else {
						b.cursor_x++
					}
					i++
					continue
				}
				if byte_val == `\r` {
					b.cursor_x = 0
					b.pending_wrap = false
					i++
					continue
				}
				if byte_val == `\n` {
					b.newline()
					scr = b.active_screen_mut()
					i++
					continue
				}
				break
			}
			if i >= data.len {
				break
			}
		}

		byte_val := data[i]
		i++

		match b.parse_state {
			.ground {
				if b.utf8_len > 0 {
					if (byte_val & 0xc0) == 0x80 {
						b.utf8_buf[b.utf8_len] = byte_val
						b.utf8_len++
						if b.utf8_len >= b.utf8_need {
							cp := witty_decode_utf8(b.utf8_buf, b.utf8_len)
							b.utf8_len = 0
							b.utf8_need = 0
							b.put_codepoint(cp)
						}
						continue
					}
					b.utf8_len = 0
					b.utf8_need = 0
				}
				match byte_val {
					0x1b {
						b.parse_state = .esc
						b.seq_buf.clear()
					}
					`\r` {
						b.cursor_x = 0
						b.pending_wrap = false
					}
					`\n`, 0x0b, 0x0c {
						b.newline()
					}
					`\b` {
						b.pending_wrap = false
						if b.cursor_x > 0 {
							b.cursor_x--
						}
					}
					`\t` {
						b.pending_wrap = false
						next_tab := ((b.cursor_x / 8) + 1) * 8
						b.cursor_x = if next_tab < b.cols { next_tab } else { b.cols - 1 }
					}
					0x07 {}
					else {
						if byte_val >= 0x20 && byte_val != 0x7f {
							if byte_val < 0x80 {
								b.put_codepoint(u32(byte_val))
							} else {
								need := witty_utf8_expected(byte_val)
								if need > 1 && need <= 4 {
									b.utf8_buf[0] = byte_val
									b.utf8_len = 1
									b.utf8_need = need
								}
							}
						}
					}
				}
			}
			.esc {
				match byte_val {
					`[` {
						b.parse_state = .csi
						b.seq_buf.clear()
					}
					`]` {
						b.parse_state = .osc
						b.seq_buf.clear()
					}
					`P`, `_`, `^`, `X` {
						b.parse_state = .dcs_skip
						b.seq_buf.clear()
					}
					`7` {
						b.saved_x = b.cursor_x
						b.saved_y = b.cursor_y
						b.saved_style = b.style
						b.saved_pending_wrap = b.pending_wrap
						b.parse_state = .ground
					}
					`8` {
						b.cursor_x = witty_clamp(b.saved_x, 0, b.cols - 1)
						b.cursor_y = witty_clamp(b.saved_y, 0, b.rows - 1)
						b.style = b.saved_style
						b.pending_wrap = b.saved_pending_wrap
						b.parse_state = .ground
					}
					`D` {
						b.newline()
						b.parse_state = .ground
					}
					`E` {
						b.cursor_x = 0
						b.newline()
						b.parse_state = .ground
					}
					`M` {
						b.reverse_index()
						b.parse_state = .ground
					}
					`c` {
						b.reset_state()
						b.parse_state = .ground
					}
					else {
						if byte_val >= 0x20 && byte_val <= 0x2f {
							b.parse_state = .esc_intermediate
						} else {
							b.parse_state = .ground
						}
					}
				}
			}
			.esc_intermediate {
				if byte_val < 0x20 || byte_val > 0x2f {
					b.parse_state = .ground
				}
			}
			.csi {
				if byte_val >= 0x40 && byte_val <= 0x7e {
					b.handle_csi(byte_val)
					b.seq_buf.clear()
					b.parse_state = .ground
				} else if byte_val == 0x1b {
					b.seq_buf.clear()
					b.parse_state = .esc
				} else if b.seq_buf.len < 256 {
					b.seq_buf << byte_val
				}
			}
			.osc {
				if byte_val == 0x07 {
					b.handle_osc(0x07)
					b.seq_buf.clear()
					b.parse_state = .ground
				} else if byte_val == 0x1b {
					b.parse_state = .osc_esc
				} else if b.seq_buf.len < 4096 {
					b.seq_buf << byte_val
				}
			}
			.osc_esc {
				if byte_val == `\\` {
					b.handle_osc(0x5c)
				}
				b.seq_buf.clear()
				b.parse_state = .ground
			}
			.dcs_skip {
				if byte_val == 0x07 {
					b.parse_state = .ground
				} else if byte_val == 0x1b {
					b.parse_state = .dcs_esc
				}
			}
			.dcs_esc {
				b.parse_state = .ground
			}
		}
	}
}

fn (mut b WittyVtBackend) reset_state() {
	b.alt_screen = false
	b.autowrap = true
	b.pending_wrap = false
	b.cursor_app_mode = false
	b.bracketed_paste = false
	b.sync_output = false
	b.kitty_flags_stack.clear()
	b.cursor_visible = true
	b.cursor_style = 'block'
	b.cursor_x = 0
	b.cursor_y = 0
	b.scroll_top = 0
	b.scroll_bottom = b.rows - 1
	b.style = WittyStyle{}
	b.primary = new_witty_screen(b.cols, b.rows)
	b.alt = new_witty_screen(b.cols, b.rows)
	b.mark_all_dirty()
}

fn witty_parse_csi_raw(buf []u8) (u8, []u16, []u8, bool) {
	mut prefix := u8(0)
	mut start := 0
	if buf.len > 0 && (buf[0] == `?` || buf[0] == `>` || buf[0] == `=` || buf[0] == `<`) {
		prefix = buf[0]
		start = 1
	}
	if start >= buf.len {
		return prefix, []u16{}, []u8{}, false
	}
	mut params := []u16{cap: 8}
	mut seps := []u8{cap: 8}
	mut has_colon := false
	mut cur := u32(0)
	mut in_num := false
	for idx in start .. buf.len {
		ch := buf[idx]
		if ch >= `0` && ch <= `9` {
			cur = cur * 10 + u32(ch - `0`)
			if cur > 65535 {
				cur = 65535
			}
			in_num = true
		} else if ch == `;` || ch == `:` {
			if params.len < max_witty_csi_params {
				params << u16(cur)
				seps << ch
			}
			if ch == `:` {
				has_colon = true
			}
			cur = 0
			in_num = false
		}
	}
	if in_num || params.len > 0 {
		if params.len < max_witty_csi_params {
			params << u16(cur)
			seps << `;`
		}
	}
	return prefix, params, seps, has_colon
}

fn (mut b WittyVtBackend) handle_csi(final u8) {
	prefix, params, seps, has_colon := witty_parse_csi_raw(b.seq_buf)
	p0 := if params.len > 0 { int(params[0]) } else { 0 }
	p1 := if params.len > 1 { int(params[1]) } else { 0 }

	if prefix == `?` {
		if final == `h` || final == `l` {
			enable := final == `h`
			for pv in params {
				match int(pv) {
					1 {
						b.cursor_app_mode = enable
					}
					7 {
						b.autowrap = enable
					}
					25 {
						b.cursor_visible = enable
					}
					47, 1047, 1049 {
						if enable && !b.alt_screen {
							b.saved_x = b.cursor_x
							b.saved_y = b.cursor_y
							b.saved_style = b.style
							b.saved_pending_wrap = b.pending_wrap
							b.alt_screen = true
							b.alt = new_witty_screen(b.cols, b.rows)
							b.cursor_x = 0
							b.cursor_y = 0
							b.pending_wrap = false
							b.scroll_top = 0
							b.scroll_bottom = b.rows - 1
							b.mark_all_dirty()
						} else if !enable && b.alt_screen {
							b.alt_screen = false
							b.cursor_x = witty_clamp(b.saved_x, 0, b.cols - 1)
							b.cursor_y = witty_clamp(b.saved_y, 0, b.rows - 1)
							b.style = b.saved_style
							b.pending_wrap = false
							b.scroll_top = 0
							b.scroll_bottom = b.rows - 1
							b.mark_all_dirty()
						}
					}
					2004 {
						b.bracketed_paste = enable
					}
					2026 {
						b.sync_output = enable
					}
					else {}
				}
			}
		}
		return
	}

	if prefix == `>` {
		match final {
			`c` {
				b.pending_replies << '\x1b[>1;100;0c'.bytes()
			}
			`q` {
				b.pending_replies << '\x1bP>|veasel-vt(1.1.0)\x1b\\'.bytes()
			}
			`m` {
				if p0 == 4 {
					b.modify_other_keys = p1 >= 2
				}
			}
			`u` {
				if b.kitty_flags_stack.len >= 8 {
					b.kitty_flags_stack.delete(0)
				}
				b.kitty_flags_stack << u8(p0 & 0x1f)
			}
			else {}
		}
		return
	}

	if prefix == `<` {
		if final == `u` {
			pop_n := if p0 > 0 { p0 } else { 1 }
			for _ in 0 .. pop_n {
				if b.kitty_flags_stack.len > 0 {
					b.kitty_flags_stack.delete_last()
				}
			}
		}
		return
	}

	if prefix != 0 {
		return
	}

	match final {
		`c` {
			if p0 == 0 {
				b.pending_replies << '\x1b[?62;1;22;52c'.bytes()
			}
		}
		`n` {
			if p0 == 5 {
				b.pending_replies << '\x1b[0n'.bytes()
			} else if p0 == 6 {
				b.pending_replies << '\x1b[${b.cursor_y + 1};${b.cursor_x + 1}R'.bytes()
			}
		}
		`A` {
			n := if p0 > 0 { p0 } else { 1 }
			b.pending_wrap = false
			b.cursor_y = witty_clamp(b.cursor_y - n, 0, b.rows - 1)
		}
		`B` {
			n := if p0 > 0 { p0 } else { 1 }
			b.pending_wrap = false
			b.cursor_y = witty_clamp(b.cursor_y + n, 0, b.rows - 1)
		}
		`C` {
			n := if p0 > 0 { p0 } else { 1 }
			b.pending_wrap = false
			b.cursor_x = witty_clamp(b.cursor_x + n, 0, b.cols - 1)
		}
		`D` {
			n := if p0 > 0 { p0 } else { 1 }
			b.pending_wrap = false
			b.cursor_x = witty_clamp(b.cursor_x - n, 0, b.cols - 1)
		}
		`E` {
			n := if p0 > 0 { p0 } else { 1 }
			b.pending_wrap = false
			b.cursor_x = 0
			b.cursor_y = witty_clamp(b.cursor_y + n, 0, b.rows - 1)
		}
		`F` {
			n := if p0 > 0 { p0 } else { 1 }
			b.pending_wrap = false
			b.cursor_x = 0
			b.cursor_y = witty_clamp(b.cursor_y - n, 0, b.rows - 1)
		}
		`G`, 0x60 {
			col := if p0 > 0 { p0 - 1 } else { 0 }
			b.pending_wrap = false
			b.cursor_x = witty_clamp(col, 0, b.cols - 1)
		}
		`d` {
			row := if p0 > 0 { p0 - 1 } else { 0 }
			b.pending_wrap = false
			b.cursor_y = witty_clamp(row, 0, b.rows - 1)
		}
		`H`, `f` {
			row := if p0 > 0 { p0 - 1 } else { 0 }
			col := if p1 > 0 { p1 - 1 } else { 0 }
			b.pending_wrap = false
			b.cursor_y = witty_clamp(row, 0, b.rows - 1)
			b.cursor_x = witty_clamp(col, 0, b.cols - 1)
		}
		`J` {
			b.pending_wrap = false
			match p0 {
				0 {
					b.clear_row_cells(b.cursor_y, b.cursor_x, b.cols)
					for r in b.cursor_y + 1 .. b.rows {
						b.clear_row_cells(r, 0, b.cols)
					}
				}
				1 {
					for r in 0 .. b.cursor_y {
						b.clear_row_cells(r, 0, b.cols)
					}
					b.clear_row_cells(b.cursor_y, 0, b.cursor_x + 1)
				}
				2, 3 {
					for r in 0 .. b.rows {
						b.clear_row_cells(r, 0, b.cols)
					}
					if p0 == 3 && !b.alt_screen {
						b.scrollback.clear()
					}
				}
				else {}
			}
		}
		`K` {
			b.pending_wrap = false
			match p0 {
				0 { b.clear_row_cells(b.cursor_y, b.cursor_x, b.cols) }
				1 { b.clear_row_cells(b.cursor_y, 0, b.cursor_x + 1) }
				2 { b.clear_row_cells(b.cursor_y, 0, b.cols) }
				else {}
			}
		}
		`X` {
			n := if p0 > 0 { p0 } else { 1 }
			b.clear_row_cells(b.cursor_y, b.cursor_x, b.cursor_x + n)
		}
		`L` {
			if b.cursor_y >= b.scroll_top && b.cursor_y <= b.scroll_bottom {
				n := if p0 > 0 { p0 } else { 1 }
				b.scroll_region_down(b.cursor_y, b.scroll_bottom, n)
			}
		}
		`M` {
			if b.cursor_y >= b.scroll_top && b.cursor_y <= b.scroll_bottom {
				n := if p0 > 0 { p0 } else { 1 }
				b.scroll_region_up(b.cursor_y, b.scroll_bottom, n)
			}
		}
		`S` {
			n := if p0 > 0 { p0 } else { 1 }
			b.scroll_region_up(b.scroll_top, b.scroll_bottom, n)
		}
		`T` {
			n := if p0 > 0 { p0 } else { 1 }
			b.scroll_region_down(b.scroll_top, b.scroll_bottom, n)
		}
		`@` {
			n := if p0 > 0 { p0 } else { 1 }
			b.insert_chars(n)
		}
		`P` {
			n := if p0 > 0 { p0 } else { 1 }
			b.delete_chars(n)
		}
		`r` {
			top := if p0 > 0 { p0 - 1 } else { 0 }
			bottom := if p1 > 0 { p1 - 1 } else { b.rows - 1 }
			if top < bottom && top >= 0 && bottom < b.rows {
				b.scroll_top = top
				b.scroll_bottom = bottom
			} else {
				b.scroll_top = 0
				b.scroll_bottom = b.rows - 1
			}
			b.cursor_x = 0
			b.cursor_y = 0
			b.pending_wrap = false
		}
		`s` {
			b.saved_x = b.cursor_x
			b.saved_y = b.cursor_y
			b.saved_style = b.style
		}
		`u` {
			b.cursor_x = witty_clamp(b.saved_x, 0, b.cols - 1)
			b.cursor_y = witty_clamp(b.saved_y, 0, b.rows - 1)
			b.style = b.saved_style
			b.pending_wrap = false
		}
		`q` {
			// DECSCUSR cursor style when seq_buf ends with space.
			if b.seq_buf.len > 0 && b.seq_buf[b.seq_buf.len - 1] == ` ` {
				b.cursor_style = match p0 {
					3, 4 { 'underline' }
					5, 6 { 'bar' }
					else { 'block' }
				}
			}
		}
		`m` {
			b.apply_sgr(params, seps, has_colon)
		}
		else {}
	}
}

fn (mut b WittyVtBackend) insert_chars(count int) {
	if b.cursor_x >= b.cols {
		return
	}
	n := if count > b.cols - b.cursor_x { b.cols - b.cursor_x } else { count }
	mut scr := b.active_screen_mut()
	base := b.cursor_y * b.cols
	move_len := b.cols - b.cursor_x - n
	if move_len > 0 {
		unsafe {
			C.memmove(&scr.cells[base + b.cursor_x + n], &scr.cells[base + b.cursor_x],
				uint(move_len) * sizeof(WittyCell))
		}
	}
	b.clear_row_cells(b.cursor_y, b.cursor_x, b.cursor_x + n)
}

fn (mut b WittyVtBackend) delete_chars(count int) {
	if b.cursor_x >= b.cols {
		return
	}
	n := if count > b.cols - b.cursor_x { b.cols - b.cursor_x } else { count }
	mut scr := b.active_screen_mut()
	base := b.cursor_y * b.cols
	move_len := b.cols - b.cursor_x - n
	if move_len > 0 {
		unsafe {
			C.memmove(&scr.cells[base + b.cursor_x], &scr.cells[base + b.cursor_x + n],
				uint(move_len) * sizeof(WittyCell))
		}
	}
	b.clear_row_cells(b.cursor_y, b.cols - n, b.cols)
}

fn (mut b WittyVtBackend) apply_sgr(params []u16, seps []u8, has_colon bool) {
	if params.len == 0 {
		b.style = WittyStyle{}
		return
	}
	if b.lib != unsafe { nil } && b.sgr_parser != unsafe { nil } {
		mut out := [32]C.VeaselWittySgrOut{}
		seps_ptr := if has_colon && seps.len >= params.len {
			unsafe { &char(&seps[0]) }
		} else {
			unsafe { &char(nil) }
		}
		n := C.veasel_witty_sgr_parse(b.lib, b.sgr_parser, &params[0], seps_ptr, u32(params.len),
			&out[0], 32)
		for idx in 0 .. n {
			b.apply_normalized_sgr(out[idx])
		}
		return
	}
	b.apply_sgr_builtin(params, seps, has_colon)
}

fn (mut b WittyVtBackend) apply_normalized_sgr(item C.VeaselWittySgrOut) {
	match item.kind {
		0 {
			b.style = WittyStyle{}
		}
		1 {
			b.style.flags |= witty_flag_bold
		}
		2 {
			b.style.flags &= ~(witty_flag_bold | witty_flag_faint)
		}
		3 {
			b.style.flags |= witty_flag_italic
		}
		4 {
			b.style.flags &= ~witty_flag_italic
		}
		5 {
			b.style.flags |= witty_flag_faint
		}
		6 {
			b.style.ul_style = item.a
			if item.a == 0 {
				b.style.flags &= ~witty_flag_underline
			} else {
				b.style.flags |= witty_flag_underline
			}
		}
		7 {
			b.style.flags |= witty_flag_overline
		}
		8 {
			b.style.flags &= ~witty_flag_overline
		}
		9 {
			b.style.flags |= witty_flag_blink
		}
		10 {
			b.style.flags &= ~witty_flag_blink
		}
		11 {
			b.style.flags |= witty_flag_inverse
		}
		12 {
			b.style.flags &= ~witty_flag_inverse
		}
		13 {
			b.style.flags |= witty_flag_invisible
		}
		14 {
			b.style.flags &= ~witty_flag_invisible
		}
		15 {
			b.style.flags |= witty_flag_strikethrough
		}
		16 {
			b.style.flags &= ~witty_flag_strikethrough
		}
		17 {
			b.style.fg = witty_encode_rgb(item.a, item.b, item.c)
		}
		18 {
			b.style.bg = witty_encode_rgb(item.a, item.b, item.c)
		}
		19 {
			b.style.bg = witty_encode_palette(int(item.a))
		}
		20 {
			b.style.fg = witty_encode_palette(int(item.a))
		}
		21 {
			b.style.fg = 0
		}
		22 {
			b.style.bg = 0
		}
		23 {
			b.style.bg = witty_encode_palette(8 + int(item.a))
		}
		24 {
			b.style.fg = witty_encode_palette(8 + int(item.a))
		}
		25 {
			b.style.bg = witty_encode_palette(int(item.a))
		}
		26 {
			b.style.fg = witty_encode_palette(int(item.a))
		}
		27 {
			b.style.ul_style = 0
			b.style.flags &= ~witty_flag_underline
		}
		else {}
	}
}

fn (mut b WittyVtBackend) apply_sgr_builtin(params []u16, seps []u8, has_colon bool) {
	mut i := 0
	for i < params.len {
		p := int(params[i])
		is_colon := has_colon && i < seps.len && seps[i] == `:`
		match p {
			0 {
				b.style = WittyStyle{}
			}
			1 {
				b.style.flags |= witty_flag_bold
			}
			2 {
				b.style.flags |= witty_flag_faint
			}
			3 {
				b.style.flags |= witty_flag_italic
			}
			4 {
				if is_colon && i + 1 < params.len {
					ul := u8(params[i + 1])
					b.style.ul_style = ul
					if ul == 0 {
						b.style.flags &= ~witty_flag_underline
					} else {
						b.style.flags |= witty_flag_underline
					}
					i++
				} else {
					b.style.ul_style = 1
					b.style.flags |= witty_flag_underline
				}
			}
			5, 6 {
				b.style.flags |= witty_flag_blink
			}
			7 {
				b.style.flags |= witty_flag_inverse
			}
			8 {
				b.style.flags |= witty_flag_invisible
			}
			9 {
				b.style.flags |= witty_flag_strikethrough
			}
			22 {
				b.style.flags &= ~(witty_flag_bold | witty_flag_faint)
			}
			23 {
				b.style.flags &= ~witty_flag_italic
			}
			24 {
				b.style.ul_style = 0
				b.style.flags &= ~witty_flag_underline
			}
			25 {
				b.style.flags &= ~witty_flag_blink
			}
			27 {
				b.style.flags &= ~witty_flag_inverse
			}
			28 {
				b.style.flags &= ~witty_flag_invisible
			}
			29 {
				b.style.flags &= ~witty_flag_strikethrough
			}
			30...37 {
				b.style.fg = witty_encode_palette(p - 30)
			}
			39 {
				b.style.fg = 0
			}
			40...47 {
				b.style.bg = witty_encode_palette(p - 40)
			}
			49 {
				b.style.bg = 0
			}
			53 {
				b.style.flags |= witty_flag_overline
			}
			55 {
				b.style.flags &= ~witty_flag_overline
			}
			90...97 {
				b.style.fg = witty_encode_palette(8 + (p - 90))
			}
			100...107 {
				b.style.bg = witty_encode_palette(8 + (p - 100))
			}
			38, 48 {
				is_fg := p == 38
				if i + 2 < params.len && params[i + 1] == 5 {
					col := witty_encode_palette(int(params[i + 2]))
					if is_fg {
						b.style.fg = col
					} else {
						b.style.bg = col
					}
					i += 2
				} else if i + 4 < params.len && params[i + 1] == 2 {
					// Handle both 38;2;R;G;B and ISO 8613-6 38:2:CS:R:G:B.
					if is_colon && i + 5 < params.len && seps[i + 1] == `:` {
						r := u8(witty_clamp(int(params[i + 3]), 0, 255))
						g := u8(witty_clamp(int(params[i + 4]), 0, 255))
						bl := u8(witty_clamp(int(params[i + 5]), 0, 255))
						col := witty_encode_rgb(r, g, bl)
						if is_fg {
							b.style.fg = col
						} else {
							b.style.bg = col
						}
						i += 5
					} else {
						r := u8(witty_clamp(int(params[i + 2]), 0, 255))
						g := u8(witty_clamp(int(params[i + 3]), 0, 255))
						bl := u8(witty_clamp(int(params[i + 4]), 0, 255))
						col := witty_encode_rgb(r, g, bl)
						if is_fg {
							b.style.fg = col
						} else {
							b.style.bg = col
						}
						i += 4
					}
				}
			}
			else {}
		}
		i++
	}
}

fn (mut b WittyVtBackend) push_osc_event(ev PtyVtOscEvent) {
	if b.osc_events.len >= max_pty_vt_osc_events {
		b.osc_events.delete(0)
	}
	b.osc_events << ev
}

fn (mut b WittyVtBackend) handle_osc(terminator u8) {
	if b.seq_buf.len == 0 {
		return
	}
	if b.lib != unsafe { nil } && b.osc_parser != unsafe { nil } {
		mut title_buf := [1024]u8{}
		mut title_len := u32(0)
		cmd_type := C.veasel_witty_osc_parse(b.lib, b.osc_parser, b.seq_buf.data, u32(b.seq_buf.len),
			terminator, unsafe { &char(&title_buf[0]) }, 1024, &title_len)
		if cmd_type == 1 {
			title := unsafe { tos(&title_buf[0], int(title_len)) }.clone()
			b.title = title
			b.push_osc_event(PtyVtOscEvent{
				kind:  'title'
				value: title
			})
			return
		}
	}

	payload := b.seq_buf.bytestr()
	semi := payload.index(';') or { return }
	code := payload[..semi]
	rest := payload[semi + 1..]
	match code {
		'0', '2' {
			b.title = rest
			b.push_osc_event(PtyVtOscEvent{
				kind:  'title'
				value: rest
			})
		}
		'7' {
			b.pwd = rest
			b.push_osc_event(PtyVtOscEvent{
				kind:  'pwd'
				value: rest
			})
		}
		'8' {
			// OSC 8;params;uri
			sep2 := rest.index(';') or { -1 }
			if sep2 >= 0 {
				uri := rest[sep2 + 1..]
				if uri != '' {
					b.push_osc_event(PtyVtOscEvent{
						kind:  'hyperlink'
						value: uri
					})
				}
			}
		}
		'9' {
			if !rest.starts_with('4;') {
				b.push_osc_event(PtyVtOscEvent{
					kind:  'notification'
					body:  rest
					value: rest
				})
			}
		}
		'133' {
			// Semantic prompt markers (OSC 133;A/B/C/D) for agent session tracking.
			b.push_osc_event(PtyVtOscEvent{
				kind:  'prompt'
				value: rest
			})
		}
		'777' {
			if rest.starts_with('notify;') {
				parts := rest[7..].split(';')
				title := parts[0] or { '' }
				body := parts[1] or { '' }
				b.push_osc_event(PtyVtOscEvent{
					kind:  'notification'
					title: title
					body:  body
					value: if title != '' { '${title}: ${body}' } else { body }
				})
			}
		}
		else {}
	}
}

fn (mut b WittyVtBackend) drain_pty_replies() [][]u8 {
	if b.pending_replies.len == 0 {
		return [][]u8{}
	}
	out := b.pending_replies.clone()
	b.pending_replies.clear()
	return out
}

struct WittyLogicalLine {
mut:
	cells []WittyCell
}

fn witty_trim_trailing_empty(row []WittyCell) []WittyCell {
	mut end := row.len
	for end > 0 && row[end - 1].cp == 0 {
		// Keep trailing spacer of a wide glyph at end - 2.
		if end >= 2 && row[end - 2].width == 2 {
			break
		}
		end--
	}
	return row[..end]
}

fn (mut b WittyVtBackend) reflow_primary(new_cols int, new_rows int) {
	// Extract logical lines from primary screen (keeping wrapped continuations joined).
	mut logical_lines := []WittyLogicalLine{cap: b.rows}
	mut cursor_logical_line := 0
	mut cursor_logical_col := 0

	mut cur_line := WittyLogicalLine{}
	mut has_cur := false
	for r in 0 .. b.rows {
		row_slice := unsafe { b.primary.cells[r * b.cols..(r + 1) * b.cols] }
		wrapped := b.primary.row_wrapped[r]
		if !has_cur {
			cur_line = WittyLogicalLine{}
			has_cur = true
		}
		if r == b.cursor_y {
			cursor_logical_line = logical_lines.len
			cursor_logical_col = cur_line.cells.len + b.cursor_x
		}
		if wrapped {
			cur_line.cells << row_slice
		} else {
			cur_line.cells << witty_trim_trailing_empty(row_slice)
			logical_lines << cur_line
			has_cur = false
		}
	}
	if has_cur {
		logical_lines << cur_line
	}
	// Trim trailing completely empty lines below cursor so resize doesn't push blank rows into scrollback.
	for logical_lines.len > cursor_logical_line + 1
		&& logical_lines[logical_lines.len - 1].cells.len == 0 {
		logical_lines.delete_last()
	}

	mut wrapped_rows := [][]WittyCell{cap: logical_lines.len}
	mut wrapped_flags := []bool{cap: logical_lines.len}
	mut next_cursor_y := 0
	mut next_cursor_x := 0

	for li, line in logical_lines {
		if line.cells.len == 0 {
			if li == cursor_logical_line {
				next_cursor_y = wrapped_rows.len
				next_cursor_x = witty_clamp(cursor_logical_col, 0, new_cols - 1)
			}
			wrapped_rows << []WittyCell{len: new_cols}
			wrapped_flags << false
			continue
		}
		mut pos := 0
		for pos < line.cells.len {
			mut row := []WittyCell{len: new_cols}
			mut col := 0
			row_start := pos
			for pos < line.cells.len && col < new_cols {
				cell := line.cells[pos]
				if cell.width == 2 {
					if col + 1 >= new_cols && new_cols > 1 {
						break
					}
					row[col] = cell
					if col + 1 < new_cols {
						row[col + 1] = WittyCell{
							cp:    0
							width: 0
							style: cell.style
						}
					}
					col += 2
					pos += if pos + 1 < line.cells.len && line.cells[pos + 1].cp == 0
						&& line.cells[pos + 1].width == 0 {
						2
					} else {
						1
					}
				} else {
					row[col] = cell
					col++
					pos++
				}
			}
			if li == cursor_logical_line && cursor_logical_col >= row_start
				&& (cursor_logical_col < pos || pos >= line.cells.len) {
				next_cursor_y = wrapped_rows.len
				next_cursor_x = witty_clamp(cursor_logical_col - row_start, 0, new_cols - 1)
			}
			wrapped_rows << row
			wrapped_flags << (pos < line.cells.len)
		}
	}

	mut next_primary := new_witty_screen(new_cols, new_rows)
	overflow := if wrapped_rows.len > new_rows { wrapped_rows.len - new_rows } else { 0 }
	for i in 0 .. overflow {
		mut sb_row := new_witty_screen(new_cols, 1)
		sb_row.cells = wrapped_rows[i].clone()
		b.scrollback.push(WittyScrollbackLine{
			text:    witty_row_text(&sb_row, new_cols, 0)
			wrapped: wrapped_flags[i]
		})
	}
	visible := wrapped_rows.len - overflow
	for r in 0 .. visible {
		src := wrapped_rows[overflow + r]
		unsafe {
			vmemcpy(&next_primary.cells[r * new_cols], src.data, new_cols * int(sizeof(WittyCell)))
		}
		next_primary.row_wrapped[r] = wrapped_flags[overflow + r]
	}

	b.primary = next_primary
	if !b.alt_screen {
		b.cursor_y = witty_clamp(next_cursor_y - overflow, 0, new_rows - 1)
		b.cursor_x = witty_clamp(next_cursor_x, 0, new_cols - 1)
	}
}

fn (mut b WittyVtBackend) resize(cols int, rows int) bool {
	if cols <= 0 || rows <= 0 {
		return false
	}
	if cols == b.cols && rows == b.rows {
		return true
	}
	b.seq++
	b.reflow_primary(cols, rows)

	// Resize alt grid preserving top-left content.
	mut next_alt := new_witty_screen(cols, rows)
	copy_rows := if b.rows < rows { b.rows } else { rows }
	copy_cols := if b.cols < cols { b.cols } else { cols }
	for r in 0 .. copy_rows {
		unsafe {
			vmemcpy(&next_alt.cells[r * cols], &b.alt.cells[r * b.cols], copy_cols * int(sizeof(WittyCell)))
		}
	}
	b.alt = next_alt

	b.cols = cols
	b.rows = rows
	b.scroll_top = 0
	b.scroll_bottom = rows - 1
	b.pending_wrap = false
	if b.alt_screen {
		b.cursor_x = witty_clamp(b.cursor_x, 0, cols - 1)
		b.cursor_y = witty_clamp(b.cursor_y, 0, rows - 1)
	}
	b.mark_all_dirty()
	return true
}

fn (b &WittyVtBackend) current_title() string {
	return b.title
}

fn (b &WittyVtBackend) current_pwd() string {
	return b.pwd
}

fn (b &WittyVtBackend) osc_events_list() []PtyVtOscEvent {
	return b.osc_events.clone()
}

fn (mut b WittyVtBackend) format(fmt string) string {
	if fmt == 'vt' {
		return b.raw_vt.to_sanitized_string()
	}
	scr := b.active_screen_ref()
	sb_len := if b.alt_screen { 0 } else { b.scrollback.len() }
	mut lines := []string{cap: sb_len + b.rows}
	if !b.alt_screen {
		for i in 0 .. sb_len {
			lines << b.scrollback.at(i).text
		}
	}
	for r in 0 .. b.rows {
		lines << witty_row_text(scr, b.cols, r)
	}
	for lines.len > 0 && lines[lines.len - 1] == '' {
		lines.delete_last()
	}
	return lines.join('\n')
}

fn (b &WittyVtBackend) build_row_snapshot(scr &WittyScreenState, y int) PtyVtRow {
	base := y * b.cols
	mut cells := []PtyVtCell{cap: b.cols}
	for x in 0 .. b.cols {
		c := scr.cells[base + x]
		cells << PtyVtCell{
			x:             x
			text:          witty_cell_text(c, y, x, scr)
			fg:            witty_color_to_hex(c.style.fg, witty_default_fg_hex)
			bg:            witty_color_to_hex(c.style.bg, '')
			bold:          (c.style.flags & witty_flag_bold) != 0
			italic:        (c.style.flags & witty_flag_italic) != 0
			underline:     (c.style.flags & witty_flag_underline) != 0
			faint:         (c.style.flags & witty_flag_faint) != 0
			inverse:       (c.style.flags & witty_flag_inverse) != 0
			strikethrough: (c.style.flags & witty_flag_strikethrough) != 0
		}
	}
	return PtyVtRow{
		y:     y
		text:  witty_row_text(scr, b.cols, y)
		cells: cells
	}
}

fn (mut b WittyVtBackend) snapshot(include_cells bool) PtyVtSnapshot {
	scr := b.active_screen_ref()
	mut rows_data := []PtyVtRow{}
	if include_cells {
		rows_data = []PtyVtRow{cap: b.rows}
		for y in 0 .. b.rows {
			rows_data << b.build_row_snapshot(scr, y)
		}
	}
	sb_rows := if b.alt_screen { 0 } else { b.scrollback.len() }
	return PtyVtSnapshot{
		backend:         b.backend_name()
		cols:            b.cols
		rows:            b.rows
		screen:          if b.alt_screen { 'alternate' } else { 'primary' }
		scrollback_rows: sb_rows
		total_rows:      sb_rows + b.rows
		title:           b.title
		pwd:             b.pwd
		fg_default:      witty_default_fg_hex
		bg_default:      witty_default_bg_hex
		cursor:          PtyVtCursor{
			x:       b.cursor_x
			y:       b.cursor_y
			visible: b.cursor_visible
			style:   b.cursor_style
		}
		plain_text:      b.format('plain')
		vt_sequence:     b.format('vt')
		rows_data:       rows_data
		osc_events:      b.osc_events.clone()
	}
}

fn (mut b WittyVtBackend) snapshot_diff(since_seq u64, include_cells bool) PtyVtSnapshot {
	scr := b.active_screen_ref()
	mut dirty_rows := []int{}
	mut rows_data := []PtyVtRow{}
	for y in 0 .. b.rows {
		if scr.row_dirty_seq[y] > since_seq {
			dirty_rows << y
			if include_cells {
				rows_data << b.build_row_snapshot(scr, y)
			}
		}
	}
	sb_rows := if b.alt_screen { 0 } else { b.scrollback.len() }
	return PtyVtSnapshot{
		backend:         b.backend_name()
		cols:            b.cols
		rows:            b.rows
		screen:          if b.alt_screen { 'alternate' } else { 'primary' }
		scrollback_rows: sb_rows
		total_rows:      sb_rows + b.rows
		title:           b.title
		pwd:             b.pwd
		fg_default:      witty_default_fg_hex
		bg_default:      witty_default_bg_hex
		cursor:          PtyVtCursor{
			x:       b.cursor_x
			y:       b.cursor_y
			visible: b.cursor_visible
			style:   b.cursor_style
		}
		rows_data:       rows_data
		osc_events:      b.osc_events.clone()
		diff_only:       true
		dirty_rows:      dirty_rows
	}
}

fn witty_map_key_code(norm_key string) i32 {
	match norm_key {
		'backquote' { return 1 }
		'backslash' { return 2 }
		'bracket_left' { return 3 }
		'bracket_right' { return 4 }
		'comma' { return 5 }
		'digit_0' { return 6 }
		'digit_1' { return 7 }
		'digit_2' { return 8 }
		'digit_3' { return 9 }
		'digit_4' { return 10 }
		'digit_5' { return 11 }
		'digit_6' { return 12 }
		'digit_7' { return 13 }
		'digit_8' { return 14 }
		'digit_9' { return 15 }
		'equal' { return 16 }
		'key_a' { return 20 }
		'key_b' { return 21 }
		'key_c' { return 22 }
		'key_d' { return 23 }
		'key_e' { return 24 }
		'key_f' { return 25 }
		'key_g' { return 26 }
		'key_h' { return 27 }
		'key_i' { return 28 }
		'key_j' { return 29 }
		'key_k' { return 30 }
		'key_l' { return 31 }
		'key_m' { return 32 }
		'key_n' { return 33 }
		'key_o' { return 34 }
		'key_p' { return 35 }
		'key_q' { return 36 }
		'key_r' { return 37 }
		'key_s' { return 38 }
		'key_t' { return 39 }
		'key_u' { return 40 }
		'key_v' { return 41 }
		'key_w' { return 42 }
		'key_x' { return 43 }
		'key_y' { return 44 }
		'key_z' { return 45 }
		'minus' { return 46 }
		'period' { return 47 }
		'quote' { return 48 }
		'semicolon' { return 49 }
		'slash' { return 50 }
		'backspace' { return 53 }
		'enter' { return 58 }
		'space' { return 63 }
		'tab' { return 64 }
		'delete' { return 68 }
		'end' { return 69 }
		'home' { return 71 }
		'insert' { return 72 }
		'page_down' { return 73 }
		'page_up' { return 74 }
		'arrow_down' { return 75 }
		'arrow_left' { return 76 }
		'arrow_right' { return 77 }
		'arrow_up' { return 78 }
		'escape' { return 120 }
		'f1' { return 121 }
		'f2' { return 122 }
		'f3' { return 123 }
		'f4' { return 124 }
		'f5' { return 125 }
		'f6' { return 126 }
		'f7' { return 127 }
		'f8' { return 128 }
		'f9' { return 129 }
		'f10' { return 130 }
		'f11' { return 131 }
		'f12' { return 132 }
		else { return 0 }
	}
}

fn (mut b WittyVtBackend) encode_key(input PtyVtKeyInput) ![]u8 {
	norm_key := normalize_vt_key_name(input.key)
	mut mods_mask := u16(0)
	mut has_ctrl := false
	mut has_alt := false
	mut has_shift := false
	for m in input.mods {
		match normalize_vt_mod_name(m) {
			'shift' {
				mods_mask |= u16(1 << 0)
				has_shift = true
			}
			'ctrl' {
				mods_mask |= u16(1 << 1)
				has_ctrl = true
			}
			'alt' {
				mods_mask |= u16(1 << 2)
				has_alt = true
			}
			'super' {
				mods_mask |= u16(1 << 3)
			}
			'caps_lock' {
				mods_mask |= u16(1 << 4)
			}
			'num_lock' {
				mods_mask |= u16(1 << 5)
			}
			else {}
		}
	}

	if b.lib != unsafe { nil } && b.key_ctx != unsafe { nil } {
		action := match input.action {
			'release' { i32(0) }
			'repeat' { i32(2) }
			else { i32(1) }
		}
		key_code := witty_map_key_code(norm_key)
		mut out_buf := [128]u8{}
		mut written := u32(0)
		rc := C.veasel_witty_key_encode(b.lib, b.key_ctx, b.cursor_app_mode, b.alt_esc_prefix,
			b.modify_other_keys, b.current_kitty_flags(), action, key_code, mods_mask,
			input.composing, input.utf8.str, u32(input.utf8.len), u32(input.unshifted_codepoint),
			&out_buf[0], 128, &written)
		if rc == 0 {
			mut res := []u8{len: int(written)}
			if written > 0 {
				unsafe {
					vmemcpy(res.data, &out_buf[0], int(written))
				}
			}
			return res
		}
	}

	return witty_encode_key_builtin(norm_key, input, b.cursor_app_mode, has_ctrl, has_alt,
		has_shift)
}

fn witty_encode_key_builtin(norm_key string, input PtyVtKeyInput, cursor_app bool, has_ctrl bool, has_alt bool, has_shift bool) []u8 {
	if input.action == 'release' {
		return []u8{}
	}
	if has_ctrl && norm_key.len == 5 && norm_key.starts_with('key_') {
		ch := norm_key[4]
		if ch >= `a` && ch <= `z` {
			code := u8(ch - `a` + 1)
			return if has_alt { [u8(0x1b), code] } else { [code] }
		}
	}
	mut seq := []u8{}
	match norm_key {
		'enter' {
			seq = [u8(`\r`)]
		}
		'escape' {
			seq = [u8(0x1b)]
		}
		'backspace' {
			seq = [u8(0x7f)]
		}
		'tab' {
			seq = if has_shift { '\x1b[Z'.bytes() } else { [u8(`\t`)] }
		}
		'space' {
			seq = if has_ctrl { [u8(0)] } else { [u8(` `)] }
		}
		'arrow_up' {
			seq = if cursor_app { '\x1bOA'.bytes() } else { '\x1b[A'.bytes() }
		}
		'arrow_down' {
			seq = if cursor_app { '\x1bOB'.bytes() } else { '\x1b[B'.bytes() }
		}
		'arrow_right' {
			seq = if cursor_app { '\x1bOC'.bytes() } else { '\x1b[C'.bytes() }
		}
		'arrow_left' {
			seq = if cursor_app { '\x1bOD'.bytes() } else { '\x1b[D'.bytes() }
		}
		'home' {
			seq = '\x1b[H'.bytes()
		}
		'end' {
			seq = '\x1b[F'.bytes()
		}
		'insert' {
			seq = '\x1b[2~'.bytes()
		}
		'delete' {
			seq = '\x1b[3~'.bytes()
		}
		'page_up' {
			seq = '\x1b[5~'.bytes()
		}
		'page_down' {
			seq = '\x1b[6~'.bytes()
		}
		'f1' {
			seq = '\x1bOP'.bytes()
		}
		'f2' {
			seq = '\x1bOQ'.bytes()
		}
		'f3' {
			seq = '\x1bOR'.bytes()
		}
		'f4' {
			seq = '\x1bOS'.bytes()
		}
		'f5' {
			seq = '\x1b[15~'.bytes()
		}
		'f6' {
			seq = '\x1b[17~'.bytes()
		}
		'f7' {
			seq = '\x1b[18~'.bytes()
		}
		'f8' {
			seq = '\x1b[19~'.bytes()
		}
		'f9' {
			seq = '\x1b[20~'.bytes()
		}
		'f10' {
			seq = '\x1b[21~'.bytes()
		}
		'f11' {
			seq = '\x1b[23~'.bytes()
		}
		'f12' {
			seq = '\x1b[24~'.bytes()
		}
		else {
			if input.utf8 != '' {
				seq = input.utf8.bytes()
			} else if norm_key.len == 5 && norm_key.starts_with('key_') {
				ch := norm_key[4]
				out_ch := if has_shift { u8(ch - 32) } else { ch }
				seq = [out_ch]
			} else if norm_key.len == 7 && norm_key.starts_with('digit_') {
				seq = [norm_key[6]]
			}
		}
	}
	if has_alt && seq.len > 0 && seq[0] != 0x1b {
		mut prefixed := [u8(0x1b)]
		prefixed << seq
		return prefixed
	}
	return seq
}

fn (b &WittyVtBackend) is_safe_paste(data string) bool {
	if b.lib != unsafe { nil } {
		return C.veasel_witty_paste_is_safe(b.lib, data.str, u32(data.len))
	}
	return !data.contains('\n') && !data.contains('\x1b[201~')
}

fn (mut b WittyVtBackend) free() {
	if b.lib != unsafe { nil } {
		if b.key_ctx != unsafe { nil } {
			C.veasel_witty_key_ctx_free(b.lib, b.key_ctx)
			b.key_ctx = unsafe { nil }
		}
		if b.osc_parser != unsafe { nil } {
			C.veasel_witty_osc_free(b.lib, b.osc_parser)
			b.osc_parser = unsafe { nil }
		}
		if b.sgr_parser != unsafe { nil } {
			C.veasel_witty_sgr_free(b.lib, b.sgr_parser)
			b.sgr_parser = unsafe { nil }
		}
		if b.owns_lib {
			C.veasel_witty_dl_close(b.lib)
			b.owns_lib = false
		}
		b.lib = unsafe { nil }
	}
	b.primary.cells.clear()
	b.primary.combining.clear()
	b.alt.cells.clear()
	b.alt.combining.clear()
	b.scrollback.clear()
	b.raw_vt.clear()
	b.pending_replies.clear()
}

fn witty_clamp(val int, min_val int, max_val int) int {
	if val < min_val {
		return min_val
	}
	if val > max_val {
		return max_val
	}
	return val
}
