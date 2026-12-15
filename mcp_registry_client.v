module main

import crypto.sha256
import crypto.subtle
import json2
import net.http
import net.urllib
import os
import time

const default_mcp_registry_base_url = 'https://registry.modelcontextprotocol.io'
const max_mcp_registry_document_bytes = 256_000
const max_mcp_registry_packages = 32
const max_mcp_registry_remotes = 16
const max_mcp_registry_name_len = 200
const max_mcp_registry_version_len = 64
const max_mcp_registry_url_len = 2048
const max_mcp_registry_search_limit = 50
const mcp_registry_fetch_timeout_seconds = 10

const supported_mcp_registry_types = ['npm', 'pypi', 'oci', 'nuget', 'mcpb']
const supported_mcp_remote_transports = ['streamable-http', 'sse']
const supported_mcp_package_transports = ['stdio', 'streamable-http', 'sse']
const unpinned_mcp_version_keywords = ['latest', 'next', 'canary', 'nightly', 'edge', 'dev', 'alpha',
	'beta', 'main', 'master', 'head', 'tip', 'stable', 'current', 'any', 'x']

pub struct MCPRegistryRepository {
pub:
	url       string @[omitempty]
	source    string @[omitempty]
	subfolder string @[omitempty]
	id        string @[omitempty]
}

pub struct MCPRegistryHeaderSpec {
pub:
	name        string
	description string @[omitempty]
	is_required bool   @[omitempty]
	is_secret   bool   @[omitempty]
}

pub struct MCPRegistryPackage {
pub:
	registry_type     string
	registry_base_url string @[omitempty]
	identifier        string
	version           string @[omitempty]
	file_sha256       string @[omitempty]
	runtime_hint      string @[omitempty]
	transport_type    string
	transport_url     string @[omitempty]
}

pub struct MCPRegistryRemote {
pub:
	transport_type string
	url            string
	headers        []MCPRegistryHeaderSpec @[omitempty]
}

pub struct MCPRegistryServer {
pub:
	schema          string @[omitempty]
	name            string
	title           string @[omitempty]
	description     string @[omitempty]
	version         string
	website_url     string                 @[omitempty]
	repository      ?MCPRegistryRepository @[omitempty]
	packages        []MCPRegistryPackage
	remotes         []MCPRegistryRemote
	document_sha256 string
	verified_digest bool
}

pub struct MCPRegistryParseResult {
pub:
	valid           bool
	server          MCPRegistryServer
	sha256          string
	digest_verified bool
	warnings        []string
}

pub struct MCPRegistryValidationResult {
pub:
	valid                       bool
	mode                        string
	name                        string @[omitempty]
	version                     string @[omitempty]
	url                         string @[omitempty]
	sha256                      string @[omitempty]
	digest_verified             bool   @[omitempty]
	https_only                  bool
	allow_template_versions     bool
	supported_registry_types    []string
	supported_remote_transports []string
	server                      ?MCPRegistryServer @[omitempty]
	warnings                    []string           @[omitempty]
}

pub struct MCPRegistryCatalogEntry {
pub:
	server       MCPRegistryServer
	status       string @[omitempty]
	published_at string @[omitempty]
	is_latest    bool   @[omitempty]
}

pub struct MCPRegistryCatalogSearchResult {
pub:
	registry_url   string
	query          string
	entries        []MCPRegistryCatalogEntry
	rejected_count int
	warnings       []string @[omitempty]
}

// has_mcp_registry_template detects unexpanded template placeholders such as
// ${VERSION}, {{version}}, or $VERSION so unpinned registry fields fail closed.
fn has_mcp_registry_template(value string) bool {
	if value.contains('$' + '{') || value.contains('{{') || value.contains('}}') {
		return true
	}
	for idx := 0; idx < value.len; idx++ {
		if value[idx] == `$` {
			return true
		}
	}
	return false
}

fn has_mcp_registry_unsafe_text(value string) bool {
	if value.contains('\x00') || shell_text_has_unsafe_controls(value) {
		return true
	}
	for ch in value {
		if ch < 32 || ch == 127 {
			return true
		}
	}
	return false
}

