module main

import os
import vulpi.webview

struct MemoryTestVault {
mut:
	available bool   = true
	label     string = 'Test Keyring'
	data      map[string]string
}

fn (v MemoryTestVault) probe() (bool, string) {
	if !v.available {
		return false, 'No secure keyring'
	}
	return true, v.label
}

fn (v MemoryTestVault) get(key string) !webview.CredentialValue {
	if !v.available {
		return error('vault locked')
	}
	if val := v.data[key] {
		return webview.CredentialValue{
			found: true
			value: val
		}
	}
	return webview.CredentialValue{
		found: false
	}
}

fn (mut v MemoryTestVault) set(key string, value string) ! {
	if !v.available {
		return error('vault locked')
	}
	v.data[key] = value
}

fn (mut v MemoryTestVault) delete(key string) ! {
	if !v.available {
		return error('vault locked')
	}
	v.data.delete(key)
}

fn test_mcp_secret_store_lifecycle_without_plaintext_on_disk() {
	tmp := os.join_path(os.temp_dir(), 'veasel-secrets-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	index_file := mcp_secret_index_path(tmp)
	mut store := new_mcp_secret_store(index_file, MemoryTestVault{})

	st0 := store.status()
	assert st0.available
	assert st0.storage == 'Test Keyring'
	assert st0.names.len == 0

	// Reject invalid env names and invalid values
	assert !store.set('bad-name', 'secret').ok
	assert !store.set('API_KEY', '').ok
	assert !store.set('API_KEY', 'abc\0def').ok
	assert !store.set('API_KEY', 'x'.repeat(max_secret_length + 1)).ok

	// Save secret and verify index never contains plaintext value
	assert store.set('Z_TOKEN', 'super-secret-value-123').ok
	assert store.set('A_TOKEN', 'alpha-secret').ok
	disk_raw := os.read_file(index_file) or { panic(err) }
	assert !disk_raw.contains('super-secret-value-123')
	assert !disk_raw.contains('alpha-secret')

	st1 := store.status()
	assert st1.names == ['A_TOKEN', 'Z_TOKEN']
	env := store.environment()
	assert env['A_TOKEN'] == 'alpha-secret'
	assert env['Z_TOKEN'] == 'super-secret-value-123'

	// Remove tracks removed names for child env stripping
	assert store.remove('A_TOKEN').ok
	st2 := store.status()
	assert st2.names == ['Z_TOKEN']
	assert store.managed_names() == ['A_TOKEN', 'Z_TOKEN']
}

fn test_mcp_secret_store_unavailable_keyring() {
	tmp := os.join_path(os.temp_dir(), 'veasel-secrets-unavail-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	index_file := mcp_secret_index_path(tmp)
	mut store := new_mcp_secret_store(index_file, MemoryTestVault{
		available: false
	})
	st := store.status()
	assert !st.available
	assert st.has_error
	assert !store.set('GITHUB_TOKEN', 'ghp_test').ok
	assert !os.exists(index_file)
}
