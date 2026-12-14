module main

import encoding.utf8

// Helix-inspired immutable ChangeSet, Transaction, multi-cursor Selection
// mapping, and lossless Undo/Redo history for Veasel's native editor engine.

pub struct TextEdit {
pub:
	start_byte int    @[json: 'start_byte']
	end_byte   int    @[json: 'end_byte']
	new_text   string @[json: 'new_text']
}

pub struct SelectionRange {
pub:
	anchor int
	head   int
}

pub fn (r SelectionRange) start() int {
	return if r.anchor <= r.head { r.anchor } else { r.head }
}

pub fn (r SelectionRange) end() int {
	return if r.anchor >= r.head { r.anchor } else { r.head }
}

pub fn (r SelectionRange) is_empty() bool {
	return r.anchor == r.head
}

pub fn (r SelectionRange) len_bytes() int {
	return r.end() - r.start()
}

pub struct Selection {
pub:
	ranges  []SelectionRange
	primary int
}

pub fn single_cursor(offset int) Selection {
	return Selection{
		ranges:  [SelectionRange{
			anchor: offset
			head:   offset
		}]
		primary: 0
	}
}

pub fn new_selection(ranges []SelectionRange, primary int) !Selection {
	if ranges.len == 0 {
		return error('selection must contain at least one range')
	}
	if primary < 0 || primary >= ranges.len {
		return error('primary selection index ${primary} out of bounds (len=${ranges.len})')
	}
	for r in ranges {
		if r.anchor < 0 || r.head < 0 {
			return error('selection offsets must be non-negative')
		}
	}
	return Selection{
		ranges:  ranges.clone()
		primary: primary
	}
}

pub fn (s Selection) primary_range() SelectionRange {
	if s.ranges.len == 0 {
		return SelectionRange{}
	}
	idx := if s.primary >= 0 && s.primary < s.ranges.len { s.primary } else { 0 }
	return s.ranges[idx]
}

pub enum Assoc {
	before
	after
}

pub struct ChangeSet {
pub:
	edits      []TextEdit
	len_before int
	len_after  int
}

pub fn new_changeset(len_before int, raw_edits []TextEdit) !ChangeSet {
	if len_before < 0 {
		return error('len_before must be non-negative')
	}
	mut edits := raw_edits.clone()
	edits.sort_with_compare(fn (a &TextEdit, b &TextEdit) int {
		if a.start_byte < b.start_byte {
			return -1
		}
		if a.start_byte > b.start_byte {
			return 1
		}
		if a.end_byte < b.end_byte {
			return -1
		}
		if a.end_byte > b.end_byte {
			return 1
		}
		return 0
	})

	mut delta := 0
	for i, e in edits {
		if e.start_byte < 0 || e.end_byte < e.start_byte || e.end_byte > len_before {
			return error('edit ${i} range [${e.start_byte}, ${e.end_byte}) out of bounds (len=${len_before})')
		}
		if e.new_text.len > 0 && !utf8.validate_str(e.new_text) {
			return error('edit ${i} new_text is not valid UTF-8')
		}
		if i > 0 {
			prev := edits[i - 1]
			if e.start_byte < prev.end_byte {
				return error('edits ${i - 1} and ${i} overlap ([${prev.start_byte}, ${prev.end_byte}) vs [${e.start_byte}, ${e.end_byte}))')
			}
			if prev.start_byte == prev.end_byte && e.start_byte == e.end_byte
				&& prev.start_byte == e.start_byte {
				return error('duplicate pure insertion at byte offset ${e.start_byte}')
			}
		}
		delta += e.new_text.len - (e.end_byte - e.start_byte)
	}

	return ChangeSet{
		edits:      edits
		len_before: len_before
		len_after:  len_before + delta
	}
}

pub fn (cs ChangeSet) is_empty() bool {
	for e in cs.edits {
		if e.start_byte != e.end_byte || e.new_text.len > 0 {
			return false
		}
	}
	return true
}

pub fn (cs ChangeSet) validate_against(buf &TextBuffer) ! {
	if cs.len_before != buf.len_bytes() {
		return error('changeset len_before (${cs.len_before}) does not match buffer len (${buf.len_bytes()})')
	}
	for i, e in cs.edits {
		if !buf.rope.is_char_boundary(e.start_byte) || !buf.rope.is_char_boundary(e.end_byte) {
			return error('edit ${i} range [${e.start_byte}, ${e.end_byte}) is not on UTF-8 boundaries')
		}
	}
}

pub fn (cs ChangeSet) invert(buf &TextBuffer) !ChangeSet {
	cs.validate_against(buf)!
	mut inv_edits := []TextEdit{cap: cs.edits.len}
	mut delta := 0
	for e in cs.edits {
		old_text := buf.slice_bytes(e.start_byte, e.end_byte)!
		inv_start := e.start_byte + delta
		inv_end := inv_start + e.new_text.len
		inv_edits << TextEdit{
			start_byte: inv_start
			end_byte:   inv_end
			new_text:   old_text
		}
		delta += e.new_text.len - (e.end_byte - e.start_byte)
	}
	return ChangeSet{
		edits:      inv_edits
		len_before: cs.len_after
		len_after:  cs.len_before
	}
}

