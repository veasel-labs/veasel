module main

import json2
import os
import uuid

fn test_classify_runtime_failure_canonical_classes() {
	// rate_limited
	rl := classify_runtime_failure('HTTP 429 Too Many Requests: retry after 30s')
	assert rl.class == .rate_limited
	assert rl.retryable
	assert rl.suggested_backoff_seconds > 0
	assert !rl.user_action_required
	assert classify_runtime_failure('provider rate limit exceeded').class == .rate_limited

	// transient_network
	for msg in [
		'read tcp: connection reset by peer',
		'dial tcp: i/o timeout',
		'unexpected EOF while reading response body',
		'temporary failure in name resolution (temporary DNS)',
		'HTTP 503 Service Unavailable',
	] {
		net_cls := classify_runtime_failure(msg)
		assert net_cls.class == .transient_network, 'expected transient_network for: ${msg}'
		assert net_cls.retryable
		assert net_cls.suggested_backoff_seconds > 0
		assert !net_cls.user_action_required
	}

	// auth_required
	for msg in [
		'HTTP 401 Unauthorized: invalid token',
		'HTTP 403 Forbidden: bad credentials',
		'request unauthenticated; please login',
		'invalid_api_key provided',
	] {
		auth_cls := classify_runtime_failure(msg)
		assert auth_cls.class == .auth_required, 'expected auth_required for: ${msg}'
		assert !auth_cls.retryable
		assert auth_cls.suggested_backoff_seconds == 0
		assert auth_cls.user_action_required
	}

	// permission_denied
	for msg in [
		'permission denied opening /etc/shadow',
		'approval denied by user for bash tool',
		'policy_denied: write outside workspace',
	] {
		perm_cls := classify_runtime_failure(msg)
		assert perm_cls.class == .permission_denied, 'expected permission_denied for: ${msg}'
		assert !perm_cls.retryable
		assert perm_cls.user_action_required
	}

	// budget_exceeded
	for msg in [
		'budget_exceeded: session cap reached',
		'cost ceiling reached before model call',
		'token limit exceeded for turn',
	] {
		bud_cls := classify_runtime_failure(msg)
		assert bud_cls.class == .budget_exceeded, 'expected budget_exceeded for: ${msg}'
		assert !bud_cls.retryable
		assert bud_cls.user_action_required
	}

	// merge_conflict
	for msg in [
		'Rebase conflict on worker/a against main: base.txt',
		'Automatic merge failed; fix conflicts and then commit the result.',
	] {
		mc_cls := classify_runtime_failure(msg)
		assert mc_cls.class == .merge_conflict, 'expected merge_conflict for: ${msg}'
		assert !mc_cls.retryable
		assert mc_cls.user_action_required
	}

	// verification_failed
	for msg in [
		'post-rebase verification failed (exit 1): FAIL',
		'unit test failed in refinery_queue_test.v',
		'refinery_verification_required: two-stage verification must pass',
	] {
		vf_cls := classify_runtime_failure(msg)
		assert vf_cls.class == .verification_failed, 'expected verification_failed for: ${msg}'
		assert !vf_cls.retryable
		assert vf_cls.user_action_required
	}

	// cancelled
	for msg in [
		'cancelled',
		'idle_timeout',
		'Info: Operation cancelled by user',
	] {
		can_cls := classify_runtime_failure(msg)
		assert can_cls.class == .cancelled, 'expected cancelled for: ${msg}'
		assert !can_cls.retryable
		assert !can_cls.user_action_required
	}

	// fatal fallback and word-boundary safety (14032 is not 403, thereof is not EOF)
	for msg in [
		'',
		'panic: nil pointer dereference at line 14032',
		'malformed state thereof in schema parser',
	] {
		fat_cls := classify_runtime_failure(msg)
		assert fat_cls.class == .fatal, 'expected fatal for: ${msg}'
		assert !fat_cls.retryable
		assert fat_cls.user_action_required
	}
}

fn test_autopilot_turn_status_uses_failure_taxonomy() {
	tmp := os.join_path(os.temp_dir(), 'veasel-failtax-ap-${uuid.new_v4().str()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	mut store := open_store(os.join_path(tmp, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	sess := store.create_session(SessionInput{
		title:     'Autopilot taxonomy'
		directory: tmp
	}) or { panic(err) }

	insert_turn_event := fn (mut st Store, sid string, op_id string, err_msg string) {
		st.mu.lock()
		defer { st.mu.unlock() }
		_ = st.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'session.turn_completed',
			sid,
			json2.encode[EventData](EventData{
				operation_id: op_id
				status:       'failed'
				outcome:      'failed'
				error:        err_msg
			}),
		]) or { panic(err) }
	}

	insert_turn_event(mut store, sess.id, 'op-rate', 'HTTP 429 Too Many Requests')
	assert store.derive_autopilot_run_status_for_session_turn(sess.id, 'op-rate') == 'rate_limited'

	insert_turn_event(mut store, sess.id, 'op-auth', '401 Unauthorized: token expired')
	assert store.derive_autopilot_run_status_for_session_turn(sess.id, 'op-auth') == 'needs_you'

	insert_turn_event(mut store, sess.id, 'op-budget', 'cost ceiling exceeded')
	assert store.derive_autopilot_run_status_for_session_turn(sess.id, 'op-budget') == 'needs_you'

	insert_turn_event(mut store, sess.id, 'op-fatal', 'unexpected internal assertion panic')
	assert store.derive_autopilot_run_status_for_session_turn(sess.id, 'op-fatal') == 'failed'
}
