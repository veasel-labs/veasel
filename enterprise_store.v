module main

import crypto.rand
import crypto.sha256
import crypto.subtle
import db.sqlite
import encoding.base64
import json2
import time
import uuid

const org_token_prefix = 'vs_org_'
const node_token_prefix = 'vs_node_'
const invite_code_prefix = 'vs_inv_'
const default_node_lease_ttl_seconds = i64(90)
const default_node_stale_seconds = i64(120)

pub struct Organization {
pub:
	id                        string
	slug                      string
	name                      string
	sso_mode                  string @[json: 'sso_mode']
	oidc_issuer               string @[json: 'oidc_issuer']
	oidc_client_id            string @[json: 'oidc_client_id']
	allow_member_fleet_create bool   @[json: 'allow_member_fleet_create']
	created_by                string @[json: 'created_by']
	created_at                string @[json: 'created_at']
	updated_at                string @[json: 'updated_at']
}

pub struct OrgMember {
pub:
	org_id       string @[json: 'org_id']
	user_id      string @[json: 'user_id']
	email        string
	display_name string @[json: 'display_name']
	role         string
	status       string
	token_prefix string @[json: 'token_prefix']
	created_at   string @[json: 'created_at']
	updated_at   string @[json: 'updated_at']
}

pub struct OrgTeam {
pub:
	id          string
	org_id      string @[json: 'org_id']
	slug        string
	name        string
	description string
	created_at  string @[json: 'created_at']
}

pub struct OrgTeamMember {
pub:
	team_id    string @[json: 'team_id']
	user_id    string @[json: 'user_id']
	role       string
	created_at string @[json: 'created_at']
}

pub struct OrgInvite {
pub:
	id          string
	org_id      string @[json: 'org_id']
	email       string
	role        string
	team_ids    []string @[json: 'team_ids']
	invited_by  string   @[json: 'invited_by']
	expires_at  i64      @[json: 'expires_at']
	accepted_at i64      @[json: 'accepted_at']
	revoked_at  i64      @[json: 'revoked_at']
	created_at  string   @[json: 'created_at']
}

pub struct SharedFleetMember {
pub:
	preset_id        string @[json: 'preset_id'; omitempty]
	name             string
	role             string
	specialty        string   @[omitempty]
	system_prompt    string   @[json: 'system_prompt'; omitempty]
	harness          string   @[omitempty]
	provider         string   @[omitempty]
	model            string   @[omitempty]
	skills           []string @[omitempty]
	mcp_servers      []string @[json: 'mcp_servers'; omitempty]
	execution_policy string   @[json: 'execution_policy'; omitempty]
	max_tokens       int      @[json: 'max_tokens'; omitempty]
}

pub struct SharedFleet {
pub:
	id                 string
	org_id             string @[json: 'org_id']
	slug               string
	name               string
	description        string
	leader_preset_id   string @[json: 'leader_preset_id']
	handoff_mode       string @[json: 'handoff_mode']
	max_handoff_rounds int    @[json: 'max_handoff_rounds']
	execution_policy   string @[json: 'execution_policy']
	members            []SharedFleetMember
	workflow_template  string @[json: 'workflow_template']
	visibility         string
	shared_team_ids    []string @[json: 'shared_team_ids']
	version            int
	created_by         string @[json: 'created_by']
	updated_at         string @[json: 'updated_at']
}

pub struct PortableFleetBundle {
pub:
	schema_version     int @[json: 'schema_version']
	kind               string = 'veasel.fleet.json'
	slug               string
	name               string
	description        string
	leader_preset_id   string @[json: 'leader_preset_id']
	handoff_mode       string @[json: 'handoff_mode']
	max_handoff_rounds int    @[json: 'max_handoff_rounds']
	execution_policy   string @[json: 'execution_policy']
	workflow_template  string @[json: 'workflow_template']
	members            []SharedFleetMember
}

pub struct ProjectShare {
pub:
	project_id       string @[json: 'project_id']
	org_id           string @[json: 'org_id']
	visibility       string
	shared_team_ids  []string @[json: 'shared_team_ids']
	shared_user_ids  []string @[json: 'shared_user_ids']
	default_fleet_id string   @[json: 'default_fleet_id']
	owner_user_id    string   @[json: 'owner_user_id']
	share_role       string   @[json: 'share_role']
	updated_at       string   @[json: 'updated_at']
}

pub struct RunnerNode {
pub:
	id                  string
	org_id              string @[json: 'org_id']
	name                string
	hostname            string
	os                  string
	arch                string
	labels              []string
	capabilities        []string
	providers           []string
	status              string
	active_runs         int    @[json: 'active_runs']
	max_concurrent_runs int    @[json: 'max_concurrent_runs']
	last_heartbeat_at   i64    @[json: 'last_heartbeat_at']
	created_at          string @[json: 'created_at']
}

pub struct NodeDispatchPayload {
pub:
	project_slug     string @[json: 'project_slug']
	repo_url         string @[json: 'repo_url']
	branch           string
	fleet_spec       PortableFleetBundle @[json: 'fleet_spec']
	prompt           string
	execution_policy string   @[json: 'execution_policy']
	node_labels      []string @[json: 'node_labels'; omitempty]
}

pub struct NodeDispatchLease {
pub:
	id               string
	node_id          string @[json: 'node_id']
	org_id           string @[json: 'org_id']
	project_id       string @[json: 'project_id']
	fleet_id         string @[json: 'fleet_id']
	session_id       string @[json: 'session_id']
	task_type        string @[json: 'task_type']
	payload_json     string @[json: 'payload_json']
	status           string
	lease_expires_at i64    @[json: 'lease_expires_at']
	result_json      string @[json: 'result_json']
	error            string
	created_by       string @[json: 'created_by']
	created_at       string @[json: 'created_at']
	updated_at       string @[json: 'updated_at']
}

pub struct EnterpriseAuditEntry {
pub:
	id          i64
	org_id      string @[json: 'org_id']
	actor_id    string @[json: 'actor_id']
	actor_role  string @[json: 'actor_role']
	action      string
	target_kind string @[json: 'target_kind']
	target_id   string @[json: 'target_id']
	detail_json string @[json: 'detail_json']
	created_at  string @[json: 'created_at']
}

