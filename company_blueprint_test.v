module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct BlueprintTestServerSlot {
	ready chan &veb.Server
}

const bp_test_slot = &BlueprintTestServerSlot{
	ready: chan &veb.Server{cap: 1}
}

pub fn (mut app App) init_server(server &veb.Server) {
	bp_test_slot.ready <- server
}

fn bp_test_run_app(mut app App, port int) {
	veb.run_at[App, Context](mut app, host: '127.0.0.1', family: .ip, port: port) or { panic(err) }
}

fn bp_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	return port
}

fn bp_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or { panic(err) }
	return dir
}

fn bp_test_http(port int, method http.Method, path string, token string, body string) http.Response {
	mut h := http.new_header()
	h.set(.content_type, 'application/json')
	if token.len > 0 {
		h.set(.authorization, 'Bearer ${token}')
	}
	return http.fetch(
		url:           'http://127.0.0.1:${port}${path}'
		method:        method
		header:        h
		data:          body
		read_timeout:  15 * time.second
		write_timeout: 15 * time.second
	) or { panic(err) }
}

fn test_company_blueprint_starter_templates_validate_and_have_valid_org_charts() {
	templates := starter_company_blueprints()
	assert templates.len == 4
	mut ids := []string{}
	for tpl in templates {
		ids << tpl.template_id
		assert tpl.schema_version == company_blueprint_schema_version
		assert tpl.kind == company_blueprint_kind
		val := validate_company_blueprint(tpl) or {
			assert false, 'template ${tpl.template_id} failed validation: ${err.msg()}'
			panic(err)
		}
		assert val.valid
		assert val.summary.people_count >= 3
		mut as_people := []Person{}
		for p in tpl.people {
			as_people << Person{
				spec:       person_spec_id
				id:         p.id
				name:       p.name
				role:       p.role
				goal:       p.goal
				reports_to: p.reports_to
				department: p.department
				title:      p.title
			}
		}
		nodes := org_chart_nodes(as_people)
		assert nodes.len == tpl.people.len
	}
	for expected in ['engineering-org', 'qa-verification-guild', 'creative-studio-house',
		'social-ops-desk'] {
		assert expected in ids, 'missing starter template ${expected}'
	}
}

fn test_company_blueprint_validation_fail_closed_security_and_cycles() {
	base := get_starter_company_blueprint('engineering-org') or { panic(err) }

	// 1. Bad schema version.
	mut bad_schema := CompanyBlueprint{
		...base
		schema_version: 'agentcompanies/v1'
	}
	if _ := validate_company_blueprint(bad_schema) {
		assert false, 'unsupported schema_version must fail'
	}

	// 2. Reporting cycle in people.
	mut cyclic_people := base.people.clone()
	cyclic_people[0] = CompanyPersonBlueprint{
		...cyclic_people[0]
		reports_to: 'backend-lead'
	}
	if _ := validate_company_blueprint(CompanyBlueprint{
		...base
		people: cyclic_people
	}) {
		assert false, 'reporting cycle must fail validation'
	}

	// 3. Raw secret patterns (sk-, ghp_, LLM_, raw webhook secret).
	for secret_val in ['use sk-ant-api03-1234567890abcdef1234567890',
		'token ghp_abcdefghijklmnopqrstuvwxyz123456', 'LLM_1234567890_secret_token_value'] {
		mut sec_people := base.people.clone()
		sec_people[0] = CompanyPersonBlueprint{
			...sec_people[0]
			notes: secret_val
		}
		if _ := validate_company_blueprint(CompanyBlueprint{
			...base
			people: sec_people
		}) {
			assert false, 'secret pattern "${secret_val}" must be rejected'
		}
	}

	mut raw_wh := base.autopilots.clone()
	raw_wh[0] = CompanyAutopilotBlueprint{
		...raw_wh[0]
		webhook_secret_placeholder: 'raw-untemplated-signing-secret'
	}
	if _ := validate_company_blueprint(CompanyBlueprint{
		...base
		autopilots: raw_wh
	}) {
		assert false, 'raw webhook secret must be rejected'
	}

	// 4. Local absolute path leakage.
	mut path_people := base.people.clone()
	path_people[0] = CompanyPersonBlueprint{
		...path_people[0]
		notes: 'Runs from /Users/alice/private-repo'
	}
	if _ := validate_company_blueprint(CompanyBlueprint{
		...base
		people: path_people
	}) {
		assert false, 'local absolute path must be rejected'
	}

	// 5. Unsafe bypass permission mode or custom harness.
	mut bypass_people := base.people.clone()
	bypass_people[0] = CompanyPersonBlueprint{
		...bypass_people[0]
		permission_mode: 'bypass'
	}
	if _ := validate_company_blueprint(CompanyBlueprint{
		...base
		people: bypass_people
	}) {
		assert false, 'permission_mode bypass must be rejected'
	}

	mut custom_people := base.people.clone()
	custom_people[0] = CompanyPersonBlueprint{
		...custom_people[0]
		harness: 'custom'
	}
	if _ := validate_company_blueprint(CompanyBlueprint{
		...base
		people: custom_people
	}) {
		assert false, 'custom harness must be rejected'
	}
}

