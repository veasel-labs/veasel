module main

import json2
import sync
import time

// MainThread proxy IDs (sidecar -> Veasel)
pub const main_thread_commands_rpc_id = u8(1)
pub const main_thread_documents_rpc_id = u8(2)
pub const main_thread_diagnostics_rpc_id = u8(3)
pub const main_thread_message_service_rpc_id = u8(4)
pub const main_thread_output_service_rpc_id = u8(5)
pub const main_thread_extension_service_rpc_id = u8(6)

// ExtHost actor IDs (Veasel -> sidecar)
pub const ext_host_extension_service_rpc_id = u8(10)
pub const ext_host_commands_rpc_id = u8(11)
pub const ext_host_documents_and_editors_rpc_id = u8(12)
pub const ext_host_documents_rpc_id = u8(13)
pub const ext_host_configuration_rpc_id = u8(14)
pub const ext_host_workspace_rpc_id = u8(15)

const default_exthost_rpc_timeout = 10 * time.second
const exthost_io_poll_interval = 50 * time.millisecond
const exthost_outgoing_queue_cap = 256

pub type MainThreadRequestHandler = fn (rpc_id u8, method string, args_json string) !string

pub struct Utf8TextPoint {
pub:
	line     int
	byte_col int
}

// utf8_point_to_utf16_point converts a 0-based (line, UTF-8 byte column) into
// VS Code / LSP 0-based (line, UTF-16 code unit column).
pub fn utf8_point_to_utf16_point(text string, line int, byte_col int) !Utf16Point {
	rope := new_rope(text)!
	byte_off := rope.point_to_byte(TextPoint{
		line: line
		col:  byte_col
	})!
	return rope.byte_to_utf16_point(byte_off)
}

// utf16_point_to_utf8_point converts a VS Code / LSP 0-based (line, UTF-16 code
// unit column) into a 0-based (line, UTF-8 byte column).
pub fn utf16_point_to_utf8_point(text string, line int, utf16_col int) !Utf8TextPoint {
	rope := new_rope(text)!
	byte_off := rope.utf16_point_to_byte(Utf16Point{
		line: line
		col:  utf16_col
	})!
	pt := rope.byte_to_point(byte_off)!
	return Utf8TextPoint{
		line:     pt.line
		byte_col: pt.col
	}
}

// utf8_line_byte_col_to_utf16_col converts a UTF-8 byte column within a single
// line string to a UTF-16 code-unit column.
pub fn utf8_line_byte_col_to_utf16_col(line_text string, byte_col int) int {
	limit := if byte_col < 0 {
		0
	} else if byte_col > line_text.len {
		line_text.len
	} else {
		byte_col
	}
	mut u16_units := 0
	mut i := 0
	for i < limit {
		b := line_text[i]
		if b < 0x80 {
			u16_units++
			i++
		} else if b < 0xe0 {
			u16_units++
			i += 2
		} else if b < 0xf0 {
			u16_units++
			i += 3
		} else {
			u16_units += 2
			i += 4
		}
	}
	return u16_units
}

// utf16_line_col_to_utf8_byte_col converts a UTF-16 code-unit column within a
// single line string to a UTF-8 byte column (clamped to line bounds).
pub fn utf16_line_col_to_utf8_byte_col(line_text string, utf16_col int) int {
	if utf16_col <= 0 || line_text.len == 0 {
		return 0
	}
	mut u16_units := 0
	mut i := 0
	for i < line_text.len && u16_units < utf16_col {
		b := line_text[i]
		step := if b < 0x80 {
			1
		} else if b < 0xe0 {
			2
		} else if b < 0xf0 {
			3
		} else {
			4
		}
		u16_step := if step == 4 { 2 } else { 1 }
		if u16_units + u16_step > utf16_col {
			break
		}
		if i + step > line_text.len {
			break
		}
		u16_units += u16_step
		i += step
	}
	return i
}

// ============================================================================
// HostSync FIFO Framer & RPC Multiplexer over 13-byte BE PersistentProtocol
// ============================================================================

struct ExthostHandshakeInfo {
	ready   bool
	runtime string
	pid     int
}