fn migrate_enterprise_tables(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS organizations (
		id TEXT PRIMARY KEY NOT NULL,
		slug TEXT UNIQUE NOT NULL,
		name TEXT NOT NULL,
		sso_mode TEXT NOT NULL DEFAULT 'token' CHECK (sso_mode IN ('token', 'proxy_header', 'oidc')),
		oidc_issuer TEXT NOT NULL DEFAULT '',
		oidc_client_id TEXT NOT NULL DEFAULT '',
		allow_member_fleet_create INTEGER NOT NULL DEFAULT 1 CHECK (allow_member_fleet_create IN (0, 1)),
		created_by TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS org_members (
		org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL,
		email TEXT NOT NULL DEFAULT '',
		display_name TEXT NOT NULL DEFAULT '',
		role TEXT NOT NULL CHECK (role IN ('owner','admin','member','viewer','guest')),
		status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
		token_hash TEXT NOT NULL DEFAULT '',
		token_prefix TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (org_id, user_id)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS org_members_token_hash_idx ON org_members (token_hash)')!
	db.exec('CREATE INDEX IF NOT EXISTS org_members_org_email_idx ON org_members (org_id, email)')!
	db.exec("CREATE TABLE IF NOT EXISTS org_teams (
		id TEXT PRIMARY KEY NOT NULL,
		org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
		slug TEXT NOT NULL,
		name TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(org_id, slug)
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS org_team_members (
		team_id TEXT NOT NULL REFERENCES org_teams(id) ON DELETE CASCADE,
		user_id TEXT NOT NULL,
		role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('lead','member')),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (team_id, user_id)
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS org_invites (
		id TEXT PRIMARY KEY NOT NULL,
		org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
		email TEXT NOT NULL DEFAULT '',
		role TEXT NOT NULL CHECK (role IN ('owner','admin','member','viewer','guest')),
		team_ids_json TEXT NOT NULL DEFAULT '[]',
		code_hash TEXT UNIQUE NOT NULL,
		invited_by TEXT NOT NULL DEFAULT '',
		expires_at INTEGER NOT NULL,
		accepted_at INTEGER NOT NULL DEFAULT 0,
		revoked_at INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS shared_fleets (
		id TEXT PRIMARY KEY NOT NULL,
		org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
		slug TEXT NOT NULL,
		name TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		leader_preset_id TEXT NOT NULL DEFAULT '',
		handoff_mode TEXT NOT NULL DEFAULT 'leader' CHECK (handoff_mode IN ('leader','direct')),
		max_handoff_rounds INTEGER NOT NULL DEFAULT 3,
		execution_policy TEXT NOT NULL DEFAULT 'ask' CHECK (execution_policy IN ('ask','auto-edit','sandbox-auto')),
		members_json TEXT NOT NULL DEFAULT '[]',
		workflow_template TEXT NOT NULL DEFAULT '',
		visibility TEXT NOT NULL DEFAULT 'org' CHECK (visibility IN ('private','team','org')),
		shared_team_ids_json TEXT NOT NULL DEFAULT '[]',
		version INTEGER NOT NULL DEFAULT 1,
		created_by TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(org_id, slug)
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS project_shares (
		project_id TEXT PRIMARY KEY NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
		org_id TEXT NOT NULL DEFAULT '',
		visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','team','org','public')),
		shared_team_ids_json TEXT NOT NULL DEFAULT '[]',
		shared_user_ids_json TEXT NOT NULL DEFAULT '[]',
		default_fleet_id TEXT NOT NULL DEFAULT '',
		owner_user_id TEXT NOT NULL DEFAULT '',
		share_role TEXT NOT NULL DEFAULT 'member' CHECK (share_role IN ('owner','admin','member','viewer')),
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS runner_nodes (
		id TEXT PRIMARY KEY NOT NULL,
		org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		hostname TEXT NOT NULL DEFAULT '',
		os TEXT NOT NULL DEFAULT '',
		arch TEXT NOT NULL DEFAULT '',
		labels_json TEXT NOT NULL DEFAULT '[]',
		capabilities_json TEXT NOT NULL DEFAULT '[]',
		providers_json TEXT NOT NULL DEFAULT '[]',
		token_hash TEXT NOT NULL,
		status TEXT NOT NULL DEFAULT 'online' CHECK (status IN ('online','busy','draining','offline')),
		active_runs INTEGER NOT NULL DEFAULT 0,
		max_concurrent_runs INTEGER NOT NULL DEFAULT 4,
		last_heartbeat_at INTEGER NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS runner_nodes_token_hash_idx ON runner_nodes (token_hash)')!
	db.exec('CREATE INDEX IF NOT EXISTS runner_nodes_org_status_idx ON runner_nodes (org_id, status)')!
	db.exec("CREATE TABLE IF NOT EXISTS node_dispatch_leases (
		id TEXT PRIMARY KEY NOT NULL,
		node_id TEXT NOT NULL DEFAULT '',
		org_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
		project_id TEXT NOT NULL DEFAULT '',
		fleet_id TEXT NOT NULL DEFAULT '',
		session_id TEXT NOT NULL DEFAULT '',
		task_type TEXT NOT NULL DEFAULT 'fleet_launch',
		payload_json TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('queued','leased','running','completed','failed','cancelled')),
		lease_expires_at INTEGER NOT NULL DEFAULT 0,
		result_json TEXT NOT NULL DEFAULT '{}',
		error TEXT NOT NULL DEFAULT '',
		created_by TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS node_dispatch_leases_org_status_idx ON node_dispatch_leases (org_id, status, created_at)')!
	db.exec('CREATE INDEX IF NOT EXISTS node_dispatch_leases_node_status_idx ON node_dispatch_leases (node_id, status)')!
	db.exec("CREATE TABLE IF NOT EXISTS enterprise_audit_log (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		org_id TEXT NOT NULL DEFAULT '',
		actor_id TEXT NOT NULL DEFAULT '',
		actor_role TEXT NOT NULL DEFAULT '',
		action TEXT NOT NULL,
		target_kind TEXT NOT NULL DEFAULT '',
		target_id TEXT NOT NULL DEFAULT '',
		detail_json TEXT NOT NULL DEFAULT '{}',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS enterprise_audit_org_idx ON enterprise_audit_log (org_id, id DESC)')!
	db.exec("CREATE TABLE IF NOT EXISTS enterprise_secrets (
		id TEXT PRIMARY KEY NOT NULL,
		org_id TEXT NOT NULL,
		scope_kind TEXT NOT NULL CHECK (scope_kind IN ('org','fleet','node','mcp')),
		scope_id TEXT NOT NULL,
		name TEXT NOT NULL,
		nonce_b64 TEXT NOT NULL,
		ciphertext_b64 TEXT NOT NULL,
		key_id TEXT NOT NULL,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(org_id, scope_kind, scope_id, name)
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (69)')!
	db.commit()!
}

fn (mut store Store) check_ready() bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	ver := store.db.q_int('SELECT COALESCE(MAX(version), 0) FROM schema_migrations') or {
		return false
	}
	return ver >= latest_schema_version
}

fn org_from_row(row sqlite.Row) Organization {
	return Organization{
		id:                        row.val(0)
		slug:                      row.val(1)
		name:                      row.val(2)
		sso_mode:                  row.val(3)
		oidc_issuer:               row.val(4)
		oidc_client_id:            row.val(5)
		allow_member_fleet_create: row.val(6).int() == 1
		created_by:                row.val(7)
		created_at:                row.val(8)
		updated_at:                row.val(9)
	}
}

fn org_member_from_row(row sqlite.Row) OrgMember {
	return OrgMember{
		org_id:       row.val(0)
		user_id:      row.val(1)
		email:        row.val(2)
		display_name: row.val(3)
		role:         row.val(4)
		status:       row.val(5)
		token_prefix: row.val(6)
		created_at:   row.val(7)
		updated_at:   row.val(8)
	}
}

fn org_team_from_row(row sqlite.Row) OrgTeam {
	return OrgTeam{
		id:          row.val(0)
		org_id:      row.val(1)
		slug:        row.val(2)
		name:        row.val(3)
		description: row.val(4)
		created_at:  row.val(5)
	}
}

fn org_invite_from_row(row sqlite.Row) OrgInvite {
	return OrgInvite{
		id:          row.val(0)
		org_id:      row.val(1)
		email:       row.val(2)
		role:        row.val(3)
		team_ids:    decode_session_string_array_json(row.val(4))
		invited_by:  row.val(5)
		expires_at:  row.val(6).i64()
		accepted_at: row.val(7).i64()
		revoked_at:  row.val(8).i64()
		created_at:  row.val(9)
	}
}

fn shared_fleet_from_row(row sqlite.Row) SharedFleet {
	members := json2.decode[[]SharedFleetMember](row.val(9)) or { []SharedFleetMember{} }
	return SharedFleet{
		id:                 row.val(0)
		org_id:             row.val(1)
		slug:               row.val(2)
		name:               row.val(3)
		description:        row.val(4)
		leader_preset_id:   row.val(5)
		handoff_mode:       row.val(6)
		max_handoff_rounds: row.val(7).int()
		execution_policy:   row.val(8)
		members:            members
		workflow_template:  row.val(10)
		visibility:         row.val(11)
		shared_team_ids:    decode_session_string_array_json(row.val(12))
		version:            row.val(13).int()
		created_by:         row.val(14)
		updated_at:         row.val(15)
	}
}

fn project_share_from_row(row sqlite.Row) ProjectShare {
	return ProjectShare{
		project_id:       row.val(0)
		org_id:           row.val(1)
		visibility:       row.val(2)
		shared_team_ids:  decode_session_string_array_json(row.val(3))
		shared_user_ids:  decode_session_string_array_json(row.val(4))
		default_fleet_id: row.val(5)
		owner_user_id:    row.val(6)
		share_role:       if row.val(7).len > 0 { row.val(7) } else { 'member' }
		updated_at:       row.val(8)
	}
}

fn runner_node_from_row(row sqlite.Row) RunnerNode {
	return RunnerNode{
		id:                  row.val(0)
		org_id:              row.val(1)
		name:                row.val(2)
		hostname:            row.val(3)
		os:                  row.val(4)
		arch:                row.val(5)
		labels:              decode_session_string_array_json(row.val(6))
		capabilities:        decode_session_string_array_json(row.val(7))
		providers:           decode_session_string_array_json(row.val(8))
		status:              row.val(9)
		active_runs:         row.val(10).int()
		max_concurrent_runs: row.val(11).int()
		last_heartbeat_at:   row.val(12).i64()
		created_at:          row.val(13)
	}
}

fn node_dispatch_lease_from_row(row sqlite.Row) NodeDispatchLease {
	return NodeDispatchLease{
		id:               row.val(0)
		node_id:          row.val(1)
		org_id:           row.val(2)
		project_id:       row.val(3)
		fleet_id:         row.val(4)
		session_id:       row.val(5)
		task_type:        row.val(6)
		payload_json:     row.val(7)
		status:           row.val(8)
		lease_expires_at: row.val(9).i64()
		result_json:      row.val(10)
		error:            row.val(11)
		created_by:       row.val(12)
		created_at:       row.val(13)
		updated_at:       row.val(14)
	}
}

fn enterprise_token_hash_hex(token string) string {
	return sha256.sum256(token.bytes()).hex()
}

fn generate_enterprise_token(prefix string) !(string, string, string) {
	raw := rand.bytes(32)!
	token := '${prefix}${raw.hex()}'
	hash_hex := enterprise_token_hash_hex(token)
	disp_len := if token.len >= 12 { 12 } else { token.len }
	return token, hash_hex, token[..disp_len]
}

fn normalize_enterprise_slug(raw string, fallback string) !string {
	base := if raw.trim_space().len > 0 { raw.trim_space() } else { fallback.trim_space() }
	slug := person_slugify(base)
	if !is_valid_person_slug(slug) {
		return error('slug must be a valid identifier (1 to 64 lowercase letters, digits, or hyphens)')
	}
	return slug
}

fn is_valid_org_role(role string) bool {
	return role in ['owner', 'admin', 'member', 'viewer', 'guest']
}

fn is_valid_sso_mode(mode string) bool {
	return mode in ['token', 'proxy_header', 'oidc']
}

fn (mut store Store) append_enterprise_audit_unlocked(org_id string, actor_id string, actor_role string,
	action string, target_kind string, target_id string, detail map[string]json2.Any) ! {
	detail_json := if detail.len > 0 { json2.encode(detail) } else { '{}' }
	_ = store.db.exec_param_many('INSERT INTO enterprise_audit_log (org_id, actor_id, actor_role, action, target_kind, target_id, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
		[org_id, actor_id, actor_role, action, target_kind, target_id, detail_json])!
}

fn (mut store Store) append_enterprise_audit(org_id string, actor_id string, actor_role string,
	action string, target_kind string, target_id string, detail map[string]json2.Any) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.append_enterprise_audit_unlocked(org_id, actor_id, actor_role, action, target_kind,
		target_id, detail)!
}

fn (mut store Store) list_enterprise_audit(org_id string, limit int) ![]EnterpriseAuditEntry {
	eff_limit := if limit > 0 && limit <= 500 { limit } else { 100 }
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := if org_id.trim_space().len > 0 {
		store.db.exec_param_many('SELECT id, org_id, actor_id, actor_role, action, target_kind, target_id, detail_json, created_at FROM enterprise_audit_log WHERE org_id = ? ORDER BY id DESC LIMIT ?',
			[org_id.trim_space(), eff_limit.str()])!
	} else {
		store.db.exec_param('SELECT id, org_id, actor_id, actor_role, action, target_kind, target_id, detail_json, created_at FROM enterprise_audit_log ORDER BY id DESC LIMIT ?',
			eff_limit.str())!
	}
	mut out := []EnterpriseAuditEntry{cap: rows.len}
	for row in rows {
		out << EnterpriseAuditEntry{
			id:          row.val(0).i64()
			org_id:      row.val(1)
			actor_id:    row.val(2)
			actor_role:  row.val(3)
			action:      row.val(4)
			target_kind: row.val(5)
			target_id:   row.val(6)
			detail_json: row.val(7)
			created_at:  row.val(8)
		}
	}
	return out
}

// --- Organizations & Members ---

fn (mut store Store) create_organization(name string, slug_raw string, sso_mode string, oidc_issuer string,
	oidc_client_id string, allow_member_fleet_create bool, created_by string, owner_email string,
	owner_display_name string) !(Organization, OrgMember, string) {
	clean_name := name.trim_space()
	if clean_name.len == 0 || clean_name.len > 128 || has_control_or_nul(clean_name) {
		return error('organization name must be 1 to 128 characters')
	}
	slug := normalize_enterprise_slug(slug_raw, clean_name)!
	eff_sso := if sso_mode.trim_space().len > 0 {
		sso_mode.trim_space().to_lower()
	} else {
		'token'
	}
	if !is_valid_sso_mode(eff_sso) {
		return error('sso_mode must be token, proxy_header, or oidc')
	}
	org_id := uuid.new_v4().str()
	owner_uid := if created_by.trim_space().len > 0 {
		created_by.trim_space()
	} else {
		'local-owner'
	}
	token, token_hash, token_prefix := generate_enterprise_token(org_token_prefix)!
	allow_int := if allow_member_fleet_create { '1' } else { '0' }
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	existing := store.db.exec_param('SELECT id FROM organizations WHERE slug = ?', slug)!
	if existing.len > 0 {
		return error('organization slug already exists')
	}
	_ = store.db.exec_param_many('INSERT INTO organizations (id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[org_id, slug, clean_name, eff_sso, oidc_issuer.trim_space(), oidc_client_id.trim_space(),
			allow_int, owner_uid])!
	_ = store.db.exec_param_many("INSERT INTO org_members (org_id, user_id, email, display_name, role, status, token_hash, token_prefix) VALUES (?, ?, ?, ?, 'owner', 'active', ?, ?)",
		[org_id, owner_uid, owner_email.trim_space(), if owner_display_name.trim_space().len > 0 {
			owner_display_name.trim_space()
		} else {
			owner_uid
		}, token_hash, token_prefix])!
	store.append_enterprise_audit_unlocked(org_id, owner_uid, 'owner', 'org.created', 'org',
		org_id, {
			'slug': json2.Any(slug)
		})!
	org_rows := store.db.exec_param('SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations WHERE id = ?',
		org_id)!
	mem_rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, owner_uid])!
	store.db.commit()!
	return org_from_row(org_rows[0]), org_member_from_row(mem_rows[0]), token
}

fn (mut store Store) list_organizations() ![]Organization {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations ORDER BY created_at ASC, id ASC')!
	mut out := []Organization{cap: rows.len}
	for row in rows {
		out << org_from_row(row)
	}
	return out
}

fn (mut store Store) list_organizations_for_user(user_id string) ![]Organization {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param("SELECT o.id, o.slug, o.name, o.sso_mode, o.oidc_issuer, o.oidc_client_id, o.allow_member_fleet_create, o.created_by, o.created_at, o.updated_at FROM organizations o INNER JOIN org_members m ON m.org_id = o.id WHERE m.user_id = ? AND m.status = 'active' ORDER BY o.created_at ASC, o.id ASC",
		user_id)!
	mut out := []Organization{cap: rows.len}
	for row in rows {
		out << org_from_row(row)
	}
	return out
}

fn (mut store Store) get_organization(id_or_slug string) !Organization {
	key := id_or_slug.trim_space()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations WHERE id = ? OR slug = ? LIMIT 1',
		[key, key.to_lower()])!
	if rows.len != 1 {
		return error('organization not found')
	}
	return org_from_row(rows[0])
}

fn (mut store Store) find_sso_organization(org_hint string, expected_mode string, issuer string) ?Organization {
	store.mu.lock()
	defer { store.mu.unlock() }
	if org_hint.trim_space().len > 0 {
		key := org_hint.trim_space()
		rows := store.db.exec_param_many('SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations WHERE id = ? OR slug = ? LIMIT 1',
			[key, key.to_lower()]) or { return none }
		if rows.len == 1 {
			org := org_from_row(rows[0])
			if org.sso_mode == expected_mode {
				return org
			}
			return none
		}
		return none
	}
	if expected_mode == 'oidc' && issuer.trim_space().len > 0 {
		rows := store.db.exec_param("SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations WHERE sso_mode = 'oidc' AND (oidc_issuer = ? OR oidc_issuer = '') ORDER BY CASE WHEN oidc_issuer = ? THEN 0 ELSE 1 END, created_at ASC LIMIT 1",
			issuer.trim_space()) or { return none }
		if rows.len == 1 {
			return org_from_row(rows[0])
		}
	}
	rows := store.db.exec_param('SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations WHERE sso_mode = ? ORDER BY created_at ASC LIMIT 2',
		expected_mode) or { return none }
	if rows.len == 1 {
		return org_from_row(rows[0])
	}
	return none
}

fn (mut store Store) update_organization(id string, name ?string, sso_mode ?string, oidc_issuer ?string,
	oidc_client_id ?string, allow_member_fleet_create ?bool) !Organization {
	existing := store.get_organization(id)!
	next_name := if n := name {
		clean := n.trim_space()
		if clean.len == 0 || clean.len > 128 || has_control_or_nul(clean) {
			return error('organization name must be 1 to 128 characters')
		}
		clean
	} else {
		existing.name
	}
	next_sso := if s := sso_mode {
		clean := s.trim_space().to_lower()
		if !is_valid_sso_mode(clean) {
			return error('sso_mode must be token, proxy_header, or oidc')
		}
		clean
	} else {
		existing.sso_mode
	}
	next_issuer := if iss := oidc_issuer { iss.trim_space() } else { existing.oidc_issuer }
	next_client := if cid := oidc_client_id { cid.trim_space() } else { existing.oidc_client_id }
	next_allow := if a := allow_member_fleet_create {
		a
	} else {
		existing.allow_member_fleet_create
	}
	allow_int := if next_allow { '1' } else { '0' }
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE organizations SET name = ?, sso_mode = ?, oidc_issuer = ?, oidc_client_id = ?, allow_member_fleet_create = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[next_name, next_sso, next_issuer, next_client, allow_int, existing.id])!
	rows := store.db.exec_param('SELECT id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by, created_at, updated_at FROM organizations WHERE id = ?',
		existing.id)!
	return org_from_row(rows[0])
}

fn (mut store Store) list_org_members(org_id string) ![]OrgMember {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? ORDER BY created_at ASC, user_id ASC',
		org_id)!
	mut out := []OrgMember{cap: rows.len}
	for row in rows {
		out << org_member_from_row(row)
	}
	return out
}

fn (mut store Store) get_org_member(org_id string, user_id string) ?OrgMember {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ? LIMIT 1',
		[org_id, user_id]) or { return none }
	if rows.len != 1 {
		return none
	}
	return org_member_from_row(rows[0])
}

