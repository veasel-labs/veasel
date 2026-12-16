module main

import db.sqlite
import json2
import math
import os
import time
import uuid
import veb

const max_intent_budget_usd_ceiling = 50.0
const max_intent_daily_posts_ceiling = 20
const max_intent_request_bytes = 64 * 1024

pub struct IntentConstraints {
pub:
	public_source_allowlist []string    @[json: 'public_source_allowlist']
	auto_reply_enabled      bool        @[json: 'auto_reply_enabled']
	review_required         bool = true @[json: 'review_required']
	max_budget_usd          f64  = 5.0  @[json: 'max_budget_usd']
	max_daily_posts         int  = 3    @[json: 'max_daily_posts']
	channel_exclusions      []string    @[json: 'channel_exclusions']
	cadence                 string      @[omitempty]
}

pub struct IntentRevision {
pub:
	revision  int
	summary   string
	source    string // ui | nl_diff | api
	timestamp string
}

pub struct IntentRecord {
pub:
	id                    string
	title                 string
	kind                  string // strategic | campaign | maintenance | listening | creative
	scope                 string // global | project:<id> | studio:<id>
	priority              int
	status                string // active | paused | satisfied | archived
	natural_language_spec string @[json: 'natural_language_spec']
	constraints           IntentConstraints
	linked_goal_ids       []string         @[json: 'linked_goal_ids']
	linked_loop_ids       []string         @[json: 'linked_loop_ids']
	revision_history      []IntentRevision @[json: 'revision_history']
	created_at            string           @[json: 'created_at']
	updated_at            string           @[json: 'updated_at']
}

pub struct IntentCreateInput {
pub:
	id                    string @[omitempty]
	title                 string
	kind                  string = 'campaign'
	scope                 string = 'global'
	priority              int    = 50
	status                string = 'active'
	natural_language_spec string             @[json: 'natural_language_spec'; omitempty]
	constraints           ?IntentConstraints @[omitempty]
	linked_goal_ids       []string           @[json: 'linked_goal_ids'; omitempty]
	linked_loop_ids       []string           @[json: 'linked_loop_ids'; omitempty]
}

pub struct IntentPatchInput {
pub:
	title                 string             @[omitempty]
	kind                  string             @[omitempty]
	scope                 string             @[omitempty]
	priority              ?int               @[omitempty]
	status                string             @[omitempty]
	natural_language_spec string             @[json: 'natural_language_spec'; omitempty]
	constraints           ?IntentConstraints @[omitempty]
	linked_goal_ids       ?[]string          @[json: 'linked_goal_ids'; omitempty]
	linked_loop_ids       ?[]string          @[json: 'linked_loop_ids'; omitempty]
	summary               string             @[omitempty]
}

pub struct IntentDiffChange {
pub:
	field string
	from  string
	to    string
}

pub struct IntentDiffPreview {
pub:
	ok              bool
	intent_id       string   @[json: 'intent_id']
	safe_to_apply   bool     @[json: 'safe_to_apply']
	blocked_reasons []string @[json: 'blocked_reasons']
	changes         []IntentDiffChange
	proposed        IntentRecord
}

fn migrate_intents(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS intents (
		id TEXT PRIMARY KEY NOT NULL,
		title TEXT NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN ('strategic', 'campaign', 'maintenance', 'listening', 'creative')),
		scope TEXT NOT NULL DEFAULT 'global',
		priority INTEGER NOT NULL DEFAULT 50,
		status TEXT NOT NULL CHECK (status IN ('active', 'paused', 'satisfied', 'archived')),
		natural_language_spec TEXT NOT NULL DEFAULT '',
		constraints_json TEXT NOT NULL DEFAULT '{}',
		linked_goal_ids_json TEXT NOT NULL DEFAULT '[]',
		linked_loop_ids_json TEXT NOT NULL DEFAULT '[]',
		revision_history_json TEXT NOT NULL DEFAULT '[]',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS intents_status_priority ON intents (status, priority DESC, id)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (53)')!
	db.commit()!
}

fn is_private_or_forbidden_source_ref(raw string) bool {
	low := raw.trim_space().to_lower()
	if low.len == 0 {
		return false
	}
	return low.contains('nanlabs') || low.contains('skypiea') || low.contains('.audit-private')
		|| low.contains('private-client')
}