// validate_mcp_registry_name enforces the official MCP Registry reverse-DNS
// `<namespace>/<server>` format (e.g., `io.github.modelcontextprotocol/filesystem`).
fn validate_mcp_registry_name(raw_name string) !string {
	if raw_name.len == 0 || raw_name.len > max_mcp_registry_name_len {
		return error('MCP registry server name must be 1 to ${max_mcp_registry_name_len} bytes')
	}
	if raw_name != raw_name.trim_space() || has_mcp_registry_unsafe_text(raw_name)
		|| has_mcp_registry_template(raw_name) {
		return error('MCP registry server name contains unsafe characters or templates')
	}
	slash := raw_name.index('/') or {
		return error('MCP registry server name must use reverse-DNS <namespace>/<server> format')
	}
	if slash == 0 || slash == raw_name.len - 1 || raw_name[slash + 1..].contains('/') {
		return error('MCP registry server name must contain exactly one "/" separating namespace and server')
	}
	namespace := raw_name[..slash]
	server_slug := raw_name[slash + 1..]
	labels := namespace.split('.')
	if labels.len < 2 {
		return error('MCP registry namespace "${namespace}" must be reverse-DNS with at least two labels')
	}
	for label in labels {
		if label.len == 0 || label.len > 63 {
			return error('MCP registry namespace label in "${namespace}" is empty or too long')
		}
		if label.contains('--') {
			return error('MCP registry namespace label "${label}" must not contain "--"')
		}
		if !is_ascii_lower_alnum(label[0]) || !is_ascii_lower_alnum(label[label.len - 1]) {
			return error('MCP registry namespace label "${label}" must start and end with [a-z0-9]')
		}
		for ch in label {
			if !is_ascii_lower_alnum(ch) && ch != `-` {
				return error('MCP registry namespace label "${label}" must contain only [a-z0-9-]')
			}
		}
	}
	if server_slug.len == 0 || server_slug.len > 100 || server_slug.contains('..')
		|| server_slug.contains('--') {
		return error('MCP registry server slug "${server_slug}" is invalid')
	}
	if !is_ascii_alnum(server_slug[0]) || !is_ascii_alnum(server_slug[server_slug.len - 1]) {
		return error('MCP registry server slug "${server_slug}" must start and end with an alphanumeric character')
	}
	for ch in server_slug {
		if !is_ascii_alnum(ch) && ch !in [`-`, `_`, `.`] {
			return error('MCP registry server slug "${server_slug}" contains unsupported character')
		}
	}
	return raw_name
}

// validate_mcp_registry_version requires a concrete pinned version and fails
// closed on template strings (e.g. `${VERSION}`), ranges, or floating tags.
fn validate_mcp_registry_version(raw_version string) !string {
	if raw_version.len == 0 || raw_version.len > max_mcp_registry_version_len {
		return error('MCP registry version must be 1 to ${max_mcp_registry_version_len} bytes')
	}
	if raw_version != raw_version.trim_space() || has_mcp_registry_unsafe_text(raw_version)
		|| has_mcp_registry_template(raw_version) {
		return error('MCP registry version must be a concrete pinned version without templates or control characters')
	}
	lowered := raw_version.to_lower()
	if lowered in unpinned_mcp_version_keywords {
		return error('MCP registry version "${raw_version}" is floating/unpinned; a concrete version is required')
	}
	for forbidden in ['*', '^', '~', '>', '<', '=', '|', ',', ' ', '\t', '/', '\\'] {
		if raw_version.contains(forbidden) {
			return error('MCP registry version "${raw_version}" contains unpinned range or whitespace characters')
		}
	}
	mut body := raw_version
	if body.starts_with('v') || body.starts_with('V') {
		body = body[1..]
	}
	if body.len == 0 || body[0] < `0` || body[0] > `9` {
		return error('MCP registry version "${raw_version}" must start with a numeric version')
	}
	if !body.contains('.') {
		return error('MCP registry version "${raw_version}" must include major.minor components')
	}
	if body.ends_with('.') || body.ends_with('-') || body.ends_with('+') || body.contains('..') {
		return error('MCP registry version "${raw_version}" has malformed separators')
	}
	core := body.all_before('-').all_before('+')
	for segment in core.split('.') {
		if segment.len == 0 || segment.to_lower() == 'x' {
			return error('MCP registry version "${raw_version}" contains empty or wildcard segment')
		}
		for ch in segment {
			if ch < `0` || ch > `9` {
				return error('MCP registry version "${raw_version}" core segments must be numeric')
			}
		}
	}
	for ch in body {
		if !is_ascii_alnum(ch) && ch !in [`.`, `-`, `+`] {
			return error('MCP registry version "${raw_version}" contains invalid character')
		}
	}
	return raw_version
}

