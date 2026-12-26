module main

import strings

const max_fallback_raw_vt_bytes = 256 * 1024
const max_fallback_scrollback_lines = 10_000

fn legacy_pty_vt_backend_name() string {
	return 'fallback'
}

struct FallbackCell {
mut:
	text          string
	fg            string
	bg            string
	bold          bool
	italic        bool
	underline     bool
	faint         bool
	inverse       bool
	strikethrough bool
}

struct FallbackStyle {
mut:
	fg            string
	bg            string
	bold          bool
	italic        bool
	underline     bool
	faint         bool
	inverse       bool
	strikethrough bool
}

enum FallbackParseState {
	ground
	esc
	csi
	osc
	osc_esc
	dcs_skip
	dcs_esc
}

@[heap]
struct LegacyPtyVtBackend {
mut:
	cols               int
	rows               int
	title              string
	pwd                string
	alt_screen         bool
	cursor_app_mode    bool
	cursor_visible     bool = true
	cursor_x           int
	cursor_y           int
	saved_x            int
	saved_y            int
	primary_grid       [][]FallbackCell
	primary_scrollback []string
	alt_grid           [][]FallbackCell
	style              FallbackStyle
	parse_state        FallbackParseState = .ground
	seq_buf            []u8
	utf8_buf           []u8
	raw_vt             string
	osc_events         []PtyVtOscEvent
	pending_replies    [][]u8
}

fn new_fallback_grid(cols int, rows int) [][]FallbackCell {
	mut g := [][]FallbackCell{len: rows}
	for r in 0 .. rows {
		g[r] = []FallbackCell{len: cols}
	}
	return g
}

