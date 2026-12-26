module main

import encoding.utf8
import os
import strings

// Native V Copy-on-Write (CoW) AVL Rope with SumTree-style monoid summaries.
//
// Each node caches a TextSummary (bytes, chars, utf16_units, newlines), giving
// O(log n) conversion between byte offsets, char columns, UTF-16 code unit
// offsets/positions (LSP-compatible), and 0-based line indices, plus O(1)
// immutable snapshots without full-document reallocation on edits.

const rope_max_leaf_bytes = 1024

pub struct TextSummary {
pub:
	bytes       int
	chars       int
	utf16_units int
	newlines    int
}

fn (a TextSummary) add(b TextSummary) TextSummary {
	return TextSummary{
		bytes:       a.bytes + b.bytes
		chars:       a.chars + b.chars
		utf16_units: a.utf16_units + b.utf16_units
		newlines:    a.newlines + b.newlines
	}
}

pub struct TextPoint {
pub:
	line int
	col  int
}

pub struct CharPoint {
pub:
	line int
	col  int
}

pub struct Utf16Point {
pub:
	line int
	col  int
}

@[heap]
struct RopeNode {
	is_leaf bool
	height  int
	summary TextSummary
	text    string
	left    &RopeNode = unsafe { nil }
	right   &RopeNode = unsafe { nil }
}

pub struct Rope {
	root &RopeNode = unsafe { nil }
}

pub struct TextBuffer {
mut:
	rope          Rope
	version       u64
	saved_version u64
	dirty         bool
}

fn summarize_utf8(s string) TextSummary {
	mut chars := 0
	mut utf16_units := 0
	mut newlines := 0
	mut i := 0
	for i < s.len {
		b := s[i]
		if b < 0x80 {
			if b == `\n` {
				newlines++
			}
			chars++
			utf16_units++
			i++
		} else if b < 0xe0 {
			chars++
			utf16_units++
			i += 2
		} else if b < 0xf0 {
			chars++
			utf16_units++
			i += 3
		} else {
			// 4-byte UTF-8 sequence encodes U+10000..U+10FFFF -> UTF-16 surrogate pair (2 units).
			chars++
			utf16_units += 2
			i += 4
		}
	}
	return TextSummary{
		bytes:       s.len
		chars:       chars
		utf16_units: utf16_units
		newlines:    newlines
	}
}

fn utf8_is_char_boundary_str(s string, idx int) bool {
	if idx == 0 || idx == s.len {
		return true
	}
	if idx < 0 || idx > s.len {
		return false
	}
	return (s[idx] & 0xc0) != 0x80
}

fn utf8_byte_seq_len(b u8) int {
	if b < 0x80 {
		return 1
	}
	if b < 0xe0 {
		return 2
	}
	if b < 0xf0 {
		return 3
	}
	return 4
}

fn utf8_prev_boundary_str(s string, idx int) int {
	mut pos := idx
	if pos > s.len {
		pos = s.len
	}
	for pos > 0 && (s[pos] & 0xc0) == 0x80 {
		pos--
	}
	return pos
}

@[unsafe]
fn make_rope_leaf(text string) &RopeNode {
	if text.len == 0 {
		return unsafe { nil }
	}
	return &RopeNode{
		is_leaf: true
		height:  0
		summary: summarize_utf8(text)
		text:    text
	}
}

fn rope_node_height(n &RopeNode) int {
	if isnil(n) {
		return -1
	}
	return n.height
}

fn make_rope_branch(left &RopeNode, right &RopeNode) &RopeNode {
	if isnil(left) {
		return right
	}
	if isnil(right) {
		return left
	}
	lh := left.height
	rh := right.height
	h := if lh > rh { lh + 1 } else { rh + 1 }
	return &RopeNode{
		is_leaf: false
		height:  h
		summary: left.summary.add(right.summary)
		left:    left
		right:   right
	}
}

