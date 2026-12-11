module main

import strings

const hashline_max_ops = 100
const hashline_hex_digits = '0123456789abcdef'

pub struct HashlineEditOp {
pub:
	op           string // 'replace_lines' | 'set_line' | 'insert_after'
	start_anchor string // 'LINE#HHHH'
	end_anchor   string @[omitempty]
	new_text     string
}

struct ParsedHashlineEditOp {
	op         string
	start_line int
	end_line   int
	new_text   string
}

struct HashlineLineRecord {
	text string
	eol  string
}

// hashline_compute_tag computes a deterministic 4-hex-digit tag for one line
// (ignoring trailing CR/LF so CRLF vs LF line endings hash identically).
pub fn hashline_compute_tag(line string) string {
	trimmed := line.trim_right('\r\n')
	mut h := u32(2166136261)
	for b in trimmed.bytes() {
		h ^= u32(b)
		h *= u32(16777619)
	}
	folded := u16((h >> 16) ^ (h & 0xffff))
	mut out := []u8{len: 4}
	out[0] = hashline_hex_digits[(folded >> 12) & 0x0f]
	out[1] = hashline_hex_digits[(folded >> 8) & 0x0f]
	out[2] = hashline_hex_digits[(folded >> 4) & 0x0f]
	out[3] = hashline_hex_digits[folded & 0x0f]
	return out.bytestr()
}

pub fn hashline_format_line(line_number int, line string) string {
	return '${line_number}#${hashline_compute_tag(line)}: ${line}'
}

pub fn hashline_annotate_content(content string, start_line int) string {
	if content.len == 0 {
		return ''
	}
	records, _ := split_hashline_records(content)
	mut out := strings.new_builder(content.len + records.len * 10)
	for index, record in records {
		line_number := start_line + index
		out.write_string(hashline_format_line(line_number, record.text))
		out.write_string(record.eol)
	}
	return out.str()
}

pub fn hashline_parse_anchor(anchor string) !(int, string) {
	trimmed := anchor.trim_space()
	hash_idx := trimmed.index('#') or {
		return error('invalid hashline anchor "${anchor}": expected LINE#HASH')
	}
	if hash_idx == 0 {
		return error('invalid hashline anchor "${anchor}": missing line number')
	}
	line_str := trimmed[..hash_idx]
	for ch in line_str {
		if ch < `0` || ch > `9` {
			return error('invalid hashline anchor "${anchor}": line number must be a positive integer')
		}
	}
	line_number := line_str.int()
	if line_number < 1 {
		return error('invalid hashline anchor "${anchor}": line number must be >= 1')
	}
	raw_tag := trimmed[hash_idx + 1..].to_lower()
	if raw_tag.len < 2 || raw_tag.len > 4 {
		return error('invalid hashline anchor "${anchor}": hash tag must be 2 to 4 hex characters')
	}
	for ch in raw_tag {
		if !((ch >= `0` && ch <= `9`) || (ch >= `a` && ch <= `f`)) {
			return error('invalid hashline anchor "${anchor}": hash tag must be hexadecimal')
		}
	}
	return line_number, raw_tag
}

fn hashline_tag_matches(expected_tag string, actual_tag string) bool {
	if expected_tag.len == actual_tag.len {
		return expected_tag == actual_tag
	}
	return actual_tag.starts_with(expected_tag)
}

fn split_hashline_records(content string) ([]HashlineLineRecord, string) {
	if content.len == 0 {
		return []HashlineLineRecord{}, '\n'
	}
	mut records := []HashlineLineRecord{}
	mut default_eol := ''
	mut line_start := 0
	mut index := 0
	for index < content.len {
		if content[index] == `\r` {
			if index + 1 < content.len && content[index + 1] == `\n` {
				records << HashlineLineRecord{
					text: content[line_start..index]
					eol:  '\r\n'
				}
				if default_eol.len == 0 {
					default_eol = '\r\n'
				}
				index += 2
				line_start = index
				continue
			}
			records << HashlineLineRecord{
				text: content[line_start..index]
				eol:  '\r'
			}
			if default_eol.len == 0 {
				default_eol = '\r'
			}
			index++
			line_start = index
			continue
		}
		if content[index] == `\n` {
			records << HashlineLineRecord{
				text: content[line_start..index]
				eol:  '\n'
			}
			if default_eol.len == 0 {
				default_eol = '\n'
			}
			index++
			line_start = index
			continue
		}
		index++
	}
	if line_start < content.len {
		records << HashlineLineRecord{
			text: content[line_start..]
			eol:  ''
		}
	}
	if default_eol.len == 0 {
		default_eol = '\n'
	}
	return records, default_eol
}

fn hashline_line_snippet(line string) string {
	trimmed := line.trim_space()
	if trimmed.len <= 60 {
		return trimmed
	}
	return trimmed[..57] + '...'
}

fn hashline_validate_line_anchor(records []HashlineLineRecord, anchor string) !(int, string) {
	line_number, tag := hashline_parse_anchor(anchor)!
	if line_number > records.len {
		return error('hashline anchor ${line_number}#${tag} is out of range (file has ${records.len} lines)')
	}
	actual := hashline_compute_tag(records[line_number - 1].text)
	if !hashline_tag_matches(tag, actual) {
		snippet := hashline_line_snippet(records[line_number - 1].text)
		return error('hashline mismatch at line ${line_number}: expected ${line_number}#${tag}, got ${line_number}#${actual} ("${snippet}"). Re-read with hash_anchors=true and retry.')
	}
	return line_number, tag
}