fn (mut store Store) create_org_member(org_id string, user_id_raw string, email string, display_name string,
	role string, issue_token bool) !(OrgMember, string) {
	if !is_valid_org_role(role) {
		return error('role must be owner, admin, member, viewer, or guest')
	}
	uid := if user_id_raw.trim_space().len > 0 {
		user_id_raw.trim_space()
	} else {
		uuid.new_v4().str()
	}
	clean_email := email.trim_space().to_lower()
	clean_name := if display_name.trim_space().len > 0 {
		display_name.trim_space()
	} else if clean_email.len > 0 {
		clean_email.all_before('@')
	} else {
		uid
	}
	mut raw_token := ''
	mut token_hash := ''
	mut token_prefix := ''
	if issue_token {
		raw_token, token_hash, token_prefix = generate_enterprise_token(org_token_prefix)!
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	existing := store.db.exec_param_many('SELECT user_id FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, uid])!
	if existing.len > 0 {
		return error('member already exists in organization')
	}
	_ = store.db.exec_param_many("INSERT INTO org_members (org_id, user_id, email, display_name, role, status, token_hash, token_prefix) VALUES (?, ?, ?, ?, ?, 'active', ?, ?)",
		[org_id, uid, clean_email, clean_name, role, token_hash, token_prefix])!
	rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, uid])!
	return org_member_from_row(rows[0]), raw_token
}

fn (mut store Store) upsert_sso_org_member(org_id string, user_id string, email string, display_name string,
	default_role string) !OrgMember {
	safe_role := if default_role in ['member', 'viewer'] { default_role } else { 'member' }
	clean_email := email.trim_space().to_lower()
	clean_uid := if user_id.trim_space().len > 0 { user_id.trim_space() } else { clean_email }
	clean_name := if display_name.trim_space().len > 0 {
		display_name.trim_space()
	} else if clean_email.len > 0 {
		clean_email.all_before('@')
	} else {
		clean_uid
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	by_uid := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ? LIMIT 1',
		[org_id, clean_uid])!
	if by_uid.len == 1 {
		return org_member_from_row(by_uid[0])
	}
	if clean_email.len > 0 {
		by_email := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND LOWER(email) = ? LIMIT 1',
			[org_id, clean_email])!
		if by_email.len == 1 {
			return org_member_from_row(by_email[0])
		}
	}
	_ = store.db.exec_param_many("INSERT INTO org_members (org_id, user_id, email, display_name, role, status, token_hash, token_prefix) VALUES (?, ?, ?, ?, ?, 'active', '', '')",
		[org_id, clean_uid, clean_email, clean_name, safe_role])!
	rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, clean_uid])!
	return org_member_from_row(rows[0])
}

fn (mut store Store) update_org_member(org_id string, user_id string, role ?string, status ?string,
	display_name ?string, rotate_token bool) !(OrgMember, string) {
	existing := store.get_org_member(org_id, user_id) or {
		return error('organization member not found')
	}
	next_role := if r := role {
		if !is_valid_org_role(r) {
			return error('role must be owner, admin, member, viewer, or guest')
		}
		r
	} else {
		existing.role
	}
	next_status := if s := status {
		if s !in ['active', 'disabled'] {
			return error('status must be active or disabled')
		}
		s
	} else {
		existing.status
	}
	next_name := if n := display_name {
		if n.trim_space().len > 0 { n.trim_space() } else { existing.display_name }
	} else {
		existing.display_name
	}
	mut new_token := ''
	store.mu.lock()
	defer { store.mu.unlock() }
	if rotate_token {
		tok, hash_hex, prefix := generate_enterprise_token(org_token_prefix)!
		new_token = tok
		_ = store.db.exec_param_many('UPDATE org_members SET role = ?, status = ?, display_name = ?, token_hash = ?, token_prefix = ?, updated_at = CURRENT_TIMESTAMP WHERE org_id = ? AND user_id = ?',
			[next_role, next_status, next_name, hash_hex, prefix, org_id, user_id])!
	} else {
		_ = store.db.exec_param_many('UPDATE org_members SET role = ?, status = ?, display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE org_id = ? AND user_id = ?',
			[next_role, next_status, next_name, org_id, user_id])!
	}
	rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, user_id])!
	return org_member_from_row(rows[0]), new_token
}

fn (mut store Store) delete_org_member(org_id string, user_id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many('DELETE FROM org_team_members WHERE user_id = ? AND team_id IN (SELECT id FROM org_teams WHERE org_id = ?)',
		[user_id, org_id])!
	_ = store.db.exec_param_many('DELETE FROM org_members WHERE org_id = ? AND user_id = ?', [
		org_id,
		user_id,
	])!
	deleted := store.db.get_affected_rows_count() > 0
	store.db.commit()!
	return deleted
}

fn (mut store Store) verify_org_member_token(candidate string) (bool, OrgMember) {
	if !candidate.starts_with(org_token_prefix) || candidate.len > api_token_env_max_len {
		return false, OrgMember{}
	}
	cand_bytes := sha256.sum256(candidate.bytes())
	cand_hex := cand_bytes.hex()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param("SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at, token_hash FROM org_members WHERE token_hash = ? AND status = 'active' LIMIT 1",
		cand_hex) or { return false, OrgMember{} }
	if rows.len == 1 {
		stored_bytes := hex_to_bytes(rows[0].val(9)) or { return false, OrgMember{} }
		if subtle.constant_time_compare(stored_bytes, cand_bytes) == 1 {
			return true, org_member_from_row(rows[0])
		}
		return false, OrgMember{}
	}
	store.ensure_enterprise_auth_flows_tables_unlocked() or { return false, OrgMember{} }
	cli_rows := store.db.exec_param("SELECT m.org_id, m.user_id, m.email, m.display_name, m.role, m.status, t.token_prefix, m.created_at, m.updated_at, t.token_hash FROM auth_cli_tokens t INNER JOIN org_members m ON m.org_id = t.org_id AND m.user_id = t.user_id WHERE t.token_hash = ? AND t.revoked_at = 0 AND m.status = 'active' LIMIT 1",
		cand_hex) or { return false, OrgMember{} }
	if cli_rows.len != 1 {
		return false, OrgMember{}
	}
	cli_stored := hex_to_bytes(cli_rows[0].val(9)) or { return false, OrgMember{} }
	if subtle.constant_time_compare(cli_stored, cand_bytes) != 1 {
		return false, OrgMember{}
	}
	return true, org_member_from_row(cli_rows[0])
}