fn rope_balance(left &RopeNode, right &RopeNode) &RopeNode {
	if isnil(left) {
		return right
	}
	if isnil(right) {
		return left
	}
	lh := left.height
	rh := right.height
	if lh > rh + 1 {
		if rope_node_height(left.left) >= rope_node_height(left.right) {
			return make_rope_branch(left.left, make_rope_branch(left.right, right))
		}
		lr := left.right
		new_left := make_rope_branch(left.left, lr.left)
		new_right := make_rope_branch(lr.right, right)
		return make_rope_branch(new_left, new_right)
	}
	if rh > lh + 1 {
		if rope_node_height(right.right) >= rope_node_height(right.left) {
			return make_rope_branch(make_rope_branch(left, right.left), right.right)
		}
		rl := right.left
		new_left := make_rope_branch(left, rl.left)
		new_right := make_rope_branch(rl.right, right.right)
		return make_rope_branch(new_left, new_right)
	}
	return make_rope_branch(left, right)
}

fn rope_concat(a &RopeNode, b &RopeNode) &RopeNode {
	if isnil(a) {
		return b
	}
	if isnil(b) {
		return a
	}
	if a.is_leaf && b.is_leaf && a.summary.bytes + b.summary.bytes <= rope_max_leaf_bytes {
		return unsafe { make_rope_leaf(a.text + b.text) }
	}
	if a.height > b.height + 1 {
		return rope_balance(a.left, rope_concat(a.right, b))
	}
	if b.height > a.height + 1 {
		return rope_balance(rope_concat(a, b.left), b.right)
	}
	return make_rope_branch(a, b)
}

@[unsafe]
fn rope_split(node &RopeNode, byte_offset int) (&RopeNode, &RopeNode) {
	if isnil(node) {
		return unsafe { nil }, unsafe { nil }
	}
	if byte_offset <= 0 {
		return unsafe { nil }, node
	}
	if byte_offset >= node.summary.bytes {
		return node, unsafe { nil }
	}
	if node.is_leaf {
		return make_rope_leaf(node.text[..byte_offset]), make_rope_leaf(node.text[byte_offset..])
	}
	left_bytes := node.left.summary.bytes
	if byte_offset == left_bytes {
		return node.left, node.right
	}
	if byte_offset < left_bytes {
		l1, l2 := rope_split(node.left, byte_offset)
		return l1, rope_concat(l2, node.right)
	}
	r1, r2 := rope_split(node.right, byte_offset - left_bytes)
	return rope_concat(node.left, r1), r2
}

@[unsafe]
fn build_balanced_rope_nodes(leaves []&RopeNode, start int, end int) &RopeNode {
	count := end - start
	if count <= 0 {
		return unsafe { nil }
	}
	if count == 1 {
		return leaves[start]
	}
	mid := start + count / 2
	left := build_balanced_rope_nodes(leaves, start, mid)
	right := build_balanced_rope_nodes(leaves, mid, end)
	return make_rope_branch(left, right)
}

fn rope_from_valid_utf8(text string) Rope {
	if text.len == 0 {
		return Rope{}
	}
	if text.len <= rope_max_leaf_bytes {
		return Rope{
			root: unsafe { make_rope_leaf(text) }
		}
	}
	mut leaves := []&RopeNode{cap: (text.len / rope_max_leaf_bytes) + 1}
	mut offset := 0
	for offset < text.len {
		mut end := offset + rope_max_leaf_bytes
		if end >= text.len {
			end = text.len
		} else {
			end = utf8_prev_boundary_str(text, end)
			if end <= offset {
				// Defensive fallback: advance past one codepoint.
				end = offset + utf8_byte_seq_len(text[offset])
				if end > text.len {
					end = text.len
				}
			}
		}
		leaves << unsafe { make_rope_leaf(text[offset..end]) }
		offset = end
	}
	return Rope{
		root: unsafe { build_balanced_rope_nodes(leaves, 0, leaves.len) }
	}
}

pub fn new_rope(text string) !Rope {
	if text.len > 0 && !utf8.validate_str(text) {
		return error('text is not valid UTF-8')
	}
	return rope_from_valid_utf8(text)
}

pub fn (r Rope) summary() TextSummary {
	if isnil(r.root) {
		return TextSummary{}
	}
	return r.root.summary
}

pub fn (r Rope) len_bytes() int {
	return r.summary().bytes
}

pub fn (r Rope) len_chars() int {
	return r.summary().chars
}

