module main

import encoding.utf8

// Pure-V implementation of VS Code's Extension Host wire protocol:
// 1. PersistentProtocol 13-byte Big-Endian binary framing
//    (type: u8, id: u32 BE, ack: u32 BE, length: u32 BE, payload: []u8)
// 2. rpcProtocol.ts binary message codec
//    (RequestJSONArgs, RequestJSONArgsWithCancellation, Acknowledged, Cancel,
//     ReplyOKEmpty, ReplyOKVSBuffer, ReplyOKJSON, ReplyErrError, ReplyErrEmpty)
//
// Zero external C dependencies.

const extension_protocol_header_size = 13
const default_max_extension_frame_size = u32(16 * 1024 * 1024) // 16 MiB DoS cap
const max_extension_rpc_method_bytes = 255 // VS Code writeShortString uses u8 length

pub enum ExtensionProtocolMessageType {
	none_type       = 0
	regular         = 1
	control         = 2
	ack             = 3
	disconnect      = 4
	replay_request  = 5
	replay_response = 6
	keep_alive      = 7
}

pub fn extension_protocol_message_type_from_u8(raw u8) !ExtensionProtocolMessageType {
	return match raw {
		1 { .regular }
		2 { .control }
		3 { .ack }
		4 { .disconnect }
		5 { .replay_request }
		6 { .replay_response }
		7 { .keep_alive }
		else { error('invalid PersistentProtocol message type: ${raw}') }
	}
}

pub struct ExtensionFrame {
pub:
	msg_type ExtensionProtocolMessageType
	id       u32
	ack      u32
	payload  []u8
}

pub fn new_regular_extension_frame(id u32, ack u32, payload []u8) ExtensionFrame {
	return ExtensionFrame{
		msg_type: .regular
		id:       id
		ack:      ack
		payload:  payload
	}
}

pub fn new_ack_extension_frame(ack u32) ExtensionFrame {
	return ExtensionFrame{
		msg_type: .ack
		id:       0
		ack:      ack
		payload:  []u8{}
	}
}

pub fn new_keep_alive_extension_frame() ExtensionFrame {
	return ExtensionFrame{
		msg_type: .keep_alive
		id:       0
		ack:      0
		payload:  []u8{}
	}
}

@[inline]
fn put_u32_be(mut dst []u8, offset int, val u32) {
	dst[offset] = u8((val >> 24) & 0xff)
	dst[offset + 1] = u8((val >> 16) & 0xff)
	dst[offset + 2] = u8((val >> 8) & 0xff)
	dst[offset + 3] = u8(val & 0xff)
}

@[inline]
fn append_u32_be(mut dst []u8, val u32) {
	dst << u8((val >> 24) & 0xff)
	dst << u8((val >> 16) & 0xff)
	dst << u8((val >> 8) & 0xff)
	dst << u8(val & 0xff)
}

@[inline]
fn read_u32_be(src []u8, offset int) u32 {
	return (u32(src[offset]) << 24) | (u32(src[offset + 1]) << 16) | (u32(src[offset + 2]) << 8) | u32(src[offset + 3])
}

// encode_extension_frame encodes an ExtensionFrame into VS Code's exact
// 13-byte Big-Endian PersistentProtocol wire representation.
pub fn encode_extension_frame(frame ExtensionFrame) ![]u8 {
	return encode_extension_frame_with_limit(frame, default_max_extension_frame_size)
}

pub fn encode_extension_frame_with_limit(frame ExtensionFrame, max_frame_size u32) ![]u8 {
	raw_type := u8(frame.msg_type)
	if raw_type < 1 || raw_type > 7 {
		return error('cannot encode invalid PersistentProtocol message type: ${raw_type}')
	}
	if u64(frame.payload.len) > u64(max_frame_size) {
		return error('frame payload length ${frame.payload.len} exceeds max frame size ${max_frame_size}')
	}
	payload_len := u32(frame.payload.len)
	mut out := []u8{len: extension_protocol_header_size + frame.payload.len}
	out[0] = raw_type
	put_u32_be(mut out, 1, frame.id)
	put_u32_be(mut out, 5, frame.ack)
	put_u32_be(mut out, 9, payload_len)
	for i, b in frame.payload {
		out[extension_protocol_header_size + i] = b
	}
	return out
}

