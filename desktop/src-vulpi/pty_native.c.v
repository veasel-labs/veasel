module main

import sync

#insert "pty_posix_helper.h"
#insert "pty_windows_helper.h"

fn C.veasel_pty_spawn(cmd &char, argv &&char, cwd &char, cols int, rows int, out_master &int, out_pid &int) int
fn C.veasel_pty_resize(master_fd int, cols int, rows int) int
fn C.veasel_pty_read(master_fd int, buf voidptr, cap int) int
fn C.veasel_pty_write(master_fd int, buf voidptr, len int) int
fn C.veasel_pty_wait(pid int) int
fn C.veasel_pty_signal(pid int, sig int) int
fn C.veasel_pty_close_fd(fd int)

struct C.VeaselWinPty {}

fn C.veasel_win_pty_spawn(cmdline &char, cwd &char, cols int, rows int) &C.VeaselWinPty
fn C.veasel_win_pty_read(ctx &C.VeaselWinPty, buf voidptr, cap int) int
fn C.veasel_win_pty_write(ctx &C.VeaselWinPty, buf voidptr, len int) int
fn C.veasel_win_pty_resize(ctx &C.VeaselWinPty, cols int, rows int) int
fn C.veasel_win_pty_wait(ctx &C.VeaselWinPty) int
fn C.veasel_win_pty_kill(ctx &C.VeaselWinPty) int
fn C.veasel_win_pty_close(ctx &C.VeaselWinPty)

struct NativePtyHandle {
mut:
	mu        &sync.Mutex = sync.new_mutex()
	closed    bool
	master_fd int             = -1
	pid       int             = -1
	win_ctx   &C.VeaselWinPty = unsafe { nil }
}

fn quote_windows_arg(arg string) string {
	if arg.len > 0 && !arg.contains(' ') && !arg.contains('\t') && !arg.contains('"') {
		return arg
	}
	escaped := arg.replace('"', '\\"')
	return '"${escaped}"'
}

fn build_windows_cmdline(cmd string, args []string) string {
	mut parts := []string{cap: args.len + 1}
	parts << quote_windows_arg(cmd)
	for a in args {
		parts << quote_windows_arg(a)
	}
	return parts.join(' ')
}

fn native_pty_spawn(cmd string, args []string, cwd string, cols int, rows int) !&NativePtyHandle {
	$if windows {
		cmdline := build_windows_cmdline(cmd, args)
		ctx := C.veasel_win_pty_spawn(cmdline.str, cwd.str, cols, rows)
		if ctx == unsafe { nil } {
			return error('failed to spawn windows conpty for ${cmd}')
		}
		return &NativePtyHandle{
			win_ctx: ctx
		}
	} $else {
		mut c_argv := []&char{cap: args.len + 2}
		c_argv << cmd.str
		for a in args {
			c_argv << a.str
		}
		c_argv << unsafe { &char(nil) }
		mut master := int(-1)
		mut pid := int(-1)
		rc := C.veasel_pty_spawn(cmd.str, c_argv.data, cwd.str, cols, rows, &master, &pid)
		if rc != 0 || master < 0 || pid <= 0 {
			return error('failed to spawn pty for ${cmd} (rc=${rc})')
		}
		return &NativePtyHandle{
			master_fd: master
			pid:       pid
		}
	}
}

fn (mut h NativePtyHandle) read_chunk(mut buf []u8) int {
	$if windows {
		h.mu.lock()
		if h.closed || h.win_ctx == unsafe { nil } {
			h.mu.unlock()
			return -1
		}
		ctx := h.win_ctx
		h.mu.unlock()
		return C.veasel_win_pty_read(ctx, buf.data, buf.len)
	} $else {
		h.mu.lock()
		if h.closed || h.master_fd < 0 {
			h.mu.unlock()
			return -1
		}
		fd := h.master_fd
		h.mu.unlock()
		return C.veasel_pty_read(fd, buf.data, buf.len)
	}
}

fn (mut h NativePtyHandle) write_bytes(data []u8) bool {
	h.mu.lock()
	defer {
		h.mu.unlock()
	}
	if h.closed {
		return false
	}
	$if windows {
		if h.win_ctx == unsafe { nil } {
			return false
		}
		if data.len == 0 {
			return true
		}
		return C.veasel_win_pty_write(h.win_ctx, data.data, data.len) == 0
	} $else {
		if h.master_fd < 0 {
			return false
		}
		if data.len == 0 {
			return true
		}
		return C.veasel_pty_write(h.master_fd, data.data, data.len) == 0
	}
}

fn (mut h NativePtyHandle) resize(cols int, rows int) bool {
	h.mu.lock()
	defer {
		h.mu.unlock()
	}
	if h.closed {
		return false
	}
	$if windows {
		if h.win_ctx == unsafe { nil } {
			return false
		}
		return C.veasel_win_pty_resize(h.win_ctx, cols, rows) == 0
	} $else {
		if h.master_fd < 0 {
			return false
		}
		return C.veasel_pty_resize(h.master_fd, cols, rows) == 0
	}
}

fn (mut h NativePtyHandle) send_signal(sig_name string) bool {
	if sig_name == 'int' {
		return h.write_bytes([u8(0x03)])
	}
	h.mu.lock()
	defer {
		h.mu.unlock()
	}
	if h.closed {
		return false
	}
	$if windows {
		if h.win_ctx == unsafe { nil } {
			return false
		}
		return C.veasel_win_pty_kill(h.win_ctx) == 0
	} $else {
		if h.pid <= 0 {
			return false
		}
		sig := match sig_name {
			'term' { 15 } // SIGTERM
			else { 9 } // SIGKILL
		}
		return C.veasel_pty_signal(h.pid, sig) == 0
	}
}

fn (mut h NativePtyHandle) wait_exit() int {
	$if windows {
		h.mu.lock()
		if h.closed || h.win_ctx == unsafe { nil } {
			h.mu.unlock()
			return -1
		}
		ctx := h.win_ctx
		h.mu.unlock()
		return C.veasel_win_pty_wait(ctx)
	} $else {
		h.mu.lock()
		if h.closed || h.pid <= 0 {
			h.mu.unlock()
			return -1
		}
		pid := h.pid
		h.mu.unlock()
		return C.veasel_pty_wait(pid)
	}
}

fn (mut h NativePtyHandle) close_handle() {
	h.mu.lock()
	if h.closed {
		h.mu.unlock()
		return
	}
	h.closed = true
	$if windows {
		ctx := h.win_ctx
		h.win_ctx = unsafe { nil }
		h.mu.unlock()
		if ctx != unsafe { nil } {
			C.veasel_win_pty_close(ctx)
		}
	} $else {
		fd := h.master_fd
		h.master_fd = -1
		h.mu.unlock()
		if fd >= 0 {
			C.veasel_pty_close_fd(fd)
		}
	}
}