pub fn (r Rope) len_utf16() int {
	return r.summary().utf16_units
}

pub fn (r Rope) line_count() int {
	return r.summary().newlines + 1
}

pub fn (r Rope) is_char_boundary(byte_offset int) bool {
	total := r.len_bytes()
	if byte_offset < 0 || byte_offset > total {
		return false
	}
	if byte_offset == 0 || byte_offset == total {
		return true
	}
	mut node := r.root
	mut local := byte_offset
	for !isnil(node) && !node.is_leaf {
		left_bytes := node.left.summary.bytes
		if local < left_bytes {
			node = node.left
		} else {
			local -= left_bytes
			node = node.right
		}
	}
	if isnil(node) {
		return false
	}
	return utf8_is_char_boundary_str(node.text, local)
}

pub fn (r Rope) byte_at(byte_offset int) !u8 {
	if byte_offset < 0 || byte_offset >= r.len_bytes() {
		return error('byte offset ${byte_offset} out of bounds (len=${r.len_bytes()})')
	}
	mut node := r.root
	mut local := byte_offset
	for !isnil(node) && !node.is_leaf {
		left_bytes := node.left.summary.bytes
		if local < left_bytes {
			node = node.left
		} else {
			local -= left_bytes
			node = node.right
		}
	}
	return node.text[local]
}

pub fn (r Rope) insert(byte_offset int, text string) !Rope {
	if text.len > 0 && !utf8.validate_str(text) {
		return error('inserted text is not valid UTF-8')
	}
	if !r.is_char_boundary(byte_offset) {
		return error('insert byte offset ${byte_offset} is not a valid UTF-8 boundary')
	}
	if text.len == 0 {
		return r
	}
	mid := rope_from_valid_utf8(text)
	left, right := unsafe { rope_split(r.root, byte_offset) }
	return Rope{
		root: rope_concat(rope_concat(left, mid.root), right)
	}
}

pub fn (r Rope) delete(start_byte int, end_byte int) !Rope {
	if start_byte < 0 || end_byte < start_byte || end_byte > r.len_bytes() {
		return error('delete range [${start_byte}, ${end_byte}) out of bounds (len=${r.len_bytes()})')
	}
	if !r.is_char_boundary(start_byte) || !r.is_char_boundary(end_byte) {
		return error('delete range [${start_byte}, ${end_byte}) is not on UTF-8 boundaries')
	}
	if start_byte == end_byte {
		return r
	}
	left, rest := unsafe { rope_split(r.root, start_byte) }
	_, right := unsafe { rope_split(rest, end_byte - start_byte) }
	return Rope{
		root: rope_concat(left, right)
	}
}

fn rope_collect_slice(node &RopeNode, node_start int, req_start int, req_end int, mut out strings.Builder) {
	if isnil(node) {
		return
	}
	node_end := node_start + node.summary.bytes
	if req_end <= node_start || req_start >= node_end {
		return
	}
	if node.is_leaf {
		s := if req_start > node_start { req_start - node_start } else { 0 }
		e := if req_end < node_end { req_end - node_start } else { node.summary.bytes }
		if s < e {
			out.write_string(node.text[s..e])
		}
		return
	}
	left_bytes := node.left.summary.bytes
	rope_collect_slice(node.left, node_start, req_start, req_end, mut out)
	rope_collect_slice(node.right, node_start + left_bytes, req_start, req_end, mut out)
}

pub fn (r Rope) slice_bytes(start_byte int, end_byte int) !string {
	if start_byte < 0 || end_byte < start_byte || end_byte > r.len_bytes() {
		return error('slice range [${start_byte}, ${end_byte}) out of bounds (len=${r.len_bytes()})')
	}
	if !r.is_char_boundary(start_byte) || !r.is_char_boundary(end_byte) {
		return error('slice range [${start_byte}, ${end_byte}) is not on UTF-8 boundaries')
	}
	if start_byte == end_byte {
		return ''
	}
	mut out := strings.new_builder(end_byte - start_byte)
	rope_collect_slice(r.root, 0, start_byte, end_byte, mut out)
	return out.str()
}