// validate_mcp_registry_https_url enforces HTTPS-only URLs without userinfo,
// fragments, templates, or unpinned cleartext HTTP endpoints.
fn validate_mcp_registry_https_url(raw_url string, field_label string) !string {
	if raw_url.len == 0 || raw_url.len > max_mcp_registry_url_len {
		return error('${field_label} URL must be 1 to ${max_mcp_registry_url_len} bytes')
	}
	if raw_url != raw_url.trim_space() || has_mcp_registry_unsafe_text(raw_url)
		|| has_mcp_registry_template(raw_url) {
		return error('${field_label} URL contains unsafe characters or unexpanded templates')
	}
	if raw_url.contains('#') || raw_url.contains('{') || raw_url.contains('}') {
		return error('${field_label} URL must not contain fragments or template braces')
	}
	for ch in raw_url {
		if ch <= 32 || ch >= 127 {
			return error('${field_label} URL must not contain whitespace or non-ASCII bytes')
		}
	}
	parsed := urllib.parse(raw_url) or { return error('${field_label} URL is malformed') }
	scheme := parsed.scheme.to_lower()
	if scheme != 'https' {
		return error('${field_label} URL must use HTTPS (cleartext "${scheme}://" is rejected)')
	}
	if userinfo := parsed.user {
		if userinfo.username != '' || userinfo.password != '' || userinfo.password_set {
			return error('${field_label} URL must not contain userinfo credentials')
		}
	}
	hostname := parsed.hostname()
	if parsed.host == '' || hostname.trim_space().len == 0 {
		return error('${field_label} URL must include a valid host')
	}
	colon := raw_url.index(':') or { return error('${field_label} URL is invalid') }
	if raw_url.len <= colon + 3 || !raw_url[colon + 1..].starts_with('//') {
		return error('${field_label} URL must include an authority')
	}
	authority_start := colon + 3
	mut authority_end := raw_url.len
	for delimiter in [`/`, `?`] {
		idx := raw_url[authority_start..].index_u8(delimiter)
		if idx >= 0 && authority_start + idx < authority_end {
			authority_end = authority_start + idx
		}
	}
	authority := raw_url[authority_start..authority_end]
	validate_plugin_mcp_authority(authority) or {
		return error('${field_label} URL authority is invalid: ${err.msg()}')
	}
	if !authority.starts_with('[') && !valid_plugin_hostname(hostname) {
		return error('${field_label} URL hostname is invalid')
	}
	return 'https' + raw_url[colon..]
}

// normalize_mcp_registry_sha256 validates a 64-hex SHA-256 digest (with optional
// `sha256:` prefix) and returns the lowercase 64-character hex string.
fn normalize_mcp_registry_sha256(raw string) !string {
	if raw.len == 0 || raw != raw.trim_space() || has_mcp_registry_unsafe_text(raw)
		|| has_mcp_registry_template(raw) {
		return error('SHA-256 digest must be a non-empty 64-character hex string without templates')
	}
	mut hex_part := raw
	if colon := raw.index(':') {
		alg := raw[..colon].to_lower()
		if alg != 'sha256' {
			return error('unsupported digest algorithm "${alg}"; only sha256 is accepted')
		}
		hex_part = raw[colon + 1..]
	}
	if hex_part.len != 64 {
		return error('SHA-256 digest must be exactly 64 hex characters')
	}
	for ch in hex_part {
		if !((ch >= `0` && ch <= `9`) || (ch >= `a` && ch <= `f`) || (ch >= `A` && ch <= `F`)) {
			return error('SHA-256 digest contains non-hex characters')
		}
	}
	return hex_part.to_lower()
}

fn compute_mcp_registry_sha256(payload []u8) string {
	return sha256.sum256(payload).hex()
}

// verify_mcp_registry_sha256 computes the SHA-256 digest of payload and performs
// constant-time comparison against expected_digest.
fn verify_mcp_registry_sha256(payload []u8, expected_digest string) !string {
	expected := normalize_mcp_registry_sha256(expected_digest)!
	actual := compute_mcp_registry_sha256(payload)
	if subtle.constant_time_compare(actual.bytes(), expected.bytes()) != 1 {
		return error('SHA-256 digest mismatch: expected ${expected}, got ${actual}')
	}
	return actual
}

