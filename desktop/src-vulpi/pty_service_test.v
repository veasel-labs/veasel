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

	// Real native PTY spawn (POSIX sh or Windows cmd)
	mut cmd := '/bin/sh'
	mut args := ['-c', 'printf "hello-vulpi-pty\\n"; sleep 0.05']
	$if windows {
		cmd = 'cmd.exe'
		args = ['/c', 'echo hello-vulpi-pty']
	}
	info := svc.create(PtyCreateOptions{
		agent: 'shell'
		cmd:   cmd
		args:  args
		cols:  100
		rows:  24
	}) or { panic(err) }
	assert info.id.len == 36
	assert info.cols == 100
	assert info.rows == 24
	assert svc.list().len == 1

	// Wait briefly for PTY output and exit
	deadline := time.now().unix_milli() + 3000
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
			agent: 'cat'
			cmd:   '/bin/sh'
			args:  ['-c', 'read line; printf "GOT:%s\\n" "$line"']
		}) or { panic(err) }

		assert svc.resize(info.id, 132, 40)
		assert svc.write(info.id, 'ping-pty\n')

		deadline := time.now().unix_milli() + 3000
		for time.now().unix_milli() < deadline {
			if svc.tail(info.id).contains('GOT:ping-pty') {
				break
			}
			time.sleep(25 * time.millisecond)
		}
		assert svc.tail(info.id).contains('GOT:ping-pty')
	}
}