@[heap]
pub struct ExtensionRpcBridge {
	expected_auth string
	handler       MainThreadRequestHandler = unsafe { nil }
mut:
	owner          &ExtensionHostManager = unsafe { nil }
	conn           &ExtensionIpcConn
	mu             &sync.Mutex = sync.new_mutex()
	write_mu       &sync.Mutex = sync.new_mutex()
	outgoing_queue [][]u8
	out_notify     chan bool
	handshake_chan chan bool
	workers        &sync.WaitGroup = sync.new_waitgroup()
	pending        map[u32]chan ExtensionRpcMessage
	next_req       u32 = 1
	next_frame_id  u32 = 1
	last_recv_id   u32
	remote_ack     u32
	handshake_ok   bool
	handshake_err  string
	child_pid      int
	child_runtime  string
	stop_requested bool
	closed         bool
}

pub fn new_extension_rpc_bridge(conn &ExtensionIpcConn, expected_auth string, handler MainThreadRequestHandler) &ExtensionRpcBridge {
	mut bridge := &ExtensionRpcBridge{
		expected_auth:  expected_auth
		handler:        handler
		conn:           unsafe { conn }
		mu:             sync.new_mutex()
		write_mu:       sync.new_mutex()
		outgoing_queue: [][]u8{}
		out_notify:     chan bool{cap: 1}
		handshake_chan: chan bool{cap: 1}
		workers:        sync.new_waitgroup()
		pending:        map[u32]chan ExtensionRpcMessage{}
	}
	bridge.workers.add(2)
	spawn exthost_writer_loop(mut bridge)
	spawn exthost_reader_loop(mut bridge)
	return bridge
}

pub fn (mut b ExtensionRpcBridge) wait_for_handshake(timeout time.Duration) ! {
	select {
		ok := <-b.handshake_chan {
			if !ok {
				b.mu.lock()
				msg := if b.handshake_err.len > 0 {
					b.handshake_err
				} else {
					'extension host handshake failed'
				}
				b.mu.unlock()
				return error(msg)
			}
			return
		}
		timeout {
			return error('timed out waiting for extension host IPC handshake')
		}
	}
}

pub fn (mut b ExtensionRpcBridge) is_open() bool {
	b.mu.lock()
	defer {
		b.mu.unlock()
	}
	return !b.closed && !b.stop_requested
}

fn (mut b ExtensionRpcBridge) enqueue_raw_frame(wire []u8) ! {
	b.mu.lock()
	if b.closed || b.stop_requested {
		b.mu.unlock()
		return error('extension host bridge is closed')
	}
	if b.outgoing_queue.len >= exthost_outgoing_queue_cap {
		b.mu.unlock()
		return error('extension host outgoing queue is full')
	}
	b.outgoing_queue << wire
	b.mu.unlock()
	b.out_notify.try_push(true)
}

fn (mut b ExtensionRpcBridge) queue_regular_payload(payload []u8) ! {
	b.mu.lock()
	if b.closed || b.stop_requested {
		b.mu.unlock()
		return error('extension host bridge is closed')
	}
	if b.outgoing_queue.len >= exthost_outgoing_queue_cap {
		b.mu.unlock()
		return error('extension host outgoing queue is full')
	}
	frame_id := b.next_frame_id
	ack := b.last_recv_id
	frame := new_regular_extension_frame(frame_id, ack, payload)
	wire := encode_extension_frame(frame) or {
		b.mu.unlock()
		return err
	}
	b.next_frame_id++
	b.outgoing_queue << wire
	b.mu.unlock()
	b.out_notify.try_push(true)
}

fn (mut b ExtensionRpcBridge) queue_ack(ack_id u32) {
	wire := encode_extension_frame(new_ack_extension_frame(ack_id)) or { return }
	b.enqueue_raw_frame(wire) or {}
}

pub fn (mut b ExtensionRpcBridge) send_keep_alive() ! {
	wire := encode_extension_frame(new_keep_alive_extension_frame())!
	b.enqueue_raw_frame(wire)!
}