fn test_company_blueprint_dry_run_idempotent_import_and_scrubbed_export() {
	root := bp_test_temp_dir('veasel-bp-core')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	mut bp := get_starter_company_blueprint('qa-verification-guild') or { panic(err) }
	// Request 'plan' on a person; default import must still force 'ask' unless explicitly allowed.
	mut mod_people := bp.people.clone()
	mod_people[1] = CompanyPersonBlueprint{
		...mod_people[1]
		permission_mode: 'plan'
	}
	bp = CompanyBlueprint{
		...bp
		people: mod_people
	}

	// 1. Dry-run preview must not persist anything.
	preview := import_company_blueprint(mut store, bp, CompanyBlueprintImportOptions{
		workspace: ws
		dry_run:   true
	}) or { panic(err) }
	assert preview.ok
	assert preview.dry_run
	assert !preview.applied
	assert preview.effective_permission_mode == 'ask'
	assert preview.created_count > 0
	assert (list_workspace_people_with_store(mut store, ws) or { panic(err) }).len == 0
	assert (store.list_organizations() or { panic(err) }).len == 0

	// 2. Real import forces 'ask' on people/fleets/autopilots.
	applied := import_company_blueprint(mut store, bp, CompanyBlueprintImportOptions{
		workspace: ws
		dry_run:   false
	}) or { panic(err) }
	assert applied.ok
	assert !applied.dry_run
	assert applied.applied
	assert applied.org_id.len > 0

	imported_people := list_workspace_people_with_store(mut store, ws) or { panic(err) }
	assert imported_people.len == bp.people.len
	for p in imported_people {
		assert p.permission_mode == 'ask', 'expected ask permission_mode on ${p.id}, got ${p.permission_mode}'
	}
	chain := escalation_chain(imported_people, 'e2e-challenger')
	assert chain.len == 1
	assert chain[0].id == 'qa-director'

	// 3. Re-importing the exact same blueprint is idempotent (0 errors, updates cleanly).
	reimport := import_company_blueprint(mut store, bp, CompanyBlueprintImportOptions{
		workspace: ws
		dry_run:   false
	}) or { panic(err) }
	assert reimport.ok
	assert reimport.applied
	assert reimport.created_count == 0
	assert reimport.updated_count + reimport.unchanged_count == preview.created_count

	// 4. Add a person with a custom local command, env-backed secret, token marker, and local path, plus a webhook autopilot.
	os.setenv('VEASEL_TEST_BP_API_KEY', 'test-bp-secret-val-999', true)
	defer { os.unsetenv('VEASEL_TEST_BP_API_KEY') }
	_ = save_workspace_person_with_store(mut store, ws, Person{
		spec:               person_spec_id
		id:                 'ops-helper'
		name:               'Ops Helper'
		role:               'implementer'
		goal:               'Run diagnostics from /Users/dev/local-tools safely.'
		notes:              'Do not leak test-bp-secret-val-999 or vs_org_abcdef1234567890 or LLM_1234567890_secretkey'
		reports_to:         'qa-director'
		department:         'ops'
		title:              'Ops Specialist'
		org_id:             applied.org_id
		harness:            'custom'
		custom_command:     '/usr/local/bin/secret-tool'
		permission_mode:    'bypass'
		preferred_provider: 'anthropic'
	}, true, true) or { panic(err) }

	_, _ = store.create_autopilot(AutopilotCreateInput{
		name:           'Secret Webhook Trigger'
		trigger_kind:   'webhook'
		webhook_secret: 'super-secret-signing-token-12345'
		mode:           'run_only'
		prompt:         'Inspect event from /home/runner/workspace and check LLM_9876543210_secretkey'
	}) or { panic(err) }

	exported := export_company_blueprint(mut store, CompanyBlueprintExportOptions{
		workspace:   ws
		org_id:      applied.org_id
		description: 'Exported from /tmp/export-dir'
	}) or { panic(err) }
	encoded := json2.encode(exported)
	assert !encoded.contains('test-bp-secret-val-999'), encoded
	assert !encoded.contains('vs_org_abcdef'), encoded
	assert !encoded.contains('LLM_1234567890'), encoded
	assert !encoded.contains('LLM_9876543210'), encoded
	assert !encoded.contains('/Users/dev'), encoded
	assert !encoded.contains('/home/runner'), encoded
	assert !encoded.contains('/tmp/export-dir'), encoded
	assert !encoded.contains('super-secret-signing-token'), encoded
	assert !encoded.contains('/usr/local/bin/secret-tool'), encoded
	assert encoded.contains('VEASEL_AUTOPILOT_WEBHOOK_SECRET_'), encoded

	exp_val := validate_company_blueprint(exported) or {
		assert false, 'exported blueprint failed validation: ${err.msg()}'
		panic(err)
	}
	assert exp_val.valid
}

