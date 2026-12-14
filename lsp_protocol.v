module main

import json2
import strconv
import strings

const max_lsp_message_bytes = 4 * 1024 * 1024
const max_lsp_header_bytes = 8192

pub struct LSPPosition {
pub:
	line      int
	character int
}

pub struct LSPRange {
pub:
	start LSPPosition
	end   LSPPosition
}

pub struct LSPLocation {
pub:
	uri   string
	range LSPRange
}

pub struct LSPDiagnostic {
pub:
	range    LSPRange
	severity int
	code     string @[omitempty]
	source   string @[omitempty]
	message  string
}

pub struct LSPHover {
pub:
	contents string
	range    ?LSPRange @[omitempty]
}

pub struct LSPJsonRpcError {
pub:
	code    int
	message string
}

pub struct LSPMessage {
pub:
	jsonrpc    string
	has_id     bool
	id_int     int
	id_json    string
	method     string
	params     json2.Any
	has_params bool
	result     json2.Any
	has_result bool
	err        ?LSPJsonRpcError
}

pub struct LSPFrameBuffer {
mut:
	bytes     []u8
	read_from int
}

pub fn lsp_severity_label(severity int) string {
	return match severity {
		1 { 'error' }
		2 { 'warning' }
		3 { 'information' }
		4 { 'hint' }
		else { 'unknown' }
	}
}

pub fn lsp_encode_frame(payload string) !string {
	if payload.len == 0 {
		return error('LSP payload must not be empty')
	}
	if payload.len > max_lsp_message_bytes {
		return error('LSP payload exceeds maximum message size (${max_lsp_message_bytes} bytes)')
	}
	return 'Content-Length: ${payload.len}\r\n\r\n${payload}'
}

pub fn (mut buffer LSPFrameBuffer) append(chunk string) ![]string {
	pending_bytes := buffer.bytes.len - buffer.read_from
	max_buffered := max_lsp_message_bytes + max_lsp_header_bytes
	if chunk.len > max_buffered - pending_bytes {
		return error('LSP frame buffer exceeds maximum size limit')
	}
	if buffer.read_from == buffer.bytes.len {
		buffer.bytes.clear()
		buffer.read_from = 0
	} else if buffer.read_from > 0 {
		buffer.bytes = buffer.bytes[buffer.read_from..].clone()
		buffer.read_from = 0
	}
	if chunk.len > 0 {
		unsafe { buffer.bytes.push_many(chunk.str, chunk.len) }
	}
	mut frames := []string{}
	for {
		frame := buffer.take_frame()!
		if frame.len == 0 {
			break
		}
		frames << frame
	}
	return frames
}

pub fn (mut buffer LSPFrameBuffer) take_frame() !string {
	pending := buffer.bytes.len - buffer.read_from
	if pending == 0 {
		return ''
	}
	header_sep := find_lsp_header_separator(buffer.bytes, buffer.read_from)
	if header_sep < 0 {
		if pending > max_lsp_header_bytes {
			return error('LSP header block exceeds maximum size (${max_lsp_header_bytes} bytes)')
		}
		return ''
	}
	header_len := header_sep - buffer.read_from
	if header_len > max_lsp_header_bytes {
		return error('LSP header block exceeds maximum size (${max_lsp_header_bytes} bytes)')
	}
	header_text := buffer.bytes[buffer.read_from..header_sep].bytestr()
	content_length := parse_lsp_content_length(header_text)!
	body_start := header_sep + 4
	if body_start + content_length > buffer.bytes.len {
		return ''
	}
	body := buffer.bytes[body_start..body_start + content_length].bytestr()
	buffer.read_from = body_start + content_length
	if buffer.read_from == buffer.bytes.len {
		buffer.bytes.clear()
		buffer.read_from = 0
	}
	return body
}

fn find_lsp_header_separator(bytes []u8, start int) int {
	if bytes.len - start < 4 {
		return -1
	}
	limit := bytes.len - 3
	for i := start; i < limit; i++ {
		if bytes[i] == `\r` && bytes[i + 1] == `\n` && bytes[i + 2] == `\r` && bytes[i + 3] == `\n` {
			return i
		}
	}
	return -1
}

fn parse_lsp_content_length(header_text string) !int {
	mut found := false
	mut length := 0
	for raw_line in header_text.split('\r\n') {
		line := raw_line.trim_space()
		if line.len == 0 {
			continue
		}
		colon := line.index(':') or {
			return error('malformed LSP header line: missing colon')
		}
		key := line[..colon].trim_space().to_lower()
		value := line[colon + 1..].trim_space()
		if key == 'content-length' {
			parsed := strconv.atoi(value) or {
				return error('invalid LSP Content-Length header: ${value}')
			}
			if parsed <= 0 {
				return error('LSP Content-Length must be positive')
			}
			if parsed > max_lsp_message_bytes {
				return error('LSP Content-Length (${parsed}) exceeds maximum message size (${max_lsp_message_bytes})')
			}
			if found && length != parsed {
				return error('conflicting duplicate LSP Content-Length headers')
			}
			found = true
			length = parsed
		}
	}
	if !found {
		return error('missing required LSP Content-Length header')
	}
	return length
}

