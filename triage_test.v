module main

import json2
import os
import uuid

fn test_parse_triage_cli_args_options_and_validation() {
	def := parse_triage_cli_args([], '/tmp/veasel-data') or { panic(err) }
	assert def.data_dir == '/tmp/veasel-data'
	assert def.db_path == '/tmp/veasel-data/veasel.sqlite3'
	assert def.audience == 'all'
	assert !def.json
	assert !def.skip_cli_probes

	custom := parse_triage_cli_args([
		'--data-dir',
		'/var/lib/veasel',
		'--audience',
		'homelab',
		'--skip-cli-probes',
		'--json',
	], '/tmp/veasel-data') or { panic(err) }
	assert custom.data_dir == '/var/lib/veasel'
	assert custom.db_path == '/var/lib/veasel/veasel.sqlite3'
	assert custom.audience == 'homelab'
	assert custom.skip_cli_probes
	assert custom.json

	if _ := parse_triage_cli_args(['--audience', 'invalid'], '/tmp/veasel-data') {
		assert false, 'expected invalid --audience to fail'
	}
	if _ := parse_triage_cli_args(['--unknown-flag'], '/tmp/veasel-data') {
		assert false, 'expected unknown flag to fail'
	}
}

fn test_triage_read_only_missing_db_and_healthy_wal_store() {
	root := os.join_path(os.temp_dir(), 'veasel-triage-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	missing_db := os.join_path(root, 'missing.sqlite3')
	opts_missing := TriageCliOptions{
		data_dir:        root
		db_path:         missing_db
		audience:        'all'
		skip_cli_probes: true
	}
	report_missing := collect_triage_report(opts_missing, TriageEnvInput{
		use_os_env:  false
		sandbox_env: SandboxProbeEnv{
			os_name:     'linux'
			mocked:      true
			executables: {
				'bwrap': '/usr/bin/bwrap'
			}
		}
	})
	assert !os.exists(missing_db), 'triage must not create sqlite file when missing'
	assert report_missing.sqlite.status == 'not_initialized'
	assert report_missing.harnesses.probes_skipped
	assert report_missing.sandbox.os_native_available
	assert report_missing.sandbox.fail_closed
	assert report_missing.audiences.len == 3

	// Create a real WAL store and inspect it.
	real_db := os.join_path(root, 'veasel.sqlite3')
	mut store := open_store(real_db) or { panic(err) }
	_ = store.create_session(SessionInput{
		title:     'Triage Smoke'
		directory: root
	}) or { panic(err) }
	store.close() or {}

	report_wal := collect_triage_report(TriageCliOptions{
		data_dir:        root
		db_path:         real_db
		audience:        'individual'
		skip_cli_probes: true
	}, TriageEnvInput{
		use_os_env:   false
		sandbox_env:  SandboxProbeEnv{
			os_name:     'linux'
			mocked:      true
			executables: {
				'bwrap': '/usr/bin/bwrap'
			}
		}
		env:          {
			'OPENAI_API_KEY': 'sk-test-1234567890abcdef'
		}
		cli_statuses: [
			ProviderCliStatus{
				id:         'codex'
				name:       'OpenAI Codex'
				exec:       'codex'
				protocol:   'app-server'
				status:     'verified'
				installed:  true
				version:    'codex-cli 0.179.0'
				auth_state: 'verified'
				launchable: true
			},
		]
	})
	assert report_wal.ok
	assert report_wal.sqlite.exists
	assert report_wal.sqlite.journal_mode == 'wal'
	assert report_wal.sqlite.integrity_ok
	assert report_wal.sqlite.schema_version == latest_schema_version
	assert report_wal.sqlite.sessions_count == 1
	assert report_wal.sqlite.status == 'healthy'
	assert report_wal.audiences.len == 1
	assert report_wal.audiences[0].id == 'individual'
	assert report_wal.audiences[0].ready
	assert report_wal.harnesses.ready_count == 1
}

fn test_triage_redacts_secrets_and_evaluates_self_hosted_teams() {
	root := os.join_path(os.temp_dir(), 'veasel-triage-sh-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	secret_token := 'tok_super_secret_token_value_123456'
	secret_master := '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
	secret_url := 'https://veasel.internal/?token=${secret_token}'

	report := collect_triage_report(TriageCliOptions{
		data_dir:        root
		db_path:         os.join_path(root, 'veasel.sqlite3')
		audience:        'team'
		skip_cli_probes: true
	}, TriageEnvInput{
		use_os_env:     false
		sandbox_env:    SandboxProbeEnv{
			os_name:     'linux'
			mocked:      true
			executables: {
				'bwrap': '/usr/bin/bwrap'
			}
		}
		env:            {
			'VEASEL_SELF_HOSTED':    '1'
			'VEASEL_API_TOKEN':      secret_token
			'VEASEL_MASTER_KEY':     secret_master
			'VEASEL_PUBLIC_URL':     secret_url
			'VEASEL_ALLOW_HOSTS':    'veasel.internal'
			'VEASEL_OIDC_ISSUER':    'https://auth.internal'
			'VEASEL_OIDC_CLIENT_ID': 'veasel-web'
		}
		use_cli_probes: false
	})
	encoded := json2.encode(report)
	assert !encoded.contains(secret_token), 'triage output must redact VEASEL_API_TOKEN'
	assert !encoded.contains(secret_master), 'triage output must redact VEASEL_MASTER_KEY'
	assert report.self_hosted.self_hosted_enabled
	assert report.self_hosted.api_token_configured
	assert report.self_hosted.master_key_configured
	assert report.self_hosted.oidc_configured
	assert report.audiences.len == 1
	assert report.audiences[0].id == 'team'
	assert report.audiences[0].ready

	text := format_triage_report_text(report)
	assert !text.contains(secret_token)
	assert !text.contains(secret_master)
	assert text.contains('Teams & Enterprises')
}