// --- Teams ---

fn (mut store Store) list_org_teams(org_id string) ![]OrgTeam {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, org_id, slug, name, description, created_at FROM org_teams WHERE org_id = ? ORDER BY created_at ASC, id ASC',
		org_id)!
	mut out := []OrgTeam{cap: rows.len}
	for row in rows {
		out << org_team_from_row(row)
	}
	return out
}

fn (mut store Store) create_org_team(org_id string, name string, slug_raw string, description string) !OrgTeam {
	clean_name := name.trim_space()
	if clean_name.len == 0 || clean_name.len > 128 || has_control_or_nul(clean_name) {
		return error('team name must be 1 to 128 characters')
	}
	slug := normalize_enterprise_slug(slug_raw, clean_name)!
	tid := uuid.new_v4().str()
	store.mu.lock()
	defer { store.mu.unlock() }
	existing := store.db.exec_param_many('SELECT id FROM org_teams WHERE org_id = ? AND slug = ?',
		[org_id, slug])!
	if existing.len > 0 {
		return error('team slug already exists in organization')
	}
	_ = store.db.exec_param_many('INSERT INTO org_teams (id, org_id, slug, name, description) VALUES (?, ?, ?, ?, ?)',
		[tid, org_id, slug, clean_name, description.trim_space()])!
	rows := store.db.exec_param('SELECT id, org_id, slug, name, description, created_at FROM org_teams WHERE id = ?',
		tid)!
	return org_team_from_row(rows[0])
}

fn (mut store Store) get_org_team(org_id string, team_id_or_slug string) ?OrgTeam {
	key := team_id_or_slug.trim_space()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT id, org_id, slug, name, description, created_at FROM org_teams WHERE org_id = ? AND (id = ? OR slug = ?) LIMIT 1',
		[org_id, key, key.to_lower()]) or { return none }
	if rows.len != 1 {
		return none
	}
	return org_team_from_row(rows[0])
}

fn (mut store Store) add_org_team_member(org_id string, team_id string, user_id string, role string) !OrgTeamMember {
	eff_role := if role.trim_space().len > 0 { role.trim_space().to_lower() } else { 'member' }
	if eff_role !in ['lead', 'member'] {
		return error('team member role must be lead or member')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	team_rows := store.db.exec_param_many('SELECT id FROM org_teams WHERE id = ? AND org_id = ?',
		[team_id, org_id])!
	if team_rows.len != 1 {
		return error('team not found')
	}
	mem_rows := store.db.exec_param_many('SELECT user_id FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, user_id])!
	if mem_rows.len != 1 {
		return error('user is not a member of this organization')
	}
	_ = store.db.exec_param_many('INSERT INTO org_team_members (team_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT(team_id, user_id) DO UPDATE SET role = excluded.role',
		[team_id, user_id, eff_role])!
	rows := store.db.exec_param_many('SELECT team_id, user_id, role, created_at FROM org_team_members WHERE team_id = ? AND user_id = ?',
		[team_id, user_id])!
	return OrgTeamMember{
		team_id:    rows[0].val(0)
		user_id:    rows[0].val(1)
		role:       rows[0].val(2)
		created_at: rows[0].val(3)
	}
}

fn (mut store Store) remove_org_team_member(org_id string, team_id string, user_id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('DELETE FROM org_team_members WHERE team_id = ? AND user_id = ? AND team_id IN (SELECT id FROM org_teams WHERE org_id = ?)',
		[team_id, user_id, org_id])!
	return store.db.get_affected_rows_count() > 0
}

fn (mut store Store) list_user_team_ids(org_id string, user_id string) []string {
	if org_id.len == 0 || user_id.len == 0 {
		return []string{}
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT tm.team_id FROM org_team_members tm INNER JOIN org_teams t ON t.id = tm.team_id WHERE t.org_id = ? AND tm.user_id = ?',
		[org_id, user_id]) or { return []string{} }
	mut out := []string{cap: rows.len}
	for row in rows {
		out << row.val(0)
	}
	return out
}

// --- Invites ---

fn (mut store Store) list_org_invites(org_id string) ![]OrgInvite {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, org_id, email, role, team_ids_json, invited_by, expires_at, accepted_at, revoked_at, created_at FROM org_invites WHERE org_id = ? ORDER BY created_at DESC, id DESC',
		org_id)!
	mut out := []OrgInvite{cap: rows.len}
	for row in rows {
		out << org_invite_from_row(row)
	}
	return out
}

fn (mut store Store) create_org_invite(org_id string, email string, role string, team_ids []string,
	invited_by string, ttl_seconds i64) !(OrgInvite, string) {
	if !is_valid_org_role(role) {
		return error('invite role must be owner, admin, member, viewer, or guest')
	}
	inv_id := uuid.new_v4().str()
	code, code_hash, _ := generate_enterprise_token(invite_code_prefix)!
	eff_ttl := if ttl_seconds > 0 && ttl_seconds <= 30 * 86_400 {
		ttl_seconds
	} else {
		7 * 86_400
	}
	expires_at := time.now().unix() + eff_ttl
	team_json := json2.encode(team_ids)
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO org_invites (id, org_id, email, role, team_ids_json, code_hash, invited_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[inv_id, org_id, email.trim_space().to_lower(), role, team_json, code_hash, invited_by,
			expires_at.str()])!
	rows := store.db.exec_param('SELECT id, org_id, email, role, team_ids_json, invited_by, expires_at, accepted_at, revoked_at, created_at FROM org_invites WHERE id = ?',
		inv_id)!
	return org_invite_from_row(rows[0]), code
}

fn (mut store Store) revoke_org_invite(org_id string, inv_id string) !bool {
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE org_invites SET revoked_at = ? WHERE id = ? AND org_id = ? AND revoked_at = 0 AND accepted_at = 0',
		[now_unix.str(), inv_id, org_id])!
	return store.db.get_affected_rows_count() > 0
}

fn (mut store Store) accept_org_invite(code string, user_id_raw string, display_name string) !(OrgMember, string) {
	if !code.starts_with(invite_code_prefix) || code.len > 256 {
		return error('invalid invite code')
	}
	code_hash := enterprise_token_hash_hex(code)
	now_unix := time.now().unix()
	uid := if user_id_raw.trim_space().len > 0 {
		user_id_raw.trim_space()
	} else {
		uuid.new_v4().str()
	}
	tok, tok_hash, tok_prefix := generate_enterprise_token(org_token_prefix)!
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	rows := store.db.exec_param('SELECT id, org_id, email, role, team_ids_json, invited_by, expires_at, accepted_at, revoked_at, created_at FROM org_invites WHERE code_hash = ? LIMIT 1',
		code_hash)!
	if rows.len != 1 {
		return error('invite not found')
	}
	inv := org_invite_from_row(rows[0])
	if inv.revoked_at > 0 {
		return error('invite has been revoked')
	}
	if inv.accepted_at > 0 {
		return error('invite has already been accepted')
	}
	if inv.expires_at <= now_unix {
		return error('invite has expired')
	}
	_ = store.db.exec_param_many('UPDATE org_invites SET accepted_at = ? WHERE id = ? AND accepted_at = 0 AND revoked_at = 0',
		[now_unix.str(), inv.id])!
	if store.db.get_affected_rows_count() != 1 {
		return error('invite could not be redeemed')
	}
	clean_name := if display_name.trim_space().len > 0 {
		display_name.trim_space()
	} else if inv.email.len > 0 {
		inv.email.all_before('@')
	} else {
		uid
	}
	_ = store.db.exec_param_many("INSERT INTO org_members (org_id, user_id, email, display_name, role, status, token_hash, token_prefix) VALUES (?, ?, ?, ?, ?, 'active', ?, ?) ON CONFLICT(org_id, user_id) DO UPDATE SET role = excluded.role, status = 'active', token_hash = excluded.token_hash, token_prefix = excluded.token_prefix, updated_at = CURRENT_TIMESTAMP",
		[inv.org_id, uid, inv.email, clean_name, inv.role, tok_hash, tok_prefix])!
	for tid in inv.team_ids {
		_ = store.db.exec_param_many("INSERT OR IGNORE INTO org_team_members (team_id, user_id, role) VALUES (?, ?, 'member')",
			[tid, uid])!
	}
	store.append_enterprise_audit_unlocked(inv.org_id, uid, inv.role, 'org.invite_accepted',
		'invite', inv.id, {
			'role': json2.Any(inv.role)
		})!
	mem_rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ?',
		[inv.org_id, uid])!
	store.db.commit()!
	return org_member_from_row(mem_rows[0]), tok
}

// --- Shared Fleets / Squads ---

fn sanitize_shared_fleet_members(members []SharedFleetMember) ![]SharedFleetMember {
	if members.len == 0 {
		return error('fleet must include at least one member spec')
	}
	mut clean := []SharedFleetMember{cap: members.len}
	for m in members {
		name := m.name.trim_space()
		if name.len == 0 || name.len > 100 || has_control_or_nul(name) {
			return error('fleet member name must be 1 to 100 characters')
		}
		policy := if m.execution_policy.trim_space().len > 0 {
			m.execution_policy.trim_space().to_lower()
		} else {
			'ask'
		}
		if policy !in ['ask', 'auto-edit', 'sandbox-auto'] {
			return error('member execution_policy must be ask, auto-edit, or sandbox-auto')
		}
		clean << SharedFleetMember{
			preset_id:        m.preset_id.trim_space()
			name:             name
			role:             if m.role.trim_space().len > 0 {
				m.role.trim_space().to_lower()
			} else {
				'implementer'
			}
			specialty:        m.specialty.trim_space()
			system_prompt:    m.system_prompt.trim_space()
			harness:          if m.harness.trim_space().len > 0 {
				m.harness.trim_space().to_lower()
			} else {
				'veasel'
			}
			provider:         m.provider.trim_space()
			model:            m.model.trim_space()
			skills:           m.skills.filter(it.trim_space().len > 0)
			mcp_servers:      m.mcp_servers.filter(it.trim_space().len > 0)
			execution_policy: policy
			max_tokens:       if m.max_tokens > 0 { m.max_tokens } else { 0 }
		}
	}
	return clean
}

