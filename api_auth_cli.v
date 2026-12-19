module main

import crypto.rand
import crypto.sha256
import encoding.base64
import json2
import net.http
import os
import time

const auth_cli_help = 'Usage: veasel auth <login|status|logout> [options]

Authenticate the Veasel CLI against a local or self-hosted Veasel server.

Subcommands:
  login --server <url> [--remote] [--email <email>] [--code <6-digit>] [--token <token>] [--json]
  status [--json]
  logout

Options:
  --server <url>   Target server base URL (or VEASEL_SERVER_URL)
  --remote         Headless SSH/VM flow: print verification URL and user code and poll for approval
  --email <email>  Email address for passwordless magic-code verification
  --code <code6>   6-digit magic code from stdout/email
  --token <token>  Directly store an existing bearer token
  --json           Emit raw JSON output'

pub struct CliSavedCredentials {
pub:
	server     string
	token      string
	org_id     string @[json: 'org_id'; omitempty]
	user_id    string @[json: 'user_id'; omitempty]
	org_role   string @[json: 'org_role'; omitempty]
	created_at string @[json: 'created_at']
}

fn cli_credentials_path() string {
	xdg := (os.getenv_opt('XDG_CONFIG_HOME') or { '' }).trim_space()
	base := if xdg.len > 0 { xdg } else { os.join_path(os.home_dir(), '.config') }
	return os.join_path(base, 'veasel', 'credentials.json')
}

fn save_cli_credentials_to(path string, creds CliSavedCredentials) ! {
	dir := os.dir(path)
	ensure_private_directory(dir)!
	write_private_file_atomic(path, json2.encode(creds) + '\n')!
}

fn load_cli_credentials_from(path string) !CliSavedCredentials {
	verify_private_file(path)!
	raw := os.read_file(path)!
	return json2.decode[CliSavedCredentials](raw)
}

fn generate_pkce_verifier_and_challenge() !(string, string) {
	raw := rand.bytes(32)!
	verifier := base64.url_encode(raw).trim_right('=')
	challenge := pkce_s256_challenge(verifier)
	return verifier, challenge
}

