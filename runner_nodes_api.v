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
