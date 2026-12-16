module main

import crypto.sha256
import db.sqlite
import json2
import time
import uuid
import veb

const max_feedback_body_bytes = 8 * 1024

pub struct FeedbackItemRecord {
pub:
	id                 string
	project_id         string @[json: 'project_id']
	source             string // youtube_comment | x_mention | github_issue | manual
	external_id        string @[json: 'external_id'; omitempty]
	author             string
	raw_summary        string @[json: 'raw_summary']
	sanitized_payload  string @[json: 'sanitized_payload'] // wrapped in <untrusted-feedback ...>
	classification     string // bug | feature_request | ux_friction | question | praise
	confidence         f64
	cluster_key        string @[json: 'cluster_key']
	duplicate_count    int    @[json: 'duplicate_count']
	status             string // pending_review | approved | rejected | linked | resolved
	proposed_goal_id   string @[json: 'proposed_goal_id'; omitempty]
	linked_goal_id     string @[json: 'linked_goal_id'; omitempty]
	follow_up_draft_id string @[json: 'follow_up_draft_id'; omitempty]
	decision_note      string @[json: 'decision_note'; omitempty]
	created_at         string @[json: 'created_at']
	updated_at         string @[json: 'updated_at']
}

pub struct FeedbackTraceLink {
pub:
	id          string
	feedback_id string @[json: 'feedback_id']
	link_kind   string @[json: 'link_kind'] // decision | goal | task | commit | pr | release | follow_up_draft
	target_id   string @[json: 'target_id']
	detail      string @[omitempty]
	created_at  string @[json: 'created_at']
}

fn migrate_feedback_triage(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS feedback_items (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL DEFAULT '',
		source TEXT NOT NULL,
		external_id TEXT NOT NULL DEFAULT '',
		author TEXT NOT NULL DEFAULT '',
		raw_summary TEXT NOT NULL,
		sanitized_payload TEXT NOT NULL,
		classification TEXT NOT NULL CHECK (classification IN ('bug', 'feature_request', 'ux_friction', 'question', 'praise')),
		confidence REAL NOT NULL DEFAULT 0.5,
		cluster_key TEXT NOT NULL,
		duplicate_count INTEGER NOT NULL DEFAULT 1,
		status TEXT NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review', 'approved', 'rejected', 'linked', 'resolved')),
		proposed_goal_id TEXT NOT NULL DEFAULT '',
		linked_goal_id TEXT NOT NULL DEFAULT '',
		follow_up_draft_id TEXT NOT NULL DEFAULT '',
		decision_note TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS feedback_items_proj_status ON feedback_items (project_id, status, updated_at DESC)')!
	db.exec("CREATE TABLE IF NOT EXISTS feedback_links (
		id TEXT PRIMARY KEY NOT NULL,
		feedback_id TEXT NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE,
		link_kind TEXT NOT NULL CHECK (link_kind IN ('decision', 'goal', 'task', 'commit', 'pr', 'release', 'follow_up_draft')),
		target_id TEXT NOT NULL,
		detail TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (feedback_id, link_kind, target_id)
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (61)')!
	db.commit()!
}

fn sanitize_untrusted_feedback_text(raw string) string {
	mut clean := []u8{}
	for b in raw.bytes() {
		if b == 0 || (b < 32 && b !in [`\n`, `\t`]) || b == 127 {
			continue
		}
		clean << b
		if clean.len >= max_feedback_body_bytes {
			break
		}
	}
	// Strip XML-like tag injection so </untrusted-feedback> cannot break isolation boundary.
	mut safe := clean.bytestr().replace('<', '[').replace('>', ']').trim_space()
	return safe
}

fn wrap_untrusted_feedback(source string, author string, body string) string {
	s_src := source.replace('"', "'").replace('<', '').replace('>', '').trim_space()
	s_auth := author.replace('"', "'").replace('<', '').replace('>', '').trim_space()
	safe_body := sanitize_untrusted_feedback_text(body)
	return '<untrusted-feedback source="${s_src}" author="${s_auth}">\n${safe_body}\n</untrusted-feedback>'
}

fn classify_feedback_text(text string) (string, f64) {
	low := text.to_lower()
	if low.contains('crash') || low.contains('bug') || low.contains('error') || low.contains('fail')
		|| low.contains('broken') || low.contains('panic') {
		return 'bug', 0.88
	}
	if low.contains('confus') || low.contains('hard to') || low.contains('slow')
		|| low.contains('friction') || low.contains('unclear') {
		return 'ux_friction', 0.80
	}
	if low.contains('how ') || low.contains('why ') || low.contains('does it') || low.contains('?') {
		return 'question', 0.78
	}
	if low.contains('add ') || low.contains('support ') || low.contains('feature')
		|| low.contains('would love') || low.contains('please ') {
		return 'feature_request', 0.82
	}
	return 'praise', 0.72
}

fn feedback_from_row(row sqlite.Row) FeedbackItemRecord {
	return FeedbackItemRecord{
		id:                 row.val(0)
		project_id:         row.val(1)
		source:             row.val(2)
		external_id:        row.val(3)
		author:             row.val(4)
		raw_summary:        row.val(5)
		sanitized_payload:  row.val(6)
		classification:     row.val(7)
		confidence:         row.val(8).f64()
		cluster_key:        row.val(9)
		duplicate_count:    row.val(10).int()
		status:             row.val(11)
		proposed_goal_id:   row.val(12)
		linked_goal_id:     row.val(13)
		follow_up_draft_id: row.val(14)
		decision_note:      row.val(15)
		created_at:         row.val(16)
		updated_at:         row.val(17)
	}
}

const feedback_select = 'SELECT id, project_id, source, external_id, author, raw_summary, sanitized_payload, classification, confidence, cluster_key, duplicate_count, status, proposed_goal_id, linked_goal_id, follow_up_draft_id, decision_note, created_at, updated_at FROM feedback_items'

fn (mut store Store) list_feedback_items(project_id string, status string) ![]FeedbackItemRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut conds := []string{}
	mut params := []string{}
	if project_id.trim_space().len > 0 {
		conds << 'project_id = ?'
		params << project_id.trim_space().to_lower()
	}
	if status.trim_space().len > 0 {
		conds << 'status = ?'
		params << status.trim_space().to_lower()
	}
	where := if conds.len > 0 { ' WHERE ${conds.join(' AND ')}' } else { '' }
	rows := store.db.exec_param_many('${feedback_select}${where} ORDER BY updated_at DESC, id ASC LIMIT 200',
		params)!
	return rows.map(feedback_from_row(it))
}

fn (mut store Store) get_feedback_item(id string) !FeedbackItemRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('${feedback_select} WHERE id = ?', id)!
	if rows.len != 1 {
		return error('feedback item not found')
	}
	return feedback_from_row(rows[0])
}