fn (mut store Store) create_shared_fleet(org_id string, name string, slug_raw string, description string,
	leader_preset_id string, handoff_mode string, max_handoff_rounds int, execution_policy string,
	members []SharedFleetMember, workflow_template string, visibility string, shared_team_ids []string,
	created_by string) !SharedFleet {
	clean_name := name.trim_space()
	if clean_name.len == 0 || clean_name.len > 128 || has_control_or_nul(clean_name) {
		return error('fleet name must be 1 to 128 characters')
	}
	slug := normalize_enterprise_slug(slug_raw, clean_name)!
	eff_handoff := if handoff_mode.trim_space().len > 0 {
		handoff_mode.trim_space().to_lower()
	} else {
		'leader'
	}
	if eff_handoff !in ['leader', 'direct'] {
		return error('handoff_mode must be leader or direct')
	}
	eff_rounds := if max_handoff_rounds > 0 && max_handoff_rounds <= 20 {
		max_handoff_rounds
	} else {
		3
	}
	eff_policy := if execution_policy.trim_space().len > 0 {
		execution_policy.trim_space().to_lower()
	} else {
		'ask'
	}
	if eff_policy !in ['ask', 'auto-edit', 'sandbox-auto'] {
		return error('execution_policy must be ask, auto-edit, or sandbox-auto')
	}
	eff_vis := if visibility.trim_space().len > 0 {
		visibility.trim_space().to_lower()
	} else {
		'org'
	}
	if eff_vis !in ['private', 'team', 'org'] {
		return error('fleet visibility must be private, team, or org')
	}
	clean_members := sanitize_shared_fleet_members(members)!
	fleet_id := uuid.new_v4().str()
	members_json := json2.encode(clean_members)
	teams_json := json2.encode(shared_team_ids)
	store.mu.lock()
	defer { store.mu.unlock() }
	existing := store.db.exec_param_many('SELECT id FROM shared_fleets WHERE org_id = ? AND slug = ?',
		[org_id, slug])!
	if existing.len > 0 {
		return error('fleet slug already exists in organization')
	}
	_ = store.db.exec_param_many('INSERT INTO shared_fleets (id, org_id, slug, name, description, leader_preset_id, handoff_mode, max_handoff_rounds, execution_policy, members_json, workflow_template, visibility, shared_team_ids_json, version, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)',
		[fleet_id, org_id, slug, clean_name, description.trim_space(), leader_preset_id.trim_space(),
			eff_handoff, eff_rounds.str(), eff_policy, members_json, workflow_template.trim_space(),
			eff_vis, teams_json, created_by])!
	rows := store.db.exec_param('SELECT id, org_id, slug, name, description, leader_preset_id, handoff_mode, max_handoff_rounds, execution_policy, members_json, workflow_template, visibility, shared_team_ids_json, version, created_by, updated_at FROM shared_fleets WHERE id = ?',
		fleet_id)!
	return shared_fleet_from_row(rows[0])
}

fn (mut store Store) list_shared_fleets(org_id string) ![]SharedFleet {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := if org_id.trim_space().len > 0 {
		store.db.exec_param('SELECT id, org_id, slug, name, description, leader_preset_id, handoff_mode, max_handoff_rounds, execution_policy, members_json, workflow_template, visibility, shared_team_ids_json, version, created_by, updated_at FROM shared_fleets WHERE org_id = ? ORDER BY updated_at DESC, id ASC',
			org_id.trim_space())!
	} else {
		store.db.exec('SELECT id, org_id, slug, name, description, leader_preset_id, handoff_mode, max_handoff_rounds, execution_policy, members_json, workflow_template, visibility, shared_team_ids_json, version, created_by, updated_at FROM shared_fleets ORDER BY updated_at DESC, id ASC')!
	}
	mut out := []SharedFleet{cap: rows.len}
	for row in rows {
		out << shared_fleet_from_row(row)
	}
	return out
}

fn (mut store Store) get_shared_fleet(id string) !SharedFleet {
	key := id.trim_space()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, org_id, slug, name, description, leader_preset_id, handoff_mode, max_handoff_rounds, execution_policy, members_json, workflow_template, visibility, shared_team_ids_json, version, created_by, updated_at FROM shared_fleets WHERE id = ? LIMIT 1',
		key)!
	if rows.len != 1 {
		return error('shared fleet not found')
	}
	return shared_fleet_from_row(rows[0])
}

fn (mut store Store) update_shared_fleet(id string, name ?string, description ?string,
	leader_preset_id ?string, handoff_mode ?string, max_handoff_rounds ?int, execution_policy ?string,
	members ?[]SharedFleetMember, workflow_template ?string, visibility ?string,
	shared_team_ids ?[]string) !SharedFleet {
	existing := store.get_shared_fleet(id)!
	next_name := if n := name {
		clean := n.trim_space()
		if clean.len == 0 || clean.len > 128 || has_control_or_nul(clean) {
			return error('fleet name must be 1 to 128 characters')
		}
		clean
	} else {
		existing.name
	}
	next_desc := if d := description { d.trim_space() } else { existing.description }
	next_leader := if l := leader_preset_id { l.trim_space() } else { existing.leader_preset_id }
	next_handoff := if h := handoff_mode {
		clean := h.trim_space().to_lower()
		if clean !in ['leader', 'direct'] {
			return error('handoff_mode must be leader or direct')
		}
		clean
	} else {
		existing.handoff_mode
	}
	next_rounds := if r := max_handoff_rounds {
		if r > 0 && r <= 20 { r } else { existing.max_handoff_rounds }
	} else {
		existing.max_handoff_rounds
	}
	next_policy := if p := execution_policy {
		clean := p.trim_space().to_lower()
		if clean !in ['ask', 'auto-edit', 'sandbox-auto'] {
			return error('execution_policy must be ask, auto-edit, or sandbox-auto')
		}
		clean
	} else {
		existing.execution_policy
	}
	next_members := if m := members {
		sanitize_shared_fleet_members(m)!
	} else {
		existing.members
	}
	next_wf := if w := workflow_template { w.trim_space() } else { existing.workflow_template }
	next_vis := if v := visibility {
		clean := v.trim_space().to_lower()
		if clean !in ['private', 'team', 'org'] {
			return error('fleet visibility must be private, team, or org')
		}
		clean
	} else {
		existing.visibility
	}
	next_teams := if t := shared_team_ids { t } else { existing.shared_team_ids }
	next_version := existing.version + 1
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE shared_fleets SET name = ?, description = ?, leader_preset_id = ?, handoff_mode = ?, max_handoff_rounds = ?, execution_policy = ?, members_json = ?, workflow_template = ?, visibility = ?, shared_team_ids_json = ?, version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[next_name, next_desc, next_leader, next_handoff, next_rounds.str(), next_policy,
			json2.encode(next_members), next_wf, next_vis, json2.encode(next_teams),
			next_version.str(), existing.id])!
	rows := store.db.exec_param('SELECT id, org_id, slug, name, description, leader_preset_id, handoff_mode, max_handoff_rounds, execution_policy, members_json, workflow_template, visibility, shared_team_ids_json, version, created_by, updated_at FROM shared_fleets WHERE id = ?',
		existing.id)!
	return shared_fleet_from_row(rows[0])
}

fn (mut store Store) delete_shared_fleet(id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param('DELETE FROM shared_fleets WHERE id = ?', id)!
	return store.db.get_affected_rows_count() > 0
}

fn fleet_to_portable_bundle(fleet SharedFleet) PortableFleetBundle {
	return PortableFleetBundle{
		schema_version:     1
		kind:               'veasel.fleet.json'
		slug:               fleet.slug
		name:               fleet.name
		description:        fleet.description
		leader_preset_id:   fleet.leader_preset_id
		handoff_mode:       fleet.handoff_mode
		max_handoff_rounds: fleet.max_handoff_rounds
		execution_policy:   fleet.execution_policy
		workflow_template:  fleet.workflow_template
		members:            fleet.members
	}
}

// --- Project Shares ---

fn (mut store Store) get_project_share(project_id string) ?ProjectShare {
	norm := project_id.trim_space().to_lower()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT project_id, org_id, visibility, shared_team_ids_json, shared_user_ids_json, default_fleet_id, owner_user_id, share_role, updated_at FROM project_shares WHERE project_id = ? LIMIT 1',
		norm) or { return none }
	if rows.len != 1 {
		return none
	}
	return project_share_from_row(rows[0])
}

fn (mut store Store) list_project_shares_map() map[string]ProjectShare {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT project_id, org_id, visibility, shared_team_ids_json, shared_user_ids_json, default_fleet_id, owner_user_id, share_role, updated_at FROM project_shares') or {
		return map[string]ProjectShare{}
	}
	mut out := map[string]ProjectShare{}
	for row in rows {
		share := project_share_from_row(row)
		out[share.project_id] = share
	}
	return out
}

fn (mut store Store) upsert_project_share(project_id string, org_id string, visibility string,
	shared_team_ids []string, shared_user_ids []string, default_fleet_id string,
	owner_user_id string, share_role string) !ProjectShare {
	norm_pid := project_id.trim_space().to_lower()
	eff_vis := if visibility.trim_space().len > 0 {
		visibility.trim_space().to_lower()
	} else {
		'private'
	}
	if eff_vis !in ['private', 'team', 'org', 'public'] {
		return error('project sharing visibility must be private, team, org, or public')
	}
	eff_role := if share_role.trim_space().len > 0 {
		share_role.trim_space().to_lower()
	} else {
		'member'
	}
	if eff_role !in ['owner', 'admin', 'member', 'viewer'] {
		return error('share_role must be owner, admin, member, or viewer')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	proj_rows := store.db.exec_param('SELECT id FROM projects WHERE id = ?', norm_pid)!
	if proj_rows.len != 1 {
		return error('project not found')
	}
	_ = store.db.exec_param_many('INSERT INTO project_shares (project_id, org_id, visibility, shared_team_ids_json, shared_user_ids_json, default_fleet_id, owner_user_id, share_role, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(project_id) DO UPDATE SET org_id = excluded.org_id, visibility = excluded.visibility, shared_team_ids_json = excluded.shared_team_ids_json, shared_user_ids_json = excluded.shared_user_ids_json, default_fleet_id = excluded.default_fleet_id, owner_user_id = excluded.owner_user_id, share_role = excluded.share_role, updated_at = CURRENT_TIMESTAMP',
		[norm_pid, org_id.trim_space(), eff_vis, json2.encode(shared_team_ids),
			json2.encode(shared_user_ids), default_fleet_id.trim_space(), owner_user_id.trim_space(),
			eff_role])!
	rows := store.db.exec_param('SELECT project_id, org_id, visibility, shared_team_ids_json, shared_user_ids_json, default_fleet_id, owner_user_id, share_role, updated_at FROM project_shares WHERE project_id = ?',
		norm_pid)!
	return project_share_from_row(rows[0])
}

// --- Runner Nodes & Leases ---

fn (mut store Store) sweep_stale_runner_nodes_unlocked(now_unix i64, stale_seconds i64) ! {
	cutoff := now_unix - stale_seconds
	_ = store.db.exec_param_many("UPDATE runner_nodes SET status = 'offline' WHERE last_heartbeat_at > 0 AND last_heartbeat_at < ? AND status != 'draining' AND status != 'offline'",
		[cutoff.str()])!
	_ = store.db.exec_param("UPDATE node_dispatch_leases SET status = 'queued', node_id = '', lease_expires_at = 0, updated_at = CURRENT_TIMESTAMP WHERE status IN ('leased', 'running') AND lease_expires_at > 0 AND lease_expires_at < ?",
		now_unix.str())!
}

fn (mut store Store) sweep_stale_runner_nodes(now_unix i64) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.sweep_stale_runner_nodes_unlocked(now_unix, default_node_stale_seconds)!
}

