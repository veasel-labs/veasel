module main

import net.http
import os
import sync
import time
import vulpi.webview
import json2

const embedded_tray_icon_png = $embed_file('../build/icon.png').to_bytes()
const tray_poll_interval_ms = 10_000
const tray_http_timeout = 2 * time.second

pub struct TraySettings {
pub mut:
	close_to_tray bool = true
}

pub struct TrayLiveSnapshot {
pub mut:
	backend_status        string = 'starting'
	backend_version       string
	sessions_count        int
	attention_count       int
	autopilots_enabled    int
	social_known          bool
	social_paused         bool
	social_scheduled      int
	social_drafts         int
	social_pending_review int
	close_to_tray         bool = true
	hub_name              string
	is_remote             bool
}

pub fn tray_settings_path(user_data_dir string) string {
	return os.join_path(user_data_dir, 'tray-settings.json')
}

pub fn load_tray_settings(user_data_dir string) TraySettings {
	path := tray_settings_path(user_data_dir)
	raw := os.read_file(path) or { return TraySettings{} }
	root := json2.decode[json2.Any](raw) or { return TraySettings{} }
	m := root.as_map()
	if val := m['closeToTray'] {
		if val is bool {
			return TraySettings{
				close_to_tray: val
			}
		}
	}
	return TraySettings{}
}

pub fn save_tray_settings(user_data_dir string, settings TraySettings) ! {
	path := tray_settings_path(user_data_dir)
	payload := '{"closeToTray":${settings.close_to_tray}}\n'
	write_file_atomic(path, payload)!
}

pub fn build_tray_tooltip(snap TrayLiveSnapshot) string {
	app_label := if snap.is_remote && snap.hub_name != '' {
		'Veasel Desktop (${snap.hub_name})'
	} else {
		'Veasel Desktop'
	}
	match snap.backend_status {
		'ready' {
			ver := if !snap.is_remote && snap.backend_version != '' {
				' (v${snap.backend_version})'
			} else {
				''
			}
			mut parts := ['${app_label}${ver}']
			sess_word := if snap.sessions_count == 1 { 'session' } else { 'sessions' }
			parts << '${snap.sessions_count} ${sess_word}'
			if snap.attention_count > 0 {
				parts << '${snap.attention_count} pending'
			}
			if snap.social_known && snap.social_paused {
				parts << 'Social PAUSED'
			}
			return parts.join(' - ')
		}
		'starting' {
			return if snap.is_remote {
				'${app_label} - Connecting...'
			} else {
				'${app_label} - Starting backend...'
			}
		}
		else {
			return '${app_label} - Backend offline'
		}
	}
}