pub fn (r Rope) text() string {
	total := r.len_bytes()
	if total == 0 {
		return ''
	}
	mut out := strings.new_builder(total)
	rope_collect_slice(r.root, 0, 0, total, mut out)
	return out.str()
}

pub fn (r Rope) line_start_byte(line_idx int) !int {
	lines := r.line_count()
	if line_idx < 0 || line_idx >= lines {
		return error('line index ${line_idx} out of bounds (lines=${lines})')
	}
	if line_idx == 0 {
		return 0
	}
	mut node := r.root
	mut target_nl := line_idx
	mut bytes_before := 0
	for !isnil(node) && !node.is_leaf {
		left_nl := node.left.summary.newlines
		if target_nl <= left_nl {
			node = node.left
		} else {
			target_nl -= left_nl
			bytes_before += node.left.summary.bytes
			node = node.right
		}
	}
	mut nl_seen := 0
	for i := 0; i < node.text.len; i++ {
		if node.text[i] == `\n` {
			nl_seen++
			if nl_seen == target_nl {
				return bytes_before + i + 1
			}
		}
	}
	return error('internal rope newline index mismatch for line ${line_idx}')
}

// line_end_byte returns the byte offset of the end of line_idx, excluding
// trailing '\n' or '\r\n'.
pub fn (r Rope) line_end_byte(line_idx int) !int {
	lines := r.line_count()
	if line_idx < 0 || line_idx >= lines {
		return error('line index ${line_idx} out of bounds (lines=${lines})')
	}
	if line_idx + 1 < lines {
		next_start := r.line_start_byte(line_idx + 1)!
		mut end := next_start - 1 // exclude '\n'
		if end > 0 {
			prev := r.byte_at(end - 1) or { u8(0) }
			if prev == `\r` {
				end--
			}
		}
		return end
	}
	return r.len_bytes()
}

pub fn (r Rope) line(line_idx int) !string {
	start := r.line_start_byte(line_idx)!
	end := r.line_end_byte(line_idx)!
	return r.slice_bytes(start, end)
}

// slice_lines returns lines in the half-open range [start_line, end_line).
pub fn (r Rope) slice_lines(start_line int, end_line int) ![]string {
	total := r.line_count()
	if start_line < 0 || end_line < start_line || end_line > total {
		return error('line slice [${start_line}, ${end_line}) out of bounds (lines=${total})')
	}
	count := end_line - start_line
	if count == 0 {
		return []string{}
	}
	start_byte := r.line_start_byte(start_line)!
	end_byte := r.line_end_byte(end_line - 1)!
	raw := r.slice_bytes(start_byte, end_byte)!
	mut lines := []string{cap: count}
	mut line_start := 0
	for i := 0; i < raw.len; i++ {
		if raw[i] == `\n` {
			mut line_end := i
			if line_end > line_start && raw[line_end - 1] == `\r` {
				line_end--
			}
			lines << raw[line_start..line_end]
			line_start = i + 1
		}
	}
	lines << raw[line_start..]
	return lines
}

pub fn (r Rope) byte_to_point(byte_offset int) !TextPoint {
	if !r.is_char_boundary(byte_offset) {
		return error('byte offset ${byte_offset} is not a valid UTF-8 boundary')
	}
	if byte_offset == 0 {
		return TextPoint{
			line: 0
			col:  0
		}
	}
	mut node := r.root
	mut local := byte_offset
	mut nl_before := 0
	for !isnil(node) && !node.is_leaf {
		left_bytes := node.left.summary.bytes
		if local <= left_bytes {
			node = node.left
		} else {
			nl_before += node.left.summary.newlines
			local -= left_bytes
			node = node.right
		}
	}
	for i := 0; i < local; i++ {
		if node.text[i] == `\n` {
			nl_before++
		}
	}
	line_start := r.line_start_byte(nl_before)!
	return TextPoint{
		line: nl_before
		col:  byte_offset - line_start
	}
}

pub fn (r Rope) point_to_byte(point TextPoint) !int {
	if point.col < 0 {
		return error('column ${point.col} must be non-negative')
	}
	start := r.line_start_byte(point.line)!
	end := r.line_end_byte(point.line)!
	max_col := end - start
	if point.col > max_col {
		return error('byte column ${point.col} exceeds line ${point.line} length ${max_col}')
	}
	offset := start + point.col
	if !r.is_char_boundary(offset) {
		return error('point (${point.line}, ${point.col}) is not on a UTF-8 boundary')
	}
	return offset
}

