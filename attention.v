module main

import json2
import veb

pub struct AttentionItem {
pub:
	id                 string // deterministic composite: <kind>:<scope_id>:<item_id>
	kind               string // edit | cli | mcp | creative_qa | social_publish | feedback | task_blocked
	scope_id           string @[json: 'scope_id']
	item_id            string @[json: 'item_id']
	project_id         string @[json: 'project_id'; omitempty]
	title              string
	summary            string
	status             string // pending | approved | rejected | resolved
	priority           int
	revision_hash      string @[json: 'revision_hash'; omitempty]
	invalidated_reason string @[json: 'invalidated_reason'; omitempty]
	source_route       string @[json: 'source_route']
	created_at         string @[json: 'created_at']
}

pub struct AttentionDecideInput {
pub:
	decision               string // approve | reject
	expected_revision_hash string @[json: 'expected_revision_hash'; omitempty]
	workspace              string @[omitempty]
	note                   string @[omitempty]
	linked_goal_id         string @[json: 'linked_goal_id'; omitempty]
}

fn (mut store Store) list_attention_items(project_filter string, kind_filter string, status_filter string) ![]AttentionItem {
	pf := project_filter.trim_space().to_lower()
	kf := kind_filter.trim_space().to_lower()
	sf := if status_filter.trim_space().len > 0 {
		status_filter.trim_space().to_lower()
	} else {
		'pending'
	}
	mut items := []AttentionItem{}

	// 1. Pending workspace edits
	if kf == '' || kf == 'edit' {
		store.mu.lock()
		edit_rows := store.db.exec("SELECT id, session_id, path, status, expected_hash, created_at FROM workspace_edits WHERE status IN ('pending', 'applied', 'rejected') ORDER BY created_at DESC LIMIT 100") or {
			[]sqlite.Row{}
		}
		store.mu.unlock()
		for r in edit_rows {
			st := r.val(3)
			if sf == 'pending' && st != 'pending' {
				continue
			}
			if sf == 'resolved' && st == 'pending' {
				continue
			}
			items << AttentionItem{
				id:            'edit:${r.val(1)}:${r.val(0)}'
				kind:          'edit'
				scope_id:      r.val(1)
				item_id:       r.val(0)
				title:         'Workspace edit: ${r.val(2)}'
				summary:       'Session ${r.val(1)} proposed edit to ${r.val(2)}'
				status:        if st == 'applied' { 'approved' } else { st }
				priority:      85
				revision_hash: r.val(4)
				source_route:  '/v1/sessions/${r.val(1)}/workspace/edits/${r.val(0)}'
				created_at:    r.val(5)
			}
		}
	}

	// 2. CLI tool approvals
	if kf == '' || kf == 'cli' {
		store.mu.lock()
		cli_rows := store.db.exec('SELECT id, session_id, tool_name, status, created_at FROM cli_tool_approvals ORDER BY created_at DESC LIMIT 100') or {
			[]
		}
		store.mu.unlock()
		for r in cli_rows {
			st := r.val(3)
			if sf == 'pending' && st != 'pending' {
				continue
			}
			if sf == 'resolved' && st == 'pending' {
				continue
			}
			items << AttentionItem{
				id:           'cli:${r.val(1)}:${r.val(0)}'
				kind:         'cli'
				scope_id:     r.val(1)
				item_id:      r.val(0)
				title:        'CLI tool approval: ${r.val(2)}'
				summary:      'Session ${r.val(1)} requested ${r.val(2)}'
				status:       st
				priority:     90
				source_route: '/v1/sessions/${r.val(1)}/cli-approvals/${r.val(0)}'
				created_at:   r.val(4)
			}
		}
	}

	// 3. Plugin MCP tool call approvals
	if kf == '' || kf == 'mcp' {
		store.mu.lock()
		mcp_rows := store.db.exec('SELECT id, session_id, plugin_name, server_name, tool_name, status, created_at FROM plugin_mcp_tool_calls ORDER BY created_at DESC LIMIT 100') or {
			[]
		}
		store.mu.unlock()
		for r in mcp_rows {
			st := r.val(5)
			if sf == 'pending' && st != 'pending' {
				continue
			}
			if sf == 'resolved' && st == 'pending' {
				continue
			}
			items << AttentionItem{
				id:           'mcp:${r.val(1)}:${r.val(0)}'
				kind:         'mcp'
				scope_id:     r.val(1)
				item_id:      r.val(0)
				title:        'MCP call: ${r.val(3)}.${r.val(4)}'
				summary:      'Plugin ${r.val(2)} requested ${r.val(4)}'
				status:       st
				priority:     88
				source_route: '/v1/sessions/${r.val(1)}/mcp-tool-calls/${r.val(0)}'
				created_at:   r.val(6)
			}
		}
	}

	// 4. Social & YouTube Review Inbox campaigns (with TOCTOU approval_revision_hash)
	if kf == '' || kf == 'social_publish' {
		campaigns := store.list_social_campaigns() or { []SocialCampaignItem{} }
		for c in campaigns {
			mapped_status := match c.status {
				'discovered', 'proposed', 'draft', 'review_pending', 'uncertain' { 'pending' }
				'approved', 'scheduled', 'dispatching', 'publishing', 'published', 'simulated',
				'exported' {
					'approved'
				}
				'rejected', 'cancelled', 'failed', 'missed_window' { 'rejected' }
				else { 'pending' }
			}
			is_pending_campaign := c.status in ['discovered', 'proposed', 'draft', 'review_pending',
				'uncertain']
			if sf == 'pending' && !is_pending_campaign {
				continue
			}
			if sf == 'resolved' && is_pending_campaign {
				continue
			}
			rev_hash := if c.approval_revision_hash.len > 0 {
				c.approval_revision_hash
			} else {
				store.compute_campaign_revision_hash(c.workspace, c)
			}
			items << AttentionItem{
				id:                 'social_publish:default:${c.id}'
				kind:               'social_publish'
				scope_id:           'default'
				item_id:            c.id
				project_id:         c.creative_project_id
				title:              'Publish (${c.platform}): ${c.title}'
				summary:            truncate_utf8_bytes(c.body, 140)
				status:             mapped_status
				priority:           80
				revision_hash:      rev_hash
				invalidated_reason: c.approval_invalidated_reason
				source_route:       '/v1/social/campaigns/${c.id}'
				created_at:         c.created_at
			}
		}
	}

	// 5. Feedback triage proposals (proposal-only pending_review)
	if kf == '' || kf == 'feedback' {
		fbs := store.list_feedback_items(pf, '') or { []FeedbackItemRecord{} }
		for fb in fbs {
			mapped_status := if fb.status == 'pending_review' { 'pending' } else { 'resolved' }
			if sf == 'pending' && fb.status != 'pending_review' {
				continue
			}
			if sf == 'resolved' && fb.status == 'pending_review' {
				continue
			}
			items << AttentionItem{
				id:           'feedback:${fb.project_id}:${fb.id}'
				kind:         'feedback'
				scope_id:     fb.project_id
				item_id:      fb.id
				project_id:   fb.project_id
				title:        'Community feedback (${fb.classification}): ${fb.author}'
				summary:      fb.raw_summary
				status:       mapped_status
				priority:     75
				source_route: '/v1/feedback/${fb.id}'
				created_at:   fb.created_at
			}
		}
	}

	// 6. Creative render QA / interrupted items
	if kf == '' || kf == 'creative_qa' {
		store.mu.lock()
		r_rows := store.db.exec("SELECT id, project_id, job_kind, output_path, status, created_at, COALESCE(qa_status, 'pending') FROM creative_render_jobs WHERE status IN ('completed', 'failed', 'uncertain') ORDER BY created_at DESC LIMIT 50") or {
			[]
		}
		store.mu.unlock()
		for r in r_rows {
			if pf.len > 0 && r.val(1).to_lower() != pf {
				continue
			}
			qa_st := r.val(6)
			st := if r.val(4) == 'completed' {
				if qa_st in ['approved', 'rejected'] { qa_st } else { 'pending' }
			} else {
				'resolved'
			}
			if sf == 'pending' && st != 'pending' {
				continue
			}
			if sf == 'resolved' && st == 'pending' {
				continue
			}
			items << AttentionItem{
				id:           'creative_qa:${r.val(1)}:${r.val(0)}'
				kind:         'creative_qa'
				scope_id:     r.val(1)
				item_id:      r.val(0)
				project_id:   r.val(1)
				title:        'Creative QA (${r.val(2)}): ${r.val(3)}'
				summary:      'Render job ${r.val(0)} status=${r.val(4)}'
				status:       st
				priority:     70
				source_route: '/v1/creative/projects/${r.val(1)}/qa'
				created_at:   r.val(5)
			}
		}
	}

	if pf.len > 0 {
		items = items.filter(it.project_id == '' || it.project_id.to_lower() == pf)
	}
	items.sort_with_compare(fn (a &AttentionItem, b &AttentionItem) int {
		if a.priority != b.priority {
			return if a.priority > b.priority { -1 } else { 1 }
		}
		return compare_strings(b.created_at, a.created_at)
	})
	return items
}