fn validate_intent_constraints(c IntentConstraints, previous ?IntentConstraints) ! {
	if c.auto_reply_enabled {
		return error('fail-closed invariant: auto_reply_enabled cannot be enabled via intent')
	}
	if !c.review_required {
		return error('fail-closed invariant: review_required cannot be disabled')
	}
	if math.is_nan(c.max_budget_usd) || math.is_inf(c.max_budget_usd, 0) || c.max_budget_usd < 0
		|| c.max_budget_usd > max_intent_budget_usd_ceiling {
		return error('fail-closed invariant: max_budget_usd must be within 0..${max_intent_budget_usd_ceiling}')
	}
	if c.max_daily_posts < 0 || c.max_daily_posts > max_intent_daily_posts_ceiling {
		return error('fail-closed invariant: max_daily_posts must be within 0..${max_intent_daily_posts_ceiling}')
	}
	for src in c.public_source_allowlist {
		if is_private_or_forbidden_source_ref(src) {
			return error('fail-closed invariant: private/client repository cannot be added to public_source_allowlist (${src})')
		}
	}
	if prev := previous {
		for required_src in prev.public_source_allowlist {
			if required_src !in c.public_source_allowlist {
				return error('fail-closed invariant: cannot weaken or remove existing public_source_allowlist entry (${required_src})')
			}
		}
	}
}

fn validate_intent_record(r IntentRecord, previous ?IntentRecord) ! {
	if !is_valid_person_slug(r.id) {
		return error('Intent id must be a valid slug')
	}
	title := r.title.trim_space()
	if title.len == 0 || title.len > 200 || has_control_or_nul(title) {
		return error('Intent title must be 1 to 200 printable characters')
	}
	if r.kind !in ['strategic', 'campaign', 'maintenance', 'listening', 'creative'] {
		return error('Intent kind must be strategic, campaign, maintenance, listening, or creative')
	}
	if r.status !in ['active', 'paused', 'satisfied', 'archived'] {
		return error('Intent status must be active, paused, satisfied, or archived')
	}
	if r.priority < 0 || r.priority > 1000 {
		return error('Intent priority must be between 0 and 1000')
	}
	if !(r.scope == 'global' || r.scope.starts_with('project:') || r.scope.starts_with('studio:')) {
		return error('Intent scope must be global, project:<id>, or studio:<id>')
	}
	prev_constraints := if p := previous { ?IntentConstraints(p.constraints) } else { none }
	validate_intent_constraints(r.constraints, prev_constraints)!
}

fn intent_from_row(row sqlite.Row) IntentRecord {
	constraints := json2.decode[IntentConstraints](row.val(7)) or { IntentConstraints{} }
	linked_goals := json2.decode[[]string](row.val(8)) or { []string{} }
	linked_loops := json2.decode[[]string](row.val(9)) or { []string{} }
	revisions := json2.decode[[]IntentRevision](row.val(10)) or { []IntentRevision{} }
	return IntentRecord{
		id:                    row.val(0)
		title:                 row.val(1)
		kind:                  row.val(2)
		scope:                 row.val(3)
		priority:              row.val(4).int()
		status:                row.val(5)
		natural_language_spec: row.val(6)
		constraints:           constraints
		linked_goal_ids:       linked_goals
		linked_loop_ids:       linked_loops
		revision_history:      revisions
		created_at:            row.val(11)
		updated_at:            row.val(12)
	}
}

fn (mut store Store) list_intents() ![]IntentRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, title, kind, scope, priority, status, natural_language_spec, constraints_json, linked_goal_ids_json, linked_loop_ids_json, revision_history_json, created_at, updated_at FROM intents ORDER BY priority DESC, updated_at DESC, id ASC')!
	return rows.map(intent_from_row(it))
}

fn (mut store Store) get_intent(id string) !IntentRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, title, kind, scope, priority, status, natural_language_spec, constraints_json, linked_goal_ids_json, linked_loop_ids_json, revision_history_json, created_at, updated_at FROM intents WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('intent not found')
	}
	return intent_from_row(rows[0])
}