pub fn (r Rope) byte_to_utf16_offset(byte_offset int) !int {
	if !r.is_char_boundary(byte_offset) {
		return error('byte offset ${byte_offset} is not a valid UTF-8 boundary')
	}
	if byte_offset == 0 {
		return 0
	}
	mut node := r.root
	mut local := byte_offset
	mut u16_before := 0
	for !isnil(node) && !node.is_leaf {
		left_bytes := node.left.summary.bytes
		if local <= left_bytes {
			node = node.left
		} else {
			u16_before += node.left.summary.utf16_units
			local -= left_bytes
			node = node.right
		}
	}
	mut i := 0
	for i < local {
		b := node.text[i]
		if b < 0x80 {
			u16_before++
			i++
		} else if b < 0xe0 {
			u16_before++
			i += 2
		} else if b < 0xf0 {
			u16_before++
			i += 3
		} else {
			u16_before += 2
			i += 4
		}
	}
	return u16_before
}

pub fn (r Rope) utf16_offset_to_byte(utf16_offset int) !int {
	total_u16 := r.len_utf16()
	if utf16_offset < 0 || utf16_offset > total_u16 {
		return error('UTF-16 offset ${utf16_offset} out of bounds (len=${total_u16})')
	}
	if utf16_offset == 0 {
		return 0
	}
	if utf16_offset == total_u16 {
		return r.len_bytes()
	}
	mut node := r.root
	mut local_u16 := utf16_offset
	mut bytes_before := 0
	for !isnil(node) && !node.is_leaf {
		left_u16 := node.left.summary.utf16_units
		if local_u16 <= left_u16 {
			node = node.left
		} else {
			local_u16 -= left_u16
			bytes_before += node.left.summary.bytes
			node = node.right
		}
	}
	mut i := 0
	mut acc := 0
	for i < node.text.len && acc < local_u16 {
		b := node.text[i]
		if b < 0x80 {
			acc++
			i++
		} else if b < 0xe0 {
			acc++
			i += 2
		} else if b < 0xf0 {
			acc++
			i += 3
		} else {
			if acc + 2 > local_u16 {
				return error('UTF-16 offset ${utf16_offset} falls inside a surrogate pair')
			}
			acc += 2
			i += 4
		}
	}
	return bytes_before + i
}

pub fn (r Rope) byte_to_utf16_point(byte_offset int) !Utf16Point {
	pt := r.byte_to_point(byte_offset)!
	line_start := r.line_start_byte(pt.line)!
	start_u16 := r.byte_to_utf16_offset(line_start)!
	target_u16 := r.byte_to_utf16_offset(byte_offset)!
	return Utf16Point{
		line: pt.line
		col:  target_u16 - start_u16
	}
}

pub fn (r Rope) utf16_point_to_byte(point Utf16Point) !int {
	if point.col < 0 {
		return error('UTF-16 column ${point.col} must be non-negative')
	}
	line_start := r.line_start_byte(point.line)!
	line_end := r.line_end_byte(point.line)!
	start_u16 := r.byte_to_utf16_offset(line_start)!
	end_u16 := r.byte_to_utf16_offset(line_end)!
	max_col := end_u16 - start_u16
	if point.col > max_col {
		return error('UTF-16 column ${point.col} exceeds line ${point.line} UTF-16 length ${max_col}')
	}
	return r.utf16_offset_to_byte(start_u16 + point.col)
}

pub fn (r Rope) byte_to_char_offset(byte_offset int) !int {
	if !r.is_char_boundary(byte_offset) {
		return error('byte offset ${byte_offset} is not a valid UTF-8 boundary')
	}
	if byte_offset == 0 {
		return 0
	}
	mut node := r.root
	mut local := byte_offset
	mut chars_before := 0
	for !isnil(node) && !node.is_leaf {
		left_bytes := node.left.summary.bytes
		if local <= left_bytes {
			node = node.left
		} else {
			chars_before += node.left.summary.chars
			local -= left_bytes
			node = node.right
		}
	}
	mut i := 0
	for i < local {
		b := node.text[i]
		chars_before++
		if b < 0x80 {
			i++
		} else if b < 0xe0 {
			i += 2
		} else if b < 0xf0 {
			i += 3
		} else {
			i += 4
		}
	}
	return chars_before
}

