module main

import db.sqlite
import json2
import math
import os
import time

const max_person_file_bytes = 64 * 1024
const max_person_system_prompt_bytes = 16 * 1024
const person_spec_id = 'agent-toolkit/person@1'
const people_bindings_spec_id = 'agent-toolkit/people-bindings@1'
const munder_hire_spec_id = 'munder-difflin/hire@1'
const valid_person_harnesses = ['veasel', 'claude-code', 'codex', 'opencode', 'agy', 'copilot-cli',
	'cursor-agent', 'muse', 'pi', 'goose', 'aider', 'qwen-code', 'custom']

pub struct PersonAvatar {
pub:
	character string @[omitempty]
	accent    string @[omitempty]
	sprite    string @[omitempty]
	outfit    string @[omitempty]
	hat       string @[omitempty]
	accessory string @[omitempty]
}

pub struct PersonPermissions {
pub:
	allow_tools      []string @[omitempty]
	deny_tools       []string @[omitempty]
	allow_auto_edit  ?bool
	allow_autonomous ?bool
}

pub struct PersonBudget {
pub:
	max_tokens   ?i64 @[omitempty]
	max_cost_usd ?f64 @[omitempty]
	max_seconds  ?int @[omitempty]
}

pub struct PersonImportSource {
pub:
	spec               string
	id                 string @[omitempty]
	review_required    bool
	auto_spawn         bool
	auto_install       bool
	live_sync          bool
	original_character string @[omitempty]
	original_accent    string @[omitempty]
}

pub struct Person {
pub:
	spec               string
	id                 string
	name               string
	role               string
	goal               string
	notes              string @[omitempty]
	archived           bool
	definition_id      string              @[omitempty]
	avatar             ?PersonAvatar       @[omitempty]
	harness            string              @[omitempty]
	custom_command     string              @[omitempty]
	cli_flags          []string            @[omitempty]
	system_prompt      string              @[omitempty]
	preferred_provider string              @[omitempty]
	preferred_model    string              @[omitempty]
	reasoning_effort   string              @[json: 'reasoning_effort'; omitempty]
	permission_mode    string              @[omitempty]
	permissions        ?PersonPermissions  @[omitempty]
	capabilities       []string            @[omitempty]
	skills             []string            @[omitempty]
	mcp_servers        []string            @[omitempty]
	studio_bindings    []string            @[omitempty]
	project_bindings   []string            @[omitempty]
	isolation          string              @[omitempty]
	budget             ?PersonBudget       @[omitempty]
	import_source      ?PersonImportSource @[omitempty]
	reports_to         string              @[json: 'reports_to'; omitempty]
	department         string              @[omitempty]
	title              string              @[omitempty]
	org_id             string              @[json: 'org_id'; omitempty]
}

pub struct OrgChartNode {
pub:
	person               Person
	reports_to           string @[json: 'reports_to'; omitempty]
	department           string @[omitempty]
	title                string @[omitempty]
	org_id               string @[json: 'org_id'; omitempty]
	depth                int
	direct_reports_count int      @[json: 'direct_reports_count']
	direct_report_ids    []string @[json: 'direct_report_ids']
	manager_missing      bool     @[json: 'manager_missing'; omitempty]
}

struct PersonDiskAvatar {
	character string @[omitempty]
	accent    string @[omitempty]
}

struct PersonDiskRecord {
	spec               string
	id                 string
	name               string
	role               string
	goal               string
	notes              string @[omitempty]
	archived           bool
	definition_id      string              @[omitempty]
	avatar             ?PersonDiskAvatar   @[omitempty]
	preferred_provider string              @[omitempty]
	preferred_model    string              @[omitempty]
	capabilities       []string            @[omitempty]
	skills             []string            @[omitempty]
	mcp_servers        []string            @[omitempty]
	isolation          string              @[omitempty]
	budget             ?PersonBudget       @[omitempty]
	import_source      ?PersonImportSource @[omitempty]
}

fn to_person_disk_record(p Person) PersonDiskRecord {
	disk_avatar := if av := p.avatar {
		if av.character.len > 0 || av.accent.len > 0 {
			?PersonDiskAvatar(PersonDiskAvatar{
				character: av.character
				accent:    av.accent
			})
		} else {
			none
		}
	} else {
		none
	}
	p_name := p.name.trim_space()
	p_goal := p.goal.trim_space()
	p_notes := p.notes.trim_space()
	return PersonDiskRecord{
		spec:               p.spec
		id:                 p.id
		name:               p_name
		role:               p.role
		goal:               p_goal
		notes:              p_notes
		archived:           p.archived
		definition_id:      p.definition_id
		avatar:             disk_avatar
		preferred_provider: p.preferred_provider
		preferred_model:    p.preferred_model
		capabilities:       p.capabilities
		skills:             p.skills
		mcp_servers:        p.mcp_servers
		isolation:          p.isolation
		budget:             p.budget
		import_source:      p.import_source
	}
}

pub struct PersonRoleBinding {
pub:
	role             string
	person_id        string
	preferred_people []string
}

pub struct PersonSession {
pub:
	id         string
	workspace  string
	person_id  string
	person     string
	role       string
	project_id string
	cwd        string
	provider   string
	model      string
	session_id string @[omitempty]
	pty_id     string @[omitempty]
	status     string // launching | running | completed | failed | stopped | timed_out | interrupted
	started_at string
	ended_at   string
	exit_code  int
}

pub struct MunderImportReview {
pub:
	person  Person
	ignored []string
}

pub struct ResolvedTeamworkPerson {
pub:
	person_id string
	name      string
	provider  string
	model     string
	ephemeral bool
}

fn migrate_person_sessions(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS person_sessions (
		id TEXT PRIMARY KEY NOT NULL,
		workspace TEXT NOT NULL,
		person_id TEXT NOT NULL,
		person TEXT NOT NULL DEFAULT '',
		role TEXT NOT NULL DEFAULT '',
		project_id TEXT NOT NULL DEFAULT '',
		cwd TEXT NOT NULL DEFAULT '',
		provider TEXT NOT NULL DEFAULT '',
		model TEXT NOT NULL DEFAULT '',
		session_id TEXT NOT NULL DEFAULT '',
		pty_id TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('launching', 'running', 'completed', 'failed', 'stopped', 'timed_out', 'interrupted')),
		started_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		ended_at TEXT NOT NULL DEFAULT '',
		exit_code INTEGER NOT NULL DEFAULT -1
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS person_sessions_workspace_started ON person_sessions (workspace, started_at DESC, id)')!
	db.exec('CREATE INDEX IF NOT EXISTS person_sessions_person_status ON person_sessions (person_id, status)')!
	add_column_if_missing(db, 'teamwork_members', 'person_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_members', 'ephemeral', 'INTEGER NOT NULL DEFAULT 1')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (52)')!
	db.commit()!
}