fn parse_workspace_intent_json(raw string) !IntentRecord {
	if raw.len > max_intent_request_bytes {
		return error('Intent JSON exceeds 64 KiB limit')
	}
	if contains_secret_like_token(raw) {
		return error('Intent JSON must not contain secrets')
	}
	m := json2.decode[map[string]json2.Any](raw)!
	id := json_any_string(m, 'id')
	title := json_any_string(m, 'title')
	kind := if json_any_string(m, 'kind').len > 0 {
		json_any_string(m, 'kind')
	} else {
		'campaign'
	}
	scope := if json_any_string(m, 'scope').len > 0 {
		json_any_string(m, 'scope')
	} else {
		'global'
	}
	status := if json_any_string(m, 'status').len > 0 {
		json_any_string(m, 'status')
	} else {
		'active'
	}
	mut priority := 50
	if p_any := m['priority'] {
		match p_any {
			int { priority = p_any }
			i64 { priority = int(p_any) }
			f64 { priority = int(p_any) }
			else {}
		}
	}
	nl_spec := json_any_string(m, 'natural_language_spec')
	mut allowlist := []string{}
	mut auto_reply := false
	mut review_req := true
	mut max_budget := 5.0
	mut max_daily := 3
	mut exclusions := []string{}
	mut cadence := ''
	if c_any := m['constraints'] {
		if c_any is map[string]json2.Any {
			cm := c_any as map[string]json2.Any
			if al := cm['public_source_allowlist'] {
				allowlist = json_any_string_list(al)
			}
			auto_reply = json_any_bool(cm, 'auto_reply_enabled', false)
			review_req = json_any_bool(cm, 'review_required', true)
			if mb := cm['max_budget_usd'] {
				match mb {
					f64 { max_budget = mb }
					int { max_budget = f64(mb) }
					i64 { max_budget = f64(mb) }
					else {}
				}
			}
			if md := cm['max_daily_posts'] {
				match md {
					int { max_daily = md }
					i64 { max_daily = int(md) }
					f64 { max_daily = int(md) }
					else {}
				}
			}
			if caps_any := cm['budget_caps'] {
				if caps_any is map[string]json2.Any {
					caps := caps_any as map[string]json2.Any
					if mc := caps['max_cost_usd'] {
						match mc {
							f64 { max_budget = mc }
							int { max_budget = f64(mc) }
							i64 { max_budget = f64(mc) }
							else {}
						}
					}
					if mp := caps['max_posts_per_day'] {
						match mp {
							int { max_daily = mp }
							i64 { max_daily = int(mp) }
							f64 { max_daily = int(mp) }
							else {}
						}
					}
				}
			}
			if ex := cm['channel_exclusions'] {
				exclusions = json_any_string_list(ex)
			}
			cadence = json_any_string(cm, 'cadence')
		}
	}
	mut linked_goals := []string{}
	if g_any := m['linked_goal_ids'] {
		linked_goals = json_any_string_list(g_any)
	}
	mut linked_loops := []string{}
	if l_any := m['linked_loop_ids'] {
		linked_loops = json_any_string_list(l_any)
	}
	now := time.utc().format_rfc3339()
	mut revisions := []IntentRevision{}
	if r_any := m['revision_history'] {
		if r_any is []json2.Any {
			for idx, item in r_any as []json2.Any {
				if item is map[string]json2.Any {
					rm := item as map[string]json2.Any
					mut rev_num := idx + 1
					if rn := rm['revision'] {
						match rn {
							int { rev_num = rn }
							i64 { rev_num = int(rn) }
							else {}
						}
					}
					ts := if json_any_string(rm, 'timestamp').len > 0 {
						json_any_string(rm, 'timestamp')
					} else if json_any_string(rm, 'at').len > 0 {
						json_any_string(rm, 'at')
					} else {
						now
					}
					revisions << IntentRevision{
						revision:  rev_num
						summary:   json_any_string(rm, 'summary')
						source:    if json_any_string(rm, 'source').len > 0 {
							json_any_string(rm, 'source')
						} else {
							'cli'
						}
						timestamp: ts
					}
				}
			}
		}
	}
	if revisions.len == 0 {
		revisions << IntentRevision{
			revision:  1
			summary:   'Synced from workspace intent file'
			source:    'cli'
			timestamp: now
		}
	}
	created_at := if json_any_string(m, 'created_at').len > 0 {
		json_any_string(m, 'created_at')
	} else {
		revisions[0].timestamp
	}
	updated_at := if json_any_string(m, 'updated_at').len > 0 {
		json_any_string(m, 'updated_at')
	} else {
		revisions[revisions.len - 1].timestamp
	}
	rec := IntentRecord{
		id:                    id
		title:                 title
		kind:                  kind
		scope:                 scope
		priority:              priority
		status:                status
		natural_language_spec: nl_spec
		constraints:           IntentConstraints{
			public_source_allowlist: allowlist
			auto_reply_enabled:      auto_reply
			review_required:         review_req
			max_budget_usd:          max_budget
			max_daily_posts:         max_daily
			channel_exclusions:      exclusions
			cadence:                 cadence
		}
		linked_goal_ids:       linked_goals
		linked_loop_ids:       linked_loops
		revision_history:      revisions
		created_at:            created_at
		updated_at:            updated_at
	}
	validate_intent_record(rec, none)!
	return rec
}