fn parse_mcp_registry_server_json(raw_json string) !MCPRegistryServer {
	parsed := parse_and_verify_mcp_registry_server_json(raw_json, '')!
	return parsed.server
}

// parse_and_verify_mcp_registry_server_json strictly parses an official MCP
// Registry server.json payload and optionally verifies its SHA-256 digest.
// Performs zero network I/O and zero code execution.
fn parse_and_verify_mcp_registry_server_json(raw_json string, expected_sha256 string) !MCPRegistryParseResult {
	if raw_json.len == 0 || raw_json.len > max_mcp_registry_document_bytes {
		return error('server.json document must be 1 to ${max_mcp_registry_document_bytes} bytes')
	}
	doc_sha256 := compute_mcp_registry_sha256(raw_json.bytes())
	mut digest_verified := false
	if expected_sha256.trim_space().len > 0 {
		verify_mcp_registry_sha256(raw_json.bytes(), expected_sha256)!
		digest_verified = true
	}
	decoded := json2.decode[map[string]json2.Any](raw_json) or {
		return error('server.json is not a valid JSON object')
	}
	mut warnings := []string{}
	server := parse_mcp_registry_server_object(decoded, doc_sha256, digest_verified, mut warnings)!
	return MCPRegistryParseResult{
		valid:           true
		server:          server
		sha256:          doc_sha256
		digest_verified: digest_verified
		warnings:        warnings
	}
}

fn parse_mcp_registry_server_object(fields map[string]json2.Any, doc_sha256 string, digest_verified bool, mut warnings []string) !MCPRegistryServer {
	mut schema := ''
	if raw_schema := fields['\$schema'] {
		schema_str := require_mcp_registry_string(raw_schema, '\$schema')!
		schema = validate_mcp_registry_https_url(schema_str, '\$schema')!
	}
	raw_name := fields['name'] or { return error('server.json "name" is required') }
	name := validate_mcp_registry_name(require_mcp_registry_string(raw_name, 'name')!)!
	raw_version := fields['version'] or { return error('server.json "version" is required') }
	version := validate_mcp_registry_version(require_mcp_registry_string(raw_version, 'version')!)!

	mut title := ''
	if raw_title := fields['title'] {
		title = optional_safe_mcp_text(raw_title, 'title', 200)!
	}
	mut description := ''
	if raw_desc := fields['description'] {
		description = optional_safe_mcp_text(raw_desc, 'description', 2000)!
	}
	mut website_url := ''
	if raw_website := fields['websiteUrl'] {
		website_str := require_mcp_registry_string(raw_website, 'websiteUrl')!
		if website_str.len > 0 {
			website_url = validate_mcp_registry_https_url(website_str, 'websiteUrl')!
		}
	}
	mut repo := ?MCPRegistryRepository(none)
	if raw_repo := fields['repository'] {
		repo = parse_mcp_registry_repository(raw_repo)!
	}
	mut packages := []MCPRegistryPackage{}
	if raw_packages := fields['packages'] {
		if raw_packages !is []json2.Any {
			return error('server.json "packages" must be an array')
		}
		package_items := raw_packages as []json2.Any
		if package_items.len > max_mcp_registry_packages {
			return error('server.json "packages" exceeds ${max_mcp_registry_packages} entries')
		}
		for item in package_items {
			packages << parse_mcp_registry_package(item, version, mut warnings)!
		}
	}
	mut remotes := []MCPRegistryRemote{}
	if raw_remotes := fields['remotes'] {
		if raw_remotes !is []json2.Any {
			return error('server.json "remotes" must be an array')
		}
		remote_items := raw_remotes as []json2.Any
		if remote_items.len > max_mcp_registry_remotes {
			return error('server.json "remotes" exceeds ${max_mcp_registry_remotes} entries')
		}
		for item in remote_items {
			remotes << parse_mcp_registry_remote(item)!
		}
	}
	if packages.len == 0 && remotes.len == 0 {
		return error('server.json must declare at least one entry in "packages" or "remotes"')
	}
	return MCPRegistryServer{
		schema:          schema
		name:            name
		title:           title
		description:     description
		version:         version
		website_url:     website_url
		repository:      repo
		packages:        packages
		remotes:         remotes
		document_sha256: doc_sha256
		verified_digest: digest_verified
	}
}