pub fn (r Rope) char_offset_to_byte(char_offset int) !int {
	total_chars := r.len_chars()
	if char_offset < 0 || char_offset > total_chars {
		return error('char offset ${char_offset} out of bounds (len=${total_chars})')
	}
	if char_offset == 0 {
		return 0
	}
	if char_offset == total_chars {
		return r.len_bytes()
	}
	mut node := r.root
	mut local_chars := char_offset
	mut bytes_before := 0
	for !isnil(node) && !node.is_leaf {
		left_chars := node.left.summary.chars
		if local_chars <= left_chars {
			node = node.left
		} else {
			local_chars -= left_chars
			bytes_before += node.left.summary.bytes
			node = node.right
		}
	}
	mut i := 0
	mut acc := 0
	for i < node.text.len && acc < local_chars {
		b := node.text[i]
		acc++
		if b < 0x80 {
			i++
		} else if b < 0xe0 {
			i += 2
		} else if b < 0xf0 {
			i += 3
		} else {
			i += 4
		}
	}
	return bytes_before + i
}

pub fn (r Rope) byte_to_char_point(byte_offset int) !CharPoint {
	pt := r.byte_to_point(byte_offset)!
	line_start := r.line_start_byte(pt.line)!
	start_chars := r.byte_to_char_offset(line_start)!
	target_chars := r.byte_to_char_offset(byte_offset)!
	return CharPoint{
		line: pt.line
		col:  target_chars - start_chars
	}
}

pub fn (r Rope) char_point_to_byte(point CharPoint) !int {
	if point.col < 0 {
		return error('char column ${point.col} must be non-negative')
	}
	line_start := r.line_start_byte(point.line)!
	line_end := r.line_end_byte(point.line)!
	start_chars := r.byte_to_char_offset(line_start)!
	end_chars := r.byte_to_char_offset(line_end)!
	max_col := end_chars - start_chars
	if point.col > max_col {
		return error('char column ${point.col} exceeds line ${point.line} char length ${max_col}')
	}
	return r.char_offset_to_byte(start_chars + point.col)
}

// --- TextBuffer API ---

pub fn new_text_buffer(text string) !TextBuffer {
	rope := new_rope(text)!
	return TextBuffer{
		rope:          rope
		version:       0
		saved_version: 0
		dirty:         false
	}
}

pub fn (b &TextBuffer) version() u64 {
	return b.version
}

pub fn (b &TextBuffer) is_dirty() bool {
	return b.dirty
}

pub fn (mut b TextBuffer) mark_saved() {
	b.saved_version = b.version
	b.dirty = false
}

pub fn (b &TextBuffer) snapshot() Rope {
	return b.rope
}

pub fn (b &TextBuffer) summary() TextSummary {
	return b.rope.summary()
}

pub fn (b &TextBuffer) len_bytes() int {
	return b.rope.len_bytes()
}

pub fn (b &TextBuffer) len_chars() int {
	return b.rope.len_chars()
}

pub fn (b &TextBuffer) len_utf16() int {
	return b.rope.len_utf16()
}

pub fn (b &TextBuffer) line_count() int {
	return b.rope.line_count()
}

pub fn (b &TextBuffer) text() string {
	return b.rope.text()
}

pub fn (b &TextBuffer) line(line_idx int) !string {
	return b.rope.line(line_idx)
}

pub fn (b &TextBuffer) slice_lines(start_line int, end_line int) ![]string {
	return b.rope.slice_lines(start_line, end_line)
}

pub fn (b &TextBuffer) slice_bytes(start_byte int, end_byte int) !string {
	return b.rope.slice_bytes(start_byte, end_byte)
}

pub fn (b &TextBuffer) line_start_byte(line_idx int) !int {
	return b.rope.line_start_byte(line_idx)
}