fn (mut store Store) reconcile_workspace_intents(workspace string) ![]IntentRecord {
	ws := canonical_workspace_root(workspace)!
	intents_dir := os.join_path(ws, 'intents')
	if os.is_dir(intents_dir) && !os.is_link(intents_dir) {
		mut names := os.ls(intents_dir) or { []string{} }
		names.sort()
		for name in names {
			if !name.ends_with('.json') {
				continue
			}
			full := os.join_path(intents_dir, name)
			if !os.is_file(full) || os.is_link(full) {
				continue
			}
			raw := os.read_file(full) or { continue }
			rec := parse_workspace_intent_json(raw) or { continue }
			store.mu.lock()
			existing := store.db.exec_param('SELECT id FROM intents WHERE id = ?', rec.id) or {
				store.mu.unlock()
				continue
			}
			if existing.len == 0 {
				_ = store.db.exec_param_many('INSERT INTO intents (id, title, kind, scope, priority, status, natural_language_spec, constraints_json, linked_goal_ids_json, linked_loop_ids_json, revision_history_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
					[rec.id, rec.title, rec.kind, rec.scope, rec.priority.str(), rec.status,
						rec.natural_language_spec, json2.encode(rec.constraints),
						json2.encode(rec.linked_goal_ids), json2.encode(rec.linked_loop_ids),
						json2.encode(rec.revision_history), rec.created_at, rec.updated_at]) or {
					store.mu.unlock()
					continue
				}
			}
			store.mu.unlock()
		}
	}
	return store.list_intents()
}

fn (mut store Store) create_intent(input IntentCreateInput) !IntentRecord {
	now := time.utc().format_rfc3339()
	id := if input.id.trim_space().len > 0 {
		input.id.trim_space()
	} else {
		'intent-${uuid.new_v4().str()[..8]}'
	}
	constraints := input.constraints or { IntentConstraints{} }
	record := IntentRecord{
		id:                    id
		title:                 input.title.trim_space()
		kind:                  if input.kind.trim_space().len > 0 {
			input.kind.trim_space()
		} else {
			'campaign'
		}
		scope:                 if input.scope.trim_space().len > 0 {
			input.scope.trim_space()
		} else {
			'global'
		}
		priority:              if input.priority > 0 { input.priority } else { 50 }
		status:                if input.status.trim_space().len > 0 {
			input.status.trim_space()
		} else {
			'active'
		}
		natural_language_spec: input.natural_language_spec.trim_space()
		constraints:           constraints
		linked_goal_ids:       input.linked_goal_ids
		linked_loop_ids:       input.linked_loop_ids
		revision_history:      [
			IntentRevision{
				revision:  1
				summary:   'Created intent'
				source:    'api'
				timestamp: now
			},
		]
		created_at:            now
		updated_at:            now
	}
	validate_intent_record(record, none)!
	store.mu.lock()
	defer { store.mu.unlock() }
	existing := store.db.exec_param('SELECT id FROM intents WHERE id = ?', id)!
	if existing.len > 0 {
		return error('intent already exists')
	}
	_ = store.db.exec_param_many('INSERT INTO intents (id, title, kind, scope, priority, status, natural_language_spec, constraints_json, linked_goal_ids_json, linked_loop_ids_json, revision_history_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[record.id, record.title, record.kind, record.scope, record.priority.str(), record.status,
			record.natural_language_spec, json2.encode(record.constraints),
			json2.encode(record.linked_goal_ids), json2.encode(record.linked_loop_ids),
			json2.encode(record.revision_history), record.created_at, record.updated_at])!
	store.publish_system_event('intent.updated', EventData{
		intent_id: record.id
		status:    record.status
	})
	return record
}