fn recover_interrupted_person_sessions(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	_ = db.exec("UPDATE person_sessions SET status = 'interrupted', ended_at = CURRENT_TIMESTAMP WHERE status IN ('launching', 'running')")!
	db.commit()!
}

fn is_valid_person_slug(id string) bool {
	if id.len == 0 || id.len > 64 {
		return false
	}
	c0 := id[0]
	if !((c0 >= `a` && c0 <= `z`) || (c0 >= `0` && c0 <= `9`)) {
		return false
	}
	for i in 1 .. id.len {
		ch := id[i]
		if !((ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `_` || ch == `-`) {
			return false
		}
	}
	return true
}

fn is_valid_person_ref(val string) bool {
	if val.len == 0 || val.len > 128 {
		return false
	}
	c0 := val[0]
	if !((c0 >= `a` && c0 <= `z`) || (c0 >= `A` && c0 <= `Z`) || (c0 >= `0` && c0 <= `9`)) {
		return false
	}
	for i in 1 .. val.len {
		ch := val[i]
		if !((ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
			|| ch in [`.`, `_`, `:`, `/`, `-`]) {
			return false
		}
	}
	return true
}

fn is_valid_hex_accent(accent string) bool {
	if accent.len != 7 || accent[0] != `#` {
		return false
	}
	for i in 1 .. 7 {
		ch := accent[i]
		if !((ch >= `0` && ch <= `9`) || (ch >= `a` && ch <= `f`) || (ch >= `A` && ch <= `F`)) {
			return false
		}
	}
	return true
}

fn contains_secret_like_token(text string) bool {
	if text.len == 0 {
		return false
	}
	for marker in ['-----BEGIN ', 'sk-ant-', 'sk-proj-', 'ghp_', 'gho_', 'github_pat_', 'xoxb-',
		'xoxp-', 'AKIA', 'AIzaSy'] {
		if text.contains(marker) {
			return true
		}
	}
	mut pos := 0
	for {
		idx := text.index_after('sk-', pos) or { break }
		if text.len - idx >= 23 {
			mut run := 0
			for ch in text[idx + 3..] {
				if (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
					|| ch == `_` || ch == `-` {
					run++
				} else {
					break
				}
			}
			if run >= 20 {
				return true
			}
		}
		pos = idx + 3
	}
	return false
}

fn has_control_or_nul(s string) bool {
	for ch in s {
		if ch == 0 || (ch < 32 && ch !in [`\n`, `\r`, `\t`]) || ch == 127 {
			return true
		}
	}
	return false
}

fn validate_person_json_raw(raw string) !Person {
	return validate_person_json_internal(raw, false, false)
}

fn validate_person_dto_json_raw(raw string, confirm_bypass bool) !Person {
	return validate_person_json_internal(raw, true, confirm_bypass)
}

fn validate_person_json_internal(raw string, allow_extended bool, confirm_bypass bool) !Person {
	if raw.len > max_person_file_bytes {
		return error('Person JSON exceeds 64 KiB limit')
	}
	if raw.contains('\0') {
		return error('Person JSON contains NUL byte')
	}
	root := json2.decode[json2.Any](raw) or { return error('Person must be valid JSON') }
	if root !is map[string]json2.Any {
		return error('Person must be a JSON object')
	}
	fields := root as map[string]json2.Any
	mut allowed_top := ['spec', 'id', 'name', 'role', 'goal', 'notes', 'archived', 'definition_id',
		'avatar', 'preferred_provider', 'preferred_model', 'capabilities', 'skills', 'mcp_servers',
		'isolation', 'budget', 'import_source']
	if allow_extended {
		allowed_top << ['harness', 'custom_command', 'cli_flags', 'system_prompt', 'permission_mode',
			'permissions', 'studio_bindings', 'project_bindings', 'reports_to', 'department', 'title',
			'org_id', 'reasoning_effort']
	}
	for k, _ in fields {
		if k !in allowed_top {
			return error('Person contains unknown property: ${k}')
		}
	}
	if budget_any := fields['budget'] {
		if budget_any !is map[string]json2.Any {
			return error('Person budget must be an object')
		}
		bm := budget_any as map[string]json2.Any
		for bk, bv in bm {
			if bk !in ['max_tokens', 'max_cost_usd', 'max_seconds'] {
				return error('Person budget contains unknown property: ${bk}')
			}
			match bv {
				f64 {
					if math.is_nan(bv) || math.is_inf(bv, 0) || bv < 0 {
						return error('Person budget ${bk} must be finite and non-negative')
					}
				}
				int {
					if bv < 0 {
						return error('Person budget ${bk} must be non-negative')
					}
				}
				i64 {
					if bv < 0 {
						return error('Person budget ${bk} must be non-negative')
					}
				}
				else {
					return error('Person budget ${bk} must be numeric')
				}
			}
		}
	}
	if av_any := fields['avatar'] {
		if av_any !is map[string]json2.Any {
			return error('Person avatar must be an object')
		}
		mut allowed_avatar := ['character', 'accent']
		if allow_extended {
			allowed_avatar << ['sprite', 'outfit', 'hat', 'accessory']
		}
		for ak, _ in av_any as map[string]json2.Any {
			if ak !in allowed_avatar {
				return error('Person avatar contains unknown property: ${ak}')
			}
		}
	}
	if allow_extended {
		if perm_any := fields['permissions'] {
			if perm_any !is map[string]json2.Any {
				return error('Person permissions must be an object')
			}
			for pk, _ in perm_any as map[string]json2.Any {
				if pk !in ['allow_tools', 'deny_tools', 'allow_auto_edit', 'allow_autonomous'] {
					return error('Person permissions contains unknown property: ${pk}')
				}
			}
		}
	}
	if imp_any := fields['import_source'] {
		if imp_any !is map[string]json2.Any {
			return error('Person import_source must be an object')
		}
		im := imp_any as map[string]json2.Any
		for ik, _ in im {
			if ik !in ['spec', 'id', 'review_required', 'auto_spawn', 'auto_install', 'live_sync',
				'original_character', 'original_accent'] {
				return error('Person import_source contains unknown property: ${ik}')
			}
		}
		for req in ['spec', 'review_required', 'auto_spawn', 'auto_install', 'live_sync'] {
			if req !in im {
				return error('Person import_source missing required field: ${req}')
			}
		}
	}
	person := json2.decode[Person](raw) or { return error('Person JSON schema mismatch: ${err.msg()}') }
	validate_person_struct_with_bypass(person, confirm_bypass)!
	return person
}

fn validate_person_struct(p Person) ! {
	validate_person_struct_with_bypass(p, false)!
}

fn validate_person_struct_with_bypass(p Person, confirm_bypass bool) ! {
	if p.spec != person_spec_id {
		return error('Person spec must be ${person_spec_id}')
	}
	if !is_valid_person_slug(p.id) {
		return error('Person id must match ^[a-z0-9][a-z0-9_-]*$ (max 64 chars)')
	}
	if !is_valid_person_slug(p.role) {
		return error('Person role must match ^[a-z0-9][a-z0-9_-]*$ (max 64 chars)')
	}
	name := p.name.trim_space()
	goal := p.goal.trim_space()
	if name.len == 0 || p.name.len > 128 || has_control_or_nul(p.name) {
		return error('Person name must be 1 to 128 characters')
	}
	if goal.len == 0 || p.goal.len > 2048 || has_control_or_nul(p.goal) {
		return error('Person goal must be 1 to 2048 characters')
	}
	if contains_secret_like_token(name) || contains_secret_like_token(goal) {
		return error('Person fields must not contain API keys or secrets')
	}
	if p.notes.len > 0 {
		notes := p.notes.trim_space()
		if notes.len == 0 || p.notes.len > 8192 || has_control_or_nul(p.notes) {
			return error('Person notes must be 1 to 8192 printable characters')
		}
		if contains_secret_like_token(notes) {
			return error('Person fields must not contain API keys or secrets')
		}
	}
	if p.system_prompt.len > 0 {
		prompt := p.system_prompt.trim_space()
		if prompt.len == 0 || p.system_prompt.len > max_person_system_prompt_bytes
			|| has_control_or_nul(p.system_prompt) {
			return error('Person system_prompt must be 1 to ${max_person_system_prompt_bytes} printable characters')
		}
		if contains_secret_like_token(p.system_prompt) {
			return error('Person system_prompt must not contain API keys or secrets')
		}
	}
	if p.harness.len > 0 && p.harness !in valid_person_harnesses {
		return error('Person harness "${p.harness}" is not supported')
	}
	if p.harness == 'custom' || p.custom_command.len > 0 {
		_ = validate_custom_command(p.custom_command)!
	}
	if p.permission_mode.len > 0 && p.permission_mode !in valid_session_permission_modes {
		return error('Person permission_mode must be ask, accept-edits, plan, or bypass')
	}
	_ = validate_cli_flags(p.cli_flags, p.permission_mode, confirm_bypass)!
	if perm := p.permissions {
		if perm.allow_tools.len > 32 {
			return error('Person permissions.allow_tools exceeds 32 entries')
		}
		if perm.deny_tools.len > 32 {
			return error('Person permissions.deny_tools exceeds 32 entries')
		}
		for rule in perm.allow_tools {
			_ = parse_execution_tool_rule('allow', rule)!
		}
		for rule in perm.deny_tools {
			_ = parse_execution_tool_rule('deny', rule)!
		}
	}
	if p.definition_id.len > 0 && !is_valid_person_ref(p.definition_id) {
		return error('Person definition_id is invalid')
	}
	if p.preferred_provider.len > 0 && !is_valid_person_ref(p.preferred_provider) {
		return error('Person preferred_provider is invalid')
	}
	if p.preferred_model.len > 0 && !is_valid_person_ref(p.preferred_model) {
		return error('Person preferred_model is invalid')
	}
	if p.reasoning_effort.len > 0 {
		_ = normalize_reasoning_effort(p.reasoning_effort)!
	}
	if p.org_id.len > 0 {
		if !is_valid_person_ref(p.org_id) || contains_secret_like_token(p.org_id) {
			return error('Person org_id is invalid')
		}
	}
	if p.reports_to.len > 0 {
		if !is_valid_person_slug(p.reports_to) {
			return error('Person reports_to must match ^[a-z0-9][a-z0-9_-]*$ (max 64 chars)')
		}
		if p.reports_to == p.id {
			return error('Person cannot report to self')
		}
	}
	if p.department.len > 0 {
		dept := p.department.trim_space()
		if dept.len == 0 || p.department.len > 128 || has_control_or_nul(p.department) {
			return error('Person department must be 1 to 128 printable characters')
		}
		if contains_secret_like_token(dept) {
			return error('Person fields must not contain API keys or secrets')
		}
	}
	if p.title.len > 0 {
		title := p.title.trim_space()
		if title.len == 0 || p.title.len > 128 || has_control_or_nul(p.title) {
			return error('Person title must be 1 to 128 printable characters')
		}
		if contains_secret_like_token(title) {
			return error('Person fields must not contain API keys or secrets')
		}
	}
	if p.isolation.len > 0 && p.isolation !in ['inherited', 'worktree', 'session'] {
		return error('Person isolation must be inherited, worktree, or session')
	}
	if av := p.avatar {
		if av.character.len > 0 && !is_valid_person_slug(av.character) {
			return error('Person avatar.character is invalid')
		}
		if av.accent.len > 0 && !is_valid_hex_accent(av.accent) {
			return error('Person avatar.accent must be #RRGGBB hex')
		}
		for ext_field in [av.sprite, av.outfit, av.hat, av.accessory] {
			if ext_field.len > 0 && !is_valid_person_slug(ext_field) {
				return error('Person extended avatar field is invalid')
			}
		}
	}
	for label, list in {
		'capabilities':     p.capabilities
		'skills':           p.skills
		'mcp_servers':      p.mcp_servers
		'project_bindings': p.project_bindings
	} {
		if list.len > 32 {
			return error('Person ${label} exceeds 32 entries')
		}
		mut seen := map[string]bool{}
		for item in list {
			if !is_valid_person_ref(item) || item.contains('..') || seen[item] {
				return error('Person ${label} contains invalid or duplicate entry')
			}
			seen[item] = true
		}
	}
	if p.studio_bindings.len > 16 {
		return error('Person studio_bindings exceeds 16 entries')
	}
	mut seen_studios := map[string]bool{}
	for studio in p.studio_bindings {
		if !is_valid_person_ref(studio) || seen_studios[studio] {
			return error('Person studio_bindings contains invalid or duplicate entry')
		}
		seen_studios[studio] = true
	}
	if b := p.budget {
		if mt := b.max_tokens {
			if mt < 0 || mt > 1_000_000_000 {
				return error('Person budget.max_tokens out of range')
			}
		}
		if mc := b.max_cost_usd {
			if math.is_nan(mc) || math.is_inf(mc, 0) || mc < 0 || mc > 1_000_000 {
				return error('Person budget.max_cost_usd out of range')
			}
		}
		if ms := b.max_seconds {
			if ms < 0 || ms > 31_536_000 {
				return error('Person budget.max_seconds out of range')
			}
		}
	}
	if imp := p.import_source {
		if imp.spec != munder_hire_spec_id || !imp.review_required || imp.auto_spawn
			|| imp.auto_install || imp.live_sync {
			return error('Person import_source must enforce review_required=true and auto_spawn/auto_install/live_sync=false')
		}
		if imp.id.len > 0 && !is_valid_person_ref(imp.id) {
			return error('Person import_source.id is invalid')
		}
		if imp.original_character.len > 128 || has_control_or_nul(imp.original_character)
			|| contains_secret_like_token(imp.original_character) {
			return error('Person import_source.original_character must be <= 128 printable characters')
		}
		if imp.original_accent.len > 128 || has_control_or_nul(imp.original_accent)
			|| contains_secret_like_token(imp.original_accent) {
			return error('Person import_source.original_accent must be <= 128 printable characters')
		}
	}
}

fn ensure_people_dir_nofollow(workspace string) !string {
	ws := canonical_workspace_root(workspace)!
	people_dir := os.join_path(ws, 'people')
	if os.is_link(people_dir) {
		return error('people directory must not be a symlink')
	}
	ensure_directory(people_dir)!
	if os.is_link(people_dir) {
		return error('people directory must not be a symlink')
	}
	return people_dir
}

fn read_person_file_confined(people_dir string, file_name string) !string {
	$if !windows {
		bytes := confined_read_file(os.join_path(people_dir, file_name), max_person_file_bytes)!
		return bytes.bytestr()
	} $else {
		p := os.join_path(people_dir, file_name)
		if os.is_link(p) {
			return error('person file must not be a symlink')
		}
		raw := os.read_file(p)!
		if raw.len > max_person_file_bytes {
			return error('person file exceeds 64 KiB limit')
		}
		return raw
	}
}

fn write_person_file_confined(people_dir string, file_name string, content string) ! {
	if content.len > max_person_file_bytes {
		return error('person file exceeds 64 KiB limit')
	}
	target := os.join_path(people_dir, file_name)
	if os.is_link(target) {
		return error('person file must not be a symlink')
	}
	$if !windows {
		dirfd := C.open(&char(people_dir.str), C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW | C.O_CLOEXEC,
			0)
		if dirfd < 0 {
			return error('people directory cannot be opened safely')
		}
		defer { confined_close(dirfd) }
		existing_fd, exists := confined_open_leaf(dirfd, file_name, true)!
		if exists {
			confined_close(existing_fd)
		}
		tmp_name := '.${file_name}.tmp.${os.getpid()}.${time.ticks()}'
		confined_write_temp_and_rename(dirfd, tmp_name, file_name, content, 0o644)!
	} $else {
		write_private_file_atomic(target, content)!
	}
}

fn list_workspace_people(workspace string) ![]Person {
	ws := canonical_workspace_root(workspace)!
	people_dir := os.join_path(ws, 'people')
	if os.is_link(people_dir) {
		return error('people directory must not be a symlink')
	}
	if !os.is_dir(people_dir) {
		return []Person{}
	}
	mut files := os.ls(people_dir) or { return []Person{} }
	files.sort()
	mut people := []Person{}
	for name in files {
		if !name.ends_with('.json') {
			continue
		}
		raw := read_person_file_confined(people_dir, name) or { continue }
		person := validate_person_json_raw(raw) or { continue }
		expected_id := name[..name.len - '.json'.len]
		if person.id != expected_id {
			continue
		}
		people << person
	}
	return people
}

fn get_workspace_person(workspace string, id string) !Person {
	if !is_valid_person_slug(id) {
		return error('invalid person id')
	}
	ws := canonical_workspace_root(workspace)!
	people_dir := os.join_path(ws, 'people')
	if os.is_link(people_dir) {
		return error('people directory must not be a symlink')
	}
	file_name := '${id}.json'
	target := os.join_path(people_dir, file_name)
	if !os.exists(target) && !os.is_link(target) {
		return error('person not found')
	}
	raw := read_person_file_confined(people_dir, file_name)!
	person := validate_person_json_raw(raw)!
	if person.id != id {
		return error('person id mismatch in ${file_name}')
	}
	return person
}

fn save_workspace_person(workspace string, person Person, expect_create bool) !Person {
	return save_workspace_person_internal(workspace, person, expect_create, false)
}

fn save_workspace_person_internal(workspace string, person Person, expect_create bool, confirm_bypass bool) !Person {
	validate_person_struct_with_bypass(person, confirm_bypass)!
	disk_record := to_person_disk_record(person)
	encoded := json2.encode(disk_record)
	// Round-trip strict agent-toolkit/person@1 validation (ensures zero validate-people.py drift)
	_ = validate_person_json_raw(encoded)!
	people_dir := ensure_people_dir_nofollow(workspace)!
	file_name := '${person.id}.json'
	target := os.join_path(people_dir, file_name)
	if expect_create && (os.exists(target) || os.is_link(target)) {
		return error('person already exists')
	}
	if !expect_create && !os.exists(target) && !os.is_link(target) {
		return error('person not found')
	}
	write_person_file_confined(people_dir, file_name, encoded + '\n')!
	return person
}

fn merge_person_with_config(person Person, cfg PersonConfigRecord) Person {
	has_ext_avatar := cfg.avatar_ext.sprite.len > 0 || cfg.avatar_ext.outfit.len > 0
		|| cfg.avatar_ext.hat.len > 0 || cfg.avatar_ext.accessory.len > 0
	merged_avatar := if av := person.avatar {
		?PersonAvatar(PersonAvatar{
			character: av.character
			accent:    av.accent
			sprite:    if cfg.avatar_ext.sprite.len > 0 { cfg.avatar_ext.sprite } else { av.sprite }
			outfit:    if cfg.avatar_ext.outfit.len > 0 { cfg.avatar_ext.outfit } else { av.outfit }
			hat:       if cfg.avatar_ext.hat.len > 0 { cfg.avatar_ext.hat } else { av.hat }
			accessory: if cfg.avatar_ext.accessory.len > 0 {
				cfg.avatar_ext.accessory
			} else {
				av.accessory
			}
		})
	} else if has_ext_avatar {
		?PersonAvatar(PersonAvatar{
			sprite:    cfg.avatar_ext.sprite
			outfit:    cfg.avatar_ext.outfit
			hat:       cfg.avatar_ext.hat
			accessory: cfg.avatar_ext.accessory
		})
	} else {
		none
	}
	return Person{
		...person
		avatar:           merged_avatar
		harness:          if cfg.harness.len > 0 { cfg.harness } else { person.harness }
		custom_command:   if cfg.custom_command.len > 0 {
			cfg.custom_command
		} else {
			person.custom_command
		}
		cli_flags:        if cfg.cli_flags.len > 0 { cfg.cli_flags } else { person.cli_flags }
		system_prompt:    if cfg.system_prompt.len > 0 {
			cfg.system_prompt
		} else {
			person.system_prompt
		}
		permission_mode:  if cfg.permission_mode.len > 0 {
			cfg.permission_mode
		} else {
			person.permission_mode
		}
		permissions:      if cfg.permissions != none {
			cfg.permissions
		} else {
			person.permissions
		}
		studio_bindings:  if cfg.studio_bindings.len > 0 {
			cfg.studio_bindings
		} else {
			person.studio_bindings
		}
		project_bindings: if cfg.project_bindings.len > 0 {
			cfg.project_bindings
		} else {
			person.project_bindings
		}
		reports_to:       if cfg.reports_to.len > 0 {
			cfg.reports_to
		} else {
			person.reports_to
		}
		department:       if cfg.department.len > 0 {
			cfg.department
		} else {
			person.department
		}
		title:            if cfg.title.len > 0 { cfg.title } else { person.title }
		org_id:           if cfg.org_id.len > 0 { cfg.org_id } else { person.org_id }
		reasoning_effort: if cfg.reasoning_effort.len > 0 {
			cfg.reasoning_effort
		} else {
			person.reasoning_effort
		}
	}
}

fn list_workspace_people_with_store(mut store Store, workspace string) ![]Person {
	base := list_workspace_people(workspace)!
	configs := store.list_person_configs(workspace)
	if configs.len == 0 {
		return base
	}
	mut merged := []Person{cap: base.len}
	for p in base {
		if cfg := configs[p.id] {
			merged << merge_person_with_config(p, cfg)
		} else {
			merged << p
		}
	}
	return merged
}

fn get_workspace_person_with_store(mut store Store, workspace string, id string) !Person {
	base := get_workspace_person(workspace, id)!
	if cfg := store.get_person_config(workspace, id) {
		return merge_person_with_config(base, cfg)
	}
	return base
}

fn save_workspace_person_with_store(mut store Store, workspace string, person Person, expect_create bool, confirm_bypass bool) !Person {
	existing_people := list_workspace_people_with_store(mut store, workspace) or { []Person{} }
	validate_reports_to_no_cycle(existing_people, person)!
	saved := save_workspace_person_internal(workspace, person, expect_create, confirm_bypass)!
	store.upsert_person_config(workspace, saved)!
	return saved
}

fn delete_workspace_person_with_store(mut store Store, workspace string, id string) !bool {
	clean_id := id.trim_space().to_lower()
	if !is_valid_person_slug(clean_id) {
		return error('invalid person id')
	}
	ws := canonical_workspace_root(workspace)!
	people_dir := os.join_path(ws, 'people')
	if os.is_link(people_dir) {
		return error('people directory must not be a symlink')
	}
	mut removed_file := false
	if os.is_dir(people_dir) {
		file_name := '${clean_id}.json'
		target := os.join_path(people_dir, file_name)
		if os.is_link(target) {
			return error('person file must not be a symlink')
		}
		if os.exists(target) {
			$if !windows {
				dirfd := C.open(&char(people_dir.str), C.O_RDONLY | C.O_DIRECTORY | C.O_NOFOLLOW | C.O_CLOEXEC,
					0)
				if dirfd < 0 {
					return error('people directory cannot be opened safely')
				}
				defer { confined_close(dirfd) }
				if C.unlinkat(dirfd, &char(file_name.str), 0) != 0 {
					return error('unable to remove person file')
				}
			} $else {
				os.rm(target) or { return error('unable to remove person file: ${err.msg()}') }
			}
			removed_file = true
		}
	}
	removed_cfg := store.delete_person_config(ws, clean_id)!
	return removed_file || removed_cfg
}

// validate_reports_to_no_cycle ensures adding or updating `candidate` does not
// introduce a self-report or multi-hop reporting cycle.
fn validate_reports_to_no_cycle(people []Person, candidate Person) ! {
	target_mgr := candidate.reports_to.trim_space()
	if target_mgr.len == 0 {
		return
	}
	if target_mgr == candidate.id {
		return error('Person cannot report to self')
	}
	mut parent_by_id := map[string]string{}
	for p in people {
		parent_by_id[p.id] = p.reports_to.trim_space()
	}
	parent_by_id[candidate.id] = target_mgr
	mut visited := map[string]bool{}
	visited[candidate.id] = true
	mut cur := target_mgr
	for cur.len > 0 {
		if visited[cur] {
			return error('Person reports_to creates a reporting cycle')
		}
		visited[cur] = true
		cur = parent_by_id[cur] or { '' }
	}
}

fn validate_people_org_cycles(people []Person) ! {
	mut parent_by_id := map[string]string{}
	for p in people {
		mgr := p.reports_to.trim_space()
		if mgr.len > 0 && mgr == p.id {
			return error('Person ${p.id} cannot report to self')
		}
		parent_by_id[p.id] = mgr
	}
	for p in people {
		mut visited := map[string]bool{}
		visited[p.id] = true
		mut cur := parent_by_id[p.id] or { '' }
		for cur.len > 0 {
			if visited[cur] {
				return error('Person ${p.id} reports_to creates a reporting cycle')
			}
			visited[cur] = true
			cur = parent_by_id[cur] or { '' }
		}
	}
}

// org_chart_nodes computes a cycle-safe reporting tree projection with node
// depth and direct-report counts.
pub fn org_chart_nodes(people []Person) []OrgChartNode {
	mut by_id := map[string]Person{}
	mut direct_reports := map[string][]string{}
	for p in people {
		by_id[p.id] = p
	}
	for p in people {
		mgr := p.reports_to.trim_space()
		if mgr.len > 0 && mgr != p.id && mgr in by_id {
			mut kids := direct_reports[mgr] or { []string{} }
			if p.id !in kids {
				kids << p.id
			}
			direct_reports[mgr] = kids
		}
	}
	for mgr_id, kids in direct_reports {
		mut sorted_kids := kids.clone()
		sorted_kids.sort()
		direct_reports[mgr_id] = sorted_kids
	}
	mut depth_by_id := map[string]int{}
	mut missing_mgr_by_id := map[string]bool{}
	for p in people {
		mut visited := map[string]bool{}
		visited[p.id] = true
		mut cur := p.reports_to.trim_space()
		mut depth := 0
		mut missing := false
		for cur.len > 0 {
			if visited[cur] {
				break
			}
			if mgr := by_id[cur] {
				visited[cur] = true
				depth++
				cur = mgr.reports_to.trim_space()
			} else {
				missing = true
				break
			}
		}
		depth_by_id[p.id] = depth
		missing_mgr_by_id[p.id] = missing
	}
	mut nodes := []OrgChartNode{cap: people.len}
	for p in people {
		kids := direct_reports[p.id] or { []string{} }
		nodes << OrgChartNode{
			person:               p
			reports_to:           p.reports_to.trim_space()
			department:           p.department.trim_space()
			title:                p.title.trim_space()
			org_id:               p.org_id.trim_space()
			depth:                depth_by_id[p.id] or { 0 }
			direct_reports_count: kids.len
			direct_report_ids:    kids
			manager_missing:      missing_mgr_by_id[p.id] or { false }
		}
	}
	nodes.sort_with_compare(fn (a &OrgChartNode, b &OrgChartNode) int {
		if a.depth != b.depth {
			return if a.depth < b.depth { -1 } else { 1 }
		}
		if a.department != b.department {
			return if a.department < b.department { -1 } else { 1 }
		}
		return if a.person.id < b.person.id {
			-1
		} else if a.person.id > b.person.id {
			1
		} else {
			0
		}
	})
	return nodes
}

// escalation_chain returns the ordered upward manager chain for person_id,
// stopping safely if a manager is missing or a cycle exists.
pub fn escalation_chain(people []Person, person_id string) []Person {
	target_id := person_id.trim_space()
	if target_id.len == 0 {
		return []Person{}
	}
	mut by_id := map[string]Person{}
	for p in people {
		by_id[p.id] = p
	}
	start := by_id[target_id] or { return []Person{} }
	mut visited := map[string]bool{}
	visited[start.id] = true
	mut chain := []Person{}
	mut cur := start.reports_to.trim_space()
	for cur.len > 0 {
		if visited[cur] {
			break
		}
		visited[cur] = true
		mgr := by_id[cur] or { break }
		chain << mgr
		cur = mgr.reports_to.trim_space()
	}
	return chain
}

fn load_workspace_person_bindings(workspace string) ![]PersonRoleBinding {
	ws := canonical_workspace_root(workspace)!
	people_dir := os.join_path(ws, 'people')
	if os.is_link(people_dir) {
		return error('people directory must not be a symlink')
	}
	bindings_path := os.join_path(people_dir, 'bindings.yaml')
	if !os.exists(bindings_path) && !os.is_link(bindings_path) {
		return []PersonRoleBinding{}
	}
	raw := read_person_file_confined(people_dir, 'bindings.yaml')!
	return parse_people_bindings_yaml(raw)
}

fn parse_people_bindings_yaml(raw string) ![]PersonRoleBinding {
	mut roles_map := map[string]PersonRoleBinding{}
	mut in_roles := false
	mut current_role := ''
	mut in_preferred := false
	lines := raw.split_into_lines()
	for raw_line in lines {
		line := raw_line.trim_right('\r')
		trimmed := line.trim_space()
		if trimmed.len == 0 || trimmed.starts_with('#') {
			continue
		}
		indent := line.len - line.trim_left(' ').len
		if indent == 0 {
			in_preferred = false
			current_role = ''
			if trimmed.starts_with('spec:') {
				spec_val := trimmed['spec:'.len..].trim_space().trim('\'"')
				if spec_val != people_bindings_spec_id {
					return error('people/bindings.yaml spec must be ${people_bindings_spec_id}')
				}
				in_roles = false
				continue
			}
			if trimmed == 'roles:' || trimmed == 'roles: {}' {
				in_roles = trimmed == 'roles:'
				continue
			}
			in_roles = false
			continue
		}
		if !in_roles {
			continue
		}
		if indent == 2 {
			in_preferred = false
			colon := trimmed.index(':') or { continue }
			role_name := trimmed[..colon].trim_space().trim('\'"')
			val := trimmed[colon + 1..].trim_space().trim('\'"')
			if !is_valid_person_slug(role_name) {
				continue
			}
			current_role = role_name
			if val.len > 0 && val != '{}' {
				roles_map[role_name] = PersonRoleBinding{
					role:             role_name
					person_id:        val
					preferred_people: [val]
				}
			} else if role_name !in roles_map {
				roles_map[role_name] = PersonRoleBinding{
					role:             role_name
					person_id:        ''
					preferred_people: []string{}
				}
			}
			continue
		}
		if indent >= 4 && current_role.len > 0 {
			if trimmed.starts_with('- ') && in_preferred {
				item := trimmed[2..].trim_space().trim('\'"')
				if is_valid_person_slug(item) {
					mut b := roles_map[current_role] or {
						PersonRoleBinding{
							role: current_role
						}
					}
					mut prefs := b.preferred_people.clone()
					if item !in prefs {
						prefs << item
					}
					roles_map[current_role] = PersonRoleBinding{
						role:             current_role
						person_id:        if b.person_id.len > 0 { b.person_id } else { item }
						preferred_people: prefs
					}
				}
				continue
			}
			if trimmed.starts_with('person_id:') {
				in_preferred = false
				val := trimmed['person_id:'.len..].trim_space().trim('\'"')
				mut b := roles_map[current_role] or {
					PersonRoleBinding{
						role: current_role
					}
				}
				mut prefs := b.preferred_people.clone()
				if is_valid_person_slug(val) && val !in prefs {
					prefs.prepend(val)
				}
				roles_map[current_role] = PersonRoleBinding{
					role:             current_role
					person_id:        val
					preferred_people: prefs
				}
			} else if trimmed.starts_with('preferred_people:') {
				in_preferred = true
				rest := trimmed['preferred_people:'.len..].trim_space()
				if rest.starts_with('[') && rest.ends_with(']') {
					in_preferred = false
					inner := rest[1..rest.len - 1]
					mut prefs := []string{}
					for part in inner.split(',') {
						item := part.trim_space().trim('\'"')
						if is_valid_person_slug(item) && item !in prefs {
							prefs << item
						}
					}
					b := roles_map[current_role] or {
						PersonRoleBinding{
							role: current_role
						}
					}
					roles_map[current_role] = PersonRoleBinding{
						role:             current_role
						person_id:        b.person_id
						preferred_people: prefs
					}
				}
			}
		}
	}
	mut result := []PersonRoleBinding{}
	for k in roles_map.keys().sorted() {
		result << roles_map[k]
	}
	return result
}

fn save_workspace_person_bindings(workspace string, roles map[string]string) ![]PersonRoleBinding {
	people_dir := ensure_people_dir_nofollow(workspace)!
	mut lines := [
		'# People role preferences (${people_bindings_spec_id}).',
		'spec: ${people_bindings_spec_id}',
	]
	if roles.len == 0 {
		lines << 'roles: {}'
	} else {
		lines << 'roles:'
		for role in roles.keys().sorted() {
			if !is_valid_person_slug(role) {
				return error('invalid role name: ${role}')
			}
			pid := roles[role].trim_space()
			if pid.len == 0 {
				continue
			}
			if !is_valid_person_slug(pid) {
				return error('invalid person_id for role ${role}: ${pid}')
			}
			person := get_workspace_person(workspace, pid) or {
				return error('bound person ${pid} for role ${role} does not exist')
			}
			if person.archived {
				return error('bound person ${pid} is archived')
			}
			lines << '  ${role}:'
			lines << '    person_id: ${pid}'
			lines << '    preferred_people:'
			lines << '      - ${pid}'
		}
	}
	write_person_file_confined(people_dir, 'bindings.yaml', lines.join('\n') + '\n')!
	return load_workspace_person_bindings(workspace)
}

fn person_slugify(raw string) string {
	lower := raw.trim_space().to_lower()
	mut out := []u8{}
	mut prev_dash := false
	for ch in lower {
		if (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `_` {
			out << ch
			prev_dash = false
		} else if !prev_dash && out.len > 0 {
			out << `-`
			prev_dash = true
		}
		if out.len >= 64 {
			break
		}
	}
	return out.bytestr().trim('-')
}

fn review_munder_hire_payload(raw string) !MunderImportReview {
	if raw.len > max_person_file_bytes {
		return error('Import file exceeds 64 KiB limit')
	}
	root := json2.decode[json2.Any](raw) or { return error('Import file is not valid JSON') }
	if root !is map[string]json2.Any {
		return error('Import must be a JSON object')
	}
	hire := root as map[string]json2.Any
	spec_any := hire['spec'] or { return error('Expected ${munder_hire_spec_id}') }
	if spec_any !is string || (spec_any as string) != munder_hire_spec_id {
		return error('Expected ${munder_hire_spec_id}')
	}
	name_any := hire['name'] or { return error('Name is required') }
	role_any := hire['role'] or { return error('Role is required') }
	goal_any := hire['goal'] or { return error('Goal is required') }
	if name_any !is string || role_any !is string || goal_any !is string {
		return error('Name, role, and goal must be strings')
	}
	name := (name_any as string).trim_space()
	role_raw := (role_any as string).trim_space()
	goal := (goal_any as string).trim_space()
	mut source_id := ''
	if id_any := hire['id'] {
		if id_any !is string {
			return error('id must be text')
		}
		source_id = (id_any as string).trim_space()
	}
	id := person_slugify(if source_id.len > 0 { source_id } else { name })
	role_id := person_slugify(role_raw)
	if id.len == 0 || role_id.len == 0 {
		return error('Name and role need letters or numbers')
	}
	mut isolation := ''
	if iso_any := hire['isolation'] {
		if iso_any !is string {
			return error('isolation must be text')
		}
		isolation = (iso_any as string).trim_space()
		if isolation.len > 0 && isolation !in ['inherited', 'worktree', 'session'] {
			return error('Isolation is not supported; review the source before importing')
		}
	}
	mut provider := ''
	if p_any := hire['provider'] {
		if p_any is string {
			provider = (p_any as string).trim_space()
		}
	}
	mut model := ''
	if m_any := hire['model'] {
		if m_any is string {
			model = (m_any as string).trim_space()
		}
	}
	mut skills := []string{}
	if sk_any := hire['skills'] {
		if sk_any !is []json2.Any {
			return error('skills must be a list of references')
		}
		for item in sk_any as []json2.Any {
			if item !is string {
				return error('skills must be a list of references')
			}
			skills << (item as string)
		}
	}
	mut mcp_servers := []string{}
	if mcp_any := hire['mcp_servers'] {
		if mcp_any !is []json2.Any {
			return error('mcp_servers must be a list of references')
		}
		for item in mcp_any as []json2.Any {
			if item !is string {
				return error('mcp_servers must be a list of references')
			}
			mcp_servers << (item as string)
		}
	}
	mut capabilities := []string{}
	if cap_any := hire['capabilities'] {
		if cap_any !is []json2.Any {
			return error('capabilities must be a list of references')
		}
		for item in cap_any as []json2.Any {
			if item !is string {
				return error('capabilities must be a list of references')
			}
			capabilities << (item as string)
		}
	}
	mut orig_char := ''
	if c_any := hire['character'] {
		if c_any is string {
			orig_char = (c_any as string).trim_space()
		}
	}
	mut orig_acc := ''
	if a_any := hire['accent'] {
		if a_any is string {
			orig_acc = (a_any as string).trim_space()
		}
	}
	mapped := ['spec', 'id', 'name', 'role', 'goal', 'provider', 'model', 'skills', 'mcp_servers',
		'character', 'accent', 'capabilities', 'budget', 'isolation']
	mut ignored := []string{}
	for k, _ in hire {
		if k !in mapped {
			ignored << k
		}
	}
	ignored.sort()
	source_ref := if source_id.len > 0 && is_valid_person_ref(source_id) { source_id } else { '' }
	person := Person{
		spec:               person_spec_id
		id:                 id
		name:               name
		role:               role_id
		goal:               goal
		archived:           false
		preferred_provider: provider
		preferred_model:    model
		skills:             skills
		mcp_servers:        mcp_servers
		capabilities:       capabilities
		isolation:          isolation
		import_source:      PersonImportSource{
			spec:               munder_hire_spec_id
			id:                 source_ref
			review_required:    true
			auto_spawn:         false
			auto_install:       false
			live_sync:          false
			original_character: orig_char
			original_accent:    orig_acc
		}
	}
	validate_person_struct(person)!
	return MunderImportReview{
		person:  person
		ignored: ignored
	}
}

fn resolve_person_project_cwd(workspace string, project_id string) !string {
	ws := canonical_workspace_root(workspace)!
	pid := project_id.trim_space()
	if pid.len == 0 {
		return ws
	}
	if pid.contains('\0') || pid.contains('..') || pid.contains('/') || pid.contains('\\') {
		return error('invalid project_id')
	}
	// 1. Check <workspace>/projects/<project_id>
	proj_link := os.join_path(ws, 'projects', pid)
	if os.exists(proj_link) {
		resolved := os.real_path(proj_link)
		if os.is_dir(resolved) {
			return resolved
		}
	}
	// 2. Check <workspace>/projects.yaml
	pyaml := os.join_path(ws, 'projects.yaml')
	if os.is_file(pyaml) && !os.is_link(pyaml) {
		lines := os.read_lines(pyaml) or { []string{} }
		mut current_name := ''
		for line in lines {
			t := line.trim_space()
			if t.starts_with('- name:') {
				current_name = t['- name:'.len..].trim_space().trim('\'"')
			} else if t.starts_with('name:') {
				current_name = t['name:'.len..].trim_space().trim('\'"')
			} else if t.starts_with('path:') && current_name == pid {
				p := t['path:'.len..].trim_space().trim('\'"')
				if os.is_dir(p) {
					return os.real_path(p)
				}
			}
		}
	}
	return error('project not found in workspace')
}

fn (mut store Store) insert_person_session(ps PersonSession) !PersonSession {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO person_sessions (id, workspace, person_id, person, role, project_id, cwd, provider, model, session_id, pty_id, status, started_at, ended_at, exit_code) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[ps.id, ps.workspace, ps.person_id, ps.person, ps.role, ps.project_id, ps.cwd, ps.provider,
			ps.model, ps.session_id, ps.pty_id, ps.status, ps.started_at, ps.ended_at,
			ps.exit_code.str()])!
	store.publish_system_event('person.session_updated', EventData{
		person_id:         ps.person_id
		person_session_id: ps.id
		status:            ps.status
	})
	return ps
}

fn person_session_from_row(row sqlite.Row) PersonSession {
	return PersonSession{
		id:         row.val(0)
		workspace:  row.val(1)
		person_id:  row.val(2)
		person:     row.val(3)
		role:       row.val(4)
		project_id: row.val(5)
		cwd:        row.val(6)
		provider:   row.val(7)
		model:      row.val(8)
		session_id: row.val(9)
		pty_id:     row.val(10)
		status:     row.val(11)
		started_at: row.val(12)
		ended_at:   row.val(13)
		exit_code:  row.val(14).int()
	}
}

fn (mut store Store) list_person_sessions(workspace string) ![]PersonSession {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut rows := []sqlite.Row{}
	if workspace.trim_space().len > 0 {
		ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
		rows = store.db.exec_param('SELECT id, workspace, person_id, person, role, project_id, cwd, provider, model, session_id, pty_id, status, started_at, ended_at, exit_code FROM person_sessions WHERE workspace = ? ORDER BY started_at DESC, id DESC LIMIT 200',
			ws)!
	} else {
		rows = store.db.exec('SELECT id, workspace, person_id, person, role, project_id, cwd, provider, model, session_id, pty_id, status, started_at, ended_at, exit_code FROM person_sessions ORDER BY started_at DESC, id DESC LIMIT 200')!
	}
	return rows.map(person_session_from_row(it))
}

fn (mut store Store) get_person_session(id string) !PersonSession {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, workspace, person_id, person, role, project_id, cwd, provider, model, session_id, pty_id, status, started_at, ended_at, exit_code FROM person_sessions WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('person session not found')
	}
	return person_session_from_row(rows[0])
}

fn valid_person_session_transition(from_status string, to_status string) bool {
	if from_status == to_status {
		return true
	}
	match from_status {
		'launching' {
			return to_status in ['running', 'completed', 'failed', 'stopped', 'timed_out', 'interrupted']
		}
		'running' {
			return to_status in ['completed', 'failed', 'stopped', 'timed_out', 'interrupted']
		}
		else {
			return false
		}
	}
}

fn (mut store Store) update_person_session_status(id string, status string, exit_code int, pty_id string) !PersonSession {
	if status !in ['running', 'completed', 'failed', 'stopped', 'timed_out', 'interrupted'] {
		return error('invalid session status')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, workspace, person_id, person, role, project_id, cwd, provider, model, session_id, pty_id, status, started_at, ended_at, exit_code FROM person_sessions WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('person session not found')
	}
	cur := person_session_from_row(rows[0])
	if !valid_person_session_transition(cur.status, status) {
		return error('invalid lifecycle transition from ${cur.status} to ${status}')
	}
	ended_at := if status == 'running' { '' } else { time.utc().format_rfc3339() }
	next_pty := if pty_id.len > 0 { pty_id } else { cur.pty_id }
	_ = store.db.exec_param_many('UPDATE person_sessions SET status = ?, ended_at = ?, exit_code = ?, pty_id = ? WHERE id = ?',
		[status, ended_at, exit_code.str(), next_pty, id])!
	updated := PersonSession{
		...cur
		pty_id:    next_pty
		status:    status
		ended_at:  ended_at
		exit_code: exit_code
	}
	store.publish_system_event('person.session_updated', EventData{
		person_id:         updated.person_id
		person_session_id: updated.id
		status:            updated.status
	})
	return updated
}

// resolve_teamwork_person implements the canonical 4-step precedence:
// 1. Explicit Person choice (fails closed if missing or archived)
// 2. people/bindings.yaml for the role
// 3. Unique compatible active Person (role == role || definition_id == role)
// 4. Ephemeral specialist (person_id == '', ephemeral == true)
fn resolve_teamwork_person(workspace string, role string, explicit_person_id string) !ResolvedTeamworkPerson {
	exp := explicit_person_id.trim_space()
	if exp.len > 0 {
		p := get_workspace_person(workspace, exp) or {
			return error('explicit person ${exp} not found')
		}
		if p.archived {
			return error('explicit person ${exp} is archived')
		}
		return ResolvedTeamworkPerson{
			person_id: p.id
			name:      p.name
			provider:  p.preferred_provider
			model:     p.preferred_model
			ephemeral: false
		}
	}
	if workspace.trim_space().len == 0 {
		return ResolvedTeamworkPerson{
			ephemeral: true
		}
	}
	people := list_workspace_people(workspace) or { []Person{} }
	mut active_by_id := map[string]Person{}
	for p in people {
		if !p.archived {
			active_by_id[p.id] = p
		}
	}
	bindings := load_workspace_person_bindings(workspace) or { []PersonRoleBinding{} }
	for b in bindings {
		if b.role == role {
			mut candidates := []string{}
			if b.person_id.len > 0 {
				candidates << b.person_id
			}
			for pref in b.preferred_people {
				if pref !in candidates {
					candidates << pref
				}
			}
			for cid in candidates {
				if p := active_by_id[cid] {
					return ResolvedTeamworkPerson{
						person_id: p.id
						name:      p.name
						provider:  p.preferred_provider
						model:     p.preferred_model
						ephemeral: false
					}
				}
			}
		}
	}
	mut compatible := []Person{}
	for p in people {
		if !p.archived && (p.role == role || p.definition_id == role) {
			compatible << p
		}
	}
	if compatible.len == 1 {
		p := compatible[0]
		return ResolvedTeamworkPerson{
			person_id: p.id
			name:      p.name
			provider:  p.preferred_provider
			model:     p.preferred_model
			ephemeral: false
		}
	}
	return ResolvedTeamworkPerson{
		ephemeral: true
	}
}
