module main

import json2
import veb

fn (app &App) authorize_node_self_or_admin(ctx &Context, node RunnerNode) (bool, string) {
	if ctx.auth_kind == 'runner_node' {
		if ctx.node_id != node.id || ctx.node_org_id != node.org_id {
			return false, 'runner node token is bound strictly to its own node id and organization'
		}
		return true, ''
	}
	ok, role := app.resolve_org_access(ctx, node.org_id)
	if !ok || role !in ['owner', 'admin'] {
		return false, 'owner or admin role required for runner node control'
	}
	return true, ''
}

@['/v1/nodes'; get]
pub fn (app &App) list_nodes_route(mut ctx Context) veb.Result {
	if ctx.auth_kind == 'runner_node' {
		return json_forbidden(mut ctx, 'runner node tokens cannot list organization nodes')
	}
	if ctx.org_role == 'guest' {
		return json_forbidden(mut ctx, 'guest accounts cannot view runner nodes')
	}
	org_id := app.resolve_target_org_id(ctx, ctx.query['org_id'] or { '' })
	if !ctx.is_instance_admin {
		ok, _ := app.resolve_org_access(ctx, org_id)
		if !ok {
			return json_forbidden(mut ctx, 'not authorized to list runner nodes for this organization')
		}
	}
	mut store := app.store
	nodes := store.list_runner_nodes(org_id) or {
		return json_server_error(mut ctx, err.msg())
	}
	include_leases := (ctx.query['include_leases'] or { '' }) in ['1', 'true']
	if include_leases && org_id.len > 0 {
		leases := store.list_node_dispatch_leases(org_id) or { []NodeDispatchLease{} }
		return ctx.json({
			'ok':     json2.Any(true)
			'nodes':  json2.Any(nodes.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
			'leases': json2.Any(leases.map(json2.decode[json2.Any](json2.encode(it)) or {
				json2.null
			}))
		})
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'nodes': json2.Any(nodes.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/nodes/me'; get]
pub fn (app &App) get_self_node_route(mut ctx Context) veb.Result {
	if ctx.auth_kind != 'runner_node' || ctx.node_id.len == 0 {
		return json_forbidden(mut ctx, 'endpoint requires a runner node token')
	}
	mut store := app.store
	node := store.get_runner_node(ctx.node_id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	if node.org_id != ctx.node_org_id {
		return json_forbidden(mut ctx, 'runner node organization mismatch')
	}
	return ctx.json({
		'ok':   json2.Any(true)
		'node': json2.decode[json2.Any](json2.encode(node)) or { json2.null }
	})
}

@['/v1/nodes'; post]
pub fn (app &App) register_node_route(mut ctx Context) veb.Result {
	if ctx.auth_kind == 'runner_node' {
		return json_forbidden(mut ctx, 'runner node tokens cannot register new nodes')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected runner node registration JSON')
	}
	org_id := app.resolve_target_org_id(ctx, json_any_string(fields, 'org_id'))
	if org_id.len == 0 {
		return json_request_error(mut ctx, 'org_id is required')
	}
	mut store := app.store
	org := store.get_organization(org_id) or {
		return json_not_found(mut ctx, 'organization not found')
	}
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to register runner nodes')
	}
	labels := if l_any := fields['labels'] {
		json_any_string_list(l_any)
	} else {
		[]string{}
	}
	capabilities := if c_any := fields['capabilities'] {
		json_any_string_list(c_any)
	} else {
		[]string{}
	}
	providers := if p_any := fields['providers'] {
		json_any_string_list(p_any)
	} else {
		[]string{}
	}
	max_runs := int(json_number_i64(fields, 'max_concurrent_runs') or { 4 })
	node, tok := store.register_runner_node(org.id, json_any_string(fields, 'name'),
		json_any_string(fields, 'hostname'), json_any_string(fields, 'os'), json_any_string(fields,
			'arch'), labels, capabilities, providers, max_runs) or {
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'node.registered', 'node',
		node.id, {
			'name': json2.Any(node.name)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':    json2.Any(true)
		'node':  json2.decode[json2.Any](json2.encode(node)) or { json2.null }
		'token': json2.Any(tok)
	})
}

@['/v1/nodes/:id/drain'; post]
pub fn (app &App) drain_node_route(mut ctx Context, id string) veb.Result {
	if ctx.auth_kind == 'runner_node' {
		return json_forbidden(mut ctx, 'runner node tokens cannot drain nodes')
	}
	mut store := app.store
	existing := store.get_runner_node(id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	ok, role := app.resolve_org_access(ctx, existing.org_id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to drain runner nodes')
	}
	updated := store.drain_runner_node(existing.id) or {
		return json_server_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(existing.org_id, ctx.actor_id, role, 'node.drained',
		'node', existing.id, {}) or {}
	return ctx.json({
		'ok':   json2.Any(true)
		'node': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

@['/v1/nodes/:id'; delete]
pub fn (app &App) delete_node_route(mut ctx Context, id string) veb.Result {
	if ctx.auth_kind == 'runner_node' {
		return json_forbidden(mut ctx, 'runner node tokens cannot delete nodes')
	}
	mut store := app.store
	existing := store.get_runner_node(id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	ok, role := app.resolve_org_access(ctx, existing.org_id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to delete runner nodes')
	}
	deleted := store.delete_runner_node(existing.id) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !deleted {
		return json_not_found(mut ctx, 'runner node not found')
	}
	store.append_enterprise_audit(existing.org_id, ctx.actor_id, role, 'node.deleted',
		'node', existing.id, {}) or {}
	return ctx.json({
		'ok':      json2.Any(true)
		'deleted': json2.Any(existing.id)
	})
}

@['/v1/nodes/:id/heartbeat'; post]
pub fn (app &App) node_heartbeat_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	existing := store.get_runner_node(id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	allowed, deny_reason := app.authorize_node_self_or_admin(ctx, existing)
	if !allowed {
		return json_forbidden(mut ctx, deny_reason)
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or { map[string]json2.Any{} }
	status := json_any_string(fields, 'status').to_lower()
	active_runs := if 'active_runs' in fields {
		?int(int(json_number_i64(fields, 'active_runs') or { i64(existing.active_runs) }))
	} else {
		?int(none)
	}
	providers := if p_any := fields['providers'] {
		?[]string(json_any_string_list(p_any))
	} else {
		?[]string(none)
	}
	labels := if l_any := fields['labels'] {
		?[]string(json_any_string_list(l_any))
	} else {
		?[]string(none)
	}
	updated := store.heartbeat_runner_node(existing.id, status, active_runs, providers,
		labels) or { return json_server_error(mut ctx, err.msg()) }
	return ctx.json({
		'ok':   json2.Any(true)
		'node': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

@['/v1/nodes/:id/claim'; post]
pub fn (app &App) node_claim_lease_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	existing := store.get_runner_node(id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	allowed, deny_reason := app.authorize_node_self_or_admin(ctx, existing)
	if !allowed {
		return json_forbidden(mut ctx, deny_reason)
	}
	claimed, lease := store.claim_node_dispatch_lease(existing.id, existing.org_id) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !claimed {
		return ctx.json({
			'ok':      json2.Any(true)
			'claimed': json2.Any(false)
		})
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'claimed': json2.Any(true)
		'lease':   json2.decode[json2.Any](json2.encode(lease)) or { json2.null }
	})
}

@['/v1/nodes/:id/leases/:lease_id/progress'; post]
pub fn (app &App) node_lease_progress_route(mut ctx Context, id string, lease_id string) veb.Result {
	mut store := app.store
	existing := store.get_runner_node(id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	allowed, deny_reason := app.authorize_node_self_or_admin(ctx, existing)
	if !allowed {
		return json_forbidden(mut ctx, deny_reason)
	}
	lease := store.get_node_dispatch_lease(lease_id) or {
		return json_not_found(mut ctx, 'dispatch lease not found')
	}
	if lease.org_id != existing.org_id || lease.node_id != existing.id {
		return json_forbidden(mut ctx, 'dispatch lease does not belong to this node and organization')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or { map[string]json2.Any{} }
	status := json_any_string(fields, 'status').to_lower()
	result_json := if r_any := fields['result'] {
		json2.encode(r_any)
	} else {
		json_any_string(fields, 'result_json')
	}
	updated := store.progress_node_dispatch_lease(existing.id, existing.org_id, lease_id,
		status, result_json) or { return json_conflict_error(mut ctx, err.msg()) }
	return ctx.json({
		'ok':    json2.Any(true)
		'lease': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

@['/v1/nodes/:id/leases/:lease_id/complete'; post]
pub fn (app &App) node_lease_complete_route(mut ctx Context, id string, lease_id string) veb.Result {
	mut store := app.store
	existing := store.get_runner_node(id) or {
		return json_not_found(mut ctx, 'runner node not found')
	}
	allowed, deny_reason := app.authorize_node_self_or_admin(ctx, existing)
	if !allowed {
		return json_forbidden(mut ctx, deny_reason)
	}
	lease := store.get_node_dispatch_lease(lease_id) or {
		return json_not_found(mut ctx, 'dispatch lease not found')
	}
	if lease.org_id != existing.org_id || lease.node_id != existing.id {
		return json_forbidden(mut ctx, 'dispatch lease does not belong to this node and organization')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or { map[string]json2.Any{} }
	status := if json_any_string(fields, 'status').len > 0 {
		json_any_string(fields, 'status').to_lower()
	} else {
		'completed'
	}
	result_json := if r_any := fields['result'] {
		json2.encode(r_any)
	} else {
		json_any_string(fields, 'result_json')
	}
	err_msg := json_any_string(fields, 'error')
	updated := store.complete_node_dispatch_lease(existing.id, existing.org_id, lease_id,
		status, result_json, err_msg) or { return json_conflict_error(mut ctx, err.msg()) }
	store.append_enterprise_audit(existing.org_id, ctx.actor_id, 'node', 'lease.${updated.status}',
		'lease', lease_id, {
			'node_id': json2.Any(existing.id)
		}) or {}
	return ctx.json({
		'ok':    json2.Any(true)
		'lease': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

// Unified Runner Capabilities Summary (#1048).
// Normalizes OS, architecture, GPU support, labels, available CLIs, concurrency
// slots, and runtime capability flags so orchestrators can match runners
// declaratively without branching on runner target names.
pub struct RunnerCapabilitiesSummary {
pub:
	node_id            string @[json: 'node_id']
	os                 string
	arch               string
	has_gpu            bool     @[json: 'has_gpu']
	gpu_labels         []string @[json: 'gpu_labels']
	labels             []string
	available_clis     []string @[json: 'available_clis']
	max_concurrency    int      @[json: 'max_concurrency']
	active_runs        int      @[json: 'active_runs']
	available_slots    int      @[json: 'available_slots']
	steerable          bool
	polling            bool
	remote_branch_sync bool @[json: 'remote_branch_sync']
	heartbeat          bool
	os_sandbox         bool @[json: 'os_sandbox']
	cow_reflink        bool @[json: 'cow_reflink']
}

fn normalize_runner_os(raw string) string {
	return match raw.trim_space().to_lower() {
		'darwin', 'macos', 'osx' { 'darwin' }
		'linux' { 'linux' }
		'windows', 'win', 'win32' { 'windows' }
		'' { 'unknown' }
		else { raw.trim_space().to_lower() }
	}
}

fn normalize_runner_arch(raw string) string {
	return match raw.trim_space().to_lower() {
		'x86_64', 'x64', 'amd64' { 'amd64' }
		'aarch64', 'arm64' { 'arm64' }
		'x86', 'i386', '386' { '386' }
		'' { 'unknown' }
		else { raw.trim_space().to_lower() }
	}
}

fn normalize_unique_sorted_tokens(values []string) []string {
	mut seen := map[string]bool{}
	mut out := []string{cap: values.len}
	for v in values {
		norm := v.trim_space().to_lower()
		if norm.len == 0 || norm in seen {
			continue
		}
		seen[norm] = true
		out << norm
	}
	out.sort()
	return out
}

fn is_runner_gpu_token(token string) bool {
	if token in ['gpu', 'cuda', 'rocm', 'metal', 'mps', 'nvidia', 'amd-gpu'] {
		return true
	}
	return token.starts_with('gpu:') || token.starts_with('gpu-')
}

pub fn runner_capabilities_summary(node RunnerNode) RunnerCapabilitiesSummary {
	norm_os := normalize_runner_os(node.os)
	norm_arch := normalize_runner_arch(node.arch)
	norm_labels := normalize_unique_sorted_tokens(node.labels)
	norm_caps := normalize_unique_sorted_tokens(node.capabilities)

	mut cap_set := map[string]bool{}
	for c in norm_caps {
		cap_set[c] = true
	}

	mut gpu_tokens := []string{}
	for lbl in norm_labels {
		if is_runner_gpu_token(lbl) {
			gpu_tokens << lbl
		}
	}
	for c in norm_caps {
		if is_runner_gpu_token(c) {
			gpu_tokens << c
		}
	}
	gpu_labels := normalize_unique_sorted_tokens(gpu_tokens)

	mut cli_tokens := node.providers.clone()
	for c in norm_caps {
		if c.starts_with('cli:') && c.len > 4 {
			cli_tokens << c[4..]
		}
	}
	available_clis := normalize_unique_sorted_tokens(cli_tokens)

	max_conc := if node.max_concurrent_runs > 0 { node.max_concurrent_runs } else { 0 }
	active := if node.active_runs > 0 { node.active_runs } else { 0 }
	avail := if max_conc > active { max_conc - active } else { 0 }

	return RunnerCapabilitiesSummary{
		node_id:            node.id
		os:                 norm_os
		arch:               norm_arch
		has_gpu:            gpu_labels.len > 0
		gpu_labels:         gpu_labels
		labels:             norm_labels
		available_clis:     available_clis
		max_concurrency:    max_conc
		active_runs:        active
		available_slots:    avail
		steerable:          cap_set['steerable'] || cap_set['mid_run_steer']
		polling:            !cap_set['no_polling']
		remote_branch_sync: cap_set['remote_branch_sync'] || cap_set['remote_sync']
			|| cap_set['git']
		heartbeat:          node.last_heartbeat_at > 0 || cap_set['heartbeat']
		os_sandbox:         cap_set['os_sandbox'] || cap_set['sandbox'] || cap_set['bubblewrap']
			|| cap_set['seatbelt']
		cow_reflink:        cap_set['cow_reflink'] || cap_set['reflink']
	}
}