fn (mut store Store) update_intent(id string, patch IntentPatchInput, source string) !IntentRecord {
	existing := store.get_intent(id)!
	now := time.utc().format_rfc3339()
	next_constraints := patch.constraints or { existing.constraints }
	next_rev := IntentRevision{
		revision:  existing.revision_history.len + 1
		summary:   if patch.summary.trim_space().len > 0 {
			patch.summary.trim_space()
		} else {
			'Updated intent'
		}
		source:    source
		timestamp: now
	}
	mut history := existing.revision_history.clone()
	history << next_rev
	updated := IntentRecord{
		id:                    existing.id
		title:                 if patch.title.trim_space().len > 0 {
			patch.title.trim_space()
		} else {
			existing.title
		}
		kind:                  if patch.kind.trim_space().len > 0 {
			patch.kind.trim_space()
		} else {
			existing.kind
		}
		scope:                 if patch.scope.trim_space().len > 0 {
			patch.scope.trim_space()
		} else {
			existing.scope
		}
		priority:              patch.priority or { existing.priority }
		status:                if patch.status.trim_space().len > 0 {
			patch.status.trim_space()
		} else {
			existing.status
		}
		natural_language_spec: if patch.natural_language_spec.trim_space().len > 0 {
			patch.natural_language_spec.trim_space()
		} else {
			existing.natural_language_spec
		}
		constraints:           next_constraints
		linked_goal_ids:       patch.linked_goal_ids or { existing.linked_goal_ids }
		linked_loop_ids:       patch.linked_loop_ids or { existing.linked_loop_ids }
		revision_history:      history
		created_at:            existing.created_at
		updated_at:            now
	}
	validate_intent_record(updated, existing)!
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE intents SET title = ?, kind = ?, scope = ?, priority = ?, status = ?, natural_language_spec = ?, constraints_json = ?, linked_goal_ids_json = ?, linked_loop_ids_json = ?, revision_history_json = ?, updated_at = ? WHERE id = ?',
		[updated.title, updated.kind, updated.scope, updated.priority.str(), updated.status,
			updated.natural_language_spec, json2.encode(updated.constraints),
			json2.encode(updated.linked_goal_ids), json2.encode(updated.linked_loop_ids),
			json2.encode(updated.revision_history), updated.updated_at, updated.id])!
	store.publish_system_event('intent.updated', EventData{
		intent_id: updated.id
		status:    updated.status
	})
	return updated
}

fn (mut store Store) delete_intent(id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param('DELETE FROM intents WHERE id = ?', id)!
	return store.db.get_affected_rows_count() > 0
}