// ExtensionFrameDecoder is a streaming decoder for VS Code's 13-byte BE
// PersistentProtocol frames. It safely handles arbitrary chunk boundaries and
// rejects oversized frames before allocating or buffering the full payload.
pub struct ExtensionFrameDecoder {
pub:
	max_frame_size u32 = default_max_extension_frame_size
mut:
	buf      []u8
	read_pos int
	failed   bool
}

pub fn new_extension_frame_decoder(max_frame_size u32) ExtensionFrameDecoder {
	limit := if max_frame_size == 0 {
		default_max_extension_frame_size
	} else {
		max_frame_size
	}
	return ExtensionFrameDecoder{
		max_frame_size: limit
		buf:            []u8{}
		read_pos:       0
		failed:         false
	}
}

pub fn (d &ExtensionFrameDecoder) buffered_len() int {
	return d.buf.len - d.read_pos
}

pub fn (mut d ExtensionFrameDecoder) reset() {
	d.buf = []u8{}
	d.read_pos = 0
	d.failed = false
}

fn (mut d ExtensionFrameDecoder) compact() {
	if d.read_pos == 0 {
		return
	}
	if d.read_pos >= d.buf.len {
		d.buf = []u8{}
		d.read_pos = 0
		return
	}
	if d.read_pos >= 4096 && d.read_pos * 2 >= d.buf.len {
		remaining := d.buf[d.read_pos..].clone()
		d.buf = remaining
		d.read_pos = 0
	}
}

// feed appends an incoming byte chunk and returns all complete frames decoded
// so far. Partial headers or payloads remain buffered until subsequent feeds.
// If a frame header declares an invalid type or a length exceeding
// max_frame_size, the decoder transitions to a failed state and returns an error.
pub fn (mut d ExtensionFrameDecoder) feed(chunk []u8) ![]ExtensionFrame {
	if d.failed {
		return error('extension frame decoder is in a failed state; call reset() before reusing')
	}
	// Guard total buffered bytes against unbounded growth before a header arrives
	// or across oversized chunks.
	max_buffered := u64(d.max_frame_size) + u64(extension_protocol_header_size) + 65536
	if u64(d.buffered_len()) + u64(chunk.len) > max_buffered {
		// Still allow valid coalesced multi-frame chunks if we decode incrementally,
		// so only enforce the hard cap when chunk alone exceeds a generous ceiling
		// or after we try draining complete frames.
		if u64(d.buffered_len()) > max_buffered {
			d.failed = true
			return error('extension frame decoder buffer limit exceeded')
		}
	}
	if chunk.len > 0 {
		d.buf << chunk
	}
	mut frames := []ExtensionFrame{}
	for {
		avail := d.buf.len - d.read_pos
		if avail < extension_protocol_header_size {
			break
		}
		header_pos := d.read_pos
		msg_type := extension_protocol_message_type_from_u8(d.buf[header_pos]) or {
			d.failed = true
			return err
		}
		id := read_u32_be(d.buf, header_pos + 1)
		ack := read_u32_be(d.buf, header_pos + 5)
		length := read_u32_be(d.buf, header_pos + 9)
		if length > d.max_frame_size {
			d.failed = true
			return error('frame length ${length} exceeds max frame size ${d.max_frame_size}')
		}
		total_needed := u64(extension_protocol_header_size) + u64(length)
		if u64(avail) < total_needed {
			break
		}
		payload_start := header_pos + extension_protocol_header_size
		payload_end := payload_start + int(length)
		payload := if length == 0 {
			[]u8{}
		} else {
			d.buf[payload_start..payload_end].clone()
		}
		d.read_pos = payload_end
		frames << ExtensionFrame{
			msg_type: msg_type
			id:       id
			ack:      ack
			payload:  payload
		}
	}
	d.compact()
	return frames
}