pub fn lsp_encode_request(id int, method string, params_json string) string {
	escaped_method := lsp_json_escape(method)
	if params_json.len == 0 {
		return '{"jsonrpc":"2.0","id":${id},"method":"${escaped_method}"}'
	}
	return '{"jsonrpc":"2.0","id":${id},"method":"${escaped_method}","params":${params_json}}'
}

pub fn lsp_encode_notification(method string, params_json string) string {
	escaped_method := lsp_json_escape(method)
	if params_json.len == 0 {
		return '{"jsonrpc":"2.0","method":"${escaped_method}"}'
	}
	return '{"jsonrpc":"2.0","method":"${escaped_method}","params":${params_json}}'
}

pub fn lsp_encode_response_null(id_json string) string {
	return '{"jsonrpc":"2.0","id":${id_json},"result":null}'
}

pub fn lsp_json_escape(s string) string {
	mut sb := strings.new_builder(s.len + 8)
	for ch in s.bytes() {
		match ch {
			`"` {
				sb.write_string('\\"')
			}
			`\\` {
				sb.write_string('\\\\')
			}
			`\b` {
				sb.write_string('\\b')
			}
			`\f` {
				sb.write_string('\\f')
			}
			`\n` {
				sb.write_string('\\n')
			}
			`\r` {
				sb.write_string('\\r')
			}
			`\t` {
				sb.write_string('\\t')
			}
			else {
				if ch < 0x20 {
					sb.write_string('\\u00${ch:02x}')
				} else {
					sb.write_u8(ch)
				}
			}
		}
	}
	return sb.str()
}

pub fn lsp_parse_message(raw string) !LSPMessage {
	fields := json2.decode[map[string]json2.Any](raw) or {
		return error('invalid LSP JSON-RPC payload: ${err.msg()}')
	}
	version_any := fields['jsonrpc'] or {
		return error('missing jsonrpc version field')
	}
	version := lsp_any_as_string(version_any)
	if version != '2.0' {
		return error('unsupported jsonrpc version: ${version}')
	}
	mut has_id := false
	mut id_int := 0
	mut id_json := ''
	if id_any := fields['id'] {
		if id_any !is json2.Null {
			has_id = true
			id_json = json2.encode(id_any)
			id_int = lsp_any_as_int(id_any)
		}
	}
	mut method := ''
	if method_any := fields['method'] {
		method = lsp_any_as_string(method_any)
	}
	mut has_params := false
	mut params := json2.Any(json2.Null{})
	if params_any := fields['params'] {
		has_params = true
		params = params_any
	}
	mut has_result := false
	mut result := json2.Any(json2.Null{})
	if result_any := fields['result'] {
		has_result = true
		result = result_any
	}
	mut rpc_err := ?LSPJsonRpcError(none)
	if err_any := fields['error'] {
		if err_any !is json2.Null {
			err_map := err_any.as_map()
			rpc_err = LSPJsonRpcError{
				code:    lsp_map_int(err_map, 'code')
				message: lsp_map_string(err_map, 'message')
			}
		}
	}
	return LSPMessage{
		jsonrpc:    version
		has_id:     has_id
		id_int:     id_int
		id_json:    id_json
		method:     method
		params:     params
		has_params: has_params
		result:     result
		has_result: has_result
		err:        rpc_err
	}
}

pub fn lsp_parse_publish_diagnostics(params json2.Any) !(string, []LSPDiagnostic) {
	m := params.as_map()
	uri := lsp_map_string(m, 'uri')
	if uri.len == 0 {
		return error('publishDiagnostics missing uri')
	}
	mut diagnostics := []LSPDiagnostic{}
	if diags_any := m['diagnostics'] {
		for item in diags_any.as_array() {
			dm := item.as_map()
			mut code := ''
			if code_any := dm['code'] {
				code = lsp_any_as_string(code_any)
			}
			diagnostics << LSPDiagnostic{
				range:    lsp_parse_range(dm['range'] or { json2.Any(json2.Null{}) })
				severity: lsp_map_int(dm, 'severity')
				code:     code
				source:   lsp_map_string(dm, 'source')
				message:  lsp_map_string(dm, 'message')
			}
		}
	}
	return uri, diagnostics
}

pub fn lsp_parse_hover(result json2.Any) ?LSPHover {
	if result is json2.Null {
		return none
	}
	m := result.as_map()
	contents_any := m['contents'] or { return none }
	contents := lsp_extract_hover_contents(contents_any).trim_space()
	if contents.len == 0 {
		return none
	}
	mut rng := ?LSPRange(none)
	if range_any := m['range'] {
		if range_any !is json2.Null {
			rng = lsp_parse_range(range_any)
		}
	}
	return LSPHover{
		contents: contents
		range:    rng
	}
}

