module main

import os
import time

fn test_pty_service_spawn_io_tail_and_dispose() {
	tmp := os.join_path(os.temp_dir(), 'veasel-pty-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	mut svc := new_pty_service(fn [tmp] () string {
		return tmp
	}, tmp)

	// resolve_cwd enforces directory existence
	assert svc.resolve_cwd('') or { panic(err) } == tmp
	if _ := svc.resolve_cwd('does-not-exist') {
		assert false, 'expected error for missing cwd'
	}

	// Reject out-of-range maxSeconds
	if _ := svc.create(PtyCreateOptions{
		agent:           'sh'
		cmd:             'sh'
		has_max_seconds: true
		max_seconds:     0
	}) {
		assert false, 'expected range error for max_seconds=0'
	}

	// Real native PTY spawn (POSIX sh or Windows cmd) using interactive mode (no -c)
	mut cmd := '/bin/sh'
	$if windows {
		cmd = 'cmd.exe'
	}
	info := svc.create(PtyCreateOptions{
		agent: 'shell'
		cmd:   cmd
		cols:  100
		rows:  24
	}) or { panic(err) }
	assert info.id.len == 36
	assert info.cols == 100
	assert info.rows == 24
	assert svc.list().len == 1

	// Wait briefly for the interactive shell to initialize before writing
	time.sleep(100 * time.millisecond)
	$if windows {
		assert svc.write(info.id, 'echo hello-vulpi-pty\r\nexit\r\n')
	} $else {
		assert svc.write(info.id, 'printf "hello-vulpi-pty\\n"; exit\n')
	}

	// Wait briefly for PTY output and exit
	deadline := time.now().unix_milli() + 5000
	for time.now().unix_milli() < deadline {
		if svc.tail(info.id).contains('hello-vulpi-pty') {
			sessions := svc.list()
			if sessions.len == 1 && sessions[0].has_exit_code {
				break
			}
		}
		time.sleep(25 * time.millisecond)
	}
	assert svc.tail(info.id).contains('hello-vulpi-pty')
	assert svc.close(info.id)
	assert svc.list().len == 0
	svc.dispose()
}

fn test_pty_interactive_write_resize_and_signal() {
	$if !windows {
		tmp := os.join_path(os.temp_dir(), 'veasel-pty-rw-${os.getpid()}')
		os.mkdir_all(tmp) or { panic(err) }
		defer { os.rmdir_all(tmp) or {} }

		mut svc := new_pty_service(fn [tmp] () string {
			return tmp
		}, tmp)
		defer { svc.dispose() }

		info := svc.create(PtyCreateOptions{
			agent: 'shell'
			cmd:   '/bin/sh'
		}) or { panic(err) }

		time.sleep(100 * time.millisecond)
		assert svc.resize(info.id, 132, 40)
		assert svc.write(info.id, 'printf "GOT:%s\\n" "ping-pty"\n')

		deadline := time.now().unix_milli() + 5000
		for time.now().unix_milli() < deadline {
			if svc.tail(info.id).contains('GOT:ping-pty') {
				break
			}
			time.sleep(25 * time.millisecond)
		}
		assert svc.tail(info.id).contains('GOT:ping-pty')
	}
}

fn test_pty_shell_command_allowlist_and_flag_validation() {
	// Allowed interactive/login shells
	for shell_cmd in ['sh', 'bash', 'zsh', 'fish', 'pwsh', 'powershell', 'cmd.exe', 'nu', '/bin/sh',
		'/bin/bash', '/usr/bin/zsh', '/usr/local/bin/fish', '/opt/homebrew/bin/nu'] {
		resolved_cmd, resolved_args := validate_pty_shell_command_with_env(shell_cmd, [], '/bin/zsh') or {
			panic('expected ${shell_cmd} to be allowed, got: ${err.msg()}')
		}
		assert resolved_cmd == shell_cmd
		assert resolved_args.len == 0
	}

	// @shell resolves to user's $SHELL
	resolved_at, _ := validate_pty_shell_command_with_env('@shell', ['-l'], '/usr/bin/fish') or {
		panic('expected @shell to resolve to user shell: ${err.msg()}')
	}
	assert resolved_at == '/usr/bin/fish'

	// Custom $SHELL path is allowed when matching exactly
	custom_cmd, custom_args := validate_pty_shell_command_with_env('/opt/custom/bin/elvish',
		['--login'], '/opt/custom/bin/elvish') or {
		panic('expected configured user $SHELL to be allowed: ${err.msg()}')
	}
	assert custom_cmd == '/opt/custom/bin/elvish'
	assert custom_args == ['--login']

	// Reject arbitrary non-shell commands, untrusted paths, and traversal segments
	for bad_cmd in ['', 'curl', 'python3', 'node', '/bin/rm', '/usr/bin/env', '/tmp/evil/bash',
		'/tmp/sh', 'bash\0evil', 'sh\nid',
		'C:\\Program Files\\PowerShell\\..\\..\\..\\Users\\attacker\\pwsh.exe',
		'C:\\Windows\\System32\\WindowsPowerShell\\..\\attacker\\powershell.exe', '/usr/bin/../tmp/bash',
		'/bin/./sh'] {
		if _, _ := validate_pty_shell_command_with_env(bad_cmd, [], '/bin/zsh') {
			assert false, 'expected ${bad_cmd} to be rejected'
		}
	}

	// Reject command-execution or script-loading flags
	for bad_args in [['-c', 'id'], ['-lc', 'whoami'], ['/c', 'calc.exe'], ['/k', 'dir'],
		['-Command', 'Get-Process'], ['-EncodedCommand', 'SQBFAFgA'], ['--rcfile', '/tmp/evil'],
		['/tmp/script.sh'], ['-l\0']] {
		if _, _ := validate_pty_shell_command_with_env('/bin/bash', bad_args, '/bin/bash') {
			assert false, 'expected args ${bad_args} to be rejected'
		}
	}
}

fn test_pty_resolve_cwd_canonicalizes_and_rejects_null_bytes() {
	tmp := os.join_path(os.temp_dir(), 'veasel-pty-cwd-${os.getpid()}')
	real_dir := os.join_path(tmp, 'real')
	os.mkdir_all(real_dir) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	svc := new_pty_service(fn [tmp] () string {
		return tmp
	}, tmp)

	if _ := svc.resolve_cwd('${real_dir}\0evil') {
		assert false, 'expected NUL byte in cwd to be rejected'
	}
	assert svc.resolve_cwd(real_dir) or { panic(err) } == os.real_path(real_dir)

	$if !windows {
		link_dir := os.join_path(tmp, 'link')
		os.symlink(real_dir, link_dir) or { panic(err) }
		assert svc.resolve_cwd(link_dir) or { panic(err) } == os.real_path(real_dir)
	}
}
