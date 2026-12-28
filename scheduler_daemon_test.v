module main

import os
import time
import uuid

fn test_scheduler_cron_due_dispatch_and_idempotent_double_tick() {
	root := os.join_path(os.temp_dir(), 'veasel-sched-cron-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	// Creating an App in tests must not auto-start background scheduler threads.
	assert !app.scheduler_running

	enabled_cron, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:   'proj-sched'
		name:         'Every Minute Cron'
		trigger_kind: 'cron'
		cron_expr:    '* * * * *'
		mode:         'create_issue'
		prompt:       'Scan queue health'
		enabled:      true
	}) or { panic(err) }

	disabled_cron, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:   'proj-sched'
		name:         'Disabled Cron'
		trigger_kind: 'cron'
		cron_expr:    '* * * * *'
		mode:         'run_only'
		prompt:       'Should not run'
		enabled:      false
	}) or { panic(err) }

	webhook_ap, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:   'proj-sched'
		name:         'Webhook Only'
		trigger_kind: 'webhook'
		mode:         'run_only'
		prompt:       'Webhook prompt'
		enabled:      true
	}) or { panic(err) }

	multi_trig_cron, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:   'proj-sched'
		name:         'Multi Trigger With Cron'
		trigger_kind: 'manual'
		triggers:     [
			AutopilotTriggerSpec{
				kind:      'cron'
				cron_expr: '* * * * *'
				timezone:  'UTC'
			},
		]
		mode:         'run_only'
		prompt:       'Multi trigger cron task'
		enabled:      true
	}) or { panic(err) }

	// Pick a timestamp >= :20 past a minute boundary so deterministic jitter (0..15s) is due.
	base_minute := i64(1_766_100_000) - (i64(1_766_100_000) % 60)
	tick1_unix := base_minute + 20

	sub := store.subscribe_events(EventFilter{})
	defer { store.unsubscribe_events(sub.id) }

	s1 := scheduler_tick_once(mut app, tick1_unix)
	assert s1.tick_unix == tick1_unix
	assert s1.due_autopilots == 2
	assert s1.reclaimed_tasks == 0

	runs_enabled1 := store.list_autopilot_runs(enabled_cron.id, 10) or { panic(err) }
	assert runs_enabled1.len == 1
	assert runs_enabled1[0].trigger_source == 'cron'
	assert runs_enabled1[0].created_issue_id.starts_with('issue-')

	runs_multi1 := store.list_autopilot_runs(multi_trig_cron.id, 10) or { panic(err) }
	assert runs_multi1.len == 1

	assert (store.list_autopilot_runs(disabled_cron.id, 10) or { panic(err) }).len == 0
	assert (store.list_autopilot_runs(webhook_ap.id, 10) or { panic(err) }).len == 0

	// Idempotent double-tick at exact same unix AND 10s later in same minute window must not duplicate.
	s2 := scheduler_tick_once(mut app, tick1_unix)
	assert s2.due_autopilots == 0
	s3 := scheduler_tick_once(mut app, tick1_unix + 10)
	assert s3.due_autopilots == 0
	assert (store.list_autopilot_runs(enabled_cron.id, 10) or { panic(err) }).len == 1
	assert (store.list_autopilot_runs(multi_trig_cron.id, 10) or { panic(err) }).len == 1

	// Next minute window (+60s) dispatches exactly once more.
	s4 := scheduler_tick_once(mut app, tick1_unix + 60)
	assert s4.due_autopilots == 2
	assert (store.list_autopilot_runs(enabled_cron.id, 10) or { panic(err) }).len == 2
	assert (store.list_autopilot_runs(multi_trig_cron.id, 10) or { panic(err) }).len == 2
}

