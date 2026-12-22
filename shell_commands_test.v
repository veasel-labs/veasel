module main

import context as vcontext
import os
import time
import uuid

$if windows {
	import strconv
}

fn test_approved_shell_sandbox_mode_parses_known_values() {
	assert approved_shell_sandbox_mode_from('') == .require
	assert approved_shell_sandbox_mode_from('auto') == .auto
	assert approved_shell_sandbox_mode_from('OFF') == .off
	assert approved_shell_sandbox_mode_from('require') == .require
	assert approved_shell_sandbox_mode_from('strict') == .require
	assert approved_shell_sandbox_mode_from('unknown-value') == .require
	assert approved_shell_sandbox_mode_label(.off) == 'off'
	assert approved_shell_sandbox_mode_label(.auto) == 'auto'
	assert approved_shell_sandbox_mode_label(.require) == 'require'
}

fn test_approved_shell_sandbox_defaults_to_fail_closed() {
	previous := os.getenv_opt(shell_sandbox_mode_env)
	defer {
		if value := previous {
			os.setenv(shell_sandbox_mode_env, value, true)
		} else {
			os.unsetenv(shell_sandbox_mode_env)
		}
	}
	os.unsetenv(shell_sandbox_mode_env)
	assert approved_shell_sandbox_mode() == .require
}

fn test_shell_review_sandbox_preview_matches_capabilities() {
	previous := os.getenv(shell_sandbox_mode_env)
	defer {
		if previous.len > 0 {
			os.setenv(shell_sandbox_mode_env, previous, true)
		} else {
			os.unsetenv(shell_sandbox_mode_env)
		}
	}
	previous_network := os.getenv(shell_sandbox_network_env)
	defer {
		if previous_network.len > 0 {
			os.setenv(shell_sandbox_network_env, previous_network, true)
		} else {
			os.unsetenv(shell_sandbox_network_env)
		}
	}
	os.unsetenv(shell_sandbox_network_env)
	os.setenv(shell_sandbox_mode_env, 'off', true)
	off := shell_review_sandbox_preview()
	assert off.mode == 'off'
	assert !off.will_wrap
	assert off.backend == 'none'
	assert off.network == 'none'
	os.setenv(shell_sandbox_mode_env, 'auto', true)
	preview := shell_review_sandbox_preview()
	assert preview.mode == 'auto'
	if shell_sandbox_bubblewrap_capability() {
		assert preview.will_wrap
		assert preview.backend == 'bubblewrap'
		assert preview.network == 'deny'
	} else if shell_sandbox_seatbelt_capability() {
		assert preview.will_wrap
		assert preview.backend == 'seatbelt'
		assert preview.network == 'deny'
	} else if shell_sandbox_windows_capability() {
		assert preview.will_wrap
		assert preview.backend == 'windows'
		assert preview.network == 'deny'
	} else {
		assert !preview.will_wrap
		assert preview.backend == 'none'
		assert preview.network == 'none'
	}
	os.setenv(shell_sandbox_network_env, 'allow', true)
	allowed := shell_review_sandbox_preview()
	if allowed.will_wrap {
		assert allowed.network == 'allow'
	} else {
		assert allowed.network == 'none'
	}
}

fn test_shell_sandbox_plan_fails_closed_without_explicit_opt_in() {
	// auto/off must never silently run unsandboxed.
	assert approved_shell_sandbox_plan(.auto, false, false) == .refuse
	assert approved_shell_sandbox_plan(.off, false, false) == .refuse
	assert approved_shell_sandbox_plan(.off, true, false) == .refuse
	assert approved_shell_sandbox_plan(.require, false, false) == .refuse
	assert approved_shell_sandbox_plan(.require, false, true) == .refuse
	assert approved_shell_sandbox_plan(.auto, true, false) == .wrap
	assert approved_shell_sandbox_plan(.require, true, false) == .wrap
	// Only the explicit opt-in plus auto/off allows an unsandboxed run.
	assert approved_shell_sandbox_plan(.auto, false, true) == .unsandboxed
	assert approved_shell_sandbox_plan(.off, true, true) == .unsandboxed
	assert approved_shell_sandbox_plan(.off, false, true) == .unsandboxed
	assert approved_shell_sandbox_plan(.auto, true, true) == .wrap
}

fn test_shell_unsandboxed_opt_in_requires_exact_token() {
	assert !shell_unsandboxed_opt_in_from('')
	assert !shell_unsandboxed_opt_in_from('1')
	assert !shell_unsandboxed_opt_in_from('true')
	assert !shell_unsandboxed_opt_in_from('yes')
	assert shell_unsandboxed_opt_in_from(shell_unsandboxed_opt_in_token)
	assert shell_unsandboxed_opt_in_from('  ${shell_unsandboxed_opt_in_token} ')
}