fn parse_mcp_registry_repository(value json2.Any) !MCPRegistryRepository {
	if value !is map[string]json2.Any {
		return error('server.json "repository" must be an object')
	}
	fields := value as map[string]json2.Any
	mut url := ''
	if raw_url := fields['url'] {
		url_str := require_mcp_registry_string(raw_url, 'repository.url')!
		if url_str.len > 0 {
			url = validate_mcp_registry_https_url(url_str, 'repository.url')!
		}
	}
	mut source := ''
	if raw_source := fields['source'] {
		source = optional_safe_mcp_text(raw_source, 'repository.source', 64)!
	}
	mut subfolder := ''
	if raw_sub := fields['subfolder'] {
		subfolder = optional_safe_mcp_text(raw_sub, 'repository.subfolder', 256)!
		if subfolder.contains('..') || os.is_abs_path(subfolder) {
			return error('repository.subfolder must be a safe relative path')
		}
	}
	mut id := ''
	if raw_id := fields['id'] {
		id = optional_safe_mcp_text(raw_id, 'repository.id', 128)!
	}
	return MCPRegistryRepository{
		url:       url
		source:    source
		subfolder: subfolder
		id:        id
	}
}

fn parse_mcp_registry_package(value json2.Any, server_version string, mut warnings []string) !MCPRegistryPackage {
	if value !is map[string]json2.Any {
		return error('server.json package entry must be an object')
	}
	fields := value as map[string]json2.Any
	raw_reg := fields['registryType'] or {
		fields['registry_name'] or { return error('package "registryType" is required') }
	}
	registry_type := require_mcp_registry_string(raw_reg, 'package.registryType')!.to_lower()
	if registry_type !in supported_mcp_registry_types {
		return error('unsupported package registryType "${registry_type}"')
	}
	mut registry_base_url := ''
	if raw_base := fields['registryBaseUrl'] {
		base_str := require_mcp_registry_string(raw_base, 'package.registryBaseUrl')!
		if base_str.len > 0 {
			registry_base_url = validate_mcp_registry_https_url(base_str, 'package.registryBaseUrl')!
		}
	}
	raw_ident := fields['identifier'] or { return error('package "identifier" is required') }
	identifier := require_mcp_registry_string(raw_ident, 'package.identifier')!
	if identifier.len == 0 || identifier.len > 256 || identifier != identifier.trim_space()
		|| has_mcp_registry_unsafe_text(identifier) || has_mcp_registry_template(identifier) {
		return error('package "identifier" is invalid or contains templates')
	}
	for ch in identifier {
		if ch <= 32 || ch >= 127 || ch in [u8(`;`), `|`, `&`, `$`, 0x60, `\\`, 0x27, 0x22] {
			return error('package "identifier" contains unsafe characters')
		}
	}
	if registry_type == 'oci' && (identifier.ends_with(':latest') || identifier.ends_with(':edge')
		|| identifier.ends_with(':nightly')) {
		return error('OCI package identifier "${identifier}" must not use a floating tag')
	}
	mut pkg_version := ''
	if raw_ver := fields['version'] {
		ver_str := require_mcp_registry_string(raw_ver, 'package.version')!
		pkg_version = validate_mcp_registry_version(ver_str)!
	} else {
		pkg_version = server_version
	}
	mut file_sha256 := ''
	for digest_key in ['fileSha256', 'sha256', 'digest'] {
		if raw_digest := fields[digest_key] {
			digest_str := require_mcp_registry_string(raw_digest, 'package.${digest_key}')!
			if digest_str.len > 0 {
				file_sha256 = normalize_mcp_registry_sha256(digest_str)!
			}
			break
		}
	}
	if registry_type == 'mcpb' && file_sha256.len == 0 {
		warnings << 'mcpb package "${identifier}" has no fileSha256 digest'
	}
	mut runtime_hint := ''
	if raw_hint := fields['runtimeHint'] {
		runtime_hint = optional_safe_mcp_text(raw_hint, 'package.runtimeHint', 64)!
		if has_mcp_registry_template(runtime_hint) {
			return error('package "runtimeHint" must not contain templates')
		}
	}
	mut transport_type := 'stdio'
	mut transport_url := ''
	if raw_transport := fields['transport'] {
		if raw_transport is map[string]json2.Any {
			t_fields := raw_transport as map[string]json2.Any
			raw_t_type := t_fields['type'] or { return error('package.transport.type is required') }
			transport_type = require_mcp_registry_string(raw_t_type, 'package.transport.type')!.to_lower()
			if transport_type !in supported_mcp_package_transports {
				return error('unsupported package transport type "${transport_type}"')
			}
			if raw_t_url := t_fields['url'] {
				t_url_str := require_mcp_registry_string(raw_t_url, 'package.transport.url')!
				if t_url_str.len > 0 {
					transport_url = validate_mcp_registry_https_url(t_url_str, 'package.transport.url')!
				}
			}
		} else if raw_transport is string {
			transport_type = (raw_transport as string).to_lower()
			if transport_type !in supported_mcp_package_transports {
				return error('unsupported package transport type "${transport_type}"')
			}
		} else {
			return error('package.transport must be an object or string')
		}
	}
	return MCPRegistryPackage{
		registry_type:     registry_type
		registry_base_url: registry_base_url
		identifier:        identifier
		version:           pkg_version
		file_sha256:       file_sha256
		runtime_hint:      runtime_hint
		transport_type:    transport_type
		transport_url:     transport_url
	}
}