fn hashline_build_replacement_records(new_text string, default_eol string, trailing_eol string) []HashlineLineRecord {
	if new_text.len == 0 {
		return []HashlineLineRecord{}
	}
	normalized := new_text.replace('\r\n', '\n').replace('\r', '\n')
	mut parts := normalized.split('\n')
	if normalized.ends_with('\n') && parts.len > 0 && parts[parts.len - 1] == '' {
		parts = parts[..parts.len - 1]
	}
	mut out := []HashlineLineRecord{cap: parts.len}
	for i, part in parts {
		eol := if i == parts.len - 1 { trailing_eol } else { default_eol }
		out << HashlineLineRecord{
			text: part
			eol:  eol
		}
	}
	return out
}

pub fn apply_hashline_edits(original string, ops []HashlineEditOp) !string {
	if ops.len == 0 {
		return error('at least one hashline edit operation is required')
	}
	if ops.len > hashline_max_ops {
		return error('at most ${hashline_max_ops} hashline edit operations are allowed per edit')
	}
	mut records, default_eol := split_hashline_records(original)
	if records.len == 0 {
		return error('cannot apply hashline edits to an empty file; use workspace_propose_file_content')
	}
	mut parsed := []ParsedHashlineEditOp{cap: ops.len}
	for op in ops {
		kind := op.op.trim_space()
		if kind !in ['replace_lines', 'set_line', 'insert_after'] {
			return error('unsupported hashline op "${op.op}"; expected replace_lines, set_line, or insert_after')
		}
		start_line, _ := hashline_validate_line_anchor(records, op.start_anchor)!
		mut end_line := start_line
		if kind == 'replace_lines' {
			if op.end_anchor.trim_space().len > 0 {
				end_line, _ = hashline_validate_line_anchor(records, op.end_anchor)!
				if end_line < start_line {
					return error('hashline replace_lines end_anchor (${end_line}) precedes start_anchor (${start_line})')
				}
			}
		} else if op.end_anchor.trim_space().len > 0 {
			checked_end, _ := hashline_validate_line_anchor(records, op.end_anchor)!
			if checked_end != start_line {
				return error('hashline ${kind} does not accept a multi-line end_anchor')
			}
		}
		parsed << ParsedHashlineEditOp{
			op:         kind
			start_line: start_line
			end_line:   end_line
			new_text:   op.new_text
		}
	}
	// Check for overlapping edits before mutating.
	mut sorted := parsed.clone()
	sorted.sort_with_compare(fn (a &ParsedHashlineEditOp, b &ParsedHashlineEditOp) int {
		if a.start_line != b.start_line {
			return if a.start_line < b.start_line { -1 } else { 1 }
		}
		if a.end_line != b.end_line {
			return if a.end_line < b.end_line { -1 } else { 1 }
		}
		return 0
	})
	for i := 1; i < sorted.len; i++ {
		prev := sorted[i - 1]
		curr := sorted[i]
		if prev.op == 'insert_after' && curr.op == 'insert_after' && prev.start_line == curr.start_line {
			return error('overlapping hashline insert_after operations at line ${curr.start_line}')
		}
		if prev.op != 'insert_after' && curr.start_line <= prev.end_line {
			return error('overlapping hashline edit operations at line ${curr.start_line}')
		}
		if prev.op == 'insert_after' && curr.op != 'insert_after' && curr.start_line <= prev.start_line {
			return error('overlapping hashline edit operations at line ${curr.start_line}')
		}
	}
	// Apply bottom-to-top so earlier line numbers never shift.
	sorted.sort_with_compare(fn (a &ParsedHashlineEditOp, b &ParsedHashlineEditOp) int {
		if a.start_line != b.start_line {
			return if a.start_line > b.start_line { -1 } else { 1 }
		}
		if a.end_line != b.end_line {
			return if a.end_line > b.end_line { -1 } else { 1 }
		}
		return 0
	})
	for item in sorted {
		match item.op {
			'set_line', 'replace_lines' {
				start_idx := item.start_line - 1
				end_idx := item.end_line // exclusive
				trailing_eol := records[end_idx - 1].eol
				replacement := hashline_build_replacement_records(item.new_text, default_eol,
					trailing_eol)
				mut next := []HashlineLineRecord{cap: records.len - (end_idx - start_idx) + replacement.len}
				next << records[..start_idx]
				next << replacement
				next << records[end_idx..]
				records = next.clone()
			}
			'insert_after' {
				idx := item.start_line - 1
				if records[idx].eol.len == 0 {
					records[idx] = HashlineLineRecord{
						text: records[idx].text
						eol:  default_eol
					}
				}
				trailing_eol := if idx == records.len - 1 && !original.ends_with('\n')
					&& !original.ends_with('\r') {
					''
				} else {
					default_eol
				}
				inserted := hashline_build_replacement_records(item.new_text, default_eol,
					trailing_eol)
				mut next := []HashlineLineRecord{cap: records.len + inserted.len}
				next << records[..idx + 1]
				next << inserted
				next << records[idx + 1..]
				records = next.clone()
			}
			else {}
		}
	}
	mut out := strings.new_builder(original.len + 64)
	for record in records {
		out.write_string(record.text)
		out.write_string(record.eol)
	}
	return out.str()
}