fn test_shell_sandbox_refusal_names_what_to_install() {
	assert shell_sandbox_install_hint('linux').contains('bubblewrap')
	assert shell_sandbox_install_hint('macos').contains('/usr/bin/sandbox-exec')
	assert shell_sandbox_install_hint('windows').contains('AppContainer')
	assert shell_sandbox_install_hint('plan9').contains('no Veasel sandbox backend')
	msg := approved_shell_sandbox_refusal('linux')
	assert msg.contains('bubblewrap')
	assert msg.contains(shell_sandbox_opt_in_env)
	assert msg.contains('no process was started')
}

fn test_shell_preview_reports_refusal_and_explicit_opt_in() {
	prev_mode := os.getenv(shell_sandbox_mode_env)
	prev_opt := os.getenv(shell_sandbox_opt_in_env)
	defer {
		if prev_mode.len > 0 {
			os.setenv(shell_sandbox_mode_env, prev_mode, true)
		} else {
			os.unsetenv(shell_sandbox_mode_env)
		}
		if prev_opt.len > 0 {
			os.setenv(shell_sandbox_opt_in_env, prev_opt, true)
		} else {
			os.unsetenv(shell_sandbox_opt_in_env)
		}
	}
	os.setenv(shell_sandbox_mode_env, 'off', true)
	os.unsetenv(shell_sandbox_opt_in_env)
	refused := shell_review_sandbox_preview()
	assert !refused.will_wrap
	assert !refused.unsandboxed
	assert refused.network == 'none'
	os.setenv(shell_sandbox_opt_in_env, shell_unsandboxed_opt_in_token, true)
	opted := shell_review_sandbox_preview()
	assert opted.unsandboxed
	assert opted.network == 'host'
	assert shell_unsandboxed_capability()
}

fn test_approved_shell_sandbox_network_flag_parses_allowlist() {
	assert !approved_shell_sandbox_network_allowed_from('')
	assert !approved_shell_sandbox_network_allowed_from('deny')
	assert approved_shell_sandbox_network_allowed_from('allow')
	assert approved_shell_sandbox_network_allowed_from('YES')
}

fn test_linux_shell_writable_scope_rejects_parent_escape_and_symlinks() {
	$if !linux {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-write-scope-${uuid.new_v4().str()}')
	child := os.join_path(root, 'child')
	sibling := os.join_path(root, 'sibling')
	external := '${root}-external'
	os.mkdir_all(child) or { panic(err) }
	os.mkdir_all(sibling) or { panic(err) }
	os.mkdir_all(external) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
		os.rmdir_all(external) or {}
	}
	canonical_root := os.real_path(root)
	canonical_child := os.real_path(child)
	assert validate_linux_shell_writable_scope(canonical_root, canonical_child) or { panic(err) } == canonical_child
	assert linux_shell_writable_scope_rejected(canonical_root, canonical_root)
	assert linux_shell_writable_scope_rejected(canonical_root, external)
	assert linux_shell_writable_scope_rejected(canonical_root, os.temp_dir())
	link := os.join_path(child, 'escape')
	os.symlink(sibling, link) or { panic(err) }
	assert linux_shell_writable_scope_rejected(canonical_root, link)
}

fn test_linux_sandbox_shell_path_falls_back_to_usr_bin_without_path_lookup() {
	$if !linux {
		return
	}
	resolved := linux_sandbox_shell_executable_path() or { panic(err) }
	assert os.is_executable(resolved)
	if !os.is_executable('/bin/sh') && os.is_executable('/usr/bin/sh') {
		assert resolved == '/usr/bin/sh'
	}
	if !os.is_executable('/usr/bin/sh') {
		return
	}
	selected := linux_sandbox_shell_executable_path_from(['/bin/sh-missing', '/usr/bin/sh']) or {
		panic(err)
	}
	assert selected == '/usr/bin/sh'
	assert linux_sandbox_shell_executable_path_from(['/bin/sh-missing']) or { '' } == ''
}

fn test_linux_bubblewrap_default_scope_rejects_symlink_to_broad_root() {
	$if !linux {
		return
	}
	link := os.join_path(os.temp_dir(), 'veasel-broad-root-${uuid.new_v4().str()}')
	os.symlink('/home', link) or { panic(err) }
	defer { os.rm(link) or {} }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 5 * time.second)
	defer { cancel() }
	result := run_linux_sandboxed_shell_command(mut turn_ctx, link, '.', ShellCommandSummary{
		command:         'printf unsafe-root-command-started'
		cwd:             '.'
		timeout_seconds: 2
	}, LinuxShellSandboxOptions{
		purpose:            'Delegated child command'
		fail_closed:        true
		filter_environment: true
		allow_network:      false
	})
	assert result.status == 'failed'
	assert result.output.contains('symbolic-link workspace root')
	assert !result.output.contains('unsafe-root-command-started')
}