fn parse_mcp_registry_remote(value json2.Any) !MCPRegistryRemote {
	if value !is map[string]json2.Any {
		return error('server.json remote entry must be an object')
	}
	fields := value as map[string]json2.Any
	raw_type := fields['type'] or { return error('remote "type" is required') }
	transport_type := require_mcp_registry_string(raw_type, 'remote.type')!.to_lower()
	if transport_type !in supported_mcp_remote_transports {
		return error('unsupported remote transport type "${transport_type}"; expected streamable-http or sse')
	}
	raw_url := fields['url'] or { return error('remote "url" is required') }
	url := validate_mcp_registry_https_url(require_mcp_registry_string(raw_url, 'remote.url')!,
		'remote')!
	mut headers := []MCPRegistryHeaderSpec{}
	if raw_headers := fields['headers'] {
		if raw_headers is []json2.Any {
			for item in raw_headers as []json2.Any {
				if item !is map[string]json2.Any {
					return error('remote header entry must be an object')
				}
				h_fields := item as map[string]json2.Any
				raw_h_name := h_fields['name'] or { return error('remote header "name" is required') }
				h_name := require_mcp_registry_string(raw_h_name, 'remote.header.name')!
				if !valid_http_header(h_name, 'x') {
					return error('remote header name "${h_name}" is invalid')
				}
				mut desc := ''
				if raw_desc := h_fields['description'] {
					desc = optional_safe_mcp_text(raw_desc, 'remote.header.description', 512)!
				}
				mut is_required := false
				if raw_req := h_fields['isRequired'] {
					if raw_req is bool {
						is_required = raw_req
					}
				}
				mut is_secret := false
				if raw_sec := h_fields['isSecret'] {
					if raw_sec is bool {
						is_secret = raw_sec
					}
				}
				headers << MCPRegistryHeaderSpec{
					name:        h_name
					description: desc
					is_required: is_required
					is_secret:   is_secret
				}
			}
		} else if raw_headers is map[string]json2.Any {
			for key, raw_val in raw_headers as map[string]json2.Any {
				val := require_mcp_registry_string(raw_val, 'remote.headers.${key}')!
				if !valid_http_header(key, val) {
					return error('remote header "${key}" is invalid')
				}
				headers << MCPRegistryHeaderSpec{
					name: key
				}
			}
		} else {
			return error('remote "headers" must be an array or object')
		}
	}
	return MCPRegistryRemote{
		transport_type: transport_type
		url:            url
		headers:        headers
	}
}

fn require_mcp_registry_string(value json2.Any, field_name string) !string {
	if value !is string {
		return error('${field_name} must be a string')
	}
	str := value as string
	if has_mcp_registry_unsafe_text(str) {
		return error('${field_name} contains unsafe control characters')
	}
	return str
}

fn optional_safe_mcp_text(value json2.Any, field_name string, max_len int) !string {
	str := require_mcp_registry_string(value, field_name)!
	if str.len > max_len {
		return error('${field_name} exceeds ${max_len} bytes')
	}
	return str
}