// ingest_community_feedback sanitizes untrusted input, clusters near-duplicates,
// and emits ONLY a pending_review proposal into /v1/attention (never admitting a Goal
// or auto-replying without explicit human review).
fn (mut store Store) ingest_community_feedback(project_id string, source string, external_id string, author string, raw_text string) !FeedbackItemRecord {
	safe_summary := truncate_utf8_bytes(sanitize_untrusted_feedback_text(raw_text), 240)
	if safe_summary.len == 0 {
		return error('feedback text is required')
	}
	wrapped := wrap_untrusted_feedback(source, author, raw_text)
	class_kind, conf := classify_feedback_text(safe_summary)
	norm_tokens := safe_summary.to_lower().fields().join(' ')
	cluster := sha256.hexhash('${project_id.to_lower()}|${class_kind}|${norm_tokens}')[..16]
	now := time.utc().format_rfc3339()

	// Cluster duplicates deterministically inside the project
	existing := store.list_feedback_items(project_id, '')!
	for ex in existing {
		if ex.cluster_key == cluster || token_jaccard_similarity(ex.raw_summary, safe_summary) >= 0.55 {
			store.mu.lock()
			_ = store.db.exec_param_many('UPDATE feedback_items SET duplicate_count = duplicate_count + 1, updated_at = ? WHERE id = ?',
				[now, ex.id])!
			store.mu.unlock()
			return store.get_feedback_item(ex.id)
		}
	}

	rec := FeedbackItemRecord{
		id:                'fb-${uuid.new_v4().str()[..12]}'
		project_id:        project_id.trim_space().to_lower()
		source:            if source.trim_space().len > 0 { source.trim_space() } else { 'manual' }
		external_id:       external_id.trim_space()
		author:            sanitize_untrusted_feedback_text(author)
		raw_summary:       safe_summary
		sanitized_payload: wrapped
		classification:    class_kind
		confidence:        conf
		cluster_key:       cluster
		duplicate_count:   1
		status:            'pending_review'
		created_at:        now
		updated_at:        now
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO feedback_items (id, project_id, source, external_id, author, raw_summary, sanitized_payload, classification, confidence, cluster_key, duplicate_count, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[rec.id, rec.project_id, rec.source, rec.external_id, rec.author, rec.raw_summary,
			rec.sanitized_payload, rec.classification, '${rec.confidence:.2f}', rec.cluster_key,
			'1', rec.status, rec.created_at, rec.updated_at])!
	store.mu.unlock()
	store.publish_system_event('attention.updated', EventData{
		project_id:   rec.project_id
		feedback_id:  rec.id
		attention_id: 'feedback:${rec.project_id}:${rec.id}'
		status:       rec.status
	})
	return rec
}

fn (mut store Store) add_feedback_link(feedback_id string, link_kind string, target_id string, detail string) !FeedbackTraceLink {
	if link_kind !in ['decision', 'goal', 'task', 'commit', 'pr', 'release', 'follow_up_draft'] {
		return error('invalid feedback link_kind: ${link_kind}')
	}
	link := FeedbackTraceLink{
		id:          'fbl-${uuid.new_v4().str()[..12]}'
		feedback_id: feedback_id
		link_kind:   link_kind
		target_id:   target_id.trim_space()
		detail:      detail.trim_space()
		created_at:  time.utc().format_rfc3339()
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT OR IGNORE INTO feedback_links (id, feedback_id, link_kind, target_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
		[link.id, link.feedback_id, link.link_kind, link.target_id, link.detail, link.created_at])!
	if link_kind == 'goal' {
		_ = store.db.exec_param_many("UPDATE feedback_items SET linked_goal_id = ?, status = CASE WHEN status = 'approved' THEN 'linked' ELSE status END, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
			[link.target_id, feedback_id])!
	} else if link_kind == 'follow_up_draft' {
		_ = store.db.exec_param_many("UPDATE feedback_items SET follow_up_draft_id = ?, status = 'resolved', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
			[link.target_id, feedback_id])!
	}
	store.mu.unlock()
	return link
}

fn (mut store Store) list_feedback_links(feedback_id string) ![]FeedbackTraceLink {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, feedback_id, link_kind, target_id, detail, created_at FROM feedback_links WHERE feedback_id = ? ORDER BY created_at ASC',
		feedback_id)!
	return rows.map(FeedbackTraceLink{
		id:          it.val(0)
		feedback_id: it.val(1)
		link_kind:   it.val(2)
		target_id:   it.val(3)
		detail:      it.val(4)
		created_at:  it.val(5)
	})
}

fn (mut store Store) decide_feedback_item(id string, approve bool, note string, linked_goal_id string) !FeedbackItemRecord {
	cur := store.get_feedback_item(id)!
	if cur.status != 'pending_review' {
		return error('feedback item is not awaiting review (${cur.status})')
	}
	next_status := if approve { 'approved' } else { 'rejected' }
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE feedback_items SET status = ?, decision_note = ?, linked_goal_id = ?, updated_at = ? WHERE id = ?',
		[next_status, note.trim_space(), linked_goal_id.trim_space(), now, id])!
	store.mu.unlock()
	store.add_feedback_link(id, 'decision', next_status, note) or { FeedbackTraceLink{} }
	if linked_goal_id.trim_space().len > 0 {
		store.add_feedback_link(id, 'goal', linked_goal_id.trim_space(), 'Approved for engineering execution') or {
			FeedbackTraceLink{}
		}
	}
	updated := store.get_feedback_item(id)!
	store.publish_system_event('attention.updated', EventData{
		project_id:   updated.project_id
		feedback_id:  updated.id
		attention_id: 'feedback:${updated.project_id}:${updated.id}'
		status:       updated.status
	})
	return updated
}

