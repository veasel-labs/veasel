module main

import net
import net.unix
import os
import time

@[heap]
pub struct ExtensionIpcListener {
pub:
	hook        string
	socket_path string
mut:
	closed        bool
	unix_listener &unix.StreamListener = unsafe { nil }
}

@[heap]
pub struct ExtensionIpcConn {
mut:
	closed    bool
	unix_conn &unix.StreamConn = unsafe { nil }
}

pub fn listen_extension_ipc(socket_path string) !&ExtensionIpcListener {
	os.rm(socket_path) or {}
	mut listener := unix.listen_stream(socket_path)!
	os.chmod(socket_path, 0o600) or {
		listener.close() or {}
		return err
	}
	return &ExtensionIpcListener{
		hook:          socket_path
		socket_path:   socket_path
		unix_listener: listener
	}
}

pub fn (mut l ExtensionIpcListener) accept(timeout time.Duration) !&ExtensionIpcConn {
	if l.closed || isnil(l.unix_listener) {
		return error('extension IPC listener is closed')
	}
	l.unix_listener.set_accept_timeout(timeout)
	conn := l.unix_listener.accept()!
	return &ExtensionIpcConn{
		unix_conn: conn
	}
}

pub fn (mut l ExtensionIpcListener) close() {
	if l.closed {
		return
	}
	l.closed = true
	if !isnil(l.unix_listener) {
		l.unix_listener.close() or {}
		l.unix_listener = unsafe { nil }
	}
	if l.socket_path.len > 0 {
		os.rm(l.socket_path) or {}
	}
}

pub fn (mut c ExtensionIpcConn) read_chunk(mut buf []u8, timeout time.Duration) !int {
	if c.closed || isnil(c.unix_conn) {
		return error('eof')
	}
	c.unix_conn.set_read_timeout(timeout)
	c.unix_conn.wait_for_read() or {
		if err.code() == net.err_timed_out_code || err.msg().contains('timed out') {
			return 0
		}
		return err
	}
	n := c.unix_conn.read(mut buf) or { return error('eof') }
	if n <= 0 {
		return error('eof')
	}
	return n
}

pub fn (mut c ExtensionIpcConn) write_all(bytes []u8) ! {
	if c.closed || isnil(c.unix_conn) {
		return error('extension IPC connection is closed')
	}
	written := c.unix_conn.write(bytes)!
	if written != bytes.len {
		return error('short write on extension IPC unix socket (${written} != ${bytes.len})')
	}
}

pub fn (mut c ExtensionIpcConn) shutdown() {
	if c.closed {
		return
	}
	c.closed = true
	if !isnil(c.unix_conn) {
		net.shutdown(c.unix_conn.sock.handle, how: .read_and_write)
	}
}

pub fn (mut c ExtensionIpcConn) close() {
	c.shutdown()
	if !isnil(c.unix_conn) {
		c.unix_conn.close() or {}
		c.unix_conn = unsafe { nil }
	}
}