fn is_ascii_lower_alnum(ch u8) bool {
	return (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`)
}

fn is_ascii_alnum(ch u8) bool {
	return (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
}

// parse_mcp_registry_catalog_response parses an official MCP Registry `/v0/servers`
// catalog payload and verifies each server entry, skipping invalid entries fail-closed.
fn parse_mcp_registry_catalog_response(raw_json string, registry_url string, query string) !MCPRegistryCatalogSearchResult {
	if raw_json.len == 0 || raw_json.len > max_mcp_registry_document_bytes * 4 {
		return error('MCP registry catalog response is empty or exceeds size limit')
	}
	decoded := json2.decode[map[string]json2.Any](raw_json) or {
		return error('MCP registry catalog response is not valid JSON')
	}
	raw_servers := decoded['servers'] or {
		return error('MCP registry catalog response missing "servers" array')
	}
	if raw_servers !is []json2.Any {
		return error('MCP registry catalog "servers" must be an array')
	}
	mut entries := []MCPRegistryCatalogEntry{}
	mut rejected_count := 0
	mut warnings := []string{}
	for item in raw_servers as []json2.Any {
		if item !is map[string]json2.Any {
			rejected_count++
			continue
		}
		item_map := item as map[string]json2.Any
		server_map := if nested := item_map['server'] {
			if nested !is map[string]json2.Any {
				rejected_count++
				continue
			}
			nested as map[string]json2.Any
		} else {
			item_map
		}
		encoded_server := json2.encode(server_map)
		doc_sha := compute_mcp_registry_sha256(encoded_server.bytes())
		mut entry_warnings := []string{}
		server := parse_mcp_registry_server_object(server_map, doc_sha, false, mut entry_warnings) or {
			rejected_count++
			warnings << 'rejected unverified entry: ${err.msg()}'
			continue
		}
		warnings << entry_warnings
		mut status := ''
		mut published_at := ''
		mut is_latest := false
		if raw_meta := item_map['_meta'] {
			if raw_meta is map[string]json2.Any {
				meta_map := raw_meta as map[string]json2.Any
				if official := meta_map['io.modelcontextprotocol.registry/official'] {
					if official is map[string]json2.Any {
						off := official as map[string]json2.Any
						if s := off['status'] {
							if s is string {
								status = s
							}
						}
						if p := off['publishedAt'] {
							if p is string {
								published_at = p
							}
						}
						if l := off['isLatest'] {
							if l is bool {
								is_latest = l
							}
						}
					}
				}
			}
		}
		if status == 'deleted' {
			rejected_count++
			continue
		}
		entries << MCPRegistryCatalogEntry{
			server:       server
			status:       status
			published_at: published_at
			is_latest:    is_latest
		}
	}
	return MCPRegistryCatalogSearchResult{
		registry_url:   registry_url
		query:          query
		entries:        entries
		rejected_count: rejected_count
		warnings:       warnings
	}
}

fn build_mcp_registry_search_url(base_url string, query string, limit int) !string {
	effective_base := if base_url.trim_space().len == 0 {
		default_mcp_registry_base_url
	} else {
		base_url.trim_space()
	}
	clean_base := validate_mcp_registry_https_url(effective_base, 'registry')!
	trimmed_base := clean_base.trim_right('/')
	if has_mcp_registry_unsafe_text(query) || has_mcp_registry_template(query) {
		return error('registry search query contains unsafe characters or templates')
	}
	bounded_limit := if limit < 1 {
		20
	} else if limit > max_mcp_registry_search_limit {
		max_mcp_registry_search_limit
	} else {
		limit
	}
	encoded_query := urllib.query_escape(query.trim_space())
	if encoded_query.len > 0 {
		return '${trimmed_base}/v0/servers?search=${encoded_query}&limit=${bounded_limit}'
	}
	return '${trimmed_base}/v0/servers?limit=${bounded_limit}'
}

// fetch_mcp_registry_catalog performs an explicit opt-in HTTPS GET against an
// official MCP Registry endpoint and strictly validates every returned entry.
fn fetch_mcp_registry_catalog(base_url string, query string, limit int) !MCPRegistryCatalogSearchResult {
	url := build_mcp_registry_search_url(base_url, query, limit)!
	mut req := http.prepare(http.FetchConfig{
		url:          url
		method:       .get
		read_timeout: mcp_registry_fetch_timeout_seconds * time.second
	}) or { return error('unable to prepare MCP registry request: ${err.msg()}') }
	req.add_header(.accept, 'application/json')
	req.user_agent = 'veasel/${product_version}'
	resp := req.do() or { return error('MCP registry request failed: ${err.msg()}') }
	if resp.status_code != 200 {
		return error('MCP registry returned HTTP ${resp.status_code}')
	}
	return parse_mcp_registry_catalog_response(resp.body, url, query)
}

// decode_mcp_registry_parse_request accepts either a raw server.json object or
// a wrapper `{ "server_json": "...", "document": {...}, "expected_sha256": "..." }`.
fn decode_mcp_registry_parse_request(body string, query_expected_sha256 string) !(string, string) {
	if body.len == 0 || body.len > max_mcp_registry_document_bytes {
		return error('request body must be 1 to ${max_mcp_registry_document_bytes} bytes')
	}
	fields := json2.decode[map[string]json2.Any](body) or {
		return error('request body must be a valid JSON object')
	}
	mut expected := query_expected_sha256.trim_space()
	if raw_exp := fields['expected_sha256'] {
		if raw_exp !is string {
			return error('expected_sha256 must be a string')
		}
		expected = (raw_exp as string).trim_space()
	}
	if raw_str := fields['server_json'] {
		if raw_str !is string {
			return error('server_json must be a JSON string')
		}
		return raw_str as string, expected
	}
	if raw_doc := fields['document'] {
		if raw_doc !is map[string]json2.Any {
			return error('document must be a JSON object')
		}
		return json2.encode(raw_doc), expected
	}
	return body, expected
}

fn validate_mcp_registry_query_params(query map[string]string) !MCPRegistryValidationResult {
	server_json := query['server_json'] or { '' }
	expected_sha256 := query['expected_sha256'] or { '' }
	if server_json.len > 0 {
		parsed := parse_and_verify_mcp_registry_server_json(server_json, expected_sha256)!
		return MCPRegistryValidationResult{
			valid:                       true
			mode:                        'document'
			name:                        parsed.server.name
			version:                     parsed.server.version
			sha256:                      parsed.sha256
			digest_verified:             parsed.digest_verified
			https_only:                  true
			allow_template_versions:     false
			supported_registry_types:    supported_mcp_registry_types
			supported_remote_transports: supported_mcp_remote_transports
			server:                      parsed.server
			warnings:                    parsed.warnings
		}
	}
	name_param := query['name'] or { '' }
	version_param := query['version'] or { '' }
	url_param := query['url'] or { '' }
	sha256_param := query['sha256'] or { query['digest'] or { '' } }
	has_any_field := name_param.len > 0 || version_param.len > 0 || url_param.len > 0
		|| sha256_param.len > 0 || expected_sha256.len > 0
	if !has_any_field {
		return MCPRegistryValidationResult{
			valid:                       true
			mode:                        'policy'
			https_only:                  true
			allow_template_versions:     false
			supported_registry_types:    supported_mcp_registry_types
			supported_remote_transports: supported_mcp_remote_transports
		}
	}
	mut validated_name := ''
	if name_param.len > 0 {
		validated_name = validate_mcp_registry_name(name_param)!
	}
	mut validated_version := ''
	if version_param.len > 0 {
		validated_version = validate_mcp_registry_version(version_param)!
	}
	mut validated_url := ''
	if url_param.len > 0 {
		validated_url = validate_mcp_registry_https_url(url_param, 'remote')!
	}
	mut normalized_sha := ''
	mut digest_verified := false
	if sha256_param.len > 0 {
		normalized_sha = normalize_mcp_registry_sha256(sha256_param)!
	}
	if expected_sha256.len > 0 {
		normalized_expected := normalize_mcp_registry_sha256(expected_sha256)!
		if normalized_sha.len > 0 {
			if subtle.constant_time_compare(normalized_sha.bytes(), normalized_expected.bytes()) != 1 {
				return error('SHA-256 digest mismatch: expected ${normalized_expected}, got ${normalized_sha}')
			}
			digest_verified = true
		} else {
			normalized_sha = normalized_expected
		}
	}
	return MCPRegistryValidationResult{
		valid:                       true
		mode:                        'fields'
		name:                        validated_name
		version:                     validated_version
		url:                         validated_url
		sha256:                      normalized_sha
		digest_verified:             digest_verified
		https_only:                  true
		allow_template_versions:     false
		supported_registry_types:    supported_mcp_registry_types
		supported_remote_transports: supported_mcp_remote_transports
	}
}