// ============================================================================
// VS Code rpcProtocol.ts binary message codec
// ============================================================================

pub enum ExtensionRpcMessageType {
	request_json_args                    = 1
	request_json_args_with_cancellation  = 2
	request_mixed_args                   = 3
	request_mixed_args_with_cancellation = 4
	acknowledged                         = 5
	cancel                               = 6
	reply_ok_empty                       = 7
	reply_ok_vs_buffer                   = 8
	reply_ok_json                        = 9
	reply_ok_json_with_buffers           = 10
	reply_err_error                      = 11
	reply_err_empty                      = 12
}

pub fn extension_rpc_message_type_from_u8(raw u8) !ExtensionRpcMessageType {
	return match raw {
		1 { .request_json_args }
		2 { .request_json_args_with_cancellation }
		3 { .request_mixed_args }
		4 { .request_mixed_args_with_cancellation }
		5 { .acknowledged }
		6 { .cancel }
		7 { .reply_ok_empty }
		8 { .reply_ok_vs_buffer }
		9 { .reply_ok_json }
		10 { .reply_ok_json_with_buffers }
		11 { .reply_err_error }
		12 { .reply_err_empty }
		else { error('invalid rpcProtocol message type: ${raw}') }
	}
}

pub struct ExtensionRpcMessage {
pub:
	msg_type ExtensionRpcMessageType
	req      u32
	rpc_id   u8
	method   string
	json_str string
	buffer   []u8
}

pub fn new_rpc_request_json_args(req u32, rpc_id u8, method string, args_json string, cancellable bool) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: if cancellable {
			ExtensionRpcMessageType.request_json_args_with_cancellation
		} else {
			ExtensionRpcMessageType.request_json_args
		}
		req:      req
		rpc_id:   rpc_id
		method:   method
		json_str: args_json
	}
}

pub fn new_rpc_reply_ok_json(req u32, result_json string) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .reply_ok_json
		req:      req
		json_str: result_json
	}
}

pub fn new_rpc_reply_err_error(req u32, error_json string) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .reply_err_error
		req:      req
		json_str: error_json
	}
}

pub fn new_rpc_cancel(req u32) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .cancel
		req:      req
	}
}

pub fn new_rpc_acknowledged(req u32) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .acknowledged
		req:      req
	}
}

pub fn new_rpc_reply_ok_empty(req u32) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .reply_ok_empty
		req:      req
	}
}

pub fn new_rpc_reply_err_empty(req u32) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .reply_err_empty
		req:      req
	}
}

pub fn new_rpc_reply_ok_vs_buffer(req u32, data []u8) ExtensionRpcMessage {
	return ExtensionRpcMessage{
		msg_type: .reply_ok_vs_buffer
		req:      req
		buffer:   data
	}
}

fn append_short_string(mut dst []u8, s string) ! {
	bytes := s.bytes()
	if bytes.len > max_extension_rpc_method_bytes {
		return error('rpc short string length ${bytes.len} exceeds max ${max_extension_rpc_method_bytes}')
	}
	dst << u8(bytes.len)
	dst << bytes
}

fn append_long_string(mut dst []u8, s string) {
	bytes := s.bytes()
	append_u32_be(mut dst, u32(bytes.len))
	dst << bytes
}

fn read_short_string(src []u8, pos int) !(string, int) {
	if pos >= src.len {
		return error('truncated rpc short string length at offset ${pos}')
	}
	str_len := int(src[pos])
	start := pos + 1
	end := start + str_len
	if end > src.len {
		return error('truncated rpc short string payload: need ${str_len} bytes at offset ${start}, have ${src.len - start}')
	}
	slice := src[start..end]
	if !utf8.validate(slice.data, slice.len) {
		return error('invalid UTF-8 in rpc short string')
	}
	return slice.bytestr(), end
}