fn test_scheduler_reclaims_expired_work_task_leases() {
	root := os.join_path(os.temp_dir(), 'veasel-sched-lease-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	t0 := time.unix(1_766_100_000)
	_ = store.create_work_task(WorkTaskCreateInput{
		id:      'task-expired-1'
		goal_id: 'goal-1'
		team_id: 'team-24'
		title:   'Stalled dead worker task'
	}) or { panic(err) }
	_ = store.create_work_task(WorkTaskCreateInput{
		id:      'task-active-1'
		goal_id: 'goal-1'
		team_id: 'team-24'
		title:   'Active healthy worker task'
	}) or { panic(err) }

	// Claim task-expired-1 for 30s and task-active-1 for 300s at t0.
	_ = store.claim_work_task_at('task-expired-1', 'sess-dead', 'worker-dead', 30, t0) or {
		panic(err)
	}
	_ = store.claim_work_task_at('task-active-1', 'sess-alive', 'worker-alive', 300, t0) or {
		panic(err)
	}

	// At t0 + 10s, neither lease is expired.
	early := scheduler_tick_once(mut app, t0.unix() + 10)
	assert early.reclaimed_tasks == 0

	// At t0 + 30s (exact expiry: lease_expires_at <= now_unix), task-expired-1 is reclaimed!
	reclaimed_summary := scheduler_tick_once(mut app, t0.unix() + 30)
	assert reclaimed_summary.reclaimed_tasks == 1
	assert reclaimed_summary.tick_unix == t0.unix() + 30

	reclaimed_task := store.get_work_task('task-expired-1') or { panic(err) }
	assert reclaimed_task.status == 'open'
	assert reclaimed_task.owner_worker_id == ''
	assert reclaimed_task.owner_session_id == ''
	assert reclaimed_task.lease_expires_at == ''

	active_task := store.get_work_task('task-active-1') or { panic(err) }
	assert active_task.status == 'claimed'
	assert active_task.owner_worker_id == 'worker-alive'

	// Reclaimed task is immediately ready for another worker to claim.
	ready := store.list_ready_work_tasks_at('goal-1', 'team-24', t0.add(30 * time.second)) or {
		panic(err)
	}
	assert ready.map(it.id) == ['task-expired-1']
	reclaimed_claim := store.claim_work_task_at('task-expired-1', 'sess-new', 'worker-2', 60,
		t0.add(31 * time.second)) or { panic(err) }
	assert reclaimed_claim.owner_worker_id == 'worker-2'

	// Second tick at t0 + 31s does not double-reclaim.
	second := scheduler_tick_once(mut app, t0.unix() + 31)
	assert second.reclaimed_tasks == 0
}

fn test_background_scheduler_start_and_clean_stop() {
	root := os.join_path(os.temp_dir(), 'veasel-sched-bg-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	stop_ch := chan bool{cap: 1}
	start_background_scheduler(mut app, stop_ch)
	mut mu := app.scheduler_mu
	mu.lock()
	running_after_start := app.scheduler_running
	mu.unlock()
	assert running_after_start

	// Calling start again while running is a safe no-op.
	start_background_scheduler(mut app, stop_ch)

	stop_background_scheduler(mut app)
	mu.lock()
	running_after_stop := app.scheduler_running
	mu.unlock()
	assert !running_after_stop
}

fn test_scheduler_dispatches_due_social_campaigns_and_guards_missed_windows() {
	root := os.join_path(os.temp_dir(), 'veasel-sched-social-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	_ = store.upsert_universal_project(UniversalProject{
		id:                'veasel-oss'
		name:              'Veasel'
		kind:              'engineering'
		workspace:         root
		public_visibility: 'public'
		social_enabled:    true
		repositories:      [
			ProjectRepositorySpec{
				owner: 'veasel-labs'
				name:  'veasel'
			},
		]
	}) or { panic(err) }

	t_now := i64(1_766_200_000)
	due_ts := time.unix(t_now - 60).format_rfc3339()
	stale_ts := time.unix(t_now - 7200).format_rfc3339()

	c_due := store.create_social_campaign(root, 'linkedin', '', 'default', '', '', 'Due Post',
		'Shipping autonomous social scheduler in https://github.com/veasel-labs/veasel', []string{},
		'veasel-labs/veasel', 'sched-due-1') or { panic(err) }
	_ = store.approve_social_campaign_with_revision(root, c_due.id, '') or { panic(err) }
	_ = store.schedule_social_campaign(c_due.id, due_ts) or { panic(err) }

	c_stale := store.create_social_campaign(root, 'linkedin', '', 'default', '', '', 'Stale Post',
		'Older release note for https://github.com/veasel-labs/veasel', []string{},
		'veasel-labs/veasel', 'sched-stale-1') or { panic(err) }
	_ = store.approve_social_campaign_with_revision(root, c_stale.id, '') or { panic(err) }
	_ = store.schedule_social_campaign(c_stale.id, stale_ts) or { panic(err) }

	summary := scheduler_tick_once(mut app, t_now)
	assert summary.dispatched_campaigns == 1
	assert summary.missed_campaigns == 1

	due_after := store.get_social_campaign(c_due.id) or { panic(err) }
	assert due_after.status == 'exported'
	assert due_after.external_post_id == ''

	stale_after := store.get_social_campaign(c_stale.id) or { panic(err) }
	assert stale_after.status == 'missed_window'
}