fn test_company_blueprint_http_endpoints_and_rbac() {
	root := bp_test_temp_dir('veasel-bp-http')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	master_token := 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
	mut auth := api_auth_state()
	auth.configure(master_token, '', true)
	defer { auth.reset() }
	mut ent := enterprise_auth_state()
	ent.reset()
	ent.configure(EnterpriseAuthConfig{
		self_hosted:   true
		scheme:        'http'
		allowed_hosts: ['127.0.0.1']
		data_dir:      root
		store:         store
	})
	defer { ent.reset() }

	mut app := new_app(store, plugin_dir)
	port := bp_test_free_port()
	server_thread := spawn bp_test_run_app(mut app, port)
	server := <-bp_test_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}

	// 1. GET /api/v1/company/blueprint/templates returns 4 starter templates.
	tpl_resp := bp_test_http(port, .get, '/api/v1/company/blueprint/templates', master_token, '')
	assert tpl_resp.status_code == 200, tpl_resp.body
	tpl_dec := json2.decode[CompanyBlueprintTemplatesResponse](tpl_resp.body) or { panic(err) }
	assert tpl_dec.ok
	assert tpl_dec.total == 4

	// 2. Reject raw secret in POST /api/v1/company/blueprint/import.
	bad_import := bp_test_http(port, .post, '/api/v1/company/blueprint/import', master_token,
		json2.encode({
			'workspace': json2.Any(ws)
			'blueprint': json2.Any({
				'schema_version': json2.Any(company_blueprint_schema_version)
				'kind':           json2.Any(company_blueprint_kind)
				'org':            json2.Any({
					'name': json2.Any('Bad Org')
					'slug': json2.Any('bad-org')
				})
				'api_key':        json2.Any('sk-ant-api03-1234567890abcdef1234567890')
			})
		}))
	assert bad_import.status_code == 400, bad_import.body

	// 3. Dry-run and apply template via POST /api/v1/company/blueprint/import.
	dry_resp := bp_test_http(port, .post, '/api/v1/company/blueprint/import', master_token,
		json2.encode({
			'workspace':   json2.Any(ws)
			'template_id': json2.Any('engineering-org')
			'dry_run':     json2.Any(true)
		}))
	assert dry_resp.status_code == 200, dry_resp.body
	dry_dec := json2.decode[CompanyBlueprintImportResult](dry_resp.body) or { panic(err) }
	assert dry_dec.dry_run
	assert !dry_dec.applied
	assert dry_dec.effective_permission_mode == 'ask'

	apply_resp := bp_test_http(port, .post, '/api/v1/company/blueprint/import', master_token,
		json2.encode({
			'workspace':   json2.Any(ws)
			'template_id': json2.Any('engineering-org')
			'dry_run':     json2.Any(false)
		}))
	assert apply_resp.status_code == 200, apply_resp.body
	apply_dec := json2.decode[CompanyBlueprintImportResult](apply_resp.body) or { panic(err) }
	assert apply_dec.ok
	assert apply_dec.applied
	assert apply_dec.org_slug == 'engineering-org'

	// 4. Verify org chart endpoint reflects imported hierarchy.
	chart_resp := bp_test_http(port, .get, '/api/v1/people/org-chart?workspace=${ws}&person_id=backend-lead',
		master_token, '')
	assert chart_resp.status_code == 200, chart_resp.body
	chart := json2.decode[PeopleOrgChartResponse](chart_resp.body) or { panic(err) }
	assert chart.total == 4
	assert chart.escalation_chain.len == 2
	assert chart.escalation_chain[0].id == 'staff-architect'
	assert chart.escalation_chain[1].id == 'vp-engineering'

	// 5. Verify GET /api/v1/company/blueprint/export returns valid veasel.company/v1 blueprint.
	exp_resp := bp_test_http(port, .get, '/api/v1/company/blueprint/export?workspace=${ws}&org_id=${apply_dec.org_id}',
		master_token, '')
	assert exp_resp.status_code == 200, exp_resp.body
	exp_bp := json2.decode[CompanyBlueprint](exp_resp.body) or { panic(err) }
	assert exp_bp.schema_version == company_blueprint_schema_version
	assert exp_bp.people.len == 4
	assert exp_bp.teams.len == 2
	assert exp_bp.fleets.len == 1
	assert exp_bp.budget_policies.len == 1
	assert exp_bp.autopilots.len == 2
	assert exp_bp.starter_intents.len == 1
	assert exp_bp.starter_goals.len == 1

	// 6. RBAC checks: viewer cannot import (403); guest cannot export or view templates (403).
	_, viewer_tok := store.create_org_member(apply_dec.org_id, 'viewer-1', 'viewer@eng.test',
		'Viewer', 'viewer', true) or { panic(err) }
	_, guest_tok := store.create_org_member(apply_dec.org_id, 'guest-1', 'guest@eng.test',
		'Guest', 'guest', true) or { panic(err) }

	viewer_imp := bp_test_http(port, .post, '/api/v1/company/blueprint/import', viewer_tok,
		json2.encode({
			'workspace':   json2.Any(ws)
			'template_id': json2.Any('engineering-org')
			'dry_run':     json2.Any(true)
		}))
	assert viewer_imp.status_code == 403, viewer_imp.body

	guest_exp := bp_test_http(port, .get, '/api/v1/company/blueprint/export?workspace=${ws}',
		guest_tok, '')
	assert guest_exp.status_code == 403, guest_exp.body

	guest_tpl := bp_test_http(port, .get, '/api/v1/company/blueprint/templates', guest_tok, '')
	assert guest_tpl.status_code == 403, guest_tpl.body
}
