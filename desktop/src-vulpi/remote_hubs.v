module main

import net.urllib
import os
import sync
import time
import json2

pub const local_hub_id = 'local'
pub const desktop_hubs_file = 'desktop-hubs.json'
pub const max_hub_url_length = 2048
pub const max_hub_name_length = 80
pub const max_hub_id_length = 64

pub struct HubProfile {
pub:
	id         string
	name       string
	url        string
	token      string
	created_at string
}

pub struct DesktopHubsConfig {
pub mut:
	active_hub_id string = local_hub_id
	hubs          []HubProfile
}

pub struct ActiveHubTarget {
pub:
	id           string = local_hub_id
	name         string = 'Local'
	url          string
	token        string
	token_source string = 'local' // 'local' | 'saved' | 'cli' | 'flag' | 'none'
	is_remote    bool
}

pub struct LaunchRemoteOptions {
pub:
	remote_url   string
	remote_token string
	hub_ref      string
}

pub struct HubUpsertResult {
pub:
	ok      bool
	error   string
	hub     HubProfile
	updated bool
}

pub struct HubRemoveResult {
pub:
	ok            bool
	error         string
	active_hub_id string
}

pub struct HubSelectResult {
pub:
	ok            bool
	error         string
	active_hub_id string
	target        ActiveHubTarget
}

pub fn desktop_hubs_path(data_dir string) string {
	return os.join_path(data_dir, desktop_hubs_file)
}

pub fn is_loopback_hostname(raw_host string) bool {
	mut h := raw_host.trim_space().to_lower()
	if h.starts_with('[') && h.ends_with(']') && h.len >= 2 {
		h = h[1..h.len - 1]
	}
	return h == '127.0.0.1' || h == 'localhost' || h == '::1'
}

pub fn validate_remote_hub_url(raw string) !string {
	trimmed := raw.trim_space().trim_right('/')
	if trimmed.len == 0 {
		return error('Remote hub URL cannot be empty.')
	}
	if trimmed.len > max_hub_url_length {
		return error('Remote hub URL exceeds ${max_hub_url_length} characters.')
	}
	for ch in trimmed {
		if ch <= 0x20 || ch == 0x7f {
			return error('Remote hub URL must not contain whitespace or control characters.')
		}
	}
	if trimmed.contains('?') || trimmed.contains('#') {
		return error('Remote hub URL must not include query parameters or fragments.')
	}
	parsed := urllib.parse(trimmed) or { return error('Invalid remote hub URL.') }
	scheme := parsed.scheme.to_lower()
	if scheme != 'https' && scheme != 'http' {
		return error('Remote hub URL must use https:// (or loopback http://127.0.0.1 / http://localhost).')
	}
	if u := parsed.user {
		if u.username != '' || u.password != '' || u.password_set {
			return error('Remote hub URL must not embed credentials.')
		}
	}
	raw_host := parsed.host
	if raw_host == '' || raw_host.contains('@') {
		return error('Remote hub URL must include a valid hostname.')
	}
	hostname := parsed.hostname().to_lower()
	if hostname == '' {
		return error('Remote hub URL must include a valid hostname.')
	}
	if scheme == 'http' && !is_loopback_hostname(hostname) {
		return error('Plain http:// is only allowed for loopback hosts (127.0.0.1, localhost, ::1). Use https:// for remote hubs.')
	}
	port_str := parsed.port()
	if port_str != '' {
		if !port_str.bytes().all(it >= `0` && it <= `9`) {
			return error('Remote hub URL has an invalid port.')
		}
		port_num := port_str.int()
		if port_num <= 0 || port_num > 65535 {
			return error('Remote hub URL port must be between 1 and 65535.')
		}
	}
	default_port := if scheme == 'https' { '443' } else { '80' }
	host_part := if hostname.contains(':') && !hostname.starts_with('[') {
		'[${hostname}]'
	} else {
		hostname
	}
	authority := if port_str != '' && port_str != default_port {
		'${host_part}:${port_str}'
	} else {
		host_part
	}
	path_clean := parsed.path.trim_right('/')
	return if path_clean != '' && path_clean != '/' {
		'${scheme}://${authority}${path_clean}'
	} else {
		'${scheme}://${authority}'
	}
}