// generate_feedback_followup_draft generates a brand-linted social follow-up draft
// (zero em dashes, zero AI hype, review_pending, auto_reply_enabled == false)
// once linked engineering work completes.
fn (mut store Store) generate_feedback_followup_draft(workspace string, feedback_id string, release_ref string, release_url string) !(FeedbackItemRecord, SocialCampaignItem) {
	fb := store.get_feedback_item(feedback_id)!
	clean_url := if release_url.trim_space().len > 0 {
		release_url.trim_space()
	} else {
		'https://github.com/veasel-labs/veasel'
	}
	mut copy := 'Thanks for reporting this (${fb.raw_summary}). Fixed in ${if release_ref.len > 0 {
		release_ref
	} else {
		'the latest release'
	}}: ${clean_url}'
	// Strip any accidental em dash / double hyphen from untrusted summary.
	copy = copy.replace('—', ':').replace('--', '-')
	platform := if fb.source.contains('x') { 'x' } else { 'github-discussions' }
	draft := store.create_social_campaign(workspace, platform, '', 'founder', '', '',
		'Follow-up: ${truncate_utf8_bytes(fb.raw_summary, 48)}', copy, []string{}, 'veasel-labs/veasel',
		'fb-followup-${fb.id}-${release_ref}')!
	pending := store.transition_social_campaign(draft.id, ['draft'], 'review_pending', '', '')!
	_ = store.add_feedback_link(fb.id, 'follow_up_draft', pending.id, 'Generated review_pending follow-up draft')!
	if release_ref.trim_space().len > 0 {
		store.add_feedback_link(fb.id, 'release', release_ref.trim_space(), clean_url) or {
			FeedbackTraceLink{}
		}
	}
	updated_fb := store.get_feedback_item(fb.id)!
	store.publish_system_event('attention.updated', EventData{
		project_id:   updated_fb.project_id
		feedback_id:  updated_fb.id
		campaign_id:  pending.id
		attention_id: 'social_publish:default:${pending.id}'
		status:       'review_pending'
	})
	return updated_fb, pending
}

