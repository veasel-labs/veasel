module main

import strings
import time

fn test_text_buffer_basic_insert_delete_and_dirty_tracking() {
	mut buf := new_text_buffer('') or { panic(err) }
	assert buf.len_bytes() == 0
	assert buf.len_chars() == 0
	assert buf.len_utf16() == 0
	assert buf.line_count() == 1
	assert buf.line(0) or { panic(err) } == ''
	assert buf.version() == 0
	assert !buf.is_dirty()

	buf.insert(0, 'hello world') or { panic(err) }
	assert buf.text() == 'hello world'
	assert buf.version() == 1
	assert buf.is_dirty()

	snap := buf.snapshot()
	buf.insert(5, ',') or { panic(err) }
	assert buf.text() == 'hello, world'
	assert snap.text() == 'hello world' // CoW snapshot remains immutable
	assert buf.version() == 2

	buf.delete(5, 7) or { panic(err) }
	assert buf.text() == 'helloworld'
	assert buf.version() == 3

	buf.mark_saved()
	assert !buf.is_dirty()

	buf.replace(5, 5, ' ') or { panic(err) }
	assert buf.text() == 'hello world'
	assert buf.is_dirty()
	assert buf.version() == 4
}

fn test_text_buffer_unicode_cjk_emoji_utf16_conversions() {
	// Line 0: "aé中😀b"
	//   'a'  : 1 byte, 1 char, 1 UTF-16 unit  (byte 0..1,  char 0..1, utf16 0..1)
	//   'é'  : 2 bytes, 1 char, 1 UTF-16 unit (byte 1..3,  char 1..2, utf16 1..2)
	//   '中' : 3 bytes, 1 char, 1 UTF-16 unit (byte 3..6,  char 2..3, utf16 2..3)
	//   '😀' : 4 bytes, 1 char, 2 UTF-16 units(byte 6..10, char 3..4, utf16 3..5)
	//   'b'  : 1 byte, 1 char, 1 UTF-16 unit  (byte 10..11,char 4..5, utf16 5..6)
	// '\n'   : 1 byte, 1 char, 1 UTF-16 unit  (byte 11..12,char 5..6, utf16 6..7)
	// Line 1: "🚀日本語"
	//   '🚀' : 4 bytes, 1 char, 2 UTF-16 units(byte 12..16, utf16_col 0..2)
	//   '日' : 3 bytes, 1 char, 1 UTF-16 unit (byte 16..19, utf16_col 2..3)
	//   '本' : 3 bytes, 1 char, 1 UTF-16 unit (byte 19..22, utf16_col 3..4)
	//   '語' : 3 bytes, 1 char, 1 UTF-16 unit (byte 22..25, utf16_col 4..5)
	// '\n'   : 1 byte                         (byte 25..26)
	// Line 2: "👨‍👩‍👧‍👦" (4x 4-byte emoji + 3x 3-byte ZWJ U+200D = 25 bytes, 7 chars, 11 UTF-16 units)
	text := 'aé中😀b\n🚀日本語\n👨‍👩‍👧‍👦'
	buf := new_text_buffer(text) or { panic(err) }

	assert buf.line_count() == 3
	assert buf.line(0) or { panic(err) } == 'aé中😀b'
	assert buf.line(1) or { panic(err) } == '🚀日本語'
	assert buf.line(2) or { panic(err) } == '👨‍👩‍👧‍👦'

	// Check byte <-> UTF-16 point on line 0
	assert buf.byte_to_utf16_point(0) or { panic(err) } == Utf16Point{
		line: 0
		col:  0
	}
	assert buf.byte_to_utf16_point(1) or { panic(err) } == Utf16Point{
		line: 0
		col:  1
	}
	assert buf.byte_to_utf16_point(3) or { panic(err) } == Utf16Point{
		line: 0
		col:  2
	}
	assert buf.byte_to_utf16_point(6) or { panic(err) } == Utf16Point{
		line: 0
		col:  3
	}
	assert buf.byte_to_utf16_point(10) or { panic(err) } == Utf16Point{
		line: 0
		col:  5
	}
	assert buf.byte_to_utf16_point(11) or { panic(err) } == Utf16Point{
		line: 0
		col:  6
	}

	assert buf.utf16_point_to_byte(Utf16Point{ line: 0, col: 3 }) or { panic(err) } == 6
	assert buf.utf16_point_to_byte(Utf16Point{ line: 0, col: 5 }) or { panic(err) } == 10
	assert buf.utf16_point_to_byte(Utf16Point{ line: 0, col: 6 }) or { panic(err) } == 11

	// Mid-surrogate pair UTF-16 column (col 4 splits '😀') must fail cleanly.
	if _ := buf.utf16_point_to_byte(Utf16Point{ line: 0, col: 4 }) {
		assert false, 'expected error for mid-surrogate UTF-16 column'
	}

	// Mid-UTF-8 byte offset (byte 7 splits '😀') must fail cleanly.
	if _ := buf.byte_to_utf16_point(7) {
		assert false, 'expected error for mid-UTF-8 byte offset'
	}

	// Check line 1 (emoji + CJK)
	assert buf.utf16_point_to_byte(Utf16Point{ line: 1, col: 0 }) or { panic(err) } == 12
	assert buf.utf16_point_to_byte(Utf16Point{ line: 1, col: 2 }) or { panic(err) } == 16
	assert buf.utf16_point_to_byte(Utf16Point{ line: 1, col: 5 }) or { panic(err) } == 25
	assert buf.byte_to_char_point(16) or { panic(err) } == CharPoint{
		line: 1
		col:  1
	}
	assert buf.char_point_to_byte(CharPoint{ line: 1, col: 4 }) or { panic(err) } == 25

	// Check line 2 (ZWJ family emoji: 7 codepoints, 11 UTF-16 code units)
	line2_end := buf.line_end_byte(2) or { panic(err) }
	assert buf.byte_to_char_point(line2_end) or { panic(err) } == CharPoint{
		line: 2
		col:  7
	}
	assert buf.byte_to_utf16_point(line2_end) or { panic(err) } == Utf16Point{
		line: 2
		col:  11
	}
	assert buf.utf16_point_to_byte(Utf16Point{ line: 2, col: 11 }) or { panic(err) } == line2_end
}

