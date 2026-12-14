module main

import json2

fn test_lsp_frame_encode_and_partial_reads() {
	msg1 := lsp_encode_request(1, 'initialize', '{"processId":42}')
	msg2 := lsp_encode_notification('initialized', '{}')
	frame1 := lsp_encode_frame(msg1) or { panic(err) }
	frame2 := 'Content-Type: application/vscode-jsonrpc; charset=utf-8\r\ncontent-length: ${msg2.len}\r\n\r\n${msg2}'
	combined := frame1 + frame2

	mut buf := LSPFrameBuffer{}
	mut collected := []string{}
	// Feed in small chunks that split across headers, \r\n\r\n, and body boundaries.
	mut pos := 0
	for pos < combined.len {
		step := if pos + 7 <= combined.len { 7 } else { combined.len - pos }
		frames := buf.append(combined[pos..pos + step]) or { panic(err) }
		collected << frames
		pos += step
	}
	assert collected.len == 2
	assert collected[0] == msg1
	assert collected[1] == msg2

	// Both frames arriving in a single chunk should also decode in order.
	mut buf2 := LSPFrameBuffer{}
	both := buf2.append(combined) or { panic(err) }
	assert both.len == 2
	assert both[0] == msg1
	assert both[1] == msg2
}

fn test_lsp_frame_rejects_malformed_and_oversized() {
	if _ := lsp_encode_frame('') {
		assert false, 'empty payload must fail'
	}

	mut missing_cl := LSPFrameBuffer{}
	if _ := missing_cl.append('Content-Type: application/json\r\n\r\n{}') {
		assert false, 'missing Content-Length must fail'
	}

	mut zero_cl := LSPFrameBuffer{}
	if _ := zero_cl.append('Content-Length: 0\r\n\r\n') {
		assert false, 'zero Content-Length must fail'
	}

	mut neg_cl := LSPFrameBuffer{}
	if _ := neg_cl.append('Content-Length: -5\r\n\r\n') {
		assert false, 'negative Content-Length must fail'
	}

	mut huge_cl := LSPFrameBuffer{}
	if _ := huge_cl.append('Content-Length: ${max_lsp_message_bytes + 1}\r\n\r\n{}') {
		assert false, 'oversized Content-Length must fail'
	}

	mut conflicting_cl := LSPFrameBuffer{}
	if _ := conflicting_cl.append('Content-Length: 2\r\nContent-Length: 4\r\n\r\n{}') {
		assert false, 'conflicting Content-Length headers must fail'
	}
}

fn test_lsp_parse_messages_diagnostics_hover_and_locations() {
	diag_raw := '{"jsonrpc":"2.0","method":"textDocument/publishDiagnostics","params":{"uri":"file:///tmp/demo.v","diagnostics":[{"range":{"start":{"line":3,"character":4},"end":{"line":3,"character":12}},"severity":1,"code":"E001","source":"mock-vls","message":"undefined ident: foo"}]}}'
	msg := lsp_parse_message(diag_raw) or { panic(err) }
	assert msg.jsonrpc == '2.0'
	assert !msg.has_id
	assert msg.method == 'textDocument/publishDiagnostics'
	uri, diags := lsp_parse_publish_diagnostics(msg.params) or { panic(err) }
	assert uri == 'file:///tmp/demo.v'
	assert diags.len == 1
	assert diags[0].severity == 1
	assert lsp_severity_label(diags[0].severity) == 'error'
	assert diags[0].code == 'E001'
	assert diags[0].source == 'mock-vls'
	assert diags[0].message == 'undefined ident: foo'
	assert diags[0].range.start.line == 3
	assert diags[0].range.start.character == 4

	hover_raw := '{"jsonrpc":"2.0","id":7,"result":{"contents":{"kind":"markdown","value":"```v\\nfn greet() string\\n```"},"range":{"start":{"line":1,"character":0},"end":{"line":1,"character":5}}}}'
	hover_msg := lsp_parse_message(hover_raw) or { panic(err) }
	assert hover_msg.has_id && hover_msg.id_int == 7
	hover := lsp_parse_hover(hover_msg.result) or { panic('expected hover') }
	assert hover.contents.contains('fn greet() string')
	hover_range := hover.range or { panic('expected hover range') }
	assert hover_range.start.line == 1
	assert hover_range.end.character == 5

	// Null hover degrades cleanly to none.
	null_hover := lsp_parse_hover(json2.Any(json2.Null{}))
	assert null_hover == none

	// LocationLink parsing.
	def_raw := '{"jsonrpc":"2.0","id":8,"result":[{"targetUri":"file:///tmp/defs.v","targetSelectionRange":{"start":{"line":10,"character":2},"end":{"line":10,"character":9}}}]}'
	def_msg := lsp_parse_message(def_raw) or { panic(err) }
	locs := lsp_parse_locations(def_msg.result) or { panic(err) }
	assert locs.len == 1
	assert locs[0].uri == 'file:///tmp/defs.v'
	assert locs[0].range.start.line == 10
	assert locs[0].range.start.character == 2
}

fn test_lsp_uri_roundtrip() {
	$if !windows {
		path := '/tmp/my workspace/src/main file.v'
		uri := lsp_path_to_uri(path)
		assert uri == 'file:///tmp/my%20workspace/src/main%20file.v'
		assert lsp_uri_to_path(uri) == path
	}
}
