module main

import net
import time

@[heap]
pub struct ExtensionIpcListener {
pub:
	hook        string
	socket_path string
mut:
	closed       bool
	tcp_listener &net.TcpListener = unsafe { nil }
}

@[heap]
pub struct ExtensionIpcConn {
mut:
	closed   bool
	tcp_conn &net.TcpConn = unsafe { nil }
}

pub fn listen_extension_ipc(_socket_path string) !&ExtensionIpcListener {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0', net.ListenOptions{})!
	addr := listener.addr() or {
		listener.close() or {}
		return err
	}
	port := addr.port() or {
		listener.close() or {}
		return err
	}
	return &ExtensionIpcListener{
		hook:         'tcp://127.0.0.1:${port}'
		socket_path:  ''
		tcp_listener: listener
	}
}

pub fn (mut l ExtensionIpcListener) accept(timeout time.Duration) !&ExtensionIpcConn {
	if l.closed || isnil(l.tcp_listener) {
		return error('extension IPC listener is closed')
	}
	l.tcp_listener.set_accept_timeout(timeout)
	conn := l.tcp_listener.accept()!
	return &ExtensionIpcConn{
		tcp_conn: conn
	}
}

pub fn (mut l ExtensionIpcListener) close() {
	if l.closed {
		return
	}
	l.closed = true
	if !isnil(l.tcp_listener) {
		l.tcp_listener.close() or {}
		l.tcp_listener = unsafe { nil }
	}
}

pub fn (mut c ExtensionIpcConn) read_chunk(mut buf []u8, timeout time.Duration) !int {
	if c.closed || isnil(c.tcp_conn) {
		return error('eof')
	}
	c.tcp_conn.set_read_timeout(timeout)
	n := c.tcp_conn.read(mut buf) or {
		if err.code() == net.err_timed_out_code || err.msg().contains('timed out') {
			return 0
		}
		return error('eof')
	}
	if n <= 0 {
		return error('eof')
	}
	return n
}

pub fn (mut c ExtensionIpcConn) write_all(bytes []u8) ! {
	if c.closed || isnil(c.tcp_conn) {
		return error('extension IPC connection is closed')
	}
	written := c.tcp_conn.write(bytes)!
	if written != bytes.len {
		return error('short write on extension IPC tcp socket (${written} != ${bytes.len})')
	}
}

pub fn (mut c ExtensionIpcConn) shutdown() {
	if c.closed {
		return
	}
	c.closed = true
	if !isnil(c.tcp_conn) {
		net.shutdown(c.tcp_conn.sock.handle, how: .read_and_write)
	}
}

pub fn (mut c ExtensionIpcConn) close() {
	c.shutdown()
	if !isnil(c.tcp_conn) {
		c.tcp_conn.close() or {}
		c.tcp_conn = unsafe { nil }
	}
}
