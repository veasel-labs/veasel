module main

import json2
import net.http
import os
import time

// `veasel token path|rotate|list|revoke`.
fn execute_token_command(port int, data_dir string, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h'] {
		println(command_help('token'))
		return
	}
	match args[0] {
		'path' {
			if os.getenv(api_token_env).len > 0 {
				println('The API token comes from ${api_token_env}; no token file is used.')
				return
			}
			println(api_token_path(data_dir))
		}
		'rotate' {
			rotate_token_command(port, data_dir) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			println('API token rotated. Clients re-read ${api_token_path(data_dir)} on their next connection; processes that cached the old token must be restarted.')
		}
		'list' {
			as_json := '--json' in args[1..]
			devices := list_paired_devices_command(port, data_dir) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			if as_json {
				println(json2.encode(devices))
				return
			}
			if devices.len == 0 {
				println('No paired mobile devices.')
				return
			}
			for dev in devices {
				status := if dev.revoked_at.len > 0 {
					'revoked (${dev.revoked_at})'
				} else {
					'active'
				}
				seen := if dev.last_seen_at.len > 0 { dev.last_seen_at } else { 'never' }
				println('${dev.id}\t${dev.label}\t${status}\tcreated=${dev.created_at}\tlast_seen=${seen}')
			}
		}
		'revoke' {
			if args.len < 2 || args[1].trim_space().len == 0 {
				eprintln('Usage: veasel token revoke <device-id>')
				exit(2)
			}
			device_id := args[1].trim_space()
			revoke_paired_device_command(port, data_dir, device_id) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			println('Revoked paired device ${device_id}.')
		}
		else {
			eprintln('unknown token command: ${args[0]}')
			exit(2)
		}
	}
}

fn list_paired_devices_command(port int, data_dir string) ![]PairedDevice {
	if backend_is_healthy(port) {
		authorization := api_auth_header(data_dir) or {
			return error('a server is running on port ${port} but its token cannot be read from ${api_token_path(data_dir)}')
		}
		mut header := http.new_header()
		header.set(.authorization, authorization)
		response := http.fetch(
			url:           'http://127.0.0.1:${port}/v1/mobile/devices'
			method:        .get
			header:        header
			read_timeout:  5 * time.second
			write_timeout: 5 * time.second
			max_retries:   1
		)!
		if response.status_code != 200 {
			message := json2.decode[APIError](response.body) or { APIError{} }
			return error('device list failed (HTTP ${response.status_code}): ${message.error}')
		}
		return json2.decode[[]PairedDevice](response.body) or {
			return error('unable to parse paired devices response')
		}
	}
	db_path := os.join_path(data_dir, 'veasel.sqlite3')
	if !os.is_file(db_path) {
		return []PairedDevice{}
	}
	mut store := open_store(db_path)!
	defer {
		store.close() or {}
	}
	return store.list_paired_devices()
}

fn revoke_paired_device_command(port int, data_dir string, device_id string) ! {
	if backend_is_healthy(port) {
		authorization := api_auth_header(data_dir) or {
			return error('a server is running on port ${port} but its token cannot be read from ${api_token_path(data_dir)}')
		}
		mut header := http.new_header()
		header.set(.authorization, authorization)
		response := http.fetch(
			url:           'http://127.0.0.1:${port}/v1/mobile/devices/${device_id}/revoke'
			method:        .post
			header:        header
			data:          ''
			read_timeout:  5 * time.second
			write_timeout: 5 * time.second
			max_retries:   1
		)!
		if response.status_code != 200 {
			message := json2.decode[APIError](response.body) or { APIError{} }
			return error('device revocation failed (HTTP ${response.status_code}): ${message.error}')
		}
		return
	}
	db_path := os.join_path(data_dir, 'veasel.sqlite3')
	if !os.is_file(db_path) {
		return error('paired device not found')
	}
	mut store := open_store(db_path)!
	defer {
		store.close() or {}
	}
	store.revoke_paired_device(device_id)!
}

fn rotate_token_command(port int, data_dir string) ! {
	if os.getenv(api_token_env).len > 0 {
		return error('the token is managed by ${api_token_env}; change that variable and restart the server')
	}
	if backend_is_healthy(port) {
		// A live server owns the verifier: rotate through it so the new
		// token takes effect immediately and the old one stops working.
		authorization := api_auth_header(data_dir) or {
			return error('a server is running on port ${port} but its token cannot be read from ${api_token_path(data_dir)}')
		}
		mut header := http.new_header()
		header.set(.authorization, authorization)
		response := http.fetch(
			url:           'http://127.0.0.1:${port}/v1/auth/rotate'
			method:        .post
			header:        header
			data:          ''
			read_timeout:  5 * time.second
			write_timeout: 5 * time.second
			max_retries:   1
		)!
		if response.status_code != 200 {
			message := json2.decode[APIError](response.body) or { APIError{} }
			return error('rotation refused (HTTP ${response.status_code}): ${message.error}')
		}
		return
	}
	// No server: nothing holds the old value in memory, so rewriting the
	// file is the whole rotation.
	replace_api_token(data_dir)!
}