fn (mut store Store) register_runner_node(org_id string, name string, hostname string, node_os string,
	arch string, labels []string, capabilities []string, providers []string, max_concurrent_runs int) !(RunnerNode, string) {
	clean_name := name.trim_space()
	if clean_name.len == 0 || clean_name.len > 128 || has_control_or_nul(clean_name) {
		return error('runner node name must be 1 to 128 characters')
	}
	node_id := uuid.new_v4().str()
	tok, tok_hash, _ := generate_enterprise_token(node_token_prefix)!
	eff_max := if max_concurrent_runs > 0 && max_concurrent_runs <= 64 {
		max_concurrent_runs
	} else {
		4
	}
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many("INSERT INTO runner_nodes (id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, token_hash, status, active_runs, max_concurrent_runs, last_heartbeat_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', 0, ?, ?)",
		[node_id, org_id, clean_name, hostname.trim_space(), node_os.trim_space(), arch.trim_space(),
			json2.encode(labels), json2.encode(capabilities), json2.encode(providers), tok_hash,
			eff_max.str(), now_unix.str()])!
	rows := store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE id = ?',
		node_id)!
	return runner_node_from_row(rows[0]), tok
}

fn (mut store Store) list_runner_nodes(org_id string) ![]RunnerNode {
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.sweep_stale_runner_nodes_unlocked(now_unix, default_node_stale_seconds)!
	rows := if org_id.trim_space().len > 0 {
		store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE org_id = ? ORDER BY created_at ASC, id ASC',
			org_id.trim_space())!
	} else {
		store.db.exec('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes ORDER BY created_at ASC, id ASC')!
	}
	mut out := []RunnerNode{cap: rows.len}
	for row in rows {
		out << runner_node_from_row(row)
	}
	return out
}

fn (mut store Store) get_runner_node(id string) !RunnerNode {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE id = ? LIMIT 1',
		id)!
	if rows.len != 1 {
		return error('runner node not found')
	}
	return runner_node_from_row(rows[0])
}

fn (mut store Store) verify_runner_node_token(candidate string) (bool, RunnerNode) {
	if !candidate.starts_with(node_token_prefix) || candidate.len > api_token_env_max_len {
		return false, RunnerNode{}
	}
	cand_bytes := sha256.sum256(candidate.bytes())
	cand_hex := cand_bytes.hex()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at, token_hash FROM runner_nodes WHERE token_hash = ? LIMIT 1',
		cand_hex) or { return false, RunnerNode{} }
	if rows.len != 1 {
		return false, RunnerNode{}
	}
	stored_bytes := hex_to_bytes(rows[0].val(14)) or { return false, RunnerNode{} }
	if subtle.constant_time_compare(stored_bytes, cand_bytes) != 1 {
		return false, RunnerNode{}
	}
	return true, runner_node_from_row(rows[0])
}

fn (mut store Store) heartbeat_runner_node(id string, status string, active_runs ?int, providers ?[]string,
	labels ?[]string) !RunnerNode {
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.sweep_stale_runner_nodes_unlocked(now_unix, default_node_stale_seconds)!
	rows := store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE id = ? LIMIT 1',
		id)!
	if rows.len != 1 {
		return error('runner node not found')
	}
	existing := runner_node_from_row(rows[0])
	next_active := if a := active_runs {
		if a >= 0 { a } else { 0 }
	} else {
		existing.active_runs
	}
	next_providers := if p := providers { p } else { existing.providers }
	next_labels := if l := labels { l } else { existing.labels }
	next_status := if existing.status == 'draining' {
		'draining'
	} else if status in ['online', 'busy', 'draining'] {
		status
	} else if next_active >= existing.max_concurrent_runs {
		'busy'
	} else {
		'online'
	}
	_ = store.db.exec_param_many('UPDATE runner_nodes SET status = ?, active_runs = ?, providers_json = ?, labels_json = ?, last_heartbeat_at = ? WHERE id = ?',
		[next_status, next_active.str(), json2.encode(next_providers), json2.encode(next_labels),
			now_unix.str(), id])!
	updated := store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE id = ?',
		id)!
	return runner_node_from_row(updated[0])
}

fn (mut store Store) drain_runner_node(id string) !RunnerNode {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param("UPDATE runner_nodes SET status = 'draining' WHERE id = ?", id)!
	if store.db.get_affected_rows_count() != 1 {
		return error('runner node not found')
	}
	rows := store.db.exec_param('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE id = ?',
		id)!
	return runner_node_from_row(rows[0])
}

fn (mut store Store) delete_runner_node(id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param('DELETE FROM runner_nodes WHERE id = ?', id)!
	return store.db.get_affected_rows_count() > 0
}

fn (mut store Store) enqueue_node_dispatch_lease(org_id string, node_id string, project_id string,
	fleet_id string, session_id string, task_type string, payload NodeDispatchPayload,
	created_by string) !NodeDispatchLease {
	lease_id := uuid.new_v4().str()
	payload_json := json2.encode(payload)
	eff_type := if task_type.trim_space().len > 0 { task_type.trim_space() } else { 'fleet_launch' }
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many("INSERT INTO node_dispatch_leases (id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?)",
		[lease_id, node_id.trim_space(), org_id, project_id.trim_space(), fleet_id.trim_space(),
			session_id.trim_space(), eff_type, payload_json, created_by])!
	rows := store.db.exec_param('SELECT id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, result_json, error, created_by, created_at, updated_at FROM node_dispatch_leases WHERE id = ?',
		lease_id)!
	return node_dispatch_lease_from_row(rows[0])
}

fn node_matches_required_labels(node_labels []string, required []string) bool {
	if required.len == 0 {
		return true
	}
	for req in required {
		if req !in node_labels {
			return false
		}
	}
	return true
}

fn (mut store Store) claim_node_dispatch_lease(node_id string, org_id string) !(bool, NodeDispatchLease) {
	now_unix := time.now().unix()
	expires_at := now_unix + default_node_lease_ttl_seconds
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	store.sweep_stale_runner_nodes_unlocked(now_unix, default_node_stale_seconds)!
	node_rows := store.db.exec_param_many('SELECT id, org_id, name, hostname, os, arch, labels_json, capabilities_json, providers_json, status, active_runs, max_concurrent_runs, last_heartbeat_at, created_at FROM runner_nodes WHERE id = ? AND org_id = ? LIMIT 1',
		[node_id, org_id])!
	if node_rows.len != 1 {
		return error('runner node not found')
	}
	node := runner_node_from_row(node_rows[0])
	if node.status in ['draining', 'offline'] || node.active_runs >= node.max_concurrent_runs {
		store.db.commit()!
		return false, NodeDispatchLease{}
	}
	candidates := store.db.exec_param_many("SELECT id, payload_json FROM node_dispatch_leases WHERE org_id = ? AND status = 'queued' AND (node_id = '' OR node_id = ?) ORDER BY created_at ASC, rowid ASC LIMIT 50",
		[org_id, node_id])!
	mut matched_id := ''
	for row in candidates {
		payload := json2.decode[NodeDispatchPayload](row.val(1)) or { NodeDispatchPayload{} }
		if node_matches_required_labels(node.labels, payload.node_labels) {
			matched_id = row.val(0)
			break
		}
	}
	if matched_id.len == 0 {
		store.db.commit()!
		return false, NodeDispatchLease{}
	}
	_ = store.db.exec_param_many("UPDATE node_dispatch_leases SET status = 'leased', node_id = ?, lease_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued' AND org_id = ?",
		[node_id, expires_at.str(), matched_id, org_id])!
	if store.db.get_affected_rows_count() != 1 {
		store.db.commit()!
		return false, NodeDispatchLease{}
	}
	next_active := node.active_runs + 1
	next_status := if next_active >= node.max_concurrent_runs { 'busy' } else { 'online' }
	_ = store.db.exec_param_many('UPDATE runner_nodes SET active_runs = ?, status = ?, last_heartbeat_at = ? WHERE id = ?',
		[next_active.str(), next_status, now_unix.str(), node_id])!
	lease_rows := store.db.exec_param('SELECT id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, result_json, error, created_by, created_at, updated_at FROM node_dispatch_leases WHERE id = ?',
		matched_id)!
	store.db.commit()!
	return true, node_dispatch_lease_from_row(lease_rows[0])
}

fn (mut store Store) get_node_dispatch_lease(lease_id string) !NodeDispatchLease {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, result_json, error, created_by, created_at, updated_at FROM node_dispatch_leases WHERE id = ? LIMIT 1',
		lease_id)!
	if rows.len != 1 {
		return error('dispatch lease not found')
	}
	return node_dispatch_lease_from_row(rows[0])
}

fn (mut store Store) list_node_dispatch_leases(org_id string) ![]NodeDispatchLease {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, result_json, error, created_by, created_at, updated_at FROM node_dispatch_leases WHERE org_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200',
		org_id)!
	mut out := []NodeDispatchLease{cap: rows.len}
	for row in rows {
		out << node_dispatch_lease_from_row(row)
	}
	return out
}

fn (mut store Store) progress_node_dispatch_lease(node_id string, org_id string, lease_id string,
	status_override string, result_json string) !NodeDispatchLease {
	now_unix := time.now().unix()
	expires_at := now_unix + default_node_lease_ttl_seconds
	next_status := if status_override in ['leased', 'running'] {
		status_override
	} else {
		'running'
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many("UPDATE node_dispatch_leases SET status = ?, lease_expires_at = ?, result_json = CASE WHEN ? != '' THEN ? ELSE result_json END, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND node_id = ? AND org_id = ? AND status IN ('leased', 'running')",
		[next_status, expires_at.str(), result_json, result_json, lease_id, node_id, org_id])!
	if store.db.get_affected_rows_count() != 1 {
		return error('dispatch lease not found or not active for this node')
	}
	_ = store.db.exec_param_many('UPDATE runner_nodes SET last_heartbeat_at = ? WHERE id = ? AND org_id = ?',
		[now_unix.str(), node_id, org_id])!
	rows := store.db.exec_param('SELECT id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, result_json, error, created_by, created_at, updated_at FROM node_dispatch_leases WHERE id = ?',
		lease_id)!
	return node_dispatch_lease_from_row(rows[0])
}

fn (mut store Store) complete_node_dispatch_lease(node_id string, org_id string, lease_id string,
	final_status string, result_json string, err_msg string) !NodeDispatchLease {
	eff_status := if final_status in ['completed', 'failed', 'cancelled'] {
		final_status
	} else {
		'completed'
	}
	eff_result := if result_json.trim_space().len > 0 { result_json } else { '{}' }
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many("UPDATE node_dispatch_leases SET status = ?, lease_expires_at = 0, result_json = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND node_id = ? AND org_id = ? AND status IN ('leased', 'running')",
		[eff_status, eff_result, err_msg, lease_id, node_id, org_id])!
	if store.db.get_affected_rows_count() != 1 {
		return error('dispatch lease not found or not active for this node')
	}
	_ = store.db.exec_param_many("UPDATE runner_nodes SET active_runs = MAX(0, active_runs - 1), status = CASE WHEN status = 'draining' THEN 'draining' WHEN MAX(0, active_runs - 1) < max_concurrent_runs THEN 'online' ELSE 'busy' END, last_heartbeat_at = ? WHERE id = ? AND org_id = ?",
		[now_unix.str(), node_id, org_id])!
	rows := store.db.exec_param('SELECT id, node_id, org_id, project_id, fleet_id, session_id, task_type, payload_json, status, lease_expires_at, result_json, error, created_by, created_at, updated_at FROM node_dispatch_leases WHERE id = ?',
		lease_id)!
	store.db.commit()!
	return node_dispatch_lease_from_row(rows[0])
}

// --- Enterprise Secrets Store ---

fn (mut store Store) list_all_enterprise_secret_rows() ![]EnterpriseSecretRow {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, org_id, scope_kind, scope_id, name, nonce_b64, ciphertext_b64, key_id, updated_at FROM enterprise_secrets')!
	mut out := []EnterpriseSecretRow{cap: rows.len}
	for row in rows {
		out << EnterpriseSecretRow{
			id:             row.val(0)
			org_id:         row.val(1)
			scope_kind:     row.val(2)
			scope_id:       row.val(3)
			name:           row.val(4)
			nonce_b64:      row.val(5)
			ciphertext_b64: row.val(6)
			key_id:         row.val(7)
			updated_at:     row.val(8)
		}
	}
	return out
}

fn (mut store Store) update_enterprise_secret_ciphertext(id string, nonce_b64 string, ciphertext_b64 string, key_id string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE enterprise_secrets SET nonce_b64 = ?, ciphertext_b64 = ?, key_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[nonce_b64, ciphertext_b64, key_id, id])!
}