pub fn (mut b ExtensionRpcBridge) call(rpc_id u8, method string, args_json string, timeout time.Duration) !ExtensionRpcMessage {
	cancel_ch := chan bool{cap: 1}
	return b.call_internal(rpc_id, method, args_json, false, timeout, cancel_ch)
}

pub fn (mut b ExtensionRpcBridge) call_cancellable(rpc_id u8, method string, args_json string, timeout time.Duration, cancel_ch chan bool) !ExtensionRpcMessage {
	return b.call_internal(rpc_id, method, args_json, true, timeout, cancel_ch)
}

fn (mut b ExtensionRpcBridge) call_internal(rpc_id u8, method string, args_json string, cancellable bool, timeout time.Duration, cancel_ch chan bool) !ExtensionRpcMessage {
	resp_ch := chan ExtensionRpcMessage{cap: 1}
	b.mu.lock()
	if b.closed || b.stop_requested {
		b.mu.unlock()
		return error('extension host bridge is closed')
	}
	req_id := b.next_req
	b.next_req++
	b.pending[req_id] = resp_ch
	b.mu.unlock()

	rpc_msg := new_rpc_request_json_args(req_id, rpc_id, method, args_json, cancellable)
	payload := encode_extension_rpc_message(rpc_msg) or {
		b.remove_pending(req_id)
		return err
	}
	b.queue_regular_payload(payload) or {
		b.remove_pending(req_id)
		return err
	}

	eff_timeout := if timeout > 0 { timeout } else { default_exthost_rpc_timeout }
	deadline := time.now().add(eff_timeout)
	mut cancel_sent := false
	for {
		remaining := deadline - time.now()
		if remaining <= 0 {
			if cancellable && !cancel_sent {
				b.send_cancel(req_id)
			}
			b.remove_pending(req_id)
			return error('extension host RPC "${method}" timed out')
		}
		if cancellable && !cancel_sent {
			select {
				reply := <-resp_ch {
					return b.unwrap_rpc_reply(reply)
				}
				_ := <-cancel_ch {
					cancel_sent = true
					b.send_cancel(req_id)
					// Allow a brief grace window for the cancelled reply or error, else fail closed.
					select {
						reply := <-resp_ch {
							return b.unwrap_rpc_reply(reply)
						}
						300 * time.millisecond {
							b.remove_pending(req_id)
							return error('extension host RPC "${method}" cancelled')
						}
					}
				}
				remaining {
					b.send_cancel(req_id)
					b.remove_pending(req_id)
					return error('extension host RPC "${method}" timed out')
				}
			}
		} else {
			select {
				reply := <-resp_ch {
					return b.unwrap_rpc_reply(reply)
				}
				remaining {
					b.remove_pending(req_id)
					return error('extension host RPC "${method}" timed out')
				}
			}
		}
	}
	return error('extension host RPC "${method}" failed')
}

fn (mut b ExtensionRpcBridge) send_cancel(req_id u32) {
	payload := encode_extension_rpc_message(new_rpc_cancel(req_id)) or { return }
	b.queue_regular_payload(payload) or {}
}

fn (mut b ExtensionRpcBridge) remove_pending(req_id u32) {
	b.mu.lock()
	b.pending.delete(req_id)
	b.mu.unlock()
}

fn (b &ExtensionRpcBridge) unwrap_rpc_reply(reply ExtensionRpcMessage) !ExtensionRpcMessage {
	if reply.msg_type == .reply_err_error {
		mut msg := reply.json_str
		if fields := json2.decode[map[string]json2.Any](reply.json_str) {
			if m := fields['message'] {
				if m is string && (m as string).len > 0 {
					msg = m as string
				}
			}
		}
		return error(msg)
	}
	if reply.msg_type == .reply_err_empty {
		return error('extension host RPC failed')
	}
	return reply
}