pub fn build_tray_menu(snap TrayLiveSnapshot) []webview.TrayMenuItem {
	mut items := []webview.TrayMenuItem{cap: 18}

	// Read-only live status header
	hub_suffix := if snap.is_remote && snap.hub_name != '' { ' - ${snap.hub_name}' } else { '' }
	status_line := match snap.backend_status {
		'ready' {
			if snap.backend_version != '' {
				'Veasel Online${hub_suffix} (v${snap.backend_version})'
			} else {
				'Veasel Online${hub_suffix}'
			}
		}
		'starting' {
			if snap.is_remote {
				'Veasel Connecting${hub_suffix}...'
			} else {
				'Veasel Starting backend...'
			}
		}
		else {
			'Veasel Backend offline${hub_suffix}'
		}
	}
	items << webview.TrayMenuItem{
		kind:  .label
		label: status_line
	}

	if snap.backend_status == 'ready' {
		activity_line := if snap.attention_count > 0 {
			'Attention: ${snap.attention_count} pending | Sessions: ${snap.sessions_count} | Autopilots: ${snap.autopilots_enabled}'
		} else {
			'Sessions: ${snap.sessions_count} | Attention: 0 | Autopilots: ${snap.autopilots_enabled}'
		}
		items << webview.TrayMenuItem{
			kind:  .label
			label: activity_line
		}

		if snap.social_known {
			social_state := if snap.social_paused { 'PAUSED' } else { 'Active' }
			mut social_detail := []string{}
			if snap.social_pending_review > 0 {
				social_detail << '${snap.social_pending_review} in review'
			}
			social_detail << '${snap.social_scheduled} scheduled'
			if snap.social_drafts > 0 {
				social_detail << '${snap.social_drafts} drafts'
			}
			items << webview.TrayMenuItem{
				kind:  .label
				label: 'Social: ${social_state} (${social_detail.join(', ')})'
			}
		}
	}

	items << webview.TrayMenuItem{
		kind: .separator
	}
	items << webview.TrayMenuItem{
		id:    'tray.show'
		label: 'Show Veasel'
	}
	items << webview.TrayMenuItem{
		id:    'tray.hide'
		label: 'Hide to Tray'
	}
	items << webview.TrayMenuItem{
		kind: .separator
	}
	items << webview.TrayMenuItem{
		id:    'nav:/focus'
		label: 'Open Focus'
	}
	items << webview.TrayMenuItem{
		id:    'nav:/projects'
		label: 'Open Projects'
	}
	items << webview.TrayMenuItem{
		id:    'nav:/people'
		label: 'Open People'
	}
	items << webview.TrayMenuItem{
		id:    'nav:/world'
		label: 'Open World'
	}
	items << webview.TrayMenuItem{
		id:    'nav:/mission-control'
		label: 'Open Mission Control'
	}
	items << webview.TrayMenuItem{
		id:    'nav:/social'
		label: 'Open Social Studio'
	}
	items << webview.TrayMenuItem{
		id:    'nav:/terminal'
		label: 'Open Terminal'
	}
	items << webview.TrayMenuItem{
		kind: .separator
	}

	if snap.backend_status == 'ready' && snap.social_known {
		items << webview.TrayMenuItem{
			id:    'social.toggle-pause'
			label: if snap.social_paused {
				'Resume Social Publishing'
			} else {
				'Pause Social Publishing'
			}
		}
	}
	items << webview.TrayMenuItem{
		id:    'tray.toggle-close-to-tray'
		label: if snap.close_to_tray {
			'Close to Tray: Enabled'
		} else {
			'Close to Tray: Disabled'
		}
	}
	items << webview.TrayMenuItem{
		id:    'tray.refresh'
		label: 'Refresh Status'
	}
	items << webview.TrayMenuItem{
		id:    'app.restart-backend'
		label: 'Restart Backend'
	}
	items << webview.TrayMenuItem{
		kind: .separator
	}
	items << webview.TrayMenuItem{
		id:    'app.quit'
		label: 'Quit Veasel'
	}
	return items
}

pub fn parse_sessions_count(raw string) int {
	root := json2.decode[json2.Any](raw) or { return 0 }
	if root is []json2.Any {
		return root.len
	}
	m := root.as_map()
	if sessions := m['sessions'] {
		if sessions is []json2.Any {
			return sessions.len
		}
	}
	return 0
}

pub fn parse_attention_count(raw string) int {
	root := json2.decode[json2.Any](raw) or { return 0 }
	m := root.as_map()
	if items := m['items'] {
		if items is []json2.Any {
			return items.len
		}
	}
	return 0
}

pub fn parse_autopilots_enabled(raw string) int {
	root := json2.decode[json2.Any](raw) or { return 0 }
	m := root.as_map()
	aps := m['autopilots'] or { return 0 }
	if aps !is []json2.Any {
		return 0
	}
	mut count := 0
	for item in aps.as_array() {
		im := item.as_map()
		enabled_val := im['enabled'] or { continue }
		if enabled_val is bool && enabled_val {
			count++
		}
	}
	return count
}

pub fn parse_social_status(raw string) (bool, bool) {
	root := json2.decode[json2.Any](raw) or { return false, false }
	m := root.as_map()
	paused_val := m['paused'] or { return false, false }
	if paused_val is bool {
		return true, paused_val
	}
	return false, false
}

pub fn parse_social_campaigns_summary(raw string) (int, int, int) {
	root := json2.decode[json2.Any](raw) or { return 0, 0, 0 }
	m := root.as_map()
	cs := m['campaigns'] or { return 0, 0, 0 }
	if cs !is []json2.Any {
		return 0, 0, 0
	}
	mut scheduled := 0
	mut drafts := 0
	mut pending_review := 0
	for item in cs.as_array() {
		im := item.as_map()
		st_val := im['status'] or { continue }
		if st_val is string {
			match st_val {
				'scheduled' { scheduled++ }
				'exported', 'draft' { drafts++ }
				'pending_review', 'needs_review' { pending_review++ }
				else {}
			}
		}
	}
	return scheduled, drafts, pending_review
}

fn tray_menu_signature(items []webview.TrayMenuItem) string {
	mut parts := []string{cap: items.len}
	for it in items {
		parts << '${int(it.kind)}:${it.id}:${it.label}:${it.enabled}'
	}
	return parts.join('|')
}

