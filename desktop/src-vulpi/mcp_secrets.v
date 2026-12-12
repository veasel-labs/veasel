module main

import os
import vulpi.webview
import x.json2

pub const mcp_secret_index_file = 'mcp-secrets-index.json'
pub const max_secret_length = 2048
pub const desktop_credential_app_id = 'com.veasel.desktop'
const secret_probe_key = '__veasel_vault_probe__'

pub interface SecretVault {
mut:
	probe() (bool, string)
	get(key string) !webview.CredentialValue
	set(key string, value string) !
	delete(key string) !
}

pub struct VulpiSecretVault {
pub:
	store webview.CredentialStore = webview.CredentialStore{
		app_id: desktop_credential_app_id
	}
}

pub fn new_vulpi_secret_vault(app_id string) VulpiSecretVault {
	return VulpiSecretVault{
		store: webview.CredentialStore{
			app_id: if app_id != '' { app_id } else { desktop_credential_app_id }
		}
	}
}

pub fn (v VulpiSecretVault) probe() (bool, string) {
	v.store.get(secret_probe_key) or { return false, 'No secure keyring' }
	return true, platform_credential_storage_label()
}

pub fn (v VulpiSecretVault) get(key string) !webview.CredentialValue {
	return v.store.get(key)
}

pub fn (v VulpiSecretVault) set(key string, value string) ! {
	v.store.set(key, value)!
}

pub fn (v VulpiSecretVault) delete(key string) ! {
	v.store.delete(key)!
}

pub fn platform_credential_storage_label() string {
	$if darwin {
		return 'macOS Keychain'
	} $else $if windows {
		return 'Windows Credential Store'
	} $else {
		return 'System credential store'
	}
}

pub struct McpSecretStatus {
pub:
	available bool
	storage   string
	names     []string
	error     string
	has_error bool
}

pub fn (s McpSecretStatus) to_json() string {
	mut parts := []string{cap: s.names.len}
	for name in s.names {
		parts << json2.encode(name)
	}
	err_json := if s.has_error && s.error != '' { json2.encode(s.error) } else { 'null' }
	return '{"available":${s.available},"storage":${json2.encode(s.storage)},"names":[${parts.join(',')}],"error":${err_json}}'
}

pub struct SecretMutationResult {
pub:
	ok      bool
	message string
}

pub fn (r SecretMutationResult) to_json() string {
	if r.ok {
		return '{"ok":true}'
	}
	return '{"ok":false,"message":${json2.encode(r.message)}}'
}

struct SecretIndexData {
	version int = 1
mut:
	names   []string
	removed []string
}

