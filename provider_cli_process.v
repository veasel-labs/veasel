module main

import os
import time

// Shared lifecycle for installed-CLI child processes. Every CLI runner spawns
// its process in its own process group (use_pgroup) so a cancel, deadline or
// timeout can take down the CLI AND the tools it spawned, never leaving the
// user's permissions running after the turn ended.

// CliCancelFn reports why a CLI turn must stop ('cancelled' or
// 'deadline_exceeded'), or none while the turn may continue. A nil value never
// cancels.
pub type CliCancelFn = fn () ?string

const cli_process_term_grace = 300 * time.millisecond

fn cli_cancel_reason(cancel CliCancelFn) ?string {
	if cancel == unsafe { nil } {
		return none
	}
	return cancel()
}

// cli_terminate_process stops the CLI and its whole process group: SIGTERM,
// a bounded grace, SIGKILL to the group (descendants included), then reap. It
// is safe to call on an already-exited process.
fn cli_terminate_process(mut process os.Process) {
	$if windows {
		if process.is_alive() {
			process.signal_pgkill()
			process.wait()
		}
		process.close()
	} $else {
		if process.stdio_fd.len > 0 && process.stdio_fd[0] != -1 {
			os.fd_close(process.stdio_fd[0])
			process.stdio_fd[0] = -1
		}
		if process.is_alive() {
			process.signal_term()
			deadline := time.now().add(cli_process_term_grace)
			for process.is_alive() && time.now() < deadline {
				time.sleep(10 * time.millisecond)
			}
		}
		// The leader may already have exited while descendants still run in
		// its group; the group id equals the leader pid (use_pgroup).
		cli_kill_process_group(process.pid)
		if process.is_alive() {
			process.signal_kill()
		}
		process.wait()
		process.close()
	}
}

// The native agent may log warnings to its separate pipe before writing a
// protocol response. Leave the bytes out of the journal and keep draining so
// that a full stderr pipe cannot block protocol and cancellation progress.
// Returns the total number of bytes drained so callers can treat stderr output
// as liveness/activity for idle-timeout tracking.
fn discard_cli_stderr(mut process os.Process) int {
	mut total := 0
	for _ in 0 .. 16 {
		chunk := process.stderr_read()
		if chunk.len == 0 {
			break
		}
		total += chunk.len
	}
	return total
}

const max_cli_stderr_tail_bytes = 512

fn drain_cli_stderr_tail(mut process os.Process, prev_tail string) (int, string) {
	mut total := 0
	mut tail := prev_tail
	for _ in 0 .. 16 {
		chunk := process.stderr_read()
		if chunk.len == 0 {
			break
		}
		total += chunk.len
		tail += chunk
		if tail.len > max_cli_stderr_tail_bytes * 2 {
			tail = tail[tail.len - max_cli_stderr_tail_bytes..]
		}
	}
	if tail.len > max_cli_stderr_tail_bytes {
		tail = tail[tail.len - max_cli_stderr_tail_bytes..]
	}
	return total, tail
}

fn sanitize_cli_stderr_excerpt(raw string) string {
	mut out := []u8{cap: raw.len}
	mut last_space := true
	for b in raw.bytes() {
		if b == `\r` || b == `\n` || b == `\t` || b == ` ` {
			if !last_space {
				out << ` `
				last_space = true
			}
			continue
		}
		if b >= 32 && b < 127 {
			out << b
			last_space = false
		}
	}
	trimmed := out.bytestr().trim_space()
	if trimmed.len > 240 {
		return trimmed[trimmed.len - 240..]
	}
	return trimmed
}

fn format_cli_premature_exit_error(prefix string, exit_code int, stderr_tail string) string {
	excerpt := sanitize_cli_stderr_excerpt(stderr_tail)
	if excerpt.len > 0 && exit_code != 0 {
		return '${prefix} (exit ${exit_code}: ${excerpt})'
	}
	if excerpt.len > 0 {
		return '${prefix} (${excerpt})'
	}
	if exit_code != 0 {
		return '${prefix} (exit ${exit_code})'
	}
	return prefix
}