fn linux_shell_writable_scope_rejected(root string, writable_root string) bool {
	_ := validate_linux_shell_writable_scope(root, writable_root) or { return true }
	return false
}

fn test_linux_bubblewrap_child_write_scope_keeps_parent_and_sibling_read_only() {
	$if !linux {
		return
	}
	if !bubblewrap_available() || !os.is_dir('/var/tmp') {
		return
	}
	parent := os.join_path('/var/tmp', 'veasel-child-sandbox-${uuid.new_v4().str()}')
	root := os.join_path(parent, 'parent-workspace')
	child := os.join_path(root, 'child-worktree')
	sibling := os.join_path(root, 'sibling-worktree')
	os.mkdir_all(child) or { panic(err) }
	os.mkdir_all(sibling) or { panic(err) }
	defer { os.rmdir_all(parent) or {} }
	protected_parent_file := os.join_path(root, 'parent.txt')
	protected_sibling_file := os.join_path(sibling, 'sibling.txt')
	os.write_file(protected_parent_file, 'parent-safe') or { panic(err) }
	os.write_file(protected_sibling_file, 'sibling-safe') or { panic(err) }
	os.symlink(sibling, os.join_path(child, 'escape')) or { panic(err) }
	canonical_root := os.real_path(root)
	canonical_child := os.real_path(child)
	command := 'printf child-ok > result.txt; if printf bad > "${protected_parent_file}" 2>/dev/null; then exit 31; fi; if printf bad > "${protected_sibling_file}" 2>/dev/null; then exit 32; fi; if printf bad > escape/sibling.txt 2>/dev/null; then exit 33; fi; if test -e /run/user; then exit 34; fi; printf scoped-ok'
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 10 * time.second)
	defer { cancel() }
	result := run_linux_sandboxed_shell_command_with_write_scope(mut turn_ctx, canonical_root,
		'child-worktree', ShellCommandSummary{
			command:         command
			cwd:             'child-worktree'
			timeout_seconds: 5
		}, LinuxShellSandboxOptions{
			purpose:            'Delegated child command'
			fail_closed:        true
			filter_environment: true
			allow_network:      false
		}, canonical_child)
	assert result.status == 'succeeded', result.output
	assert result.output.contains('scoped-ok')
	assert os.read_file(os.join_path(child, 'result.txt')) or { panic(err) } == 'child-ok'
	assert os.read_file(protected_parent_file) or { panic(err) } == 'parent-safe'
	assert os.read_file(protected_sibling_file) or { panic(err) } == 'sibling-safe'
}

fn test_linux_bubblewrap_rejects_hardlink_escape_before_process_start() {
	$if !linux {
		return
	}
	if !os.is_dir('/var/tmp') {
		return
	}
	parent := os.join_path('/var/tmp', 'veasel-hardlink-sandbox-${uuid.new_v4().str()}')
	root := os.join_path(parent, 'parent-workspace')
	child := os.join_path(root, 'child-worktree')
	os.mkdir_all(child) or { panic(err) }
	defer { os.rmdir_all(parent) or {} }
	protected_file := os.join_path(root, 'protected.txt')
	hardlink_alias := os.join_path(child, 'write-through.txt')
	os.write_file(protected_file, 'parent-safe') or { panic(err) }
	os.link(protected_file, hardlink_alias) or { panic(err) }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 5 * time.second)
	defer { cancel() }
	result := run_linux_sandboxed_shell_command_with_write_scope(mut turn_ctx, os.real_path(root),
		'child-worktree', ShellCommandSummary{
			command:         'printf unsafe-hardlink-write > write-through.txt; printf hardlink-command-started'
			cwd:             'child-worktree'
			timeout_seconds: 2
		}, LinuxShellSandboxOptions{
			purpose:            'Delegated child command'
			fail_closed:        true
			filter_environment: true
			allow_network:      false
		}, os.real_path(child))
	assert result.status == 'failed'
	assert result.output.contains('no process was started')
	assert !result.output.contains('hardlink-command-started')
	assert os.read_file(protected_file) or { panic(err) } == 'parent-safe'
}

fn test_shell_sandbox_bubblewrap_capability_is_false_when_disabled() {
	$if linux {
		previous := os.getenv(shell_sandbox_mode_env)
		defer {
			if previous.len == 0 {
				os.unsetenv(shell_sandbox_mode_env)
			} else {
				os.setenv(shell_sandbox_mode_env, previous, true)
			}
		}
		os.setenv(shell_sandbox_mode_env, 'off', true)
		assert !shell_sandbox_bubblewrap_capability()
	} $else {
		assert !shell_sandbox_bubblewrap_capability()
	}
}