fn new_legacy_pty_vt_backend(cols int, rows int) &LegacyPtyVtBackend {
	return &LegacyPtyVtBackend{
		cols:         cols
		rows:         rows
		primary_grid: new_fallback_grid(cols, rows)
		alt_grid:     new_fallback_grid(cols, rows)
	}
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

fn (mut b LegacyPtyVtBackend) active_grid() [][]FallbackCell {
	return if b.alt_screen { b.alt_grid } else { b.primary_grid }
}

fn (mut b LegacyPtyVtBackend) set_active_cell(row int, col int, cell FallbackCell) {
	if row < 0 || row >= b.rows || col < 0 || col >= b.cols {
		return
	}
	if b.alt_screen {
		b.alt_grid[row][col] = cell
	} else {
		b.primary_grid[row][col] = cell
	}
}

fn (mut b LegacyPtyVtBackend) clear_active_row(row int, from_col int, to_col int) {
	if row < 0 || row >= b.rows {
		return
	}
	start := if from_col < 0 { 0 } else { from_col }
	end := if to_col > b.cols { b.cols } else { to_col }
	for c in start .. end {
		b.set_active_cell(row, c, FallbackCell{})
	}
}

fn (mut b LegacyPtyVtBackend) push_osc_event(ev PtyVtOscEvent) {
	if b.osc_events.len >= max_pty_vt_osc_events {
		b.osc_events.delete(0)
	}
	b.osc_events << ev
}

fn (mut b LegacyPtyVtBackend) append_raw_vt(chunk string) {
	combined := b.raw_vt + chunk
	if combined.len <= max_fallback_raw_vt_bytes {
		b.raw_vt = combined
		return
	}
	mut start := combined.len - max_fallback_raw_vt_bytes
	for start < combined.len && (combined[start] & 0xc0) == 0x80 {
		start++
	}
	b.raw_vt = combined[start..]
}

fn fallback_row_text(row []FallbackCell) string {
	mut sb := strings.new_builder(row.len)
	mut last_non_empty := -1
	for i, cell in row {
		if cell.text != '' {
			last_non_empty = i
		}
	}
	if last_non_empty < 0 {
		return ''
	}
	for i in 0 .. last_non_empty + 1 {
		txt := row[i].text
		if txt == '' {
			sb.write_u8(` `)
		} else {
			sb.write_string(txt)
		}
	}
	return sb.str().trim_right(' ')
}

fn (mut b LegacyPtyVtBackend) scroll_up() {
	if b.alt_screen {
		if b.alt_grid.len > 0 {
			b.alt_grid.delete(0)
			b.alt_grid << []FallbackCell{len: b.cols}
		}
		return
	}
	if b.primary_grid.len > 0 {
		top_line := fallback_row_text(b.primary_grid[0])
		if b.primary_scrollback.len >= max_fallback_scrollback_lines {
			b.primary_scrollback.delete(0)
		}
		b.primary_scrollback << top_line
		b.primary_grid.delete(0)
		b.primary_grid << []FallbackCell{len: b.cols}
	}
}

fn (mut b LegacyPtyVtBackend) newline() {
	if b.cursor_y + 1 >= b.rows {
		b.scroll_up()
		b.cursor_y = b.rows - 1
	} else {
		b.cursor_y++
	}
}

fn (mut b LegacyPtyVtBackend) put_grapheme(text string) {
	if b.cursor_x >= b.cols {
		b.cursor_x = 0
		b.newline()
	}
	b.set_active_cell(b.cursor_y, b.cursor_x, FallbackCell{
		text:          text
		fg:            b.style.fg
		bg:            b.style.bg
		bold:          b.style.bold
		italic:        b.style.italic
		underline:     b.style.underline
		faint:         b.style.faint
		inverse:       b.style.inverse
		strikethrough: b.style.strikethrough
	})
	b.cursor_x++
}

fn utf8_expected_len(first u8) int {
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

fn (mut b LegacyPtyVtBackend) write_bytes(data []u8) {
	if data.len == 0 {
		return
	}
	b.append_raw_vt(data.bytestr())
	for byte_val in data {
		match b.parse_state {
			.ground {
				if b.utf8_buf.len > 0 {
					if (byte_val & 0xc0) == 0x80 {
						b.utf8_buf << byte_val
						need := utf8_expected_len(b.utf8_buf[0])
						if b.utf8_buf.len >= need {
							b.put_grapheme(b.utf8_buf.bytestr())
							b.utf8_buf.clear()
						}
						continue
					}
					b.utf8_buf.clear()
				}
				match byte_val {
					0x1b {
						b.parse_state = .esc
						b.seq_buf.clear()
					}
					`\r` {
						b.cursor_x = 0
					}
					`\n` {
						b.newline()
					}
					`\b` {
						if b.cursor_x > 0 {
							b.cursor_x--
						}
					}
					`\t` {
						next_tab := ((b.cursor_x / 8) + 1) * 8
						b.cursor_x = if next_tab < b.cols { next_tab } else { b.cols - 1 }
					}
					0x07 {}
					else {
						if byte_val >= 0x20 && byte_val != 0x7f {
							if byte_val < 0x80 {
								b.put_grapheme([byte_val].bytestr())
							} else {
								need := utf8_expected_len(byte_val)
								if need > 1 {
									b.utf8_buf << byte_val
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
						b.parse_state = .ground
					}
					`8` {
						b.cursor_x = clamp_int(b.saved_x, 0, b.cols - 1)
						b.cursor_y = clamp_int(b.saved_y, 0, b.rows - 1)
						b.parse_state = .ground
					}
					`c` {
						b.reset_state()
						b.parse_state = .ground
					}
					else {
						// Ignore 2-byte ESC or charset designation
						if byte_val >= 0x20 && byte_val <= 0x2f {
							// intermediate byte, remain in esc briefly or return
						} else {
							b.parse_state = .ground
						}
					}
				}
			}
			.csi {
				if byte_val >= 0x40 && byte_val <= 0x7e {
					b.handle_csi(b.seq_buf.bytestr(), byte_val)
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
					b.handle_osc(b.seq_buf.bytestr())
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
					b.handle_osc(b.seq_buf.bytestr())
					b.seq_buf.clear()
					b.parse_state = .ground
				} else {
					b.seq_buf.clear()
					b.parse_state = .ground
				}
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

fn (mut b LegacyPtyVtBackend) reset_state() {
	b.alt_screen = false
	b.cursor_app_mode = false
	b.cursor_visible = true
	b.cursor_x = 0
	b.cursor_y = 0
	b.style = FallbackStyle{}
	b.primary_grid = new_fallback_grid(b.cols, b.rows)
	b.alt_grid = new_fallback_grid(b.cols, b.rows)
}

fn parse_csi_params(raw string) (string, []int) {
	mut prefix := ''
	mut rest := raw
	if rest.len > 0 && rest[0] in [`?`, `>`, `=`, `<`] {
		prefix = rest[..1]
		rest = rest[1..]
	}
	if rest == '' {
		return prefix, []int{}
	}
	parts := rest.split(';')
	mut params := []int{cap: parts.len}
	for p in parts {
		if p == '' {
			params << 0
		} else {
			params << p.int()
		}
	}
	return prefix, params
}

fn (mut b LegacyPtyVtBackend) handle_csi(raw string, final u8) {
	prefix, params := parse_csi_params(raw)
	p0 := if params.len > 0 { params[0] } else { 0 }
	p1 := if params.len > 1 { params[1] } else { 0 }

	if prefix == '?' {
		match final {
			`h`, `l` {
				enable := final == `h`
				for p in params {
					match p {
						1 {
							b.cursor_app_mode = enable
						}
						25 {
							b.cursor_visible = enable
						}
						47, 1047, 1049 {
							if enable && !b.alt_screen {
								b.saved_x = b.cursor_x
								b.saved_y = b.cursor_y
								b.alt_screen = true
								b.alt_grid = new_fallback_grid(b.cols, b.rows)
								b.cursor_x = 0
								b.cursor_y = 0
							} else if !enable && b.alt_screen {
								b.alt_screen = false
								b.cursor_x = clamp_int(b.saved_x, 0, b.cols - 1)
								b.cursor_y = clamp_int(b.saved_y, 0, b.rows - 1)
							}
						}
						else {}
					}
				}
			}
			else {}
		}
		return
	}

	if prefix == '>' {
		match final {
			`c` {
				b.pending_replies << '\x1b[>1;100;0c'.bytes()
			}
			`q` {
				b.pending_replies << '\x1bP>|veasel-vt(1.1.0)\x1b\\'.bytes()
			}
			else {}
		}
		return
	}

	if prefix != '' {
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
			b.cursor_y = clamp_int(b.cursor_y - n, 0, b.rows - 1)
		}
		`B` {
			n := if p0 > 0 { p0 } else { 1 }
			b.cursor_y = clamp_int(b.cursor_y + n, 0, b.rows - 1)
		}
		`C` {
			n := if p0 > 0 { p0 } else { 1 }
			b.cursor_x = clamp_int(b.cursor_x + n, 0, b.cols - 1)
		}
		`D` {
			n := if p0 > 0 { p0 } else { 1 }
			b.cursor_x = clamp_int(b.cursor_x - n, 0, b.cols - 1)
		}
		`G` {
			col := if p0 > 0 { p0 - 1 } else { 0 }
			b.cursor_x = clamp_int(col, 0, b.cols - 1)
		}
		`H`, `f` {
			row := if p0 > 0 { p0 - 1 } else { 0 }
			col := if p1 > 0 { p1 - 1 } else { 0 }
			b.cursor_y = clamp_int(row, 0, b.rows - 1)
			b.cursor_x = clamp_int(col, 0, b.cols - 1)
		}
		`J` {
			match p0 {
				0 {
					b.clear_active_row(b.cursor_y, b.cursor_x, b.cols)
					for r in b.cursor_y + 1 .. b.rows {
						b.clear_active_row(r, 0, b.cols)
					}
				}
				1 {
					for r in 0 .. b.cursor_y {
						b.clear_active_row(r, 0, b.cols)
					}
					b.clear_active_row(b.cursor_y, 0, b.cursor_x + 1)
				}
				2, 3 {
					for r in 0 .. b.rows {
						b.clear_active_row(r, 0, b.cols)
					}
				}
				else {}
			}
		}
		`K` {
			match p0 {
				0 { b.clear_active_row(b.cursor_y, b.cursor_x, b.cols) }
				1 { b.clear_active_row(b.cursor_y, 0, b.cursor_x + 1) }
				2 { b.clear_active_row(b.cursor_y, 0, b.cols) }
				else {}
			}
		}
		`m` {
			b.apply_sgr(params)
		}
		else {}
	}
}

fn ansi_16_hex(idx int) string {
	palette := [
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
	if idx >= 0 && idx < palette.len {
		return palette[idx]
	}
	return ''
}

fn xterm_256_hex(idx int) string {
	if idx < 16 {
		return ansi_16_hex(idx)
	}
	if idx >= 16 && idx < 232 {
		v := idx - 16
		r := (v / 36) % 6
		g := (v / 6) % 6
		b := v % 6
		steps := [0, 95, 135, 175, 215, 255]
		return '#${u8(steps[r]):02x}${u8(steps[g]):02x}${u8(steps[b]):02x}'
	}
	if idx >= 232 && idx <= 255 {
		gray := u8(8 + (idx - 232) * 10)
		return '#${gray:02x}${gray:02x}${gray:02x}'
	}
	return ''
}

fn (mut b LegacyPtyVtBackend) apply_sgr(params []int) {
	if params.len == 0 {
		b.style = FallbackStyle{}
		return
	}
	mut i := 0
	for i < params.len {
		p := params[i]
		match p {
			0 {
				b.style = FallbackStyle{}
			}
			1 {
				b.style.bold = true
			}
			2 {
				b.style.faint = true
			}
			3 {
				b.style.italic = true
			}
			4 {
				b.style.underline = true
			}
			7 {
				b.style.inverse = true
			}
			9 {
				b.style.strikethrough = true
			}
			22 {
				b.style.bold = false
				b.style.faint = false
			}
			23 {
				b.style.italic = false
			}
			24 {
				b.style.underline = false
			}
			27 {
				b.style.inverse = false
			}
			29 {
				b.style.strikethrough = false
			}
			30...37 {
				b.style.fg = ansi_16_hex(p - 30)
			}
			39 {
				b.style.fg = ''
			}
			40...47 {
				b.style.bg = ansi_16_hex(p - 40)
			}
			49 {
				b.style.bg = ''
			}
			90...97 {
				b.style.fg = ansi_16_hex(8 + (p - 90))
			}
			100...107 {
				b.style.bg = ansi_16_hex(8 + (p - 100))
			}
			38 {
				if i + 2 < params.len && params[i + 1] == 5 {
					b.style.fg = xterm_256_hex(params[i + 2])
					i += 2
				} else if i + 4 < params.len && params[i + 1] == 2 {
					r := u8(clamp_int(params[i + 2], 0, 255))
					g := u8(clamp_int(params[i + 3], 0, 255))
					bl := u8(clamp_int(params[i + 4], 0, 255))
					b.style.fg = '#${r:02x}${g:02x}${bl:02x}'
					i += 4
				}
			}
			48 {
				if i + 2 < params.len && params[i + 1] == 5 {
					b.style.bg = xterm_256_hex(params[i + 2])
					i += 2
				} else if i + 4 < params.len && params[i + 1] == 2 {
					r := u8(clamp_int(params[i + 2], 0, 255))
					g := u8(clamp_int(params[i + 3], 0, 255))
					bl := u8(clamp_int(params[i + 4], 0, 255))
					b.style.bg = '#${r:02x}${g:02x}${bl:02x}'
					i += 4
				}
			}
			else {}
		}
		i++
	}
}

fn (mut b LegacyPtyVtBackend) handle_osc(payload string) {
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
		'9' {
			if !rest.starts_with('4;') {
				b.push_osc_event(PtyVtOscEvent{
					kind:  'notification'
					body:  rest
					value: rest
				})
			}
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

fn (mut b LegacyPtyVtBackend) drain_pty_replies() [][]u8 {
	if b.pending_replies.len == 0 {
		return [][]u8{}
	}
	out := b.pending_replies.clone()
	b.pending_replies.clear()
	return out
}

fn resize_fallback_grid(old_grid [][]FallbackCell, new_cols int, new_rows int) [][]FallbackCell {
	mut next := new_fallback_grid(new_cols, new_rows)
	copy_rows := if old_grid.len < new_rows { old_grid.len } else { new_rows }
	for r in 0 .. copy_rows {
		copy_cols := if old_grid[r].len < new_cols { old_grid[r].len } else { new_cols }
		for c in 0 .. copy_cols {
			next[r][c] = old_grid[r][c]
		}
	}
	return next
}

fn (mut b LegacyPtyVtBackend) resize(cols int, rows int) bool {
	if cols <= 0 || rows <= 0 {
		return false
	}
	b.primary_grid = resize_fallback_grid(b.primary_grid, cols, rows)
	b.alt_grid = resize_fallback_grid(b.alt_grid, cols, rows)
	b.cols = cols
	b.rows = rows
	b.cursor_x = clamp_int(b.cursor_x, 0, cols - 1)
	b.cursor_y = clamp_int(b.cursor_y, 0, rows - 1)
	return true
}

fn (b &LegacyPtyVtBackend) current_title() string {
	return b.title
}

fn (b &LegacyPtyVtBackend) current_pwd() string {
	return b.pwd
}

fn (mut b LegacyPtyVtBackend) format(fmt string) string {
	if fmt == 'vt' {
		return sanitize_utf8_string(b.raw_vt)
	}
	grid := b.active_grid()
	mut lines := []string{}
	if !b.alt_screen {
		for line in b.primary_scrollback {
			lines << line
		}
	}
	for row in grid {
		lines << fallback_row_text(row)
	}
	for lines.len > 0 && lines[lines.len - 1] == '' {
		lines.delete_last()
	}
	return lines.join('\n')
}

fn (mut b LegacyPtyVtBackend) snapshot(include_cells bool) PtyVtSnapshot {
	grid := b.active_grid()
	mut rows_data := []PtyVtRow{}
	if include_cells {
		rows_data = []PtyVtRow{cap: grid.len}
		for y, row in grid {
			mut cells := []PtyVtCell{cap: row.len}
			for x, c in row {
				cells << PtyVtCell{
					x:             x
					text:          c.text
					fg:            if c.fg != '' { c.fg } else { '#e9e1cf' }
					bg:            c.bg
					bold:          c.bold
					italic:        c.italic
					underline:     c.underline
					faint:         c.faint
					inverse:       c.inverse
					strikethrough: c.strikethrough
				}
			}
			rows_data << PtyVtRow{
				y:     y
				text:  fallback_row_text(row)
				cells: cells
			}
		}
	}
	sb_rows := if b.alt_screen { 0 } else { b.primary_scrollback.len }
	return PtyVtSnapshot{
		backend:         legacy_pty_vt_backend_name()
		cols:            b.cols
		rows:            b.rows
		screen:          if b.alt_screen { 'alternate' } else { 'primary' }
		scrollback_rows: sb_rows
		total_rows:      sb_rows + b.rows
		title:           b.title
		pwd:             b.pwd
		fg_default:      '#e9e1cf'
		bg_default:      '#161510'
		cursor:          PtyVtCursor{
			x:       b.cursor_x
			y:       b.cursor_y
			visible: b.cursor_visible
			style:   'block'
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
	if input.action == 'release' {
		return []u8{}
	}
	norm_key := normalize_vt_key_name(input.key)
	mut has_ctrl := false
	mut has_alt := false
	mut has_shift := false
	for m in input.mods {
		nm := normalize_vt_mod_name(m)
		match nm {
			'ctrl' { has_ctrl = true }
			'alt' { has_alt = true }
			'shift' { has_shift = true }
			else {}
		}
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
			seq = if b.cursor_app_mode { '\x1bOA'.bytes() } else { '\x1b[A'.bytes() }
		}
		'arrow_down' {
			seq = if b.cursor_app_mode { '\x1bOB'.bytes() } else { '\x1b[B'.bytes() }
		}
		'arrow_right' {
			seq = if b.cursor_app_mode { '\x1bOC'.bytes() } else { '\x1b[C'.bytes() }
		}
		'arrow_left' {
			seq = if b.cursor_app_mode { '\x1bOD'.bytes() } else { '\x1b[D'.bytes() }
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

fn (mut b LegacyPtyVtBackend) free() {
	b.primary_grid.clear()
	b.alt_grid.clear()
	b.primary_scrollback.clear()
	b.pending_replies.clear()
	b.raw_vt = ''
}

fn clamp_int(val int, min_val int, max_val int) int {
	if val < min_val {
		return min_val
	}
	if val > max_val {
		return max_val
	}
	return val
}