fn read_long_string(src []u8, pos int) !(string, int) {
	if pos + 4 > src.len {
		return error('truncated rpc long string length at offset ${pos}')
	}
	str_len := read_u32_be(src, pos)
	start := pos + 4
	if u64(str_len) > u64(src.len - start) {
		return error('truncated rpc long string payload: need ${str_len} bytes at offset ${start}, have ${src.len - start}')
	}
	end := start + int(str_len)
	slice := src[start..end]
	if !utf8.validate(slice.data, slice.len) {
		return error('invalid UTF-8 in rpc long string')
	}
	return slice.bytestr(), end
}

// encode_extension_rpc_message encodes an ExtensionRpcMessage into VS Code's
// binary rpcProtocol.ts wire payload (carried inside a .regular ExtensionFrame).
pub fn encode_extension_rpc_message(msg ExtensionRpcMessage) ![]u8 {
	mut out := []u8{cap: 32 + msg.method.len + msg.json_str.len + msg.buffer.len}
	out << u8(msg.msg_type)
	append_u32_be(mut out, msg.req)
	match msg.msg_type {
		.request_json_args, .request_json_args_with_cancellation {
			if msg.method.len == 0 {
				return error('rpc request method must not be empty')
			}
			out << msg.rpc_id
			append_short_string(mut out, msg.method)!
			append_long_string(mut out, msg.json_str)
		}
		.acknowledged, .cancel, .reply_ok_empty, .reply_err_empty {
			// Header-only (5 bytes: type + req).
		}
		.reply_ok_json, .reply_err_error {
			append_long_string(mut out, msg.json_str)
		}
		.reply_ok_vs_buffer {
			append_u32_be(mut out, u32(msg.buffer.len))
			out << msg.buffer
		}
		else {
			return error('unsupported rpcProtocol message type for encoding: ${msg.msg_type}')
		}
	}
	return out
}

// decode_extension_rpc_message decodes a VS Code rpcProtocol.ts binary payload.
pub fn decode_extension_rpc_message(data []u8) !ExtensionRpcMessage {
	if data.len < 5 {
		return error('truncated rpc message: need at least 5 bytes, got ${data.len}')
	}
	msg_type := extension_rpc_message_type_from_u8(data[0])!
	req := read_u32_be(data, 1)
	match msg_type {
		.request_json_args, .request_json_args_with_cancellation {
			if data.len < 6 {
				return error('truncated rpc request: missing rpc_id')
			}
			rpc_id := data[5]
			method, next_pos := read_short_string(data, 6)!
			if method.len == 0 {
				return error('rpc request method must not be empty')
			}
			args_json, end_pos := read_long_string(data, next_pos)!
			if end_pos != data.len {
				return error('trailing bytes in rpc request: ${data.len - end_pos} unexpected bytes')
			}
			return ExtensionRpcMessage{
				msg_type: msg_type
				req:      req
				rpc_id:   rpc_id
				method:   method
				json_str: args_json
			}
		}
		.acknowledged, .cancel, .reply_ok_empty, .reply_err_empty {
			if data.len != 5 {
				return error('unexpected trailing bytes in ${msg_type} rpc message: got ${data.len}, expected 5')
			}
			return ExtensionRpcMessage{
				msg_type: msg_type
				req:      req
			}
		}
		.reply_ok_json, .reply_err_error {
			payload_json, end_pos := read_long_string(data, 5)!
			if end_pos != data.len {
				return error('trailing bytes in ${msg_type} rpc message: ${data.len - end_pos} unexpected bytes')
			}
			return ExtensionRpcMessage{
				msg_type: msg_type
				req:      req
				json_str: payload_json
			}
		}
		.reply_ok_vs_buffer {
			if data.len < 9 {
				return error('truncated reply_ok_vs_buffer length')
			}
			buf_len := read_u32_be(data, 5)
			if u64(buf_len) != u64(data.len - 9) {
				return error('reply_ok_vs_buffer length mismatch: header ${buf_len}, remaining ${data.len - 9}')
			}
			buf := if buf_len == 0 { []u8{} } else { data[9..].clone() }
			return ExtensionRpcMessage{
				msg_type: msg_type
				req:      req
				buffer:   buf
			}
		}
		else {
			return error('unsupported rpcProtocol message type for decoding: ${msg_type}')
		}
	}
}