fn parse_attention_composite_id(composite string) !(string, string, string) {
	parts := composite.split(':')
	if parts.len < 3 {
		return error('invalid attention id format; expected <kind>:<scope_id>:<item_id>')
	}
	kind := parts[0]
	scope_id := parts[1]
	item_id := parts[2..].join(':')
	if kind !in ['edit', 'cli', 'mcp', 'creative_qa', 'social_publish', 'feedback', 'task_blocked'] {
		return error('unknown attention kind: ${kind}')
	}
	return kind, scope_id, item_id
}

// --- HTTP Routes ---

@['/v1/attention'; get]
pub fn (app &App) list_attention_route(mut ctx Context) veb.Result {
	pid := ctx.query['project_id'] or { '' }
	kind := ctx.query['kind'] or { '' }
	status := ctx.query['status'] or { 'pending' }
	mut store := app.store
	items := store.list_attention_items(pid, kind, status) or {
		return json_server_error(mut ctx, 'Unable to aggregate attention items')
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'items': json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	})
}

fn (mut store Store) resolve_attention_item(id string, input AttentionDecideInput) !string {
	dec := input.decision.trim_space().to_lower()
	if dec !in ['approve', 'reject'] {
		return error('request: decision must be approve or reject')
	}
	kind, scope_id, item_id := parse_attention_composite_id(id) or {
		return error('request: ${err.msg()}')
	}
	match kind {
		'edit' {
			if dec == 'approve' {
				sess := store.get_session(scope_id) or { return error('request: ${err.msg()}') }
				_ = store.review_workspace_edit(scope_id, item_id) or { WorkspaceEditProposal{} }
				edit := store.begin_workspace_edit(scope_id, item_id) or {
					return error('conflict: ${err.msg()}')
				}
				apply_workspace_edit(sess.directory, edit) or {
					store.finish_workspace_edit(scope_id, item_id, 'conflict') or {}
					return error('conflict: ${err.msg()}')
				}
				store.finish_workspace_edit(scope_id, item_id, 'applied') or {
					return error('server: ${err.msg()}')
				}
			} else {
				store.reject_workspace_edit(scope_id, item_id) or {
					return error('conflict: ${err.msg()}')
				}
			}
		}
		'cli' {
			_ = store.decide_cli_tool_approval(scope_id, item_id, dec == 'approve') or {
				return error('conflict: ${err.msg()}')
			}
		}
		'mcp' {
			if dec == 'approve' {
				_ = store.review_plugin_mcp_tool_call(scope_id, item_id) or {
					PluginMCPToolCallApproval{}
				}
				store.approve_plugin_mcp_tool_call(scope_id, item_id) or {
					return error('conflict: ${err.msg()}')
				}
			} else {
				store.reject_plugin_mcp_tool_call(scope_id, item_id) or {
					return error('conflict: ${err.msg()}')
				}
			}
		}
		'social_publish' {
			if dec == 'approve' {
				_ = store.approve_social_campaign_with_revision(input.workspace, item_id,
					input.expected_revision_hash) or {
					if err.msg().starts_with('revision conflict:') {
						return error('conflict: ${err.msg()}')
					}
					return error('request: ${err.msg()}')
				}
			} else {
				_ = store.cancel_social_campaign(item_id) or {
					return error('request: ${err.msg()}')
				}
			}
		}
		'feedback' {
			_ = store.decide_feedback_item(item_id, dec == 'approve', input.note, input.linked_goal_id) or {
				return error('request: ${err.msg()}')
			}
		}
		'creative_qa' {
			_ = store.decide_creative_qa_render_job(scope_id, item_id, dec == 'approve',
				input.note) or {
				if err.msg().starts_with('qa conflict:') || err.msg().contains('immutable')
					|| err.msg().contains('tampered') {
					return error('conflict: ${err.msg()}')
				}
				return error('request: ${err.msg()}')
			}
		}
		else {
			return error('request: Unsupported attention decision target: ${kind}')
		}
	}
	store.publish_system_event('attention.updated', EventData{
		attention_id: id
		status:       if dec == 'approve' { 'approved' } else { 'rejected' }
	})
	return dec
}

@['/v1/attention/:id/decide'; post]
pub fn (app &App) decide_attention_route(mut ctx Context, id string) veb.Result {
	input := json2.decode[AttentionDecideInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected attention decision JSON')
	}
	mut store := app.store
	dec := store.resolve_attention_item(id, input) or {
		msg := err.msg()
		if msg.starts_with('conflict: ') {
			return json_conflict_error(mut ctx, msg.all_after('conflict: '))
		}
		if msg.starts_with('server: ') {
			return json_server_error(mut ctx, msg.all_after('server: '))
		}
		return json_request_error(mut ctx, msg.all_after('request: '))
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'id':       json2.Any(id)
		'decision': json2.Any(dec)
	})
}
