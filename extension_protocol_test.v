module main

fn test_persistent_protocol_13_byte_be_wire_fidelity() {
	payload := 'hello'.bytes()
	frame := new_regular_extension_frame(0x01020304, 0x05060708, payload)
	wire := encode_extension_frame(frame) or { panic(err) }

	// Exact 13-byte header + 5-byte payload = 18 bytes.
	assert wire.len == 18
	assert wire[0] == u8(1) // Regular
	// id = 0x01020304 BE
	assert wire[1] == u8(0x01)
	assert wire[2] == u8(0x02)
	assert wire[3] == u8(0x03)
	assert wire[4] == u8(0x04)
	// ack = 0x05060708 BE
	assert wire[5] == u8(0x05)
	assert wire[6] == u8(0x06)
	assert wire[7] == u8(0x07)
	assert wire[8] == u8(0x08)
	// length = 5 BE
	assert wire[9] == u8(0x00)
	assert wire[10] == u8(0x00)
	assert wire[11] == u8(0x00)
	assert wire[12] == u8(0x05)
	assert wire[13..18] == payload

	// KeepAlive frame: type=7, id=0, ack=0, length=0 (13 bytes exact).
	ka_wire := encode_extension_frame(new_keep_alive_extension_frame()) or { panic(err) }
	assert ka_wire == [u8(7), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]

	// Ack frame: type=3, id=0, ack=42 (0x2a), length=0 (13 bytes exact).
	ack_wire := encode_extension_frame(new_ack_extension_frame(42)) or { panic(err) }
	assert ack_wire == [u8(3), 0, 0, 0, 0, 0, 0, 0, 42, 0, 0, 0, 0]
}

fn test_streaming_decoder_handles_byte_by_byte_and_coalesced_chunks() {
	f1 := new_regular_extension_frame(1, 0, '{"hello":"world"}'.bytes())
	f2 := new_keep_alive_extension_frame()
	f3 := new_ack_extension_frame(1)
	f4 := ExtensionFrame{
		msg_type: .control
		id:       2
		ack:      1
		payload:  [u8(0xde), 0xad, 0xbe, 0xef]
	}

	mut stream := []u8{}
	for f in [f1, f2, f3, f4] {
		stream << encode_extension_frame(f) or { panic(err) }
	}

	// 1. Feed 1 byte at a time across every header and payload boundary.
	mut dec := new_extension_frame_decoder(1024)
	mut decoded := []ExtensionFrame{}
	for b in stream {
		batch := dec.feed([b]) or { panic(err) }
		decoded << batch
	}
	assert dec.buffered_len() == 0
	assert decoded.len == 4
	assert decoded[0] == f1
	assert decoded[1] == f2
	assert decoded[2] == f3
	assert decoded[3] == f4

	// 2. Feed all 4 coalesced frames in one chunk.
	mut dec_bulk := new_extension_frame_decoder(1024)
	bulk := dec_bulk.feed(stream) or { panic(err) }
	assert bulk.len == 4
	assert bulk[0] == f1
	assert bulk[1] == f2
	assert bulk[2] == f3
	assert bulk[3] == f4
	assert dec_bulk.buffered_len() == 0

	// 3. Feed awkward split points (7 bytes, 10 bytes, rest).
	mut dec_split := new_extension_frame_decoder(1024)
	mut split_out := []ExtensionFrame{}
	split_out << dec_split.feed(stream[0..7]) or { panic(err) }
	assert split_out.len == 0
	split_out << dec_split.feed(stream[7..17]) or { panic(err) }
	assert split_out.len == 0
	split_out << dec_split.feed(stream[17..]) or { panic(err) }
	assert split_out.len == 4
	assert split_out[3] == f4
}

fn test_max_frame_size_dos_rejection_on_header() {
	mut dec := new_extension_frame_decoder(1024)

	// Craft a 13-byte header claiming a 1025-byte payload (no payload bytes sent yet).
	mut bad_header := []u8{len: 13}
	bad_header[0] = u8(ExtensionProtocolMessageType.regular)
	put_u32_be(mut bad_header, 1, 7)
	put_u32_be(mut bad_header, 5, 0)
	put_u32_be(mut bad_header, 9, 1025)

	mut rejected := false
	dec.feed(bad_header) or {
		rejected = true
		assert err.msg().contains('exceeds max frame size')
	}
	assert rejected

	// Decoder remains failed until reset().
	mut still_failed := false
	dec.feed(encode_extension_frame(new_keep_alive_extension_frame()) or { panic(err) }) or {
		still_failed = true
	}
	assert still_failed

	// After reset(), valid frames decode cleanly again.
	dec.reset()
	ka := dec.feed(encode_extension_frame(new_keep_alive_extension_frame()) or { panic(err) }) or {
		panic(err)
	}
	assert ka.len == 1
	assert ka[0].msg_type == .keep_alive

	// Encoder also rejects payloads exceeding limit.
	mut encode_rejected := false
	encode_extension_frame_with_limit(new_regular_extension_frame(1, 0, []u8{len: 65}), 64) or {
		encode_rejected = true
		assert err.msg().contains('exceeds max frame size')
	}
	assert encode_rejected
}

