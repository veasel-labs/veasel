module main

import crypto.sha256
import os
import strings
import uuid

fn fixture_file_sha256(path string) !string {
	raw := os.read_bytes(path)!
	return sha256.hexhash(raw.bytestr())
}

fn collect_fixture_files_into(dir string, mut out []string) ! {
	entries := os.ls(dir)!
	for entry in entries {
		full := os.join_path(dir, entry)
		if os.is_dir(full) {
			collect_fixture_files_into(full, mut out)!
		} else if os.is_file(full) {
			out << full
		}
	}
}

fn collect_fixture_files(root string) ![]string {
	if !os.is_dir(root) {
		return []string{}
	}
	mut out := []string{}
	collect_fixture_files_into(root, mut out)!
	out.sort()
	return out
}

fn run_lint_arch_with_env(script_path string, root_override string, scan_all bool) os.Result {
	mut args := ['env']
	if root_override.len > 0 {
		args << 'VEASEL_LINT_ARCH_ROOT=${root_override}'
	}
	if scan_all {
		args << 'VEASEL_LINT_ARCH_SCAN_ALL=1'
	}
	args << 'bash'
	args << script_path
	return os.exec(args)
}

fn test_committed_fixtures_are_present_clean_and_immutable_across_temp_copy_mutation() {
	fixture_roots := ['testdata', os.join_path('testing', 'fixtures')]
	mut baseline_hashes := map[string]string{}
	for root in fixture_roots {
		assert os.is_dir(root), 'expected fixture root ${root} to exist'
		files := collect_fixture_files(root) or { panic(err) }
		assert files.len > 0, 'expected non-empty fixture directory ${root}'
		for file_path in files {
			lower := file_path.to_lower()
			// Fixtures must never carry leftover temp/mutation sidecars.
			assert !lower.ends_with('.tmp'), 'unexpected temp artifact in fixtures: ${file_path}'
			assert !lower.ends_with('.bak'), 'unexpected backup artifact in fixtures: ${file_path}'
			assert !lower.ends_with('-wal'), 'unexpected sqlite WAL sidecar in fixtures: ${file_path}'
			assert !lower.ends_with('-shm'), 'unexpected sqlite SHM sidecar in fixtures: ${file_path}'
			digest := fixture_file_sha256(file_path) or { panic(err) }
			assert digest.len == 64
			baseline_hashes[file_path] = digest
		}
	}

	// Copy every fixture into an isolated temp directory, mutate the temp copy,
	// and verify every original committed fixture retains its exact SHA-256 hash.
	scratch := os.join_path(os.temp_dir(), 'veasel-fixture-immut-${uuid.new_v4().str()}')
	os.mkdir_all(scratch, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(scratch) or {} }

	for orig_path, orig_hash in baseline_hashes {
		raw := os.read_bytes(orig_path) or { panic(err) }
		copy_name := orig_path.replace('/', '_').replace('\\', '_')
		copy_path := os.join_path(scratch, copy_name)
		os.write_file_array(copy_path, raw) or { panic(err) }
		mut mutated := raw.clone()
		mutated << u8(`!`)
		os.write_file_array(copy_path, mutated) or { panic(err) }
		after_hash := fixture_file_sha256(orig_path) or { panic(err) }
		assert after_hash == orig_hash, 'fixture mutated in place: ${orig_path}'
	}
}

fn test_lint_arch_script_passes_on_repo_and_rejects_oversized_or_forbidden_dash_modules() {
	script_path := os.real_path(os.join_path('scripts', 'lint-arch.sh'))
	assert os.is_file(script_path), 'scripts/lint-arch.sh must exist'
	assert os.is_executable(script_path), 'scripts/lint-arch.sh must be executable'

	// 1. Real repository must pass lint-arch.sh cleanly.
	repo_res := os.exec(['bash', script_path])
	assert repo_res.exit_code == 0, 'scripts/lint-arch.sh failed on repo:\n${repo_res.output}'

	// 2. Synthetic isolated directory with a clean small module must pass.
	ok_dir := os.join_path(os.temp_dir(), 'veasel-lint-arch-ok-${uuid.new_v4().str()}')
	os.mkdir_all(ok_dir, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(ok_dir) or {} }
	os.write_file(os.join_path(ok_dir, 'clean_module.v'), 'module main\n\nfn clean_helper() int {\n\treturn 42\n}\n') or {
		panic(err)
	}
	ok_res := run_lint_arch_with_env(script_path, ok_dir, true)
	assert ok_res.exit_code == 0, 'expected clean dir to pass lint-arch:\n${ok_res.output}'

	// 3. Synthetic new non-test .v module exceeding 1200 lines MUST fail.
	big_dir := os.join_path(os.temp_dir(), 'veasel-lint-arch-big-${uuid.new_v4().str()}')
	os.mkdir_all(big_dir, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(big_dir) or {} }
	mut sb := strings.new_builder(20000)
	sb.write_string('module main\n')
	for i in 0 .. 1210 {
		sb.write_string('// filler line ${i}\n')
	}
	os.write_file(os.join_path(big_dir, 'oversized_new_module.v'), sb.str()) or { panic(err) }
	big_res := run_lint_arch_with_env(script_path, big_dir, true)
	assert big_res.exit_code != 0, 'expected oversized new module (>1200 lines) to fail lint-arch'
	assert big_res.output.contains('size-budget')

	// 4. Synthetic .v file containing forbidden em-dash or en-dash MUST fail.
	dash_dir := os.join_path(os.temp_dir(), 'veasel-lint-arch-dash-${uuid.new_v4().str()}')
	os.mkdir_all(dash_dir, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(dash_dir) or {} }
	em_dash := [u8(0xe2), 0x80, 0x94].bytestr()
	os.write_file(os.join_path(dash_dir, 'bad_dash.v'), 'module main\n\n// comment with ${em_dash} dash\n') or {
		panic(err)
	}
	dash_res := run_lint_arch_with_env(script_path, dash_dir, true)
	assert dash_res.exit_code != 0, 'expected forbidden em-dash to fail lint-arch'
	assert dash_res.output.contains('forbidden-dash')

	en_dash := [u8(0xe2), 0x80, 0x93].bytestr()
	os.write_file(os.join_path(dash_dir, 'bad_dash.v'), 'module main\n\n// range 1${en_dash}2\n') or {
		panic(err)
	}
	en_res := run_lint_arch_with_env(script_path, dash_dir, true)
	assert en_res.exit_code != 0, 'expected forbidden en-dash to fail lint-arch'
	assert en_res.output.contains('forbidden-dash')
}