pub fn (mut b ExtensionRpcBridge) close() {
	b.mu.lock()
	if b.closed {
		b.mu.unlock()
		return
	}
	b.stop_requested = true
	b.closed = true
	b.outgoing_queue.clear()
	mut pending_copy := map[u32]chan ExtensionRpcMessage{}
	for req_id, ch in b.pending {
		pending_copy[req_id] = ch
	}
	b.pending.clear()
	b.mu.unlock()

	// Send disconnect frame best-effort before closing socket.
	disconnect_wire := encode_extension_frame(ExtensionFrame{
		msg_type: .disconnect
		id:       0
		ack:      0
		payload:  []u8{}
	}) or { []u8{} }
	if disconnect_wire.len > 0 {
		b.write_mu.lock()
		b.conn.write_all(disconnect_wire) or {}
		b.write_mu.unlock()
	}

	b.out_notify.try_push(true)
	b.conn.shutdown()

	for req_id, ch in pending_copy {
		err_msg := new_rpc_reply_err_error(req_id, '{"\$isError":true,"name":"Error","message":"extension host closed"}')
		select {
			ch <- err_msg {
			}
			else {
			}
		}
	}
	b.signal_handshake(false, 'extension host closed')
	b.workers.wait()
	b.conn.close()
}

fn (mut b ExtensionRpcBridge) signal_handshake(ok bool, err_msg string) {
	b.mu.lock()
	already := b.handshake_ok || b.handshake_err.len > 0
	if ok {
		b.handshake_ok = true
	} else if !already {
		b.handshake_err = err_msg
	}
	b.mu.unlock()
	if !already {
		select {
			b.handshake_chan <- ok {
			}
			else {
			}
		}
	}
}

fn exthost_writer_loop(mut b ExtensionRpcBridge) {
	defer {
		b.workers.done()
	}
	for {
		mut batch := [][]u8{}
		b.mu.lock()
		if b.closed || b.stop_requested {
			b.mu.unlock()
			break
		}
		if b.outgoing_queue.len > 0 {
			batch = b.outgoing_queue.clone()
			b.outgoing_queue.clear()
		}
		b.mu.unlock()

		if batch.len == 0 {
			select {
				_ := <-b.out_notify {
					continue
				}
				25 * time.millisecond {
					continue
				}
			}
		}

		mut failed := false
		for wire in batch {
			b.write_mu.lock()
			b.conn.write_all(wire) or {
				b.write_mu.unlock()
				b.mu.lock()
				b.stop_requested = true
				b.outgoing_queue.clear()
				b.mu.unlock()
				failed = true
				break
			}
			b.write_mu.unlock()
		}
		if failed {
			break
		}
	}
}

fn exthost_reader_loop(mut b ExtensionRpcBridge) {
	defer {
		b.workers.done()
		b.mark_reader_stopped()
	}
	mut decoder := new_extension_frame_decoder(default_max_extension_frame_size)
	mut buf := []u8{len: 16384}
	for {
		b.mu.lock()
		stop := b.stop_requested || b.closed
		b.mu.unlock()
		if stop {
			break
		}
		n := b.conn.read_chunk(mut buf, exthost_io_poll_interval) or {
			b.signal_handshake(false, 'extension host disconnected before handshake')
			break
		}
		if n == 0 {
			continue
		}
		frames := decoder.feed(buf[..n]) or {
			b.signal_handshake(false, 'extension host frame decode error: ${err.msg()}')
			break
		}
		for frame in frames {
			b.handle_incoming_frame(frame)
		}
	}
}

fn (mut b ExtensionRpcBridge) mark_reader_stopped() {
	b.mu.lock()
	b.stop_requested = true
	mut pending_copy := map[u32]chan ExtensionRpcMessage{}
	for req_id, ch in b.pending {
		pending_copy[req_id] = ch
	}
	b.pending.clear()
	b.mu.unlock()
	for req_id, ch in pending_copy {
		err_msg := new_rpc_reply_err_error(req_id, '{"\$isError":true,"name":"Error","message":"extension host connection closed"}')
		select {
			ch <- err_msg {
			}
			else {
			}
		}
	}
}

