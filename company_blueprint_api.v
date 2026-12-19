module main

import json2
import veb

pub struct CompanyBlueprintTemplatesResponse {
pub:
	ok        bool
	templates []CompanyBlueprint
	total     int
}

pub struct CompanyBlueprintTemplateResponse {
pub:
	ok       bool
	template CompanyBlueprint
}

fn check_blueprint_raw_json_for_secrets_and_paths(raw json2.Any, path string) ! {
	match raw {
		string {
			check_blueprint_safe_text(path, raw)!
		}
		[]json2.Any {
			for i, item in raw {
				check_blueprint_raw_json_for_secrets_and_paths(item, '${path}[${i}]')!
			}
		}
		map[string]json2.Any {
			for k, v in raw {
				low_k := k.trim_space().to_lower()
				if low_k in ['api_key', 'apikey', 'api-key', 'access_token', 'auth_token',
					'client_secret', 'webhook_secret', 'webhook_signing_key', 'password', 'passwd',
					'private_key', 'token_hash', 'custom_command'] {
					if v is string && v.trim_space().len > 0 && !is_blueprint_placeholder_value(v) {
						return error('blueprint rejected (fail-closed): forbidden field "${k}" at ${path}')
					}
				}
				check_blueprint_raw_json_for_secrets_and_paths(v, '${path}.${k}')!
			}
		}
		else {}
	}
}

fn company_blueprint_query_bool(ctx &Context, key string) bool {
	val := (ctx.query[key] or { '' }).trim_space().to_lower()
	return val in ['1', 'true', 'yes']
}

@['/v1/company/blueprint/templates'; get]
pub fn (app &App) list_company_blueprint_templates_route(mut ctx Context) veb.Result {
	if ctx.org_role == 'guest' {
		return json_forbidden(mut ctx, 'guest accounts cannot access company blueprint templates')
	}
	template_id := (ctx.query['id'] or { ctx.query['template_id'] or { '' } }).trim_space()
	if template_id.len > 0 {
		tpl := get_starter_company_blueprint(template_id) or {
			return json_not_found(mut ctx, err.msg())
		}
		return ctx.json(CompanyBlueprintTemplateResponse{
			ok:       true
			template: tpl
		})
	}
	templates := starter_company_blueprints()
	return ctx.json(CompanyBlueprintTemplatesResponse{
		ok:        true
		templates: templates
		total:     templates.len
	})
}

@['/api/v1/company/blueprint/templates'; get]
pub fn (app &App) list_company_blueprint_templates_api_route(mut ctx Context) veb.Result {
	return app.list_company_blueprint_templates_route(mut ctx)
}