fn execute_auth_command(port int, data_dir string, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(auth_cli_help)
		return
	}
	sub := args[0]
	match sub {
		'status' {
			as_json := '--json' in args[1..]
			path := cli_credentials_path()
			if !os.is_file(path) {
				if as_json {
					println('{"authenticated":false}')
				} else {
					println('Not logged in.')
				}
				return
			}
			creds := load_cli_credentials_from(path) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			if as_json {
				println(json2.encode({
					'authenticated': json2.Any(true)
					'server':        json2.Any(creds.server)
					'org_id':        json2.Any(creds.org_id)
					'user_id':       json2.Any(creds.user_id)
					'org_role':      json2.Any(creds.org_role)
					'created_at':    json2.Any(creds.created_at)
				}))
			} else {
				println('Server: ${creds.server}\nUser: ${creds.user_id}\nOrg: ${creds.org_id} (${creds.org_role})')
			}
		}
		'logout' {
			path := cli_credentials_path()
			if os.exists(path) {
				os.rm(path) or {
					eprintln('veasel: unable to remove ${path}: ${err.msg()}')
					exit(1)
				}
			}
			println('Logged out.')
		}
		'login' {
			mut server_url := (os.getenv_opt('VEASEL_SERVER_URL') or { '' }).trim_space()
			mut remote := false
			mut email := ''
			mut code := ''
			mut token := ''
			mut as_json := false
			mut i := 1
			for i < args.len {
				arg := args[i]
				match arg {
					'--server' {
						i++
						server_url = args[i] or { '' }
					}
					'--remote' {
						remote = true
					}
					'--email' {
						i++
						email = args[i] or { '' }
					}
					'--code' {
						i++
						code = args[i] or { '' }
					}
					'--token' {
						i++
						token = args[i] or { '' }
					}
					'--json' {
						as_json = true
					}
					'--help', '-h' {
						println(auth_cli_help)
						return
					}
					else {
						eprintln('unknown auth login option: ${arg}')
						exit(2)
					}
				}
				i++
			}
			base := if server_url.trim_space().len > 0 {
				normalize_headless_server_url(server_url) or {
					eprintln('veasel: ${err.msg()}')
					exit(2)
				}
			} else {
				headless_base_url(port)
			}
			_ = data_dir
			cred_path := cli_credentials_path()
			if token.trim_space().len > 0 {
				creds := CliSavedCredentials{
					server:     base
					token:      token.trim_space()
					created_at: time.utc().format_rfc3339()
				}
				save_cli_credentials_to(cred_path, creds) or {
					eprintln('veasel: ${err.msg()}')
					exit(1)
				}
				if as_json {
					println('{"ok":true,"mode":"token","path":"${cred_path}"}')
				} else {
					println('Saved credentials to ${cred_path}')
				}
				return
			}
			if email.trim_space().len > 0 && code.trim_space().len > 0 {
				mut hdr := http.new_header()
				hdr.set(.content_type, 'application/json')
				resp := http.fetch(
					url:           '${base}/v1/auth/magic-code/verify'
					method:        .post
					header:        hdr
					data:          json2.encode({
						'email':           json2.Any(email.trim_space())
						'code':            json2.Any(code.trim_space())
						'issue_cli_token': json2.Any(true)
					})
					read_timeout:  15 * time.second
					write_timeout: 15 * time.second
				) or {
					eprintln('veasel: ${err.msg()}')
					exit(1)
				}
				if resp.status_code < 200 || resp.status_code >= 300 {
					eprintln('veasel: magic-code verification failed (HTTP ${resp.status_code}): ${resp.body}')
					exit(1)
				}
				parsed := json2.decode[map[string]json2.Any](resp.body) or {
					eprintln('veasel: invalid verification response')
					exit(1)
				}
				issued := json_any_string(parsed, 'token')
				if issued.len == 0 {
					eprintln('veasel: server did not issue a CLI token')
					exit(1)
				}
				creds := CliSavedCredentials{
					server:     base
					token:      issued
					org_id:     json_any_string(parsed, 'org_id')
					user_id:    json_any_string(parsed, 'user_id')
					org_role:   json_any_string(parsed, 'org_role')
					created_at: time.utc().format_rfc3339()
				}
				save_cli_credentials_to(cred_path, creds) or {
					eprintln('veasel: ${err.msg()}')
					exit(1)
				}
				if as_json {
					println(json2.encode({
						'ok':       json2.Any(true)
						'mode':     json2.Any('magic_code')
						'server':   json2.Any(base)
						'org_id':   json2.Any(creds.org_id)
						'user_id':  json2.Any(creds.user_id)
						'org_role': json2.Any(creds.org_role)
					}))
				} else {
					println('Authenticated as ${creds.user_id} (org ${creds.org_id}); saved credentials to ${cred_path}')
				}
				return
			}
			// PKCE flow (default or --remote)
			verifier, challenge := generate_pkce_verifier_and_challenge() or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			mut hdr := http.new_header()
			hdr.set(.content_type, 'application/json')
			start_resp := http.fetch(
				url:           '${base}/v1/auth/pkce/start'
				method:        .post
				header:        hdr
				data:          json2.encode({
					'code_challenge': json2.Any(challenge)
				})
				read_timeout:  15 * time.second
				write_timeout: 15 * time.second
			) or {
				eprintln('veasel: ${err.msg()}')
				exit(1)
			}
			if start_resp.status_code < 200 || start_resp.status_code >= 300 {
				eprintln('veasel: unable to start PKCE login (HTTP ${start_resp.status_code}): ${start_resp.body}')
				exit(1)
			}
			start_map := json2.decode[map[string]json2.Any](start_resp.body) or {
				eprintln('veasel: invalid PKCE start response')
				exit(1)
			}
			challenge_id := json_any_string(start_map, 'challenge_id')
			user_code := json_any_string(start_map, 'user_code')
			verif_path := json_any_string(start_map, 'verification_url')
			full_url := if verif_path.starts_with('http://') || verif_path.starts_with('https://') {
				verif_path
			} else {
				'${base}${verif_path}'
			}
			if remote {
				println('Open this URL on any browser to approve CLI access:\n  ${full_url}\nVerification code: ${user_code}')
			} else {
				println('Approve CLI login at ${full_url} (code: ${user_code})')
			}
			_ = sha256.sum256(verifier.bytes())
			deadline := time.now().add(5 * time.minute)
			for time.now() < deadline {
				ex_resp := http.fetch(
					url:           '${base}/v1/auth/pkce/exchange'
					method:        .post
					header:        hdr
					data:          json2.encode({
						'challenge_id':  json2.Any(challenge_id)
						'code_verifier': json2.Any(verifier)
					})
					read_timeout:  10 * time.second
					write_timeout: 10 * time.second
				) or {
					time.sleep(2 * time.second)
					continue
				}
				if ex_resp.status_code == 200 {
					ex_map := json2.decode[map[string]json2.Any](ex_resp.body) or {
						map[string]json2.Any{}
					}
					status := json_any_string(ex_map, 'status')
					if status == 'approved' {
						tok := json_any_string(ex_map, 'token')
						creds := CliSavedCredentials{
							server:     base
							token:      tok
							org_id:     json_any_string(ex_map, 'org_id')
							user_id:    json_any_string(ex_map, 'user_id')
							org_role:   json_any_string(ex_map, 'org_role')
							created_at: time.utc().format_rfc3339()
						}
						save_cli_credentials_to(cred_path, creds) or {
							eprintln('veasel: ${err.msg()}')
							exit(1)
						}
						if as_json {
							println(json2.encode({
								'ok':       json2.Any(true)
								'mode':     json2.Any('pkce')
								'server':   json2.Any(base)
								'org_id':   json2.Any(creds.org_id)
								'user_id':  json2.Any(creds.user_id)
								'org_role': json2.Any(creds.org_role)
							}))
						} else {
							println('CLI authenticated as ${creds.user_id}; credentials saved to ${cred_path}')
						}
						return
					}
				} else if ex_resp.status_code >= 400 {
					eprintln('veasel: PKCE exchange failed (HTTP ${ex_resp.status_code}): ${ex_resp.body}')
					exit(1)
				}
				time.sleep(2 * time.second)
			}
			eprintln('veasel: PKCE login timed out waiting for browser approval')
			exit(1)
		}
		else {
			eprintln('unknown auth subcommand: ${sub}')
			println(auth_cli_help)
			exit(2)
		}
	}
}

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
		'login' {
			execute_auth_command(port, data_dir, args)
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