fn test_shell_sandbox_seatbelt_capability_is_platform_honest() {
	$if macos {
		previous := os.getenv(shell_sandbox_mode_env)
		defer {
			if previous.len == 0 {
				os.unsetenv(shell_sandbox_mode_env)
			} else {
				os.setenv(shell_sandbox_mode_env, previous, true)
			}
		}
		os.setenv(shell_sandbox_mode_env, 'off', true)
		assert !shell_sandbox_seatbelt_capability()
		os.setenv(shell_sandbox_mode_env, 'auto', true)
		assert shell_sandbox_seatbelt_capability() == seatbelt_available()
	} $else {
		assert !shell_sandbox_seatbelt_capability()
		assert !seatbelt_available()
	}
}

fn test_shell_sandbox_windows_capability_is_platform_honest() {
	$if windows {
		previous := os.getenv(shell_sandbox_mode_env)
		defer {
			if previous.len == 0 {
				os.unsetenv(shell_sandbox_mode_env)
			} else {
				os.setenv(shell_sandbox_mode_env, previous, true)
			}
		}
		os.setenv(shell_sandbox_mode_env, 'off', true)
		assert !shell_sandbox_windows_capability()
		os.setenv(shell_sandbox_mode_env, 'auto', true)
		assert shell_sandbox_windows_capability() == windows_appcontainer_sandbox_available()
	} $else {
		assert !shell_sandbox_windows_capability()
	}
}

fn test_approved_shell_uses_bubblewrap_when_available() {
	$if !linux {
		return
	}
	if !bubblewrap_available() {
		return
	}
	previous_mode := os.getenv(shell_sandbox_mode_env)
	previous_network := os.getenv(shell_sandbox_network_env)
	defer {
		if previous_mode.len == 0 {
			os.unsetenv(shell_sandbox_mode_env)
		} else {
			os.setenv(shell_sandbox_mode_env, previous_mode, true)
		}
		if previous_network.len == 0 {
			os.unsetenv(shell_sandbox_network_env)
		} else {
			os.setenv(shell_sandbox_network_env, previous_network, true)
		}
	}
	os.unsetenv(shell_sandbox_mode_env)
	os.unsetenv(shell_sandbox_network_env)
	assert shell_sandbox_bubblewrap_capability()

	parent := os.join_path(os.temp_dir(), 'veasel-approved-sandbox-${uuid.new_v4().str()}')
	raw_root := os.join_path(parent, 'workspace')
	os.mkdir_all(parent) or { panic(err) }
	os.mkdir_all(raw_root) or { panic(err) }
	defer { os.rmdir_all(parent) or {} }
	root := canonical_workspace_root(raw_root) or { panic(err) }
	outside_secret := os.join_path(parent, 'outside-secret.txt')
	os.write_file(outside_secret, 'must stay hidden') or { panic(err) }

	result := run_approved_shell_command(root, ShellCommandSummary{
		command:         'touch sandbox-write.txt; test ! -e "${outside_secret}"; test ! -e /run/user; printf approved-sandbox-ok'
		cwd:             '.'
		timeout_seconds: 5
	})
	assert result.status == 'succeeded', result.output
	assert result.output.contains('approved-sandbox-ok')
	assert os.is_file(os.join_path(root, 'sandbox-write.txt'))
	assert os.read_file(outside_secret) or { panic(err) } == 'must stay hidden'
}