fn (mut store Store) put_enterprise_secret(org_id string, scope_kind string, scope_id string, name string,
	plaintext string, data_dir string) !EnterpriseSecretRecord {
	keys := load_enterprise_key_set(data_dir)!
	nonce_b64, ct_b64, key_id := seal_enterprise_secret(org_id, scope_kind, scope_id, name,
		plaintext, keys)!
	sec_id := uuid.new_v4().str()
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO enterprise_secrets (id, org_id, scope_kind, scope_id, name, nonce_b64, ciphertext_b64, key_id, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(org_id, scope_kind, scope_id, name) DO UPDATE SET nonce_b64 = excluded.nonce_b64, ciphertext_b64 = excluded.ciphertext_b64, key_id = excluded.key_id, updated_at = CURRENT_TIMESTAMP',
		[sec_id, org_id, scope_kind, scope_id, name, nonce_b64, ct_b64, key_id])!
	rows := store.db.exec_param_many('SELECT id, org_id, scope_kind, scope_id, name, key_id, updated_at FROM enterprise_secrets WHERE org_id = ? AND scope_kind = ? AND scope_id = ? AND name = ?',
		[org_id, scope_kind, scope_id, name])!
	return EnterpriseSecretRecord{
		id:         rows[0].val(0)
		org_id:     rows[0].val(1)
		scope_kind: rows[0].val(2)
		scope_id:   rows[0].val(3)
		name:       rows[0].val(4)
		key_id:     rows[0].val(5)
		updated_at: rows[0].val(6)
	}
}

fn (mut store Store) get_enterprise_secret_decrypted(org_id string, scope_kind string, scope_id string,
	name string, data_dir string) !string {
	keys := load_enterprise_key_set(data_dir)!
	store.mu.lock()
	rows := store.db.exec_param_many('SELECT id, nonce_b64, ciphertext_b64 FROM enterprise_secrets WHERE org_id = ? AND scope_kind = ? AND scope_id = ? AND name = ? LIMIT 1',
		[org_id, scope_kind, scope_id, name])!
	store.mu.unlock()
	if rows.len != 1 {
		return error('sealed secret not found')
	}
	row_id := rows[0].val(0)
	nonce_b64 := rows[0].val(1)
	ct_b64 := rows[0].val(2)
	pt, used_prev := open_enterprise_secret(org_id, scope_kind, scope_id, name, nonce_b64,
		ct_b64, keys)!
	if used_prev {
		new_nonce, new_ct, new_key_id := seal_enterprise_secret(org_id, scope_kind, scope_id,
			name, pt, keys)!
		store.update_enterprise_secret_ciphertext(row_id, new_nonce, new_ct, new_key_id)!
	}
	return pt
}

fn (mut store Store) list_enterprise_secrets(org_id string) ![]EnterpriseSecretRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, org_id, scope_kind, scope_id, name, key_id, updated_at FROM enterprise_secrets WHERE org_id = ? ORDER BY scope_kind, scope_id, name',
		org_id)!
	mut out := []EnterpriseSecretRecord{cap: rows.len}
	for row in rows {
		out << EnterpriseSecretRecord{
			id:         row.val(0)
			org_id:     row.val(1)
			scope_kind: row.val(2)
			scope_id:   row.val(3)
			name:       row.val(4)
			key_id:     row.val(5)
			updated_at: row.val(6)
		}
	}
	return out
}

fn (mut store Store) delete_enterprise_secret(org_id string, secret_id string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('DELETE FROM enterprise_secrets WHERE id = ? AND org_id = ?',
		[secret_id, org_id])!
	return store.db.get_affected_rows_count() > 0
}

// --- Passwordless Email Magic-Code & PKCE CLI Auth ---

const magic_code_ttl_seconds = i64(600)
const magic_code_max_attempts = 5
const magic_code_rate_limit_max = 5
const pkce_challenge_ttl_seconds = i64(600)

pub struct PkceChallengeRecord {
pub:
	id             string
	code_challenge string @[json: '-']
	user_code      string @[json: 'user_code']
	status         string
	org_id         string @[json: 'org_id'; omitempty]
	user_id        string @[json: 'user_id'; omitempty]
	org_role       string @[json: 'org_role'; omitempty]
	scoped_token   string @[json: '-']
	expires_at     i64    @[json: 'expires_at']
	created_at     i64    @[json: 'created_at']
}

fn (mut store Store) ensure_enterprise_auth_flows_tables_unlocked() ! {
	store.db.exec('CREATE TABLE IF NOT EXISTS auth_magic_codes (
		id TEXT PRIMARY KEY NOT NULL,
		email TEXT NOT NULL,
		code_hash TEXT NOT NULL,
		attempts INTEGER NOT NULL DEFAULT 0,
		max_attempts INTEGER NOT NULL DEFAULT 5,
		expires_at INTEGER NOT NULL,
		used_at INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL
	)')!
	store.db.exec('CREATE INDEX IF NOT EXISTS auth_magic_codes_email_idx ON auth_magic_codes (email, created_at DESC)')!
	store.db.exec("CREATE TABLE IF NOT EXISTS auth_pkce_challenges (
		id TEXT PRIMARY KEY NOT NULL,
		code_challenge TEXT NOT NULL,
		user_code TEXT UNIQUE NOT NULL,
		status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'consumed', 'expired')),
		org_id TEXT NOT NULL DEFAULT '',
		user_id TEXT NOT NULL DEFAULT '',
		scoped_token TEXT NOT NULL DEFAULT '',
		expires_at INTEGER NOT NULL,
		created_at INTEGER NOT NULL
	)")!
	store.db.exec('CREATE INDEX IF NOT EXISTS auth_pkce_user_code_idx ON auth_pkce_challenges (user_code)')!
	store.db.exec('CREATE TABLE IF NOT EXISTS auth_cli_tokens (
		id TEXT PRIMARY KEY NOT NULL,
		org_id TEXT NOT NULL,
		user_id TEXT NOT NULL,
		token_hash TEXT UNIQUE NOT NULL,
		token_prefix TEXT NOT NULL,
		revoked_at INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL
	)')!
}

fn normalize_auth_email(raw string) !string {
	email := raw.trim_space().to_lower()
	if email.len < 3 || email.len > 254 || !email.contains('@') || email.contains(' ')
		|| has_control_or_nul(email) {
		return error('a valid email address is required')
	}
	local := email.all_before('@')
	domain := email.all_after('@')
	if local.len == 0 || domain.len < 3 || !domain.contains('.') {
		return error('a valid email address is required')
	}
	return email
}

fn generate_six_digit_magic_code() !string {
	n := int(rand.int_u64(1_000_000)!)
	return '${n:06d}'
}

fn generate_pkce_user_code() !string {
	alphabet := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
	raw := rand.bytes(8)!
	mut out := []u8{cap: 9}
	for i in 0 .. 8 {
		if i == 4 {
			out << `-`
		}
		out << alphabet[int(raw[i]) % alphabet.len]
	}
	return out.bytestr()
}

fn is_valid_pkce_challenge(challenge string) bool {
	if challenge.len < 43 || challenge.len > 128 {
		return false
	}
	for ch in challenge {
		if !(ch.is_alnum() || ch == `-` || ch == `_`) {
			return false
		}
	}
	return true
}

fn is_valid_pkce_verifier(verifier string) bool {
	if verifier.len < 43 || verifier.len > 128 {
		return false
	}
	for ch in verifier {
		if !(ch.is_alnum() || ch in [`-`, `.`, `_`, `~`]) {
			return false
		}
	}
	return true
}

fn pkce_s256_challenge(verifier string) string {
	digest := sha256.sum256(verifier.bytes())
	return base64.url_encode(digest).trim_right('=')
}

fn (mut store Store) ensure_default_self_hosted_org_unlocked() !string {
	rows := store.db.exec('SELECT id FROM organizations ORDER BY created_at ASC, id ASC LIMIT 1')!
	if rows.len == 1 {
		return rows[0].val(0)
	}
	org_id := uuid.new_v4().str()
	_ = store.db.exec_param_many("INSERT INTO organizations (id, slug, name, sso_mode, oidc_issuer, oidc_client_id, allow_member_fleet_create, created_by) VALUES (?, 'default', 'Default Workspace', 'token', '', '', 1, 'system')",
		[org_id])!
	return org_id
}

fn (mut store Store) resolve_or_provision_email_member_unlocked(email string, default_role string) !OrgMember {
	org_id := store.ensure_default_self_hosted_org_unlocked()!
	existing_rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND LOWER(email) = ? LIMIT 1',
		[org_id, email])!
	if existing_rows.len == 1 {
		member := org_member_from_row(existing_rows[0])
		if member.status != 'active' {
			return error('organization member is disabled')
		}
		return member
	}
	// First member in an empty workspace becomes owner; otherwise respect invite or default role.
	count_rows := store.db.exec_param('SELECT COUNT(*) FROM org_members WHERE org_id = ?', org_id)!
	member_count := if count_rows.len == 1 { count_rows[0].val(0).int() } else { 0 }
	mut role := if member_count == 0 {
		'owner'
	} else if default_role in ['member', 'viewer'] {
		default_role
	} else {
		'member'
	}
	if member_count > 0 {
		now_unix := time.now().unix()
		inv_rows := store.db.exec_param_many('SELECT id, role FROM org_invites WHERE org_id = ? AND LOWER(email) = ? AND accepted_at = 0 AND revoked_at = 0 AND expires_at > ? ORDER BY created_at DESC LIMIT 1',
			[org_id, email, now_unix.str()])!
		if inv_rows.len == 1 {
			role = inv_rows[0].val(1)
			_ = store.db.exec_param_many('UPDATE org_invites SET accepted_at = ? WHERE id = ?',
				[now_unix.str(), inv_rows[0].val(0)])!
		}
	}
	uid := 'email:${email}'
	display_name := email.all_before('@')
	_ = store.db.exec_param_many("INSERT INTO org_members (org_id, user_id, email, display_name, role, status, token_hash, token_prefix) VALUES (?, ?, ?, ?, ?, 'active', '', '')",
		[org_id, uid, email, display_name, role])!
	rows := store.db.exec_param_many('SELECT org_id, user_id, email, display_name, role, status, token_prefix, created_at, updated_at FROM org_members WHERE org_id = ? AND user_id = ?',
		[org_id, uid])!
	return org_member_from_row(rows[0])
}

