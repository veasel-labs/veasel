module main

import crypto.aes
import crypto.rand
import crypto.sha256
import encoding.base64
import os

const enterprise_master_key_env = 'VEASEL_MASTER_KEY'
const enterprise_master_key_prev_env = 'VEASEL_MASTER_KEY_PREVIOUS'
const enterprise_master_key_file = 'master.key'
const enterprise_secret_key_bytes = 32
const enterprise_secret_nonce_bytes = 12
const enterprise_secret_scopes = ['org', 'fleet', 'node', 'mcp']

struct EnterpriseKeySet {
	primary     []u8
	primary_id  string
	previous    []u8
	previous_id string
}

pub struct EnterpriseSecretRecord {
pub:
	id         string
	org_id     string @[json: 'org_id']
	scope_kind string @[json: 'scope_kind']
	scope_id   string @[json: 'scope_id']
	name       string
	key_id     string @[json: 'key_id']
	updated_at string @[json: 'updated_at']
}

struct EnterpriseSecretRow {
	id             string
	org_id         string
	scope_kind     string
	scope_id       string
	name           string
	nonce_b64      string
	ciphertext_b64 string
	key_id         string
	updated_at     string
}

fn decode_enterprise_master_key(raw string) ![]u8 {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return error('master key is empty')
	}
	if trimmed.len == 64 {
		mut is_hex := true
		for c in trimmed {
			if !((c >= `0` && c <= `9`) || (c >= `a` && c <= `f`) || (c >= `A` && c <= `F`)) {
				is_hex = false
				break
			}
		}
		if is_hex {
			decoded := hex_to_bytes(trimmed)!
			if decoded.len == enterprise_secret_key_bytes {
				return decoded
			}
		}
	}
	mut b64 := base64.decode(trimmed)
	if b64.len != enterprise_secret_key_bytes {
		b64 = base64.url_decode(trimmed)
	}
	if b64.len != enterprise_secret_key_bytes {
		return error('master key must decode to ${enterprise_secret_key_bytes} bytes (64 hex chars or base64)')
	}
	return b64
}

fn enterprise_key_id(key []u8) string {
	digest := sha256.sum256(key)
	return digest[..8].hex()
}

fn load_enterprise_key_set(data_dir string) !EnterpriseKeySet {
	mut primary := []u8{}
	if env_key := os.getenv_opt(enterprise_master_key_env) {
		if env_key.trim_space().len > 0 {
			primary = decode_enterprise_master_key(env_key) or {
				return error('${enterprise_master_key_env} is invalid: ${err.msg()}')
			}
		}
	}
	if primary.len == 0 && data_dir.len > 0 && data_dir != ':memory:' {
		key_path := os.join_path(data_dir, enterprise_master_key_file)
		if os.exists(key_path) || os.is_link(key_path) {
			verify_private_file(key_path)!
			file_raw := os.read_file(key_path)!
			primary = decode_enterprise_master_key(file_raw) or {
				return error('${key_path} is invalid: ${err.msg()}')
			}
		}
	}
	if primary.len == 0 {
		return error('${enterprise_master_key_env} is required for sealed enterprise secrets (no plaintext fallback)')
	}
	mut previous := []u8{}
	if prev_raw := os.getenv_opt(enterprise_master_key_prev_env) {
		if prev_raw.trim_space().len > 0 {
			previous = decode_enterprise_master_key(prev_raw) or {
				return error('${enterprise_master_key_prev_env} is invalid: ${err.msg()}')
			}
		}
	}
	return EnterpriseKeySet{
		primary:     primary
		primary_id:  enterprise_key_id(primary)
		previous:    previous
		previous_id: if previous.len == enterprise_secret_key_bytes {
			enterprise_key_id(previous)
		} else {
			''
		}
	}
}

fn enterprise_secret_aad(org_id string, scope_kind string, scope_id string, name string) []u8 {
	return '${org_id}:${scope_kind}:${scope_id}:${name}'.bytes()
}

fn validate_enterprise_secret_coords(org_id string, scope_kind string, scope_id string, name string) ! {
	if org_id.trim_space().len == 0 || org_id.contains(':') || has_control_or_nul(org_id) {
		return error('invalid secret org_id')
	}
	if scope_kind !in enterprise_secret_scopes {
		return error('secret scope_kind must be org, fleet, node, or mcp')
	}
	if scope_id.trim_space().len == 0 || scope_id.contains(':') || has_control_or_nul(scope_id) {
		return error('invalid secret scope_id')
	}
	clean_name := name.trim_space()
	if clean_name.len == 0 || clean_name.len > 128 || clean_name.contains(':')
		|| has_control_or_nul(clean_name) {
		return error('secret name must be 1 to 128 characters without colons or control characters')
	}
}

fn seal_enterprise_secret(org_id string, scope_kind string, scope_id string, name string,
	plaintext string, keys EnterpriseKeySet) !(string, string, string) {
	validate_enterprise_secret_coords(org_id, scope_kind, scope_id, name)!
	if keys.primary.len != enterprise_secret_key_bytes {
		return error('${enterprise_master_key_env} is required to seal secrets')
	}
	nonce := rand.bytes(enterprise_secret_nonce_bytes)!
	gcm := aes.new_aes_gcm(keys.primary)!
	aad := enterprise_secret_aad(org_id, scope_kind, scope_id, name)
	ct := gcm.encrypt(plaintext.bytes(), nonce, aad)!
	return base64.url_encode(nonce), base64.url_encode(ct), keys.primary_id
}

fn open_enterprise_secret(org_id string, scope_kind string, scope_id string, name string,
	nonce_b64 string, ciphertext_b64 string, keys EnterpriseKeySet) !(string, bool) {
	validate_enterprise_secret_coords(org_id, scope_kind, scope_id, name)!
	if keys.primary.len != enterprise_secret_key_bytes {
		return error('${enterprise_master_key_env} is required to decrypt sealed secrets')
	}
	nonce := base64.url_decode(nonce_b64)
	ct := base64.url_decode(ciphertext_b64)
	if nonce.len != enterprise_secret_nonce_bytes || ct.len < aes.gcm_tag_size {
		return error('malformed sealed secret ciphertext')
	}
	aad := enterprise_secret_aad(org_id, scope_kind, scope_id, name)
	primary_gcm := aes.new_aes_gcm(keys.primary)!
	if pt := primary_gcm.decrypt(ct, nonce, aad) {
		return pt.bytestr(), false
	}
	if keys.previous.len == enterprise_secret_key_bytes {
		prev_gcm := aes.new_aes_gcm(keys.previous)!
		if pt := prev_gcm.decrypt(ct, nonce, aad) {
			return pt.bytestr(), true
		}
	}
	return error('unable to decrypt sealed secret (invalid key or AAD mismatch)')
}

fn verify_enterprise_secrets_startup(mut store Store, data_dir string) ! {
	rows := store.list_all_enterprise_secret_rows()!
	if rows.len == 0 {
		return
	}
	keys := load_enterprise_key_set(data_dir)!
	for row in rows {
		pt, used_prev := open_enterprise_secret(row.org_id, row.scope_kind, row.scope_id, row.name,
			row.nonce_b64, row.ciphertext_b64, keys)!
		if used_prev {
			nonce_b64, ct_b64, key_id := seal_enterprise_secret(row.org_id, row.scope_kind,
				row.scope_id, row.name, pt, keys)!
			store.update_enterprise_secret_ciphertext(row.id, nonce_b64, ct_b64, key_id)!
		}
	}
}
