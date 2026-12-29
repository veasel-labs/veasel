module main

import os

fn test_tray_settings_defaults_and_persistence() {
	tmp := os.join_path(os.temp_dir(), 'veasel-tray-settings-test-${os.getpid()}')
	os.mkdir_all(tmp)!
	defer {
		os.rmdir_all(tmp) or {}
	}
	def := load_tray_settings(tmp)
	assert def.close_to_tray == true

	save_tray_settings(tmp, TraySettings{
		close_to_tray: false
	})!
	reloaded := load_tray_settings(tmp)
	assert reloaded.close_to_tray == false
}

fn test_build_tray_menu_online_with_social_and_attention() {
	snap := TrayLiveSnapshot{
		backend_status:        'ready'
		backend_version:       '0.172.0-next.0'
		sessions_count:        3
		attention_count:       2
		autopilots_enabled:    13
		social_known:          true
		social_paused:         false
		social_scheduled:      4
		social_drafts:         2
		social_pending_review: 1
		close_to_tray:         true
	}
	items := build_tray_menu(snap)
	assert items.len >= 12
	assert items[0].kind == .label
	assert items[0].label == 'Veasel Online (v0.172.0-next.0)'
	assert items[1].kind == .label
	assert items[1].label.contains('Attention: 2 pending')
	assert items[1].label.contains('Sessions: 3')
	assert items[1].label.contains('Autopilots: 13')
	assert items[2].kind == .label
	assert items[2].label == 'Social: Active (1 in review, 4 scheduled, 2 drafts)'

	mut has_pause := false
	mut has_quit := false
	mut has_social_nav := false
	for it in items {
		if it.id == 'social.toggle-pause' {
			has_pause = true
			assert it.label == 'Pause Social Publishing'
		}
		if it.id == 'app.quit' {
			has_quit = true
			assert it.label == 'Quit Veasel'
		}
		if it.id == 'nav:/social' {
			has_social_nav = true
		}
	}
	assert has_pause
	assert has_quit
	assert has_social_nav
}

fn test_build_tray_menu_social_paused_and_close_disabled() {
	snap := TrayLiveSnapshot{
		backend_status: 'ready'
		social_known:   true
		social_paused:  true
		close_to_tray:  false
	}
	items := build_tray_menu(snap)
	mut found_resume := false
	mut found_close_off := false
	for it in items {
		if it.id == 'social.toggle-pause' && it.label == 'Resume Social Publishing' {
			found_resume = true
		}
		if it.id == 'tray.toggle-close-to-tray' && it.label == 'Close to Tray: Disabled' {
			found_close_off = true
		}
	}
	assert found_resume
	assert found_close_off
	assert build_tray_tooltip(snap).contains('Social PAUSED')
}

fn test_build_tray_tooltip_states() {
	assert build_tray_tooltip(TrayLiveSnapshot{
		backend_status: 'starting'
	}) == 'Veasel Desktop - Starting backend...'
	assert build_tray_tooltip(TrayLiveSnapshot{
		backend_status: 'failed'
	}) == 'Veasel Desktop - Backend offline'
	ready_tip := build_tray_tooltip(TrayLiveSnapshot{
		backend_status:  'ready'
		backend_version: '0.172.0'
		sessions_count:  2
		attention_count: 1
	})
	assert ready_tip == 'Veasel Desktop (v0.172.0) - 2 sessions - 1 pending'
}

fn test_tray_api_parsers() {
	assert parse_sessions_count('[{"id":"a"},{"id":"b"}]') == 2
	assert parse_sessions_count('{"sessions":[{"id":"a"}]}') == 1
	assert parse_attention_count('{"items":[{"id":"1"},{"id":"2"}],"ok":true}') == 2
	assert parse_autopilots_enabled('{"autopilots":[{"enabled":true},{"enabled":false},{"enabled":true}]}') == 2
	known, paused := parse_social_status('{"ok":true,"paused":true}')
	assert known && paused
	sched, drafts, rev := parse_social_campaigns_summary('{"campaigns":[{"status":"scheduled"},{"status":"scheduled"},{"status":"exported"},{"status":"pending_review"}]}')
	assert sched == 2
	assert drafts == 1
	assert rev == 1
}