fn (mut store Store) trigger_feedback_followups_for_goal(workspace string, goal_id string, release_ref string, release_url string) ![]string {
	items := store.list_feedback_items('', '')!
	mut drafts := []string{}
	for item in items {
		if item.linked_goal_id == goal_id && item.follow_up_draft_id.len == 0
			&& item.status in ['approved', 'linked'] {
			_, draft := store.generate_feedback_followup_draft(workspace, item.id, release_ref,
				release_url) or { continue }
			drafts << draft.id
		}
	}
	return drafts
}

// --- HTTP Routes ---

@['/v1/feedback'; get]
pub fn (app &App) list_feedback_route(mut ctx Context) veb.Result {
	pid := ctx.query['project_id'] or { '' }
	status := ctx.query['status'] or { '' }
	mut store := app.store
	items := store.list_feedback_items(pid, status) or {
		return json_server_error(mut ctx, 'Unable to list feedback items')
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'items': json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/feedback/ingest'; post]
pub fn (app &App) ingest_feedback_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected feedback ingest JSON')
	}
	pid := json_string_field(fields, 'project_id')
	source := json_string_field(fields, 'source')
	ext_id := json_string_field(fields, 'external_id')
	author := json_string_field(fields, 'author')
	body := json_string_field(fields, 'body')
	mut store := app.store
	rec := store.ingest_community_feedback(pid, source, ext_id, author, body) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':   json2.Any(true)
		'item': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/feedback/:id'; get]
pub fn (app &App) get_feedback_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	item := store.get_feedback_item(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'feedback item not found'
		})
	}
	links := store.list_feedback_links(id) or { []FeedbackTraceLink{} }
	return ctx.json({
		'ok':    json2.Any(true)
		'item':  json2.decode[json2.Any](json2.encode(item)) or { json2.Any('') }
		'links': json2.decode[json2.Any](json2.encode(links)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/feedback/:id/propose'; post]
pub fn (app &App) propose_feedback_decide_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected feedback decision JSON')
	}
	decision := json_string_field(fields, 'decision').to_lower()
	note := json_string_field(fields, 'note')
	goal_id := json_string_field(fields, 'linked_goal_id')
	if decision !in ['approve', 'reject'] {
		return json_request_error(mut ctx, 'decision must be approve or reject')
	}
	mut store := app.store
	updated := store.decide_feedback_item(id, decision == 'approve', note, goal_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':   json2.Any(true)
		'item': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/feedback/:id/draft-followup'; post]
pub fn (app &App) draft_feedback_followup_route(mut ctx Context, id string) veb.Result {
	mut fields := map[string]json2.Any{}
	if ctx.req.data.trim_space().len > 0 {
		fields = json2.decode[map[string]json2.Any](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected JSON object')
		}
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	rel_ref := json_string_field(fields, 'release_ref')
	rel_url := json_string_field(fields, 'release_url')
	mut store := app.store
	updated, draft := store.generate_feedback_followup_draft(ws, id, rel_ref, rel_url) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'item':  json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
		'draft': json2.decode[json2.Any](json2.encode(draft)) or { json2.Any('') }
	})
}