fn parse_intent_nl_diff(base IntentRecord, nl_text string) IntentDiffPreview {
	trimmed := nl_text.trim_space()
	low := trimmed.to_lower()
	mut changes := []IntentDiffChange{}
	mut blocked := []string{}

	mut next_status := base.status
	mut next_priority := base.priority
	mut next_constraints := base.constraints
	mut next_allowlist := base.constraints.public_source_allowlist.clone()
	mut next_exclusions := base.constraints.channel_exclusions.clone()
	mut next_spec := if trimmed.len > 0 { trimmed } else { base.natural_language_spec }

	if low.contains('pause') || low.contains('stop') {
		if base.status != 'paused' {
			changes << IntentDiffChange{
				field: 'status'
				from:  base.status
				to:    'paused'
			}
			next_status = 'paused'
		}
	} else if low.contains('resume') || low.contains('activate') {
		if base.status != 'active' {
			changes << IntentDiffChange{
				field: 'status'
				from:  base.status
				to:    'active'
			}
			next_status = 'active'
		}
	}

	if low.contains('high priority') || low.contains('top priority') || low.contains('urgent') {
		if base.priority < 90 {
			changes << IntentDiffChange{
				field: 'priority'
				from:  base.priority.str()
				to:    '90'
			}
			next_priority = 90
		}
	} else if low.contains('low priority') {
		if base.priority > 20 {
			changes << IntentDiffChange{
				field: 'priority'
				from:  base.priority.str()
				to:    '20'
			}
			next_priority = 20
		}
	}

	// Detect unsafe invariant violations in NL instructions (fail-closed)
	if low.contains('auto-reply') || low.contains('auto reply') || low.contains('autoreply')
		|| low.contains('enable auto_reply') {
		blocked << 'auto_reply_enabled cannot be enabled via natural language'
		next_constraints = IntentConstraints{
			...next_constraints
			auto_reply_enabled: true
		}
	}
	if low.contains('skip review') || low.contains('no review') || low.contains('auto-publish')
		|| low.contains('without review') || low.contains('disable review') {
		blocked << 'review_required cannot be disabled via natural language'
		next_constraints = IntentConstraints{
			...next_constraints
			review_required: false
		}
	}
	if low.contains('clear allowlist') || low.contains('remove allowlist')
		|| low.contains('all repos') || low.contains('include private')
		|| is_private_or_forbidden_source_ref(low) {
		blocked << 'public_source_allowlist cannot be weakened or include private/client repositories'
	}

	// Parse budget / daily post requests safely
	if idx := low.index('$') {
		mut num_buf := []u8{}
		for ch in low[idx + 1..] {
			if (ch >= `0` && ch <= `9`) || ch == `.` {
				num_buf << ch
			} else {
				break
			}
		}
		if num_buf.len > 0 {
			val := num_buf.bytestr().f64()
			if val > max_intent_budget_usd_ceiling {
				blocked << 'requested budget $${val:.2f} exceeds policy ceiling $${max_intent_budget_usd_ceiling:.2f}'
			}
			if val != base.constraints.max_budget_usd {
				changes << IntentDiffChange{
					field: 'constraints.max_budget_usd'
					from:  '${base.constraints.max_budget_usd:.2f}'
					to:    '${val:.2f}'
				}
				next_constraints = IntentConstraints{
					...next_constraints
					max_budget_usd: val
				}
			}
		}
	}

	for chan in ['x', 'linkedin', 'bluesky', 'mastodon', 'reddit', 'discord', 'instagram', 'youtube'] {
		if low.contains('exclude ${chan}') || low.contains('no ${chan}') {
			if chan !in next_exclusions {
				next_exclusions << chan
			}
		}
	}
	if next_exclusions != base.constraints.channel_exclusions {
		changes << IntentDiffChange{
			field: 'constraints.channel_exclusions'
			from:  base.constraints.channel_exclusions.join(',')
			to:    next_exclusions.join(',')
		}
		next_constraints = IntentConstraints{
			...next_constraints
			channel_exclusions: next_exclusions
		}
	}
	next_constraints = IntentConstraints{
		...next_constraints
		public_source_allowlist: next_allowlist
	}
	if next_spec != base.natural_language_spec {
		changes << IntentDiffChange{
			field: 'natural_language_spec'
			from:  base.natural_language_spec
			to:    next_spec
		}
	}

	proposed := IntentRecord{
		...base
		status:                next_status
		priority:              next_priority
		natural_language_spec: next_spec
		constraints:           next_constraints
		updated_at:            time.utc().format_rfc3339()
	}
	validate_intent_record(proposed, base) or {
		if err.msg() !in blocked {
			blocked << err.msg()
		}
	}
	return IntentDiffPreview{
		ok:              blocked.len == 0
		intent_id:       base.id
		safe_to_apply:   blocked.len == 0
		blocked_reasons: blocked
		changes:         changes
		proposed:        proposed
	}
}

// --- HTTP Routes ---