fn (mut b ExtensionRpcBridge) handle_incoming_frame(frame ExtensionFrame) {
	match frame.msg_type {
		.control {
			raw := frame.payload.bytestr()
			fields := json2.decode[map[string]json2.Any](raw) or {
				b.signal_handshake(false, 'invalid extension host handshake payload')
				return
			}
			msg_type := json_string_field(fields, 'type')
			if msg_type == 'ready' {
				auth := json_string_field(fields, 'auth')
				if b.expected_auth.len > 0 && auth != b.expected_auth {
					b.signal_handshake(false, 'extension host IPC authentication failed')
					b.mu.lock()
					b.stop_requested = true
					b.mu.unlock()
					return
				}
				rt := json_string_field(fields, 'runtime')
				mut pid := 0
				if pid_val := fields['pid'] {
					if pid_val is int {
						pid = pid_val
					} else if pid_val is i64 {
						pid = int(pid_val)
					}
				}
				b.mu.lock()
				b.child_runtime = rt
				b.child_pid = pid
				b.mu.unlock()
				b.signal_handshake(true, '')
			}
		}
		.ack {
			b.mu.lock()
			if frame.ack > b.remote_ack {
				b.remote_ack = frame.ack
			}
			b.mu.unlock()
		}
		.keep_alive {
			// Ignore or note liveness; sidecar responds to our keep_alive.
		}
		.disconnect {
			b.mu.lock()
			b.stop_requested = true
			b.mu.unlock()
		}
		.regular {
			b.mu.lock()
			if frame.id > b.last_recv_id {
				b.last_recv_id = frame.id
			}
			b.mu.unlock()
			b.queue_ack(frame.id)
			rpc := decode_extension_rpc_message(frame.payload) or { return }
			b.handle_incoming_rpc(rpc)
		}
		else {}
	}
}

fn (mut b ExtensionRpcBridge) handle_incoming_rpc(rpc ExtensionRpcMessage) {
	match rpc.msg_type {
		.reply_ok_empty, .reply_ok_json, .reply_ok_vs_buffer, .reply_err_error, .reply_err_empty {
			b.mu.lock()
			ch := b.pending[rpc.req] or {
				b.mu.unlock()
				return
			}
			b.pending.delete(rpc.req)
			b.mu.unlock()
			select {
				ch <- rpc {
				}
				else {
				}
			}
		}
		.acknowledged {
			// Request acknowledged by sidecar; keep waiting for reply.
		}
		.request_json_args, .request_json_args_with_cancellation {
			ack_payload := encode_extension_rpc_message(new_rpc_acknowledged(rpc.req)) or { []u8{} }
			if ack_payload.len > 0 {
				b.queue_regular_payload(ack_payload) or {}
			}
			handler := b.handler
			mut owner := b.owner
			if isnil(voidptr(handler)) && isnil(owner) {
				err_json := '{"\$isError":true,"name":"Error","message":"no MainThread handler configured"}'
				reply := encode_extension_rpc_message(new_rpc_reply_err_error(rpc.req, err_json)) or {
					return
				}
				b.queue_regular_payload(reply) or {}
				return
			}
			result_json := if !isnil(voidptr(handler)) {
				handler(rpc.rpc_id, rpc.method, rpc.json_str) or {
					escaped := json2.encode(err.msg())
					err_json := '{"\$isError":true,"name":"Error","message":${escaped}}'
					reply := encode_extension_rpc_message(new_rpc_reply_err_error(rpc.req,
						err_json)) or { return }
					b.queue_regular_payload(reply) or {}
					return
				}
			} else {
				owner.handle_main_thread_request(rpc.rpc_id, rpc.method, rpc.json_str) or {
					escaped := json2.encode(err.msg())
					err_json := '{"\$isError":true,"name":"Error","message":${escaped}}'
					reply := encode_extension_rpc_message(new_rpc_reply_err_error(rpc.req,
						err_json)) or { return }
					b.queue_regular_payload(reply) or {}
					return
				}
			}
			reply_msg := if result_json.len == 0 {
				new_rpc_reply_ok_empty(rpc.req)
			} else {
				new_rpc_reply_ok_json(rpc.req, result_json)
			}
			reply := encode_extension_rpc_message(reply_msg) or { return }
			b.queue_regular_payload(reply) or {}
		}
		else {}
	}
}