pub fn validate_hub_name(raw string) !string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return error('Hub name is required.')
	}
	if trimmed.len > max_hub_name_length {
		return error('Hub name must be ${max_hub_name_length} characters or fewer.')
	}
	for ch in trimmed {
		if ch < 0x20 || ch == 0x7f {
			return error('Hub name must not contain control characters.')
		}
	}
	return trimmed
}

pub fn is_valid_hub_id(id string) bool {
	if id.len == 0 || id.len > max_hub_id_length {
		return false
	}
	c0 := id[0]
	if !((c0 >= `a` && c0 <= `z`) || (c0 >= `0` && c0 <= `9`)) {
		return false
	}
	for i in 1 .. id.len {
		ch := id[i]
		if !((ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `-` || ch == `_`) {
			return false
		}
	}
	return true
}

pub fn slugify_hub_id(name string) string {
	mut out := []u8{}
	mut last_dash := false
	for ch in name.to_lower() {
		if (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) {
			out << ch
			last_dash = false
		} else if out.len > 0 && !last_dash {
			out << `-`
			last_dash = true
		}
		if out.len >= max_hub_id_length {
			break
		}
	}
	mut slug := out.bytestr().trim_right('-')
	if slug == '' {
		slug = 'hub'
	}
	if slug == local_hub_id {
		slug = 'hub-remote'
	}
	return slug
}

pub fn parse_remote_launch_options(args []string, env map[string]string) !LaunchRemoteOptions {
	mut remote_url := (env['VEASEL_REMOTE_URL'] or { '' }).trim_space()
	mut remote_token := (env['VEASEL_REMOTE_TOKEN'] or { '' }).trim_space()
	mut hub_ref := ''
	mut i := 0
	for i < args.len {
		arg := args[i]
		if arg == '--remote' {
			if i + 1 >= args.len || args[i + 1].trim_space() == '' {
				return error('--remote requires a URL argument')
			}
			remote_url = args[i + 1].trim_space()
			i += 2
			continue
		}
		if arg.starts_with('--remote=') {
			val := arg['--remote='.len..].trim_space()
			if val == '' {
				return error('--remote requires a non-empty URL argument')
			}
			remote_url = val
			i++
			continue
		}
		if arg == '--remote-token' {
			if i + 1 >= args.len || args[i + 1].trim_space() == '' {
				return error('--remote-token requires a token argument')
			}
			remote_token = args[i + 1].trim_space()
			i += 2
			continue
		}
		if arg.starts_with('--remote-token=') {
			val := arg['--remote-token='.len..].trim_space()
			if val == '' {
				return error('--remote-token requires a non-empty token argument')
			}
			remote_token = val
			i++
			continue
		}
		if arg == '--hub' {
			if i + 1 >= args.len || args[i + 1].trim_space() == '' {
				return error('--hub requires a hub id or name argument')
			}
			hub_ref = args[i + 1].trim_space()
			i += 2
			continue
		}
		if arg.starts_with('--hub=') {
			val := arg['--hub='.len..].trim_space()
			if val == '' {
				return error('--hub requires a non-empty hub id or name argument')
			}
			hub_ref = val
			i++
			continue
		}
		i++
	}
	if remote_url != '' {
		remote_url = validate_remote_hub_url(remote_url)!
	}
	return LaunchRemoteOptions{
		remote_url:   remote_url
		remote_token: remote_token
		hub_ref:      hub_ref
	}
}

pub fn cli_credentials_path_for(env map[string]string, home_dir string) string {
	xdg := (env['XDG_CONFIG_HOME'] or { '' }).trim_space()
	base := if xdg != '' { xdg } else { os.join_path(home_dir, '.config') }
	return os.join_path(base, 'veasel', 'credentials.json')
}

fn check_private_regular_file(path string) bool {
	$if !windows {
		st := os.lstat(path) or { return false }
		if st.get_filetype() != .regular {
			return false
		}
		if (st.get_mode().bitmask() & 0o077) != 0 {
			return false
		}
		if st.uid != u32(os.getuid()) {
			return false
		}
		return true
	} $else {
		return os.is_file(path)
	}
}

pub fn load_cli_saved_token_for_url(server_url string, env map[string]string, home_dir string) string {
	norm_target := validate_remote_hub_url(server_url) or { return '' }
	cred_path := cli_credentials_path_for(env, home_dir)
	if !check_private_regular_file(cred_path) {
		return ''
	}
	raw := os.read_file(cred_path) or { return '' }
	root := json2.decode[json2.Any](raw) or { return '' }
	m := root.as_map()
	srv_str, has_srv := json_str_field(m, 'server')
	tok_str, has_tok := json_str_field(m, 'token')
	if !has_srv || !has_tok {
		return ''
	}
	norm_saved := validate_remote_hub_url(srv_str) or { return '' }
	if norm_saved != norm_target {
		return ''
	}
	return tok_str.trim_space()
}

pub fn load_desktop_hubs(path string) DesktopHubsConfig {
	if !check_private_regular_file(path) {
		return DesktopHubsConfig{}
	}
	raw := os.read_file(path) or { return DesktopHubsConfig{} }
	return parse_desktop_hubs_json(raw)
}

pub fn parse_desktop_hubs_json(raw string) DesktopHubsConfig {
	if raw.trim_space() == '' {
		return DesktopHubsConfig{}
	}
	root := json2.decode[json2.Any](raw) or { return DesktopHubsConfig{} }
	m := root.as_map()
	mut active_id := local_hub_id
	raw_active, has_active := json_str_field(m, 'active_hub_id')
	if has_active && (raw_active == local_hub_id || is_valid_hub_id(raw_active)) {
		active_id = raw_active
	}
	mut hubs := []HubProfile{}
	mut seen_ids := map[string]bool{}
	if hubs_any := m['hubs'] {
		if hubs_any is []json2.Any {
			for item in hubs_any.as_array() {
				hm := item.as_map()
				id_raw, has_id := json_str_field(hm, 'id')
				name_raw, has_name := json_str_field(hm, 'name')
				url_raw, has_url := json_str_field(hm, 'url')
				if !has_id || !has_name || !has_url {
					continue
				}
				if id_raw == local_hub_id || !is_valid_hub_id(id_raw) || id_raw in seen_ids {
					continue
				}
				norm_url := validate_remote_hub_url(url_raw) or { continue }
				clean_name := validate_hub_name(name_raw) or { continue }
				token_raw, _ := json_str_field(hm, 'token')
				created_raw, _ := json_str_field(hm, 'created_at')
				seen_ids[id_raw] = true
				hubs << HubProfile{
					id:         id_raw
					name:       clean_name
					url:        norm_url
					token:      token_raw.trim_space()
					created_at: created_raw
				}
			}
		}
	}
	if active_id != local_hub_id && active_id !in seen_ids {
		active_id = local_hub_id
	}
	return DesktopHubsConfig{
		active_hub_id: active_id
		hubs:          hubs
	}
}

pub fn encode_desktop_hubs_json(cfg DesktopHubsConfig) string {
	mut parts := []string{cap: cfg.hubs.len}
	for h in cfg.hubs {
		parts << '{"id":${json2.encode(h.id)},"name":${json2.encode(h.name)},"url":${json2.encode(h.url)},"token":${json2.encode(h.token)},"created_at":${json2.encode(h.created_at)}}'
	}
	return '{"active_hub_id":${json2.encode(cfg.active_hub_id)},"hubs":[${parts.join(',')}]}\n'
}

pub fn save_desktop_hubs(path string, cfg DesktopHubsConfig) ! {
	write_file_atomic(path, encode_desktop_hubs_json(cfg))!
}

fn hub_display_name_from_url(norm_url string) string {
	parsed := urllib.parse(norm_url) or { return 'Remote Hub' }
	host := parsed.hostname()
	if host == '' {
		return 'Remote Hub'
	}
	return host
}

fn redacted_local_hub_json() string {
	return '{"id":"local","name":"Local","url":"","isRemote":false,"hasToken":false,"hasSavedToken":false,"hasCliAuthToken":false,"tokenSource":"local","createdAt":""}'
}

pub fn redacted_hub_profile_json(p HubProfile, has_cli_token bool) string {
	has_saved := p.token.trim_space() != ''
	has_any := has_saved || has_cli_token
	src := if has_saved {
		'saved'
	} else if has_cli_token {
		'cli'
	} else {
		'none'
	}
	return '{"id":${json2.encode(p.id)},"name":${json2.encode(p.name)},"url":${json2.encode(p.url)},"isRemote":true,"hasToken":${has_any},"hasSavedToken":${has_saved},"hasCliAuthToken":${has_cli_token},"tokenSource":${json2.encode(src)},"createdAt":${json2.encode(p.created_at)}}'
}

fn redacted_active_target_json(t ActiveHubTarget) string {
	if !t.is_remote {
		return redacted_local_hub_json()
	}
	has_any := t.token.trim_space() != ''
	has_saved := t.token_source == 'saved'
	has_cli := t.token_source == 'cli'
	return '{"id":${json2.encode(t.id)},"name":${json2.encode(t.name)},"url":${json2.encode(t.url)},"isRemote":true,"hasToken":${has_any},"hasSavedToken":${has_saved},"hasCliAuthToken":${has_cli},"tokenSource":${json2.encode(t.token_source)},"createdAt":""}'
}

@[heap]
pub struct HubManager {
pub:
	file_path string
	home_dir  string
mut:
	mu               &sync.Mutex = sync.new_mutex()
	cfg              DesktopHubsConfig
	has_env_override bool
	env_override     map[string]string
	has_cli_override bool
	cli_override     ActiveHubTarget
}

pub fn new_hub_manager(file_path string, home_dir string) &HubManager {
	return &HubManager{
		file_path: file_path
		home_dir:  home_dir
		cfg:       load_desktop_hubs(file_path)
	}
}

pub fn new_hub_manager_with_env(file_path string, home_dir string, env map[string]string) &HubManager {
	return &HubManager{
		file_path:        file_path
		home_dir:         home_dir
		cfg:              load_desktop_hubs(file_path)
		has_env_override: true
		env_override:     env.clone()
	}
}

fn (m &HubManager) current_env() map[string]string {
	if m.has_env_override {
		return m.env_override
	}
	return os.environ()
}

pub fn (mut m HubManager) apply_launch_options(opts LaunchRemoteOptions) ! {
	m.mu.lock()
	defer { m.mu.unlock() }
	if opts.remote_url != '' {
		norm_url := validate_remote_hub_url(opts.remote_url)!
		mut matched_id := ''
		mut matched_name := ''
		mut matched_token := ''
		for h in m.cfg.hubs {
			if h.url == norm_url {
				matched_id = h.id
				matched_name = h.name
				matched_token = h.token
				break
			}
		}
		mut token := opts.remote_token.trim_space()
		mut token_source := 'flag'
		if token == '' && matched_token != '' {
			token = matched_token
			token_source = 'saved'
		}
		if token == '' {
			cli_tok := load_cli_saved_token_for_url(norm_url, m.current_env(), m.home_dir)
			if cli_tok != '' {
				token = cli_tok
				token_source = 'cli'
			} else {
				token_source = 'none'
			}
		}
		id := if matched_id != '' {
			matched_id
		} else {
			'cli-' + slugify_hub_id(hub_display_name_from_url(norm_url))
		}
		name := if matched_name != '' {
			matched_name
		} else {
			hub_display_name_from_url(norm_url)
		}
		m.has_cli_override = true
		m.cli_override = ActiveHubTarget{
			id:           id
			name:         name
			url:          norm_url
			token:        token
			token_source: token_source
			is_remote:    true
		}
		return
	}
	if opts.hub_ref != '' {
		ref_low := opts.hub_ref.trim_space().to_lower()
		if ref_low == local_hub_id {
			m.has_cli_override = false
			m.cfg.active_hub_id = local_hub_id
			return
		}
		for h in m.cfg.hubs {
			if h.id.to_lower() == ref_low || h.name.to_lower() == ref_low {
				m.has_cli_override = false
				m.cfg.active_hub_id = h.id
				return
			}
		}
		return error('Saved hub "${opts.hub_ref}" not found.')
	}
}

pub fn (mut m HubManager) active_target() ActiveHubTarget {
	m.mu.lock()
	defer { m.mu.unlock() }
	if m.has_cli_override {
		return m.cli_override
	}
	if m.cfg.active_hub_id == local_hub_id {
		return ActiveHubTarget{
			id:           local_hub_id
			name:         'Local'
			token_source: 'local'
			is_remote:    false
		}
	}
	for h in m.cfg.hubs {
		if h.id == m.cfg.active_hub_id {
			if h.token.trim_space() != '' {
				return ActiveHubTarget{
					id:           h.id
					name:         h.name
					url:          h.url
					token:        h.token.trim_space()
					token_source: 'saved'
					is_remote:    true
				}
			}
			cli_tok := load_cli_saved_token_for_url(h.url, m.current_env(), m.home_dir)
			return ActiveHubTarget{
				id:           h.id
				name:         h.name
				url:          h.url
				token:        cli_tok
				token_source: if cli_tok != '' { 'cli' } else { 'none' }
				is_remote:    true
			}
		}
	}
	return ActiveHubTarget{
		id:           local_hub_id
		name:         'Local'
		token_source: 'local'
		is_remote:    false
	}
}

pub fn (mut m HubManager) list_json() string {
	m.mu.lock()
	env := m.current_env()
	home := m.home_dir
	cfg_hubs := m.cfg.hubs.clone()
	has_override := m.has_cli_override
	override_target := m.cli_override
	active_id := if has_override { override_target.id } else { m.cfg.active_hub_id }
	m.mu.unlock()

	mut entries := []string{cap: cfg_hubs.len + 2}
	entries << redacted_local_hub_json()
	mut seen_override := false
	for h in cfg_hubs {
		if has_override && h.id == override_target.id {
			seen_override = true
		}
		has_cli := load_cli_saved_token_for_url(h.url, env, home) != ''
		entries << redacted_hub_profile_json(h, has_cli)
	}
	if has_override && !seen_override {
		entries << redacted_active_target_json(override_target)
	}
	active_target := m.active_target()
	return '{"activeHubId":${json2.encode(active_id)},"activeHub":${redacted_active_target_json(active_target)},"hubs":[${entries.join(',')}]}'
}

pub fn (mut m HubManager) upsert(id_raw string, name_raw string, url_raw string, token_raw string, clear_token bool) HubUpsertResult {
	clean_name := validate_hub_name(name_raw) or {
		return HubUpsertResult{
			ok:    false
			error: err.msg()
		}
	}
	norm_url := validate_remote_hub_url(url_raw) or {
		return HubUpsertResult{
			ok:    false
			error: err.msg()
		}
	}
	clean_token := token_raw.trim_space()
	if clean_token.contains('\0') || clean_token.contains('\r') || clean_token.contains('\n') {
		return HubUpsertResult{
			ok:    false
			error: 'Bearer token must not contain control characters or newlines.'
		}
	}
	trimmed_id := id_raw.trim_space()
	if trimmed_id == local_hub_id {
		return HubUpsertResult{
			ok:    false
			error: 'Cannot overwrite the built-in local hub.'
		}
	}
	if trimmed_id != '' && !is_valid_hub_id(trimmed_id) {
		return HubUpsertResult{
			ok:    false
			error: 'Invalid hub id.'
		}
	}

	m.mu.lock()
	defer { m.mu.unlock() }
	mut next_cfg := DesktopHubsConfig{
		active_hub_id: m.cfg.active_hub_id
		hubs:          m.cfg.hubs.clone()
	}

	mut found_idx := -1
	if trimmed_id != '' {
		for idx, h in next_cfg.hubs {
			if h.id == trimmed_id {
				found_idx = idx
				break
			}
		}
	}

	now_iso := time.utc().format_rfc3339()
	mut saved := HubProfile{}
	mut is_update := false
	if found_idx >= 0 {
		existing := next_cfg.hubs[found_idx]
		final_token := if clear_token {
			''
		} else if clean_token != '' {
			clean_token
		} else if existing.url == norm_url {
			existing.token
		} else {
			// Do not carry a saved bearer token over when the hub URL changes.
			''
		}
		saved = HubProfile{
			id:         existing.id
			name:       clean_name
			url:        norm_url
			token:      final_token
			created_at: existing.created_at
		}
		next_cfg.hubs[found_idx] = saved
		is_update = true
	} else {
		mut new_id := if trimmed_id != '' { trimmed_id } else { slugify_hub_id(clean_name) }
		mut suffix := 2
		base_id := new_id
		for next_cfg.hubs.any(it.id == new_id) || new_id == local_hub_id {
			candidate_suffix := '-${suffix}'
			max_base := max_hub_id_length - candidate_suffix.len
			prefix := if base_id.len > max_base { base_id[..max_base] } else { base_id }
			new_id = '${prefix}${candidate_suffix}'
			suffix++
		}
		saved = HubProfile{
			id:         new_id
			name:       clean_name
			url:        norm_url
			token:      if clear_token { '' } else { clean_token }
			created_at: now_iso
		}
		next_cfg.hubs << saved
	}

	save_desktop_hubs(m.file_path, next_cfg) or {
		return HubUpsertResult{
			ok:    false
			error: 'Could not persist hub configuration: ${err.msg()}'
		}
	}
	m.cfg = next_cfg
	return HubUpsertResult{
		ok:      true
		hub:     saved
		updated: is_update
	}
}

pub fn (mut m HubManager) remove(id_raw string) HubRemoveResult {
	id := id_raw.trim_space()
	if id == '' || id == local_hub_id {
		return HubRemoveResult{
			ok:    false
			error: 'Cannot remove the built-in local hub.'
		}
	}
	m.mu.lock()
	defer { m.mu.unlock() }
	mut next_hubs := []HubProfile{cap: m.cfg.hubs.len}
	mut removed := false
	for h in m.cfg.hubs {
		if h.id == id {
			removed = true
			continue
		}
		next_hubs << h
	}
	if !removed {
		return HubRemoveResult{
			ok:            false
			error:         'Hub not found.'
			active_hub_id: m.cfg.active_hub_id
		}
	}
	next_active := if m.cfg.active_hub_id == id { local_hub_id } else { m.cfg.active_hub_id }
	next_cfg := DesktopHubsConfig{
		active_hub_id: next_active
		hubs:          next_hubs
	}
	save_desktop_hubs(m.file_path, next_cfg) or {
		return HubRemoveResult{
			ok:            false
			error:         'Could not persist hub configuration: ${err.msg()}'
			active_hub_id: m.cfg.active_hub_id
		}
	}
	m.cfg = next_cfg
	if m.has_cli_override && m.cli_override.id == id {
		m.has_cli_override = false
	}
	return HubRemoveResult{
		ok:            true
		active_hub_id: next_active
	}
}

pub fn (mut m HubManager) select(id_raw string) HubSelectResult {
	id := id_raw.trim_space()
	if id == '' {
		return HubSelectResult{
			ok:    false
			error: 'Hub id is required.'
		}
	}
	m.mu.lock()
	if id != local_hub_id && !m.cfg.hubs.any(it.id == id) {
		m.mu.unlock()
		return HubSelectResult{
			ok:            false
			error:         'Hub not found.'
			active_hub_id: m.cfg.active_hub_id
		}
	}
	next_cfg := DesktopHubsConfig{
		active_hub_id: id
		hubs:          m.cfg.hubs.clone()
	}
	save_desktop_hubs(m.file_path, next_cfg) or {
		m.mu.unlock()
		return HubSelectResult{
			ok:            false
			error:         'Could not persist active hub: ${err.msg()}'
			active_hub_id: m.cfg.active_hub_id
		}
	}
	m.cfg = next_cfg
	m.has_cli_override = false
	m.mu.unlock()

	target := m.active_target()
	return HubSelectResult{
		ok:            true
		active_hub_id: target.id
		target:        target
	}
}