@[heap]
pub struct TrayController {
pub mut:
	supervisor     &BackendSupervisor = unsafe { nil }
	user_data_dir  string
	tray_enabled   bool              = true
	on_navigate    fn (route string) = unsafe { nil }
	on_before_quit fn ()             = unsafe { nil }
mut:
	mu           sync.Mutex
	snap         TrayLiveSnapshot
	last_sig     string
	last_tooltip string
	stopped      bool
	refresh_ch   chan bool
}

pub fn new_tray_controller(supervisor &BackendSupervisor, user_data_dir string, tray_enabled bool) &TrayController {
	settings := load_tray_settings(user_data_dir)
	mut ctrl := &TrayController{
		supervisor:    supervisor
		user_data_dir: user_data_dir
		tray_enabled:  tray_enabled
		snap:          TrayLiveSnapshot{
			backend_status: 'starting'
			close_to_tray:  settings.close_to_tray
		}
		refresh_ch:    chan bool{cap: 4}
	}
	return ctrl
}

pub fn (mut c TrayController) tray_config() webview.TrayConfig {
	c.mu.lock()
	snap := c.snap
	c.mu.unlock()
	menu := build_tray_menu(snap)
	tip := build_tray_tooltip(snap)
	c.mu.lock()
	c.last_sig = tray_menu_signature(menu)
	c.last_tooltip = tip
	c.mu.unlock()
	return webview.TrayConfig{
		id:            'veasel-desktop'
		icon_name:     'veasel-desktop'
		icon_png:      embedded_tray_icon_png
		tooltip:       tip
		menu:          menu
		close_to_tray: snap.close_to_tray
		on_action:     fn [mut c] (id string) {
			c.handle_action(id)
		}
	}
}

pub fn (mut c TrayController) status_json() string {
	c.mu.lock()
	close_to_tray := c.snap.close_to_tray
	enabled := c.tray_enabled
	c.mu.unlock()
	active := webview.tray_is_active()
	return '{"enabled":${enabled},"active":${active},"closeToTray":${close_to_tray}}'
}

pub fn (mut c TrayController) set_close_to_tray(enabled bool) bool {
	c.mu.lock()
	c.snap.close_to_tray = enabled
	c.mu.unlock()
	save_tray_settings(c.user_data_dir, TraySettings{
		close_to_tray: enabled
	}) or {}
	webview.tray_set_close_to_tray(enabled)
	c.push_native_updates()
	return true
}

pub fn (mut c TrayController) on_backend_state(state_json string) {
	root := json2.decode[json2.Any](state_json) or { return }
	m := root.as_map()
	status, _ := json_str_field(m, 'status')
	version, has_ver := json_str_field(m, 'version')
	hub_name, has_hub := json_str_field(m, 'hubName')
	is_remote, has_remote := json_bool_field(m, 'isRemote')
	c.mu.lock()
	if status != '' {
		c.snap.backend_status = status
	}
	if has_ver {
		c.snap.backend_version = version
	}
	if has_hub {
		c.snap.hub_name = hub_name
	}
	if has_remote {
		c.snap.is_remote = is_remote
	}
	c.mu.unlock()
	c.push_native_updates()
	c.trigger_refresh()
}

pub fn (mut c TrayController) trigger_refresh() {
	select {
		c.refresh_ch <- true {
		}
		else {
		}
	}
}

pub fn (mut c TrayController) stop() {
	c.mu.lock()
	c.stopped = true
	c.mu.unlock()
	c.trigger_refresh()
}

fn (c &TrayController) is_stopped() bool {
	c.mu.lock()
	s := c.stopped
	c.mu.unlock()
	return s
}

fn (mut c TrayController) push_native_updates() {
	if !webview.tray_is_active() {
		return
	}
	c.mu.lock()
	snap := c.snap
	prev_sig := c.last_sig
	prev_tip := c.last_tooltip
	c.mu.unlock()

	menu := build_tray_menu(snap)
	sig := tray_menu_signature(menu)
	tip := build_tray_tooltip(snap)

	if sig != prev_sig {
		webview.tray_set_menu(menu) or {}
		c.mu.lock()
		c.last_sig = sig
		c.mu.unlock()
	}
	if tip != prev_tip {
		webview.tray_set_tooltip(tip) or {}
		c.mu.lock()
		c.last_tooltip = tip
		c.mu.unlock()
	}
}

fn tray_http_get(base_url string, path string, token string) !string {
	mut req := http.new_request(.get, '${base_url}${path}', '')
	req.read_timeout = tray_http_timeout
	req.write_timeout = tray_http_timeout
	if token != '' {
		req.add_header(.authorization, 'Bearer ${token}')
	}
	resp := req.do()!
	if resp.status_code < 200 || resp.status_code >= 300 {
		return error('HTTP ${resp.status_code}')
	}
	return resp.body
}