fn test_text_buffer_crlf_and_slice_lines() {
	buf := new_text_buffer('first\r\nsecond\r\nthird\nfourth') or { panic(err) }
	assert buf.line_count() == 4
	assert buf.line(0) or { panic(err) } == 'first'
	assert buf.line(1) or { panic(err) } == 'second'
	assert buf.line(2) or { panic(err) } == 'third'
	assert buf.line(3) or { panic(err) } == 'fourth'

	sliced := buf.slice_lines(1, 3) or { panic(err) }
	assert sliced == ['second', 'third']

	// point_to_byte on CRLF line stops before '\r'
	end0 := buf.line_end_byte(0) or { panic(err) }
	assert end0 == 5
	assert buf.point_to_byte(TextPoint{ line: 0, col: 5 }) or { panic(err) } == 5
}

fn test_text_buffer_50k_lines_edit_latency() {
	total_lines := 50_000
	mut sb := strings.new_builder(total_lines * 42)
	for i := 0; i < total_lines; i++ {
		sb.write_string('line ${i:05d}: fn compute_value(x int) int { return x + ${i} }')
		if i + 1 < total_lines {
			sb.write_u8(`\n`)
		}
	}
	initial_text := sb.str()
	mut buf := new_text_buffer(initial_text) or { panic(err) }
	assert buf.line_count() == total_lines
	assert buf.line(0) or { panic(err) }.starts_with('line 00000:')
	assert buf.line(25_000) or { panic(err) }.starts_with('line 25000:')
	assert buf.line(49_999) or { panic(err) }.starts_with('line 49999:')

	// Virtualized viewport slice in the middle of the 50k-line document.
	viewport := buf.slice_lines(25_000, 25_040) or { panic(err) }
	assert viewport.len == 40
	assert viewport[0].starts_with('line 25000:')
	assert viewport[39].starts_with('line 25039:')

	// Benchmark 100 incremental inserts + deletes across beginning, middle, and end.
	sw := time.new_stopwatch()
	mut edits_done := 0
	for i := 0; i < 50; i++ {
		mid_line := 10_000 + i * 500
		offset := buf.line_start_byte(mid_line) or { panic(err) }
		buf.insert(offset, '// edited\n') or { panic(err) }
		edits_done++
		buf.delete(offset, offset + 10) or { panic(err) }
		edits_done++
	}
	elapsed_ms := sw.elapsed().milliseconds()
	assert edits_done == 100
	assert buf.line_count() == total_lines
	assert buf.len_bytes() == initial_text.len
	// 100 edits on a 50k-line rope should complete in well under 2 seconds (typically < 15 ms).
	assert elapsed_ms < 2_000, 'expected 100 edits on 50k-line rope < 2000ms, got ${elapsed_ms}ms'
}