// apply atomically applies the ChangeSet to buf and returns its lossless inverse.
pub fn (cs ChangeSet) apply(mut buf TextBuffer) !ChangeSet {
	inv := cs.invert(buf)!
	if cs.is_empty() {
		return inv
	}
	mut next_rope := buf.rope
	// Apply in reverse offset order so earlier edit offsets remain valid.
	for i := cs.edits.len - 1; i >= 0; i-- {
		e := cs.edits[i]
		if e.end_byte > e.start_byte {
			next_rope = next_rope.delete(e.start_byte, e.end_byte)!
		}
		if e.new_text.len > 0 {
			next_rope = next_rope.insert(e.start_byte, e.new_text)!
		}
	}
	buf.rope = next_rope
	buf.version++
	buf.dirty = true
	return inv
}

pub fn (cs ChangeSet) map_pos(pos int, assoc Assoc) int {
	mut clamped := pos
	if clamped < 0 {
		clamped = 0
	}
	if clamped > cs.len_before {
		clamped = cs.len_before
	}
	mut delta := 0
	for e in cs.edits {
		ins_len := e.new_text.len
		del_len := e.end_byte - e.start_byte
		if clamped < e.start_byte {
			break
		}
		if del_len == 0 {
			if clamped == e.start_byte {
				if assoc == .after {
					delta += ins_len
					continue
				}
				break
			}
			delta += ins_len
		} else {
			if clamped == e.start_byte {
				if assoc == .after {
					return e.start_byte + delta + ins_len
				}
				return e.start_byte + delta
			}
			if clamped < e.end_byte {
				if assoc == .after {
					return e.start_byte + delta + ins_len
				}
				return e.start_byte + delta
			}
			delta += ins_len - del_len
		}
	}
	return clamped + delta
}

pub fn (cs ChangeSet) map_selection(sel Selection, assoc Assoc) Selection {
	if sel.ranges.len == 0 {
		return single_cursor(0)
	}
	mut mapped := []SelectionRange{cap: sel.ranges.len}
	for r in sel.ranges {
		mapped << SelectionRange{
			anchor: cs.map_pos(r.anchor, assoc)
			head:   cs.map_pos(r.head, assoc)
		}
	}
	return Selection{
		ranges:  mapped
		primary: if sel.primary >= 0 && sel.primary < mapped.len { sel.primary } else { 0 }
	}
}

pub struct Transaction {
pub:
	changes   ChangeSet
	selection ?Selection
}

pub fn new_transaction(buf &TextBuffer, edits []TextEdit) !Transaction {
	cs := new_changeset(buf.len_bytes(), edits)!
	cs.validate_against(buf)!
	return Transaction{
		changes:   cs
		selection: none
	}
}

pub fn new_transaction_with_selection(buf &TextBuffer, edits []TextEdit, sel Selection) !Transaction {
	cs := new_changeset(buf.len_bytes(), edits)!
	cs.validate_against(buf)!
	mut preview_rope := buf.rope
	for i := cs.edits.len - 1; i >= 0; i-- {
		e := cs.edits[i]
		if e.end_byte > e.start_byte {
			preview_rope = preview_rope.delete(e.start_byte, e.end_byte)!
		}
		if e.new_text.len > 0 {
			preview_rope = preview_rope.insert(e.start_byte, e.new_text)!
		}
	}
	for r in sel.ranges {
		if r.anchor < 0 || r.anchor > cs.len_after || r.head < 0 || r.head > cs.len_after {
			return error('transaction selection offset out of post-edit bounds (len=${cs.len_after})')
		}
		if !preview_rope.is_char_boundary(r.anchor) || !preview_rope.is_char_boundary(r.head) {
			return error('transaction selection offset is not on a post-edit UTF-8 boundary')
		}
	}
	return Transaction{
		changes:   cs
		selection: sel
	}
}

// transaction_insert_at_cursors builds a multi-cursor transaction that replaces
// each selection range (or inserts at each caret) with text and positions each
// resulting cursor right after its inserted text.
pub fn transaction_insert_at_cursors(buf &TextBuffer, sel Selection, text string) !Transaction {
	if sel.ranges.len == 0 {
		return error('selection must contain at least one cursor')
	}
	mut edits := []TextEdit{cap: sel.ranges.len}
	for r in sel.ranges {
		edits << TextEdit{
			start_byte: r.start()
			end_byte:   r.end()
			new_text:   text
		}
	}
	cs := new_changeset(buf.len_bytes(), edits)!
	cs.validate_against(buf)!
	mut next_ranges := []SelectionRange{cap: sel.ranges.len}
	for r in sel.ranges {
		pos := cs.map_pos(r.start(), .after)
		next_ranges << SelectionRange{
			anchor: pos
			head:   pos
		}
	}
	return Transaction{
		changes:   cs
		selection: Selection{
			ranges:  next_ranges
			primary: if sel.primary >= 0 && sel.primary < next_ranges.len { sel.primary } else { 0 }
		}
	}
}