fn (mut store Store) issue_auth_cli_token_unlocked(org_id string, user_id string) !string {
	tok, tok_hash, tok_prefix := generate_enterprise_token(org_token_prefix)!
	now_unix := time.now().unix()
	_ = store.db.exec_param_many('INSERT INTO auth_cli_tokens (id, org_id, user_id, token_hash, token_prefix, revoked_at, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)',
		[uuid.new_v4().str(), org_id, user_id, tok_hash, tok_prefix, now_unix.str()])!
	return tok
}

pub fn (mut store Store) create_auth_magic_code(raw_email string) !(string, i64) {
	email := normalize_auth_email(raw_email)!
	now_unix := time.now().unix()
	cutoff := now_unix - magic_code_ttl_seconds
	code := generate_six_digit_magic_code()!
	code_hash := sha256.hexhash(code)
	expires_at := now_unix + magic_code_ttl_seconds
	id := uuid.new_v4().str()

	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_enterprise_auth_flows_tables_unlocked()!
	recent_rows := store.db.exec_param_many('SELECT COUNT(*) FROM auth_magic_codes WHERE email = ? AND created_at >= ?',
		[email, cutoff.str()])!
	recent := if recent_rows.len == 1 { recent_rows[0].val(0).int() } else { 0 }
	if recent >= magic_code_rate_limit_max {
		return error('rate_limited: too many magic code requests for this email; wait before retrying')
	}
	_ = store.db.exec_param_many('INSERT INTO auth_magic_codes (id, email, code_hash, attempts, max_attempts, expires_at, used_at, created_at) VALUES (?, ?, ?, 0, ?, ?, 0, ?)',
		[id, email, code_hash, magic_code_max_attempts.str(), expires_at.str(), now_unix.str()])!
	return code, magic_code_ttl_seconds
}

pub fn (mut store Store) verify_auth_magic_code(raw_email string, raw_code string,
	auto_provision_role string, issue_cli_token bool) !(OrgMember, string) {
	email := normalize_auth_email(raw_email)!
	code := raw_code.trim_space()
	if code.len != 6 {
		return error('invalid or expired magic code')
	}
	for ch in code {
		if ch < `0` || ch > `9` {
			return error('invalid or expired magic code')
		}
	}
	now_unix := time.now().unix()
	cand_bytes := sha256.sum256(code.bytes())

	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_enterprise_auth_flows_tables_unlocked()!
	rows := store.db.exec_param_many('SELECT id, code_hash, attempts, max_attempts, expires_at FROM auth_magic_codes WHERE email = ? AND used_at = 0 AND expires_at > ? ORDER BY created_at DESC, rowid DESC LIMIT 1',
		[email, now_unix.str()])!
	if rows.len != 1 {
		return error('invalid or expired magic code')
	}
	code_id := rows[0].val(0)
	stored_hash_bytes := hex_to_bytes(rows[0].val(1)) or {
		return error('invalid or expired magic code')
	}
	attempts := rows[0].val(2).int()
	max_attempts := rows[0].val(3).int()
	if attempts >= max_attempts {
		return error('magic code exceeded maximum attempts')
	}
	if subtle.constant_time_compare(stored_hash_bytes, cand_bytes) != 1 {
		_ = store.db.exec_param('UPDATE auth_magic_codes SET attempts = attempts + 1 WHERE id = ?',
			code_id)!
		return error('invalid or expired magic code')
	}
	_ = store.db.exec_param_many('UPDATE auth_magic_codes SET used_at = ? WHERE id = ? AND used_at = 0',
		[now_unix.str(), code_id])!
	if store.db.get_affected_rows_count() != 1 {
		return error('invalid or expired magic code')
	}
	member := store.resolve_or_provision_email_member_unlocked(email, auto_provision_role)!
	mut cli_token := ''
	if issue_cli_token {
		cli_token = store.issue_auth_cli_token_unlocked(member.org_id, member.user_id)!
	}
	return member, cli_token
}

pub fn (mut store Store) create_pkce_challenge(raw_challenge string) !PkceChallengeRecord {
	challenge := raw_challenge.trim_space()
	if !is_valid_pkce_challenge(challenge) {
		return error('code_challenge must be a valid 43-128 character base64url S256 string')
	}
	id := uuid.new_v4().str()
	user_code := generate_pkce_user_code()!
	now_unix := time.now().unix()
	expires_at := now_unix + pkce_challenge_ttl_seconds
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_enterprise_auth_flows_tables_unlocked()!
	_ = store.db.exec_param_many("INSERT INTO auth_pkce_challenges (id, code_challenge, user_code, status, org_id, user_id, scoped_token, expires_at, created_at) VALUES (?, ?, ?, 'pending', '', '', '', ?, ?)",
		[id, challenge, user_code, expires_at.str(), now_unix.str()])!
	return PkceChallengeRecord{
		id:             id
		code_challenge: challenge
		user_code:      user_code
		status:         'pending'
		expires_at:     expires_at
		created_at:     now_unix
	}
}

pub fn (mut store Store) approve_pkce_challenge(raw_user_code string, org_id string, user_id string,
	email string) !PkceChallengeRecord {
	norm_code := raw_user_code.trim_space().to_upper()
	if norm_code.len < 4 {
		return error('user_code is required')
	}
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_enterprise_auth_flows_tables_unlocked()!
	rows := store.db.exec_param_many("SELECT id, code_challenge, user_code, status, expires_at, created_at FROM auth_pkce_challenges WHERE user_code = ? AND status = 'pending' AND expires_at > ? LIMIT 1",
		[norm_code, now_unix.str()])!
	if rows.len != 1 {
		return error('PKCE challenge not found or expired')
	}
	cid := rows[0].val(0)
	mut eff_org_id := org_id.trim_space()
	mut eff_user_id := user_id.trim_space()
	mut eff_role := 'member'
	if eff_org_id.len == 0 {
		eff_org_id = store.ensure_default_self_hosted_org_unlocked()!
		if eff_user_id.len == 0 || eff_user_id == 'local-owner' {
			eff_user_id = 'local-owner'
		}
		mem_rows := store.db.exec_param_many('SELECT role, status FROM org_members WHERE org_id = ? AND user_id = ? LIMIT 1',
			[eff_org_id, eff_user_id])!
		if mem_rows.len == 1 {
			if mem_rows[0].val(1) != 'active' {
				return error('organization member is disabled')
			}
			eff_role = mem_rows[0].val(0)
		} else {
			_ = store.db.exec_param_many("INSERT INTO org_members (org_id, user_id, email, display_name, role, status, token_hash, token_prefix) VALUES (?, ?, ?, ?, 'owner', 'active', '', '')",
				[eff_org_id, eff_user_id, email, eff_user_id])!
			eff_role = 'owner'
		}
	} else {
		mem_rows := store.db.exec_param_many('SELECT role, status FROM org_members WHERE org_id = ? AND user_id = ? LIMIT 1',
			[eff_org_id, eff_user_id])!
		if mem_rows.len != 1 || mem_rows[0].val(1) != 'active' {
			return error('active organization membership is required')
		}
		eff_role = mem_rows[0].val(0)
	}
	tok := store.issue_auth_cli_token_unlocked(eff_org_id, eff_user_id)!
	_ = store.db.exec_param_many("UPDATE auth_pkce_challenges SET status = 'approved', org_id = ?, user_id = ?, scoped_token = ? WHERE id = ? AND status = 'pending'",
		[eff_org_id, eff_user_id, tok, cid])!
	if store.db.get_affected_rows_count() != 1 {
		return error('PKCE challenge already approved or expired')
	}
	return PkceChallengeRecord{
		id:             cid
		code_challenge: rows[0].val(1)
		user_code:      rows[0].val(2)
		status:         'approved'
		org_id:         eff_org_id
		user_id:        eff_user_id
		org_role:       eff_role
		expires_at:     rows[0].val(4).i64()
		created_at:     rows[0].val(5).i64()
	}
}

pub fn (mut store Store) exchange_pkce_challenge(challenge_id string, code_verifier string) !(string, PkceChallengeRecord) {
	cid := challenge_id.trim_space()
	verifier := code_verifier.trim_space()
	if cid.len == 0 || !is_valid_pkce_verifier(verifier) {
		return error('invalid PKCE challenge_id or code_verifier')
	}
	expected_challenge := pkce_s256_challenge(verifier)
	now_unix := time.now().unix()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_enterprise_auth_flows_tables_unlocked()!
	rows := store.db.exec_param('SELECT id, code_challenge, user_code, status, org_id, user_id, scoped_token, expires_at, created_at FROM auth_pkce_challenges WHERE id = ? LIMIT 1',
		cid)!
	if rows.len != 1 {
		return error('PKCE challenge not found')
	}
	stored_challenge := rows[0].val(1)
	if stored_challenge.len != expected_challenge.len
		|| subtle.constant_time_compare(stored_challenge.bytes(), expected_challenge.bytes()) != 1 {
		return error('PKCE code_verifier mismatch')
	}
	expires_at := rows[0].val(7).i64()
	if expires_at <= now_unix {
		return error('PKCE challenge expired')
	}
	status := rows[0].val(3)
	if status == 'pending' {
		return 'pending', PkceChallengeRecord{
			id:         cid
			user_code:  rows[0].val(2)
			status:     'pending'
			expires_at: expires_at
			created_at: rows[0].val(8).i64()
		}
	}
	if status != 'approved' {
		return error('PKCE challenge already consumed')
	}
	org_id := rows[0].val(4)
	user_id := rows[0].val(5)
	scoped_token := rows[0].val(6)
	_ = store.db.exec_param("UPDATE auth_pkce_challenges SET status = 'consumed', scoped_token = '' WHERE id = ? AND status = 'approved'",
		cid)!
	if store.db.get_affected_rows_count() != 1 {
		return error('PKCE challenge already consumed')
	}
	mut org_role := 'member'
	mem_rows := store.db.exec_param_many('SELECT role FROM org_members WHERE org_id = ? AND user_id = ? LIMIT 1',
		[org_id, user_id])!
	if mem_rows.len == 1 {
		org_role = mem_rows[0].val(0)
	}
	return 'approved', PkceChallengeRecord{
		id:           cid
		user_code:    rows[0].val(2)
		status:       'approved'
		org_id:       org_id
		user_id:      user_id
		org_role:     org_role
		scoped_token: scoped_token
		expires_at:   expires_at
		created_at:   rows[0].val(8).i64()
	}
}