fn tray_http_post_json(base_url string, path string, token string, body string) !string {
	mut req := http.new_request(.post, '${base_url}${path}', body)
	req.read_timeout = tray_http_timeout
	req.write_timeout = tray_http_timeout
	req.add_header(.content_type, 'application/json')
	if token != '' {
		req.add_header(.authorization, 'Bearer ${token}')
	}
	resp := req.do()!
	if resp.status_code < 200 || resp.status_code >= 300 {
		return error('HTTP ${resp.status_code}')
	}
	return resp.body
}

pub fn (mut c TrayController) poll_once() {
	if c.supervisor == unsafe { nil } {
		return
	}
	st := c.supervisor.snapshot()
	base_url := c.supervisor.direct_url()
	token := c.supervisor.api_token()

	c.mu.lock()
	mut next := c.snap
	c.mu.unlock()

	next.backend_status = st.status
	if st.version != '' {
		next.backend_version = st.version
	}

	if st.status == 'ready' && base_url != '' {
		if health_raw := tray_http_get(base_url, '/v1/health', token) {
			if root := json2.decode[json2.Any](health_raw) {
				hm := root.as_map()
				ver, ok := json_str_field(hm, 'version')
				if ok && ver != '' {
					next.backend_version = ver
				}
			}
		}
		if sessions_raw := tray_http_get(base_url, '/v1/sessions', token) {
			next.sessions_count = parse_sessions_count(sessions_raw)
		}
		if att_raw := tray_http_get(base_url, '/v1/attention', token) {
			next.attention_count = parse_attention_count(att_raw)
		}
		if ap_raw := tray_http_get(base_url, '/v1/autopilots', token) {
			next.autopilots_enabled = parse_autopilots_enabled(ap_raw)
		}
		if social_raw := tray_http_get(base_url, '/v1/social/status', token) {
			known, paused := parse_social_status(social_raw)
			if known {
				next.social_known = true
				next.social_paused = paused
			}
		}
		if camp_raw := tray_http_get(base_url, '/v1/social/campaigns', token) {
			sched, drafts, review := parse_social_campaigns_summary(camp_raw)
			next.social_scheduled = sched
			next.social_drafts = drafts
			next.social_pending_review = review
		}
	}

	c.mu.lock()
	next.close_to_tray = c.snap.close_to_tray
	c.snap = next
	c.mu.unlock()
	c.push_native_updates()
}

pub fn (mut c TrayController) start_polling() {
	spawn fn [mut c] () {
		// Short initial delay so backend startup settles before first poll.
		time.sleep(1500 * time.millisecond)
		for !c.is_stopped() {
			c.poll_once()
			select {
				_ := <-c.refresh_ch {
					if c.is_stopped() {
						break
					}
				}
				tray_poll_interval_ms * time.millisecond {
				}
			}
		}
	}()
}

fn (mut c TrayController) toggle_social_pause_async() {
	c.mu.lock()
	currently_paused := c.snap.social_paused
	c.mu.unlock()
	next_paused := !currently_paused
	spawn fn [mut c, next_paused] () {
		if c.supervisor == unsafe { nil } {
			return
		}
		base_url := c.supervisor.direct_url()
		token := c.supervisor.api_token()
		if base_url == '' {
			return
		}
		body := '{"paused":${next_paused},"reason":"toggled from Veasel Desktop system tray"}'
		tray_http_post_json(base_url, '/v1/social/pause', token, body) or { return }
		c.poll_once()
	}()
}

pub fn (mut c TrayController) handle_action(id string) {
	match id {
		'tray.show', 'show' {
			webview.tray_show_window()
		}
		'tray.hide' {
			webview.tray_hide_window()
		}
		'tray.refresh' {
			c.trigger_refresh()
		}
		'tray.toggle-close-to-tray' {
			c.mu.lock()
			next := !c.snap.close_to_tray
			c.mu.unlock()
			c.set_close_to_tray(next)
		}
		'social.toggle-pause' {
			c.toggle_social_pause_async()
		}
		'app.restart-backend' {
			if c.supervisor != unsafe { nil } {
				spawn fn [mut c] () {
					c.supervisor.restart()
					c.trigger_refresh()
				}()
			}
		}
		'app.quit', 'quit' {
			if c.on_before_quit != unsafe { nil } {
				c.on_before_quit()
			}
			webview.tray_quit()
		}
		else {
			if id.starts_with('nav:') {
				route := id[4..]
				webview.tray_show_window()
				if c.on_navigate != unsafe { nil } {
					c.on_navigate(route)
				}
			}
		}
	}
}