// transaction_delete_selections deletes all non-empty selection ranges and
// collapses each cursor to the start of its deleted range.
pub fn transaction_delete_selections(buf &TextBuffer, sel Selection) !Transaction {
	if sel.ranges.len == 0 {
		return error('selection must contain at least one range')
	}
	mut edits := []TextEdit{cap: sel.ranges.len}
	for r in sel.ranges {
		if !r.is_empty() {
			edits << TextEdit{
				start_byte: r.start()
				end_byte:   r.end()
				new_text:   ''
			}
		}
	}
	cs := new_changeset(buf.len_bytes(), edits)!
	cs.validate_against(buf)!
	mut next_ranges := []SelectionRange{cap: sel.ranges.len}
	for r in sel.ranges {
		pos := cs.map_pos(r.start(), .before)
		next_ranges << SelectionRange{
			anchor: pos
			head:   pos
		}
	}
	return Transaction{
		changes:   cs
		selection: Selection{
			ranges:  next_ranges
			primary: if sel.primary >= 0 && sel.primary < next_ranges.len { sel.primary } else { 0 }
		}
	}
}

struct UndoEntry {
	inverse          ChangeSet
	selection_before Selection
	selection_after  Selection
}

// EditorDocument combines a TextBuffer, multi-cursor Selection, and lossless
// Undo/Redo stacks with accurate clean/dirty tracking across undo/redo.
pub struct EditorDocument {
pub mut:
	buffer    TextBuffer
	selection Selection
mut:
	undo_stack       []UndoEntry
	redo_stack       []UndoEntry
	saved_undo_depth int
}

pub fn new_editor_document(text string) !EditorDocument {
	buf := new_text_buffer(text)!
	return EditorDocument{
		buffer:           buf
		selection:        single_cursor(0)
		undo_stack:       []UndoEntry{}
		redo_stack:       []UndoEntry{}
		saved_undo_depth: 0
	}
}

pub fn (d &EditorDocument) can_undo() bool {
	return d.undo_stack.len > 0
}

pub fn (d &EditorDocument) can_redo() bool {
	return d.redo_stack.len > 0
}

pub fn (d &EditorDocument) undo_depth() int {
	return d.undo_stack.len
}

pub fn (d &EditorDocument) redo_depth() int {
	return d.redo_stack.len
}

pub fn (d &EditorDocument) is_dirty() bool {
	if d.saved_undo_depth < 0 {
		return true
	}
	return d.undo_stack.len != d.saved_undo_depth
}

pub fn (mut d EditorDocument) mark_saved() {
	d.saved_undo_depth = d.undo_stack.len
	d.buffer.mark_saved()
}

pub fn (mut d EditorDocument) set_selection(sel Selection) ! {
	total := d.buffer.len_bytes()
	for r in sel.ranges {
		if r.anchor < 0 || r.anchor > total || r.head < 0 || r.head > total {
			return error('selection offset out of bounds (len=${total})')
		}
		if !d.buffer.rope.is_char_boundary(r.anchor) || !d.buffer.rope.is_char_boundary(r.head) {
			return error('selection offset is not on a UTF-8 boundary')
		}
	}
	d.selection = new_selection(sel.ranges, sel.primary)!
}

pub fn (mut d EditorDocument) apply(tx Transaction) ! {
	selection_before := d.selection
	inv := tx.changes.apply(mut d.buffer)!
	next_sel := if explicit := tx.selection {
		explicit
	} else {
		tx.changes.map_selection(selection_before, .after)
	}
	d.selection = next_sel
	if !tx.changes.is_empty() {
		// If we branched off prior to the saved state, that saved state is no longer on the stack.
		if d.saved_undo_depth > d.undo_stack.len {
			d.saved_undo_depth = -1
		}
		d.undo_stack << UndoEntry{
			inverse:          inv
			selection_before: selection_before
			selection_after:  next_sel
		}
		// Any new edit invalidates the redo history.
		d.redo_stack.clear()
		d.buffer.dirty = d.is_dirty()
	}
}

pub fn (mut d EditorDocument) undo() !bool {
	if d.undo_stack.len == 0 {
		return false
	}
	entry := d.undo_stack.pop()
	redo_inv := entry.inverse.apply(mut d.buffer)!
	d.selection = entry.selection_before
	d.redo_stack << UndoEntry{
		inverse:          redo_inv
		selection_before: entry.selection_before
		selection_after:  entry.selection_after
	}
	d.buffer.dirty = d.is_dirty()
	return true
}

pub fn (mut d EditorDocument) redo() !bool {
	if d.redo_stack.len == 0 {
		return false
	}
	entry := d.redo_stack.pop()
	undo_inv := entry.inverse.apply(mut d.buffer)!
	d.selection = entry.selection_after
	d.undo_stack << UndoEntry{
		inverse:          undo_inv
		selection_before: entry.selection_before
		selection_after:  entry.selection_after
	}
	d.buffer.dirty = d.is_dirty()
	return true
}