fn lsp_extract_hover_contents(contents json2.Any) string {
	if contents is string {
		return contents
	}
	if contents is []json2.Any {
		mut parts := []string{}
		for item in contents {
			text := lsp_extract_hover_contents(item).trim_space()
			if text.len > 0 {
				parts << text
			}
		}
		return parts.join('\n\n')
	}
	if contents is map[string]json2.Any {
		return lsp_map_string(contents, 'value')
	}
	return ''
}

pub fn lsp_parse_locations(result json2.Any) ![]LSPLocation {
	if result is json2.Null {
		return []LSPLocation{}
	}
	mut locations := []LSPLocation{}
	if result is []json2.Any {
		for item in result {
			if loc := lsp_parse_single_location(item) {
				locations << loc
			}
		}
		return locations
	}
	if loc := lsp_parse_single_location(result) {
		locations << loc
	}
	return locations
}

fn lsp_parse_single_location(item json2.Any) ?LSPLocation {
	if item !is map[string]json2.Any {
		return none
	}
	m := item.as_map()
	// Standard Location: { uri, range }
	uri := lsp_map_string(m, 'uri')
	if uri.len > 0 {
		return LSPLocation{
			uri:   uri
			range: lsp_parse_range(m['range'] or { json2.Any(json2.Null{}) })
		}
	}
	// LocationLink: { targetUri, targetSelectionRange | targetRange }
	target_uri := lsp_map_string(m, 'targetUri')
	if target_uri.len > 0 {
		range_any := m['targetSelectionRange'] or {
			m['targetRange'] or { json2.Any(json2.Null{}) }
		}
		return LSPLocation{
			uri:   target_uri
			range: lsp_parse_range(range_any)
		}
	}
	return none
}

fn lsp_parse_range(val json2.Any) LSPRange {
	if val !is map[string]json2.Any {
		return LSPRange{}
	}
	m := val.as_map()
	return LSPRange{
		start: lsp_parse_position(m['start'] or { json2.Any(json2.Null{}) })
		end:   lsp_parse_position(m['end'] or { json2.Any(json2.Null{}) })
	}
}

fn lsp_parse_position(val json2.Any) LSPPosition {
	if val !is map[string]json2.Any {
		return LSPPosition{}
	}
	m := val.as_map()
	return LSPPosition{
		line:      lsp_map_int(m, 'line')
		character: lsp_map_int(m, 'character')
	}
}

fn lsp_any_as_string(val json2.Any) string {
	return match val {
		string { val }
		int { val.str() }
		i64 { val.str() }
		u64 { val.str() }
		f64 { val.str() }
		else { '' }
	}
}

fn lsp_any_as_int(val json2.Any) int {
	return match val {
		int { val }
		i64 { int(val) }
		u64 { int(val) }
		f64 { int(val) }
		string { strconv.atoi(val) or { 0 } }
		else { 0 }
	}
}

fn lsp_map_string(m map[string]json2.Any, key string) string {
	val := m[key] or { return '' }
	return lsp_any_as_string(val)
}

fn lsp_map_int(m map[string]json2.Any, key string) int {
	val := m[key] or { return 0 }
	return lsp_any_as_int(val)
}

pub fn lsp_path_to_uri(abs_path string) string {
	mut normalized := abs_path.replace('\\', '/')
	if normalized.len >= 2 && normalized[1] == `:` && !normalized.starts_with('/') {
		normalized = '/' + normalized
	}
	mut sb := strings.new_builder(normalized.len + 16)
	sb.write_string('file://')
	for ch in normalized.bytes() {
		if (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
			|| ch in [`/`, `-`, `_`, `.`, `~`, `:`] {
			sb.write_u8(ch)
		} else {
			sb.write_string('%${ch:02X}')
		}
	}
	return sb.str()
}

pub fn lsp_uri_to_path(uri string) string {
	mut rest := uri
	if rest.starts_with('file://') {
		rest = rest[7..]
	} else {
		return uri
	}
	mut decoded := strings.new_builder(rest.len)
	mut i := 0
	for i < rest.len {
		if rest[i] == `%` && i + 2 < rest.len {
			hex := rest[i + 1..i + 3]
			if byte_val := strconv.parse_uint(hex, 16, 8) {
				decoded.write_u8(u8(byte_val))
				i += 3
				continue
			}
		}
		decoded.write_u8(rest[i])
		i++
	}
	mut path := decoded.str()
	$if windows {
		if path.len >= 3 && path[0] == `/` && path[2] == `:` {
			path = path[1..]
		}
		path = path.replace('/', '\\')
	}
	return path
}