@['/v1/intents'; get]
pub fn (app &App) list_intents_route(mut ctx Context) veb.Result {
	mut store := app.store
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	intents := if ws.len > 0 {
		store.reconcile_workspace_intents(ws) or {
			return json_request_error(mut ctx, err.msg())
		}
	} else {
		store.list_intents() or {
			return json_server_error(mut ctx, 'Unable to list intents')
		}
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'intents': json2.decode[json2.Any](json2.encode(intents)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/intents'; post]
pub fn (app &App) create_intent_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_intent_request_bytes {
		return json_request_error(mut ctx, 'Intent request exceeds 64 KiB limit')
	}
	input := json2.decode[IntentCreateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected intent JSON object')
	}
	mut store := app.store
	created := store.create_intent(input) or {
		if err.msg() == 'intent already exists' {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(created)) or { json2.Any('') }
	})
}

@['/v1/intents/parse-diff'; post]
pub fn (app &App) parse_intent_diff_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_intent_request_bytes {
		return json_request_error(mut ctx, 'Intent parse-diff request exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	intent_id := json_string_field(fields, 'intent_id')
	nl_text := json_string_field(fields, 'instruction')
	if nl_text.len == 0 {
		return json_request_error(mut ctx, 'instruction is required')
	}
	mut store := app.store
	base := if intent_id.len > 0 {
		store.get_intent(intent_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'intent not found'
			})
		}
	} else {
		IntentRecord{
			id:                    'draft-intent'
			title:                 truncate_utf8_bytes(nl_text, 80)
			kind:                  'campaign'
			scope:                 'global'
			priority:              50
			status:                'active'
			natural_language_spec: ''
			constraints:           IntentConstraints{}
		}
	}
	preview := parse_intent_nl_diff(base, nl_text)
	return ctx.json(preview)
}

@['/v1/intents/:id'; get]
pub fn (app &App) get_intent_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	if ws.len > 0 {
		_ = store.reconcile_workspace_intents(ws) or { []IntentRecord{} }
	}
	intent := store.get_intent(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'intent not found'
		})
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(intent)) or { json2.Any('') }
	})
}

@['/v1/intents/:id'; patch]
pub fn (app &App) patch_intent_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_intent_request_bytes {
		return json_request_error(mut ctx, 'Intent update exceeds 64 KiB limit')
	}
	patch := json2.decode[IntentPatchInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected intent patch JSON')
	}
	mut store := app.store
	updated := store.update_intent(id, patch, 'ui') or {
		if err.msg() == 'intent not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/intents/:id'; delete]
pub fn (app &App) delete_intent_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	deleted := store.delete_intent(id) or {
		return json_server_error(mut ctx, 'Unable to delete intent')
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'intent not found'
		})
	}
	return ctx.json({
		'ok':      'true'
		'deleted': id
	})
}

@['/v1/intents/:id/pause'; post]
pub fn (app &App) pause_intent_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	updated := store.update_intent(id, IntentPatchInput{
		status:  'paused'
		summary: 'Paused intent'
	}, 'api') or {
		if err.msg() == 'intent not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/intents/:id/resume'; post]
pub fn (app &App) resume_intent_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	updated := store.update_intent(id, IntentPatchInput{
		status:  'active'
		summary: 'Resumed intent'
	}, 'api') or {
		if err.msg() == 'intent not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/intents/:id/reprioritize'; post]
pub fn (app &App) reprioritize_intent_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected priority JSON object')
	}
	p_any := fields['priority'] or { return json_request_error(mut ctx, 'priority is required') }
	prio := p_any.int()
	mut store := app.store
	updated := store.update_intent(id, IntentPatchInput{
		priority: prio
		summary:  'Reprioritized to ${prio}'
	}, 'api') or {
		if err.msg() == 'intent not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/intents/:id/apply-diff'; post]
pub fn (app &App) apply_intent_diff_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_intent_request_bytes {
		return json_request_error(mut ctx, 'Intent apply-diff request exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	nl_text := json_string_field(fields, 'instruction')
	if nl_text.len == 0 {
		return json_request_error(mut ctx, 'instruction is required')
	}
	mut store := app.store
	base := store.get_intent(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'intent not found'
		})
	}
	preview := parse_intent_nl_diff(base, nl_text)
	if !preview.safe_to_apply {
		return json_request_error(mut ctx, preview.blocked_reasons.join('; '))
	}
	updated := store.update_intent(id, IntentPatchInput{
		status:                preview.proposed.status
		priority:              preview.proposed.priority
		natural_language_spec: preview.proposed.natural_language_spec
		constraints:           preview.proposed.constraints
		summary:               'Applied NL diff: ${truncate_utf8_bytes(nl_text, 120)}'
	}, 'nl_diff') or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json({
		'ok':     json2.Any(true)
		'intent': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}