fn test_approved_shell_require_mode_fails_closed_without_pretending_success() {
	$if !linux {
		return
	}
	previous := os.getenv(shell_sandbox_mode_env)
	defer {
		if previous.len == 0 {
			os.unsetenv(shell_sandbox_mode_env)
		} else {
			os.setenv(shell_sandbox_mode_env, previous, true)
		}
	}
	os.unsetenv(shell_sandbox_mode_env)
	if bubblewrap_available() {
		assert shell_sandbox_bubblewrap_capability()
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-approved-require-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	result := run_approved_shell_command(root, ShellCommandSummary{
		command:         'printf must-not-run'
		cwd:             '.'
		timeout_seconds: 5
	})
	assert result.status == 'failed'
	assert result.output.contains('requires bubblewrap')
	assert !result.output.contains('must-not-run')
}

fn test_approved_shell_uses_seatbelt_when_available() {
	$if !macos {
		return
	}
	if !seatbelt_available() {
		return
	}
	previous_mode := os.getenv(shell_sandbox_mode_env)
	previous_network := os.getenv(shell_sandbox_network_env)
	defer {
		if previous_mode.len == 0 {
			os.unsetenv(shell_sandbox_mode_env)
		} else {
			os.setenv(shell_sandbox_mode_env, previous_mode, true)
		}
		if previous_network.len == 0 {
			os.unsetenv(shell_sandbox_network_env)
		} else {
			os.setenv(shell_sandbox_network_env, previous_network, true)
		}
	}
	os.unsetenv(shell_sandbox_mode_env)
	os.unsetenv(shell_sandbox_network_env)
	assert shell_sandbox_seatbelt_capability()

	parent := os.join_path(os.temp_dir(), 'veasel-approved-seatbelt-${uuid.new_v4().str()}')
	raw_root := os.join_path(parent, 'workspace')
	os.mkdir_all(parent) or { panic(err) }
	os.mkdir_all(raw_root) or { panic(err) }
	defer { os.rmdir_all(parent) or {} }
	root := canonical_workspace_root(raw_root) or { panic(err) }

	result := run_approved_shell_command(root, ShellCommandSummary{
		command:         'touch sandbox-write.txt; printf approved-seatbelt-ok'
		cwd:             '.'
		timeout_seconds: 5
	})
	assert result.status == 'succeeded', result.output
	assert result.output.contains('approved-seatbelt-ok')
	assert os.is_file(os.join_path(root, 'sandbox-write.txt'))
}

fn test_approved_shell_uses_windows_appcontainer_sandbox_when_available() {
	$if !windows {
		return
	}
	if !windows_appcontainer_sandbox_available() {
		return
	}
	previous_mode := os.getenv(shell_sandbox_mode_env)
	previous_network := os.getenv(shell_sandbox_network_env)
	defer {
		if previous_mode.len == 0 {
			os.unsetenv(shell_sandbox_mode_env)
		} else {
			os.setenv(shell_sandbox_mode_env, previous_mode, true)
		}
		if previous_network.len == 0 {
			os.unsetenv(shell_sandbox_network_env)
		} else {
			os.setenv(shell_sandbox_network_env, previous_network, true)
		}
	}
	os.unsetenv(shell_sandbox_mode_env)
	os.unsetenv(shell_sandbox_network_env)
	assert shell_sandbox_windows_capability()

	parent := os.join_path(os.temp_dir(), 'veasel-approved-windows-ac-${uuid.new_v4().str()}')
	raw_root := os.join_path(parent, 'workspace')
	outside := os.join_path(parent, 'outside')
	os.mkdir_all(parent) or { panic(err) }
	os.mkdir_all(raw_root) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer { os.rmdir_all(parent) or {} }
	root := canonical_workspace_root(raw_root) or { panic(err) }
	secret_env_name := 'VEASEL_TEST_INHERITED_SECRET'
	previous_secret := os.getenv(secret_env_name)
	os.setenv(secret_env_name, 'must-not-reach-child', true)
	defer {
		if previous_secret.len == 0 {
			os.unsetenv(secret_env_name)
		} else {
			os.setenv(secret_env_name, previous_secret, true)
		}
	}

	// Prefer workspace-file side effects over stdout: AppContainer stdio pipe
	// capture is unreliable on some hosts even when the command succeeds. Also
	// prove the child does not inherit an unrelated parent-process secret.
	result := run_approved_shell_command(root, ShellCommandSummary{
		command:         'echo approved-windows-ac-ok>sandbox-write.txt & if defined ${secret_env_name} (echo inherited>sandbox-env.txt) else (echo filtered>sandbox-env.txt) & echo approved-windows-output-marker'
		cwd:             '.'
		timeout_seconds: 5
	})
	assert result.status == 'succeeded', result.output
	if result.output.len > 0 {
		assert result.output.contains('approved-windows-output-marker'), result.output
	}
	written := os.read_file(os.join_path(root, 'sandbox-write.txt')) or { '' }
	assert written.contains('approved-windows-ac-ok'), written
	environment_result := os.read_file(os.join_path(root, 'sandbox-env.txt')) or { '' }
	assert environment_result.contains('filtered'), environment_result
	assert !environment_result.contains('inherited'), environment_result

	// Sibling path is not ACL-granted; AppContainer write must fail.
	denied := run_approved_shell_command(root, ShellCommandSummary{
		command:         'echo leak>..\\outside\\leak.txt'
		cwd:             '.'
		timeout_seconds: 5
	})
	assert denied.status == 'failed', denied.output
	assert !os.is_file(os.join_path(outside, 'leak.txt'))
}

fn test_approved_shell_windows_appcontainer_denies_network_by_default() {
	$if !windows {
		return
	}
	if !windows_appcontainer_sandbox_available() {
		return
	}
	previous_mode := os.getenv(shell_sandbox_mode_env)
	previous_network := os.getenv(shell_sandbox_network_env)
	defer {
		if previous_mode.len == 0 {
			os.unsetenv(shell_sandbox_mode_env)
		} else {
			os.setenv(shell_sandbox_mode_env, previous_mode, true)
		}
		if previous_network.len == 0 {
			os.unsetenv(shell_sandbox_network_env)
		} else {
			os.setenv(shell_sandbox_network_env, previous_network, true)
		}
	}
	os.unsetenv(shell_sandbox_mode_env)
	os.unsetenv(shell_sandbox_network_env)

	root := os.join_path(os.temp_dir(), 'veasel-approved-windows-net-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	// curl.exe is on PATH for Windows runners; without internetClient capability
	// the connect should fail and the || branch records NET_BLOCKED in-workspace.
	result := run_approved_shell_command(root, ShellCommandSummary{
		command:         'curl.exe -s -m 2 -o NUL http://1.1.1.1 && echo NET_OPEN>net-result.txt || echo NET_BLOCKED>net-result.txt'
		cwd:             '.'
		timeout_seconds: 10
	})
	assert result.status == 'succeeded', result.output
	net_result := os.read_file(os.join_path(root, 'net-result.txt')) or { '' }
	assert net_result.contains('NET_BLOCKED'), net_result
	assert !net_result.contains('NET_OPEN'), net_result
}

fn test_approved_shell_require_mode_uses_windows_appcontainer_or_fails_closed() {
	$if !windows {
		return
	}
	previous := os.getenv(shell_sandbox_mode_env)
	defer {
		if previous.len == 0 {
			os.unsetenv(shell_sandbox_mode_env)
		} else {
			os.setenv(shell_sandbox_mode_env, previous, true)
		}
	}
	os.setenv(shell_sandbox_mode_env, 'require', true)
	if windows_appcontainer_sandbox_available() {
		assert shell_sandbox_windows_capability()
		root := os.join_path(os.temp_dir(), 'veasel-approved-windows-require-ok-${uuid.new_v4().str()}')
		os.mkdir_all(root) or { panic(err) }
		defer { os.rmdir_all(root) or {} }
		result := run_approved_shell_command(root, ShellCommandSummary{
			command:         'echo require-windows-ac-ok>require-ok.txt'
			cwd:             '.'
			timeout_seconds: 5
		})
		assert result.status == 'succeeded', result.output
		written := os.read_file(os.join_path(root, 'require-ok.txt')) or { '' }
		assert written.contains('require-windows-ac-ok'), written
		return
	}
	assert !shell_sandbox_windows_capability()
	root := os.join_path(os.temp_dir(), 'veasel-approved-windows-require-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	result := run_approved_shell_command(root, ShellCommandSummary{
		command:         'echo must-not-run'
		cwd:             '.'
		timeout_seconds: 5
	})
	assert result.status == 'failed'
	assert result.output.contains('requires a Windows AppContainer sandbox')
	assert !result.output.contains('must-not-run')
}

fn test_shell_command_with_cancelled_context_never_starts() {
	root := os.join_path(os.temp_dir(), 'veasel-shell-pre-cancelled-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_cancel(mut background)
	cancel()
	result := run_approved_shell_command_with_context(mut turn_ctx, root, ShellCommandSummary{
		command:         'echo must-not-run > cancelled-effect.txt'
		cwd:             '.'
		timeout_seconds: 5
	}, true)
	assert result.status == 'cancelled', result.output
	assert !os.exists(os.join_path(root, 'cancelled-effect.txt'))
}

// Isolation for the C bridge: a flag already set before the call must
// terminate the job as cancelled, without the watcher involved.
fn test_windows_sandbox_runner_honors_preset_cancel_flag() {
	$if windows {
		if !windows_appcontainer_sandbox_available() {
			return
		}
		root := os.join_path(os.temp_dir(), 'veasel-shell-preset-cancel-${uuid.new_v4().str()}')
		os.mkdir_all(root) or { panic(err) }
		defer { os.rmdir_all(root) or {} }
		shell := os.getenv('COMSPEC')
		assert shell.len > 0
		env_block := windows_mcp_env_block(autonomous_shell_environment())
		mut cancel_flag := 1
		mut result := C.VeaselWinSandboxResult{}
		ok := C.veasel_win_run_sandboxed_shell_ex(shell.str,
			c'for /L %i in (1,1,200000000) do @rem veasel-cancel-spin', root.str,
			env_block.str, 30000, max_shell_command_output_bytes, 0, &cancel_flag, &result)
		defer { C.veasel_win_sandbox_result_free(&result) }
		assert ok != 0 && result.setup_failed == 0, 'sandboxed runner failed to start'
		assert result.cancelled != 0, 'preset cancel flag ignored (timed_out=${result.timed_out} exit=${result.exit_code})'
	}
}

fn test_shell_command_cancelled_mid_run_kills_process_group() {
	$if windows {
		if !windows_appcontainer_sandbox_available() {
			return
		}
	}
	root := os.join_path(os.temp_dir(), 'veasel-shell-mid-cancel-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_cancel(mut background)
	// Windows: cmd has no sleep builtin, loopback ping is unavailable
	// inside the AppContainer, and PowerShell dies on the filtered
	// environment. Mark that cmd reached the long-running loop, then
	// cancel only after the marker exists so process startup time does
	// not count against the process-group termination bound.
	mut command := 'sleep 5 && echo cancel-survived > cancelled-effect.txt'
	elapsed_limit := u64(4000)
	mut started_marker := ''
	mut cancel_marker := ''
	$if windows {
		command = 'echo running > command-started.txt & for /L %i in (1,1,200000000) do @rem veasel-cancel-spin & echo cancel-survived > cancelled-effect.txt'
		started_marker = os.join_path(root, 'command-started.txt')
		cancel_marker = os.join_path(root, 'cancel-requested-at.txt')
	}
	$if windows {
		spawn fn (cancel vcontext.CancelFn, marker string, cancel_marker_path string) {
			deadline := time.sys_mono_now() + u64(20 * time.second)
			for !os.exists(marker) && time.sys_mono_now() < deadline {
				time.sleep(20 * time.millisecond)
			}
			if os.exists(marker) {
				time.sleep(250 * time.millisecond)
			}
			os.write_file(cancel_marker_path, time.sys_mono_now().str()) or { panic(err) }
			cancel()
		}(cancel, started_marker, cancel_marker)
	} $else {
		spawn fn (cancel vcontext.CancelFn) {
			time.sleep(400 * time.millisecond)
			cancel()
		}(cancel)
	}
	started := time.sys_mono_now()
	result := run_approved_shell_command_with_context(mut turn_ctx, root, ShellCommandSummary{
		command:         command
		cwd:             '.'
		timeout_seconds: 30
	}, true)
	elapsed_ms := (time.sys_mono_now() - started) / time.millisecond
	assert result.status == 'cancelled', result.output
	$if windows {
		assert os.exists(started_marker), 'Windows shell never reached the long-running command before cancellation'
		cancel_requested_at := strconv.parse_uint(os.read_file(cancel_marker) or { panic(err) }, 10, 64) or {
			panic(err)
		}
		cancel_elapsed_ms := (time.sys_mono_now() - cancel_requested_at) / time.millisecond
		assert cancel_elapsed_ms < 7000
	} $else {
		assert elapsed_ms < elapsed_limit
	}
	// Give a leaked process group time to betray itself after the sleep.
	time.sleep(300 * time.millisecond)
	assert !os.exists(os.join_path(root, 'cancelled-effect.txt'))
}

fn test_macos_seatbelt_profile_denies_network_by_default() {
	denied := macos_seatbelt_profile(false)
	assert denied.contains('(deny default)')
	assert denied.contains('(param "WORKSPACE")')
	assert !denied.contains('(allow network-outbound)')
	allowed := macos_seatbelt_profile(true)
	assert allowed.contains('(allow network-outbound)')
}

fn test_approved_shell_environment_strips_secrets_and_preserves_toolchain() {
	env := {
		'PATH':                  '/usr/local/bin:/usr/bin:/bin'
		'HOME':                  '/home/dev'
		'TERM':                  'xterm-256color'
		'LANG':                  'en_US.UTF-8'
		'GOPATH':                '/home/dev/go'
		'VMODULES':              '/home/dev/.vmodules'
		'CARGO_HOME':            '/home/dev/.cargo'
		'NODE_ENV':              'development'
		'VEASEL_API_TOKEN':      'veasel-secret-token'
		'VEASEL_PROXY_TOKEN':    'proxy-secret-token'
		'OPENAI_API_KEY':        'sk-openai-test'
		'ANTHROPIC_API_KEY':     'sk-ant-test'
		'GEMINI_API_KEY':        'AIza-test'
		'OPENROUTER_API_KEY':    'sk-or-test'
		'MISTRAL_API_KEY':       'mistral-test'
		'DEEPSEEK_API_KEY':      'deepseek-test'
		'XAI_API_KEY':           'xai-test'
		'GITHUB_TOKEN':          'ghp_test1234'
		'GH_TOKEN':              'gho_test5678'
		'AWS_SECRET_ACCESS_KEY': 'aws-secret'
		'CUSTOM_DB_PASSWORD':    'db-pass'
		'MY_SERVICE_SECRET':     'svc-secret'
		'GITHUB_PAT':            'github_pat_12345'
		'AZURE_DEVOPS_PAT':      'ado-pat-67890'
		'DOCKER_AUTH_CONFIG':    '{"auths":{}}'
		'NPM_AUTH':              'npm-auth-value'
	}
	filtered := approved_shell_environment_from(env)

	// Developer toolchain vars remain intact
	assert filtered['PATH'] == '/usr/local/bin:/usr/bin:/bin'
	assert filtered['HOME'] == '/home/dev'
	assert filtered['TERM'] == 'xterm-256color'
	assert filtered['LANG'] == 'en_US.UTF-8'
	assert filtered['GOPATH'] == '/home/dev/go'
	assert filtered['VMODULES'] == '/home/dev/.vmodules'
	assert filtered['CARGO_HOME'] == '/home/dev/.cargo'
	assert filtered['NODE_ENV'] == 'development'

	// Veasel and provider secrets are stripped
	for secret_key in ['VEASEL_API_TOKEN', 'VEASEL_PROXY_TOKEN', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
		'GEMINI_API_KEY', 'OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'DEEPSEEK_API_KEY', 'XAI_API_KEY',
		'GITHUB_TOKEN', 'GH_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'CUSTOM_DB_PASSWORD', 'MY_SERVICE_SECRET',
		'GITHUB_PAT', 'AZURE_DEVOPS_PAT', 'DOCKER_AUTH_CONFIG', 'NPM_AUTH'] {
		assert secret_key !in filtered, 'expected ${secret_key} to be stripped from approved shell env'
	}
}

fn test_approved_shell_bubblewrap_strips_host_secrets_in_child_process() {
	$if !linux {
		return
	}
	if !bubblewrap_available() {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-bwrap-env-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	prev_veasel := os.getenv_opt('VEASEL_API_TOKEN')
	prev_openai := os.getenv_opt('OPENAI_API_KEY')
	prev_vmodules := os.getenv_opt('VMODULES')
	defer {
		if v := prev_veasel {
			os.setenv('VEASEL_API_TOKEN', v, true)
		} else {
			os.unsetenv('VEASEL_API_TOKEN')
		}
		if v := prev_openai {
			os.setenv('OPENAI_API_KEY', v, true)
		} else {
			os.unsetenv('OPENAI_API_KEY')
		}
		if v := prev_vmodules {
			os.setenv('VMODULES', v, true)
		} else {
			os.unsetenv('VMODULES')
		}
	}
	os.setenv('VEASEL_API_TOKEN', 'sentinel-veasel-token-12345', true)
	os.setenv('OPENAI_API_KEY', 'sentinel-openai-key-67890', true)
	os.setenv('VMODULES', '/tmp/test-vmodules', true)

	mut bg := vcontext.background()
	result := run_linux_sandboxed_shell_command(mut bg, os.real_path(root), '.', ShellCommandSummary{
		command:         'printf "VEASEL=%s OPENAI=%s VMODULES=%s\\n" "$VEASEL_API_TOKEN" "$OPENAI_API_KEY" "$VMODULES"'
		cwd:             '.'
		timeout_seconds: 10
	}, LinuxShellSandboxOptions{
		purpose:            'Approved shell execution'
		fail_closed:        true
		filter_environment: false
		allow_network:      false
	})
	if result.status == 'failed' && result.output.contains('bwrap:') {
		return
	}
	assert result.status == 'succeeded', result.output
	assert !result.output.contains('sentinel-veasel-token-12345'), result.output
	assert !result.output.contains('sentinel-openai-key-67890'), result.output
	assert result.output.contains('VMODULES=/tmp/test-vmodules'), result.output
}

fn test_bubblewrap_extra_bind_roots_resolves_managed_project_symlinks() {
	$if !linux {
		return
	}
	if !bubblewrap_available() {
		return
	}
	base := os.join_path(os.temp_dir(), 'veasel-bwrap-multi-${uuid.new_v4().str()}')
	ws_root := os.join_path(base, 'workspaces', 'proj')
	repo_a := os.join_path(base, 'repos', 'repo-a')
	outside := os.join_path(base, 'outside')
	os.mkdir_all(ws_root) or { panic(err) }
	os.mkdir_all(repo_a) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer { os.rmdir_all(base) or {} }

	os.write_file(os.join_path(repo_a, 'hello.txt'), 'from-repo-a\n') or { panic(err) }
	os.write_file(os.join_path(outside, 'secret.txt'), 'blocked\n') or { panic(err) }
	os.symlink(repo_a, os.join_path(ws_root, 'repo-a')) or { panic(err) }

	mut bg := vcontext.background()
	result := run_linux_sandboxed_shell_command(mut bg, os.real_path(ws_root), '.', ShellCommandSummary{
		command:         'cat repo-a/hello.txt'
		cwd:             '.'
		timeout_seconds: 10
	}, LinuxShellSandboxOptions{
		purpose:            'Approved shell execution'
		fail_closed:        true
		filter_environment: false
		allow_network:      false
		extra_bind_roots:   [os.real_path(repo_a)]
	})
	if result.status == 'failed' && result.output.contains('bwrap:') {
		return
	}
	assert result.status == 'succeeded', result.output
	assert result.output.contains('from-repo-a'), result.output
}