fn test_invalid_frame_message_type_rejected() {
	mut dec := new_extension_frame_decoder(1024)
	invalid_header := [u8(0), 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]
	mut rejected := false
	dec.feed(invalid_header) or {
		rejected = true
		assert err.msg().contains('invalid PersistentProtocol message type')
	}
	assert rejected
}

fn test_rpc_protocol_message_roundtrips_and_wire_layout() {
	// 1. RequestJSONArgs (type = 1)
	req := new_rpc_request_json_args(17, 42, '\$activateByEvent', '["onLanguage:v"]', false)
	req_bytes := encode_extension_rpc_message(req) or { panic(err) }
	// Verify wire bytes: [1][0,0,0,17][42][16]["$activateByEvent"][0,0,0,16]['["onLanguage:v"]']
	assert req_bytes[0] == u8(1)
	assert read_u32_be(req_bytes, 1) == 17
	assert req_bytes[5] == u8(42)
	assert req_bytes[6] == u8(16)
	decoded_req := decode_extension_rpc_message(req_bytes) or { panic(err) }
	assert decoded_req == req

	// 2. RequestJSONArgsWithCancellation (type = 2)
	creq := new_rpc_request_json_args(18, 9, '\$provideCompletionItems', '[1,{"line":4,"character":12}]',
		true)
	decoded_creq := decode_extension_rpc_message(encode_extension_rpc_message(creq) or { panic(err) }) or {
		panic(err)
	}
	assert decoded_creq == creq
	assert decoded_creq.msg_type == .request_json_args_with_cancellation

	// 3. ReplyOKJSON (type = 9)
	ok := new_rpc_reply_ok_json(17, '{"activated":true}')
	decoded_ok := decode_extension_rpc_message(encode_extension_rpc_message(ok) or { panic(err) }) or {
		panic(err)
	}
	assert decoded_ok == ok

	// 4. ReplyErrError (type = 11)
	err_msg := new_rpc_reply_err_error(18, '{"\$isError":true,"name":"Error","message":"boom"}')
	decoded_err := decode_extension_rpc_message(encode_extension_rpc_message(err_msg) or {
		panic(err)
	}) or { panic(err) }
	assert decoded_err == err_msg

	// 5. Cancel (type = 6) & control replies (5 bytes exact)
	for ctrl in [new_rpc_cancel(99), new_rpc_acknowledged(99), new_rpc_reply_ok_empty(99),
		new_rpc_reply_err_empty(99)] {
		encoded := encode_extension_rpc_message(ctrl) or { panic(err) }
		assert encoded.len == 5
		decoded := decode_extension_rpc_message(encoded) or { panic(err) }
		assert decoded == ctrl
	}

	// 6. ReplyOKVSBuffer (type = 8)
	buf_reply := new_rpc_reply_ok_vs_buffer(21, [u8(1), 2, 3, 4, 255])
	decoded_buf := decode_extension_rpc_message(encode_extension_rpc_message(buf_reply) or {
		panic(err)
	}) or { panic(err) }
	assert decoded_buf == buf_reply
}

fn test_full_stack_rpc_over_chunked_persistent_protocol_frame() {
	rpc_req := new_rpc_request_json_args(100, 7, '\$registerTextEditorCommand', '["veasel.format"]',
		false)
	rpc_payload := encode_extension_rpc_message(rpc_req) or { panic(err) }
	frame := new_regular_extension_frame(1, 0, rpc_payload)
	wire := encode_extension_frame(frame) or { panic(err) }

	mut dec := new_extension_frame_decoder(default_max_extension_frame_size)
	mut frames := []ExtensionFrame{}
	// Feed in 3-byte chunks.
	mut i := 0
	for i < wire.len {
		end := if i + 3 < wire.len { i + 3 } else { wire.len }
		frames << dec.feed(wire[i..end]) or { panic(err) }
		i = end
	}
	assert frames.len == 1
	assert frames[0].msg_type == .regular
	assert frames[0].id == 1
	decoded_rpc := decode_extension_rpc_message(frames[0].payload) or { panic(err) }
	assert decoded_rpc == rpc_req
}

fn test_rpc_decoder_rejects_malformed_and_truncated_inputs() {
	// Too short (< 5 bytes).
	mut failed := false
	decode_extension_rpc_message([u8(6), 0, 0, 1]) or { failed = true }
	assert failed

	// Trailing bytes on Cancel.
	failed = false
	decode_extension_rpc_message([u8(6), 0, 0, 0, 1, 0xff]) or { failed = true }
	assert failed

	// Truncated ReplyOKJSON length.
	failed = false
	decode_extension_rpc_message([u8(9), 0, 0, 0, 1, 0, 0, 0, 10, u8(`{`)]) or { failed = true }
	assert failed

	// Method name > 255 bytes rejected on encode.
	failed = false
	long_method := 'a'.repeat(256)
	encode_extension_rpc_message(new_rpc_request_json_args(1, 1, long_method, '[]', false)) or {
		failed = true
	}
	assert failed
}
