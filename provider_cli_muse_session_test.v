module main

import os

// E2E against Veasel's authored fake Muse ACP host
// (testing/fake-muse-acp.mjs), which mirrors the live-verified wire
// behavior of Muse Code 1.4.20: session/new defaults mode to
// allowAll and the fixture refuses any prompt until the runner forces
// mode=onRequest. Skips only when node is unavailable.

fn muse_node_available() bool {
	result := os.execute('node --version')
	return result.exit_code == 0
}

fn muse_fixture_shim() (string, bool) {
	if !muse_node_available() {
		eprintln('skip: node unavailable for fake-muse fixture')
		return '', false
	}
	fixture := os.join_path('testing', 'fake-muse-acp.mjs')
	if !os.exists(fixture) {
		eprintln('skip: fake-muse fixture not present')
		return '', false
	}
	shim := os.join_path(os.temp_dir(), 'veasel-fake-muse-test.sh')
	os.write_file(shim, '#!/bin/sh\nexec node "${os.abs_path(fixture)}" "$@"\n') or {
		panic(err)
	}
	os.chmod(shim, 0o755) or { panic(err) }
	return shim, true
}

fn test_run_muse_cli_turn_forces_ask_mode() {
	shim, ok := muse_fixture_shim()
	if !ok {
		return
	}
	defer { os.rm(shim) or {} }
	// The fixture errors any prompt not preceded by mode=onRequest, so a
	// completed turn proves the runner never ran under allowAll.
	turn := run_muse_cli_turn(shim, os.getwd(), '', 'hello', 30_000,
		ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert turn.outcome == 'completed'
	assert turn.session_id == 'muse-fake-session-1'
	assert turn.model == 'muse-wonder-1.0'
	assert turn.text == 'MUSE_OK:onRequest:muse-wonder-1.0'
	assert !turn.usage_reported
}

fn test_run_muse_cli_turn_forwards_model_and_ignores_replayed_load_history() {
	shim, ok := muse_fixture_shim()
	if !ok {
		return
	}
	defer { os.rm(shim) or {} }
	turn := run_acp_cli_turn(shim, ['acp'], os.getwd(),
		acp_session_configs_for_mode('muse', 'muse-spark-1.3', 'plan'),
		'muse-fake-session-1', 'hello', 30_000, ignore_provider_text_delta,
		deny_all_cli_approvals) or { panic(err) }
	assert turn.outcome == 'completed'
	assert turn.session_id == 'muse-fake-session-1'
	assert turn.model == 'muse-spark-1.3'
	assert !turn.text.contains('REPLAYED_HISTORY')
	assert turn.text == 'MUSE_OK:denyUnmatched:muse-spark-1.3'
}

fn test_run_muse_cli_turn_denies_permission_fail_closed() {
	shim, ok := muse_fixture_shim()
	if !ok {
		return
	}
	defer { os.rm(shim) or {} }
	turn := run_muse_cli_turn(shim, os.getwd(), '', 'approval', 30_000,
		ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert turn.outcome == 'completed'
	assert turn.approvals_denied == 1
	assert turn.approvals_approved == 0
	assert turn.text.contains('Not allowed.')
}

fn test_muse_registry_and_config_options_support_parity_modes() {
	spec := validate_provider_cli_launch('muse', 'ask') or { panic(err) }
	assert spec.protocol == 'acp'
	_ := validate_provider_cli_launch('muse', 'accept-edits') or { panic(err) }
	_ := validate_provider_cli_launch('muse', 'plan') or { panic(err) }
	_ := validate_provider_cli_launch('muse', 'bypass') or { panic(err) }
	ask_cfgs := acp_session_configs_for_mode('muse', 'muse-wonder-full-1.0', 'ask')
	assert ask_cfgs == [
		AcpSessionConfig{ config_id: 'mode', value: 'onRequest' },
		AcpSessionConfig{ config_id: 'model', value: 'muse-wonder-full-1.0' },
	]
	accept_edits_cfgs := acp_session_configs_for_mode('muse', 'muse-wonder-full-1.0',
		'accept-edits')
	assert accept_edits_cfgs == [
		AcpSessionConfig{ config_id: 'mode', value: 'onRequest' },
		AcpSessionConfig{ config_id: 'model', value: 'muse-wonder-full-1.0' },
	]
	plan_cfgs := acp_session_configs_for_mode('muse', '', 'plan')
	assert plan_cfgs == [AcpSessionConfig{ config_id: 'mode', value: 'denyUnmatched' }]
	bypass_cfgs := acp_session_configs_for_mode('muse', '', 'bypass')
	assert bypass_cfgs == [AcpSessionConfig{ config_id: 'mode', value: 'allowAll' }]
}

struct MusePermissionCapture {
mut:
	tool_name  string
	input_json string
}

fn test_run_muse_cli_turn_accept_edits_hydrates_cached_tool_call_on_permission() {
	shim, ok := muse_fixture_shim()
	if !ok {
		return
	}
	defer { os.rm(shim) or {} }
	mut captured := &MusePermissionCapture{}
	decide := fn [mut captured] (_ string, tool_name string, input_json string) bool {
		captured.tool_name = tool_name
		captured.input_json = input_json
		return true
	}
	turn := run_acp_cli_turn(shim, ['acp'], os.getwd(),
		acp_session_configs_for_mode('muse', 'muse-wonder-1.0', 'accept-edits'), '',
		'approval-id-only', 30_000, ignore_provider_text_delta, decide) or { panic(err) }
	assert turn.outcome == 'completed'
	assert turn.approvals_approved == 1
	assert turn.approvals_denied == 0
	assert captured.tool_name == 'command_execution'
	assert captured.input_json.contains('gh issue list')
	assert turn.text.contains('Allowed once.')
}