pub fn (b &TextBuffer) line_end_byte(line_idx int) !int {
	return b.rope.line_end_byte(line_idx)
}

pub fn (b &TextBuffer) byte_to_point(byte_offset int) !TextPoint {
	return b.rope.byte_to_point(byte_offset)
}

pub fn (b &TextBuffer) point_to_byte(point TextPoint) !int {
	return b.rope.point_to_byte(point)
}

pub fn (b &TextBuffer) byte_to_utf16_offset(byte_offset int) !int {
	return b.rope.byte_to_utf16_offset(byte_offset)
}

pub fn (b &TextBuffer) utf16_offset_to_byte(utf16_offset int) !int {
	return b.rope.utf16_offset_to_byte(utf16_offset)
}

pub fn (b &TextBuffer) byte_to_utf16_point(byte_offset int) !Utf16Point {
	return b.rope.byte_to_utf16_point(byte_offset)
}

pub fn (b &TextBuffer) utf16_point_to_byte(point Utf16Point) !int {
	return b.rope.utf16_point_to_byte(point)
}

pub fn (b &TextBuffer) byte_to_char_offset(byte_offset int) !int {
	return b.rope.byte_to_char_offset(byte_offset)
}

pub fn (b &TextBuffer) char_offset_to_byte(char_offset int) !int {
	return b.rope.char_offset_to_byte(char_offset)
}

pub fn (b &TextBuffer) byte_to_char_point(byte_offset int) !CharPoint {
	return b.rope.byte_to_char_point(byte_offset)
}

pub fn (b &TextBuffer) char_point_to_byte(point CharPoint) !int {
	return b.rope.char_point_to_byte(point)
}

pub fn (mut b TextBuffer) insert(byte_offset int, text string) ! {
	next := b.rope.insert(byte_offset, text)!
	if text.len == 0 {
		return
	}
	b.rope = next
	b.version++
	b.dirty = true
}

pub fn (mut b TextBuffer) delete(start_byte int, end_byte int) ! {
	next := b.rope.delete(start_byte, end_byte)!
	if start_byte == end_byte {
		return
	}
	b.rope = next
	b.version++
	b.dirty = true
}

pub fn (mut b TextBuffer) replace(start_byte int, end_byte int, new_text string) ! {
	if new_text.len > 0 && !utf8.validate_str(new_text) {
		return error('replacement text is not valid UTF-8')
	}
	if start_byte == end_byte && new_text.len == 0 {
		return
	}
	after_delete := b.rope.delete(start_byte, end_byte)!
	after_insert := after_delete.insert(start_byte, new_text)!
	b.rope = after_insert
	b.version++
	b.dirty = true
}

// editor_language_id_for_path maps a file path to a VS Code / LSP language ID.
pub fn editor_language_id_for_path(path string) string {
	lower_base := os.base(path).to_lower()
	match lower_base {
		'dockerfile' { return 'dockerfile' }
		'makefile', 'gnumakefile' { return 'makefile' }
		'v.mod' { return 'v' }
		'package.json', 'tsconfig.json' { return 'json' }
		else {}
	}
	dot := lower_base.last_index('.') or { return 'plaintext' }
	ext := lower_base[dot..]
	return match ext {
		'.v', '.vv', '.vsh' { 'v' }
		'.ts', '.mts', '.cts' { 'typescript' }
		'.tsx' { 'typescriptreact' }
		'.js', '.mjs', '.cjs' { 'javascript' }
		'.jsx' { 'javascriptreact' }
		'.py', '.pyi' { 'python' }
		'.rs' { 'rust' }
		'.go' { 'go' }
		'.c', '.h' { 'c' }
		'.cc', '.cpp', '.cxx', '.hpp', '.hh' { 'cpp' }
		'.json', '.jsonc' { 'json' }
		'.md', '.markdown' { 'markdown' }
		'.yaml', '.yml' { 'yaml' }
		'.toml' { 'toml' }
		'.css' { 'css' }
		'.scss' { 'scss' }
		'.html', '.htm' { 'html' }
		'.sh', '.bash', '.zsh' { 'shellscript' }
		'.sql' { 'sql' }
		else { 'plaintext' }
	}
}
