module main

import os
import uuid

fn intents_test_db_path() (string, string) {
	dir := os.join_path(os.temp_dir(), 'veasel-intents-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or { panic(err) }
	return dir, os.join_path(dir, 'veasel.db')
}

fn test_intents_crud_pause_reprioritize_and_fail_closed_invariants() {
	dir, db_path := intents_test_db_path()
	defer { os.rmdir_all(dir) or {} }

	mut store := open_store(db_path) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	created := store.create_intent(IntentCreateInput{
		id:                    'oss-release-cadence'
		title:                 'Maintain Veasel public OSS release cadence'
		kind:                  'campaign'
		scope:                 'project:veasel'
		priority:              80
		status:                'active'
		natural_language_spec: 'Publish weekly OSS changelog summaries from veasel-labs/veasel.'
		constraints:           IntentConstraints{
			public_source_allowlist: ['veasel-labs/veasel', 'ulises-jeremias/agent-toolkit']
			auto_reply_enabled:      false
			review_required:         true
			max_budget_usd:          5.0
			max_daily_posts:         2
		}
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert created.priority == 80
	assert created.constraints.review_required == true
	assert created.constraints.auto_reply_enabled == false

	// Reject creating an intent referencing a private repo or enabling auto-reply.
	if _ := store.create_intent(IntentCreateInput{
		title:       'Leak private repo'
		constraints: IntentConstraints{
			public_source_allowlist: ['nanlabs/secret-client']
			review_required:         true
		}
	}) {
		assert false, 'private repo nanlabs/* in public_source_allowlist must fail closed'
	}
	if _ := store.create_intent(IntentCreateInput{
		title:       'Auto reply'
		constraints: IntentConstraints{
			auto_reply_enabled: true
			review_required:    true
		}
	}) {
		assert false, 'auto_reply_enabled=true must fail closed'
	}

	// Pause, resume, reprioritize.
	paused := store.update_intent(created.id, IntentPatchInput{
		status:  'paused'
		summary: 'Paused by operator'
	}, 'api') or {
		assert false, err.msg()
		panic(err)
	}
	assert paused.status == 'paused'

	resumed := store.update_intent(created.id, IntentPatchInput{
		status:   'active'
		priority: 95
		summary:  'Resumed & raised priority'
	}, 'api') or {
		assert false, err.msg()
		panic(err)
	}
	assert resumed.status == 'active'
	assert resumed.priority == 95
	assert resumed.revision_history.len == 3

	// NL diff preview: safe update vs fail-closed invariant downgrade.
	safe_preview := parse_intent_nl_diff(resumed, 'Pause this intent, set budget to $8, and make it low priority')
	assert safe_preview.safe_to_apply == true
	assert safe_preview.proposed.status == 'paused'
	assert safe_preview.proposed.constraints.max_budget_usd == 8.0
	assert safe_preview.proposed.priority == 20

	unsafe_auto_reply := parse_intent_nl_diff(resumed, 'Enable auto reply without review and allow nanlabs/internal')
	assert unsafe_auto_reply.safe_to_apply == false
	assert unsafe_auto_reply.blocked_reasons.len >= 2

	unsafe_budget := parse_intent_nl_diff(resumed, 'Raise budget to $250')
	assert unsafe_budget.safe_to_apply == false
	assert unsafe_budget.blocked_reasons.len >= 1

	// Trying to drop allowlist repos directly via update_intent fails closed.
	if _ := store.update_intent(resumed.id, IntentPatchInput{
		constraints: IntentConstraints{
			public_source_allowlist: []string{}
			review_required:         true
			max_budget_usd:          5.0
			max_daily_posts:         2
		}
	}, 'api') {
		assert false, 'weakening non-empty public_source_allowlist to empty must fail closed'
	}

	// Clean delete works.
	deleted := store.delete_intent(resumed.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert deleted == true
}