@['/v1/company/blueprint/export'; get]
pub fn (app &App) export_company_blueprint_route(mut ctx Context) veb.Result {
	if ctx.org_role == 'guest' {
		return json_forbidden(mut ctx, 'guest accounts cannot export company blueprints')
	}
	req_org := (ctx.query['org_id'] or { '' }).trim_space()
	mut resolved_org := req_org
	if !(ctx.is_instance_admin && ctx.org_id == '') {
		resolved_org = app.resolve_target_org_id(ctx, req_org)
		ok, role := app.resolve_org_access(ctx, resolved_org)
		if !ok || role == 'guest' {
			return json_forbidden(mut ctx, 'not authorized to export blueprint for this organization')
		}
	}
	ws := (ctx.query['workspace'] or { ctx.query['directory'] or { '' } }).trim_space()
	mut store := app.store
	bp := export_company_blueprint(mut store, CompanyBlueprintExportOptions{
		workspace:   ws
		org_id:      resolved_org
		name:        (ctx.query['name'] or { '' }).trim_space()
		slug:        (ctx.query['slug'] or { '' }).trim_space()
		description: (ctx.query['description'] or { '' }).trim_space()
		mission:     (ctx.query['mission'] or { '' }).trim_space()
	}) or {
		msg := err.msg()
		if msg.contains('not found') || msg.contains('does not exist') {
			return json_not_found(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	return ctx.json(bp)
}

@['/api/v1/company/blueprint/export'; get]
pub fn (app &App) export_company_blueprint_api_route(mut ctx Context) veb.Result {
	return app.export_company_blueprint_route(mut ctx)
}

@['/v1/company/blueprint/import'; post]
pub fn (app &App) import_company_blueprint_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_company_blueprint_bytes {
		return json_request_error(mut ctx, 'Company blueprint payload exceeds 512 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected veasel.company.json payload')
	}
	req_org := if json_any_string(fields, 'org_id').len > 0 {
		json_any_string(fields, 'org_id')
	} else {
		(ctx.query['org_id'] or { '' }).trim_space()
	}
	mut actor_role := if ctx.org_role.len > 0 { ctx.org_role } else { 'owner' }
	mut resolved_org := req_org
	if !(ctx.is_instance_admin && ctx.org_id == '') {
		resolved_org = app.resolve_target_org_id(ctx, req_org)
		ok, role := app.resolve_org_access(ctx, resolved_org)
		if !ok || role !in ['owner', 'admin'] {
			return json_forbidden(mut ctx, 'owner or admin role required to import company blueprints')
		}
		actor_role = role
	}

	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	dry_run := if 'dry_run' in fields {
		json_any_bool(fields, 'dry_run', false)
	} else {
		company_blueprint_query_bool(ctx, 'dry_run')
	}
	allow_pm := if 'allow_permission_modes' in fields {
		json_any_bool(fields, 'allow_permission_modes', false)
	} else {
		company_blueprint_query_bool(ctx, 'allow_permission_modes')
	}
	override_pm := if json_any_string(fields, 'override_permission_mode').len > 0 {
		json_any_string(fields, 'override_permission_mode')
	} else {
		(ctx.query['override_permission_mode'] or { '' }).trim_space()
	}

	template_id := json_any_string(fields, 'template_id')
	mut bp := CompanyBlueprint{}
	if template_id.len > 0 && 'blueprint' !in fields && 'bundle' !in fields
		&& 'schema_version' !in fields {
		bp = get_starter_company_blueprint(template_id) or {
			return json_not_found(mut ctx, err.msg())
		}
	} else {
		bp_any := fields['blueprint'] or {
			fields['bundle'] or {
				mut raw_bp := fields.clone()
				raw_bp.delete('workspace')
				raw_bp.delete('directory')
				raw_bp.delete('org_id')
				raw_bp.delete('dry_run')
				raw_bp.delete('allow_permission_modes')
				raw_bp.delete('override_permission_mode')
				raw_bp.delete('template_id')
				json2.Any(raw_bp)
			}
		}
		check_blueprint_raw_json_for_secrets_and_paths(bp_any, 'blueprint') or {
			return json_request_error(mut ctx, err.msg())
		}
		bp = json2.decode[CompanyBlueprint](json2.encode(bp_any)) or {
			return json_request_error(mut ctx, 'invalid veasel.company.json blueprint')
		}
	}

	creator := if ctx.user_id.len > 0 { ctx.user_id } else { ctx.actor_id }
	mut store := app.store
	result := import_company_blueprint(mut store, bp, CompanyBlueprintImportOptions{
		workspace:                ws
		org_id:                   resolved_org
		dry_run:                  dry_run
		allow_permission_modes:   allow_pm
		override_permission_mode: override_pm
		created_by:               creator
	}) or {
		msg := err.msg()
		if msg.contains('organization not found') || msg.contains('does not exist') {
			return json_not_found(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	if !result.dry_run && result.org_id.len > 0 {
		store.append_enterprise_audit(result.org_id, ctx.actor_id, actor_role, 'company.blueprint_imported',
			'organization', result.org_id, {
				'org_slug':      json2.Any(result.org_slug)
				'created_count': json2.Any(result.created_count)
				'updated_count': json2.Any(result.updated_count)
			}) or {}
	}
	return ctx.json(result)
}

@['/api/v1/company/blueprint/import'; post]
pub fn (app &App) import_company_blueprint_api_route(mut ctx Context) veb.Result {
	return app.import_company_blueprint_route(mut ctx)
}