pub fn is_valid_env_name(name string) bool {
	if name.len == 0 || name.len > 128 {
		return false
	}
	first := name[0]
	if !((first >= `A` && first <= `Z`) || first == `_`) {
		return false
	}
	for i in 1 .. name.len {
		ch := name[i]
		if !((ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`) || ch == `_`) {
			return false
		}
	}
	return true
}

fn sorted_unique(items []string) []string {
	mut out := []string{}
	for item in items {
		if is_valid_env_name(item) && item !in out {
			out << item
		}
	}
	out.sort()
	return out
}

fn read_secret_index(file string) SecretIndexData {
	raw := os.read_file(file) or { return SecretIndexData{} }
	root_any := json2.decode[json2.Any](raw) or { return SecretIndexData{} }
	record := root_any.as_map()
	if record.len == 0 {
		return SecretIndexData{}
	}
	ver_any := record['version'] or { return SecretIndexData{} }
	if ver_any.int() != 1 {
		return SecretIndexData{}
	}
	mut names := []string{}
	if names_any := record['names'] {
		for entry in names_any.as_array() {
			if entry is string && is_valid_env_name(entry) && entry !in names {
				names << entry
			}
		}
	}
	names.sort()
	mut removed := []string{}
	if removed_any := record['removed'] {
		for entry in removed_any.as_array() {
			if entry is string && is_valid_env_name(entry) && entry !in removed {
				removed << entry
			}
		}
	}
	removed.sort()
	return SecretIndexData{
		version: 1
		names:   names
		removed: removed
	}
}

fn encode_secret_index(data SecretIndexData) string {
	mut names_parts := []string{cap: data.names.len}
	for name in data.names {
		names_parts << json2.encode(name)
	}
	mut removed_parts := []string{cap: data.removed.len}
	for name in data.removed {
		removed_parts << json2.encode(name)
	}
	return '{"version":1,"names":[${names_parts.join(',')}],"removed":[${removed_parts.join(',')}]}\n'
}

pub fn mcp_secret_index_path(user_data string) string {
	return os.join_path(user_data, mcp_secret_index_file)
}

@[heap]
pub struct McpSecretStore {
pub:
	index_file string
mut:
	vault SecretVault
}

pub fn new_mcp_secret_store(index_file string, vault SecretVault) &McpSecretStore {
	return &McpSecretStore{
		index_file: index_file
		vault:      vault
	}
}

pub fn (mut s McpSecretStore) status() McpSecretStatus {
	available, storage := s.vault.probe()
	index := read_secret_index(s.index_file)
	return McpSecretStatus{
		available: available
		storage:   storage
		names:     index.names
		error:     if available {
			''
		} else {
			'A secure operating-system credential store is unavailable. No value was saved.'
		}
		has_error: !available
	}
}

pub fn (mut s McpSecretStore) set(name string, value string) SecretMutationResult {
	if !is_valid_env_name(name) {
		return SecretMutationResult{
			ok:      false
			message: 'Use a valid environment variable name.'
		}
	}
	if value.len == 0 || value.len > max_secret_length || value.contains('\0') {
		return SecretMutationResult{
			ok:      false
			message: 'Enter a non-empty value up to 2,048 characters.'
		}
	}
	available, _ := s.vault.probe()
	if !available {
		return SecretMutationResult{
			ok:      false
			message: 'A secure operating-system credential store is unavailable. No value was saved.'
		}
	}
	s.vault.set(name, value) or {
		return SecretMutationResult{
			ok:      false
			message: 'Could not encrypt or persist this credential. No plaintext value was written.'
		}
	}
	mut index := read_secret_index(s.index_file)
	if name !in index.names {
		index.names << name
		index.names = sorted_unique(index.names)
	}
	index.removed = index.removed.filter(it != name)
	write_file_atomic(s.index_file, encode_secret_index(index)) or {
		s.vault.delete(name) or {}
		return SecretMutationResult{
			ok:      false
			message: 'Could not persist the credential index.'
		}
	}
	return SecretMutationResult{
		ok: true
	}
}

pub fn (mut s McpSecretStore) remove(name string) SecretMutationResult {
	if !is_valid_env_name(name) {
		return SecretMutationResult{
			ok:      false
			message: 'Invalid environment variable name.'
		}
	}
	mut index := read_secret_index(s.index_file)
	was_present := name in index.names
	s.vault.delete(name) or {
		if was_present {
			return SecretMutationResult{
				ok:      false
				message: 'Could not update the encrypted credential store.'
			}
		}
	}
	if !was_present {
		return SecretMutationResult{
			ok: true
		}
	}
	index.names = index.names.filter(it != name)
	if name !in index.removed {
		index.removed << name
		index.removed = sorted_unique(index.removed)
	}
	write_file_atomic(s.index_file, encode_secret_index(index)) or {
		return SecretMutationResult{
			ok:      false
			message: 'Could not update the encrypted credential store.'
		}
	}
	return SecretMutationResult{
		ok: true
	}
}

pub fn (mut s McpSecretStore) environment() map[string]string {
	available, _ := s.vault.probe()
	if !available {
		return map[string]string{}
	}
	index := read_secret_index(s.index_file)
	mut out := map[string]string{}
	for name in index.names {
		cred := s.vault.get(name) or { continue }
		if cred.found && cred.value != '' && !cred.value.contains('\0') {
			out[name] = cred.value
		}
	}
	return out
}

pub fn (s &McpSecretStore) managed_names() []string {
	index := read_secret_index(s.index_file)
	mut combined := []string{cap: index.names.len + index.removed.len}
	combined << index.names
	combined << index.removed
	return sorted_unique(combined)
}
