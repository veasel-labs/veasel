module main

import context as vcontext
import os
import time
import uuid

struct LlamaVTestStreamCapture {
mut:
	text string
}

fn with_llama_v_env(overrides map[string]string, f fn ()) {
	keys := [
		'VEASEL_LLAMA_V_BIN',
		'VEASEL_LLAMA_V_MODELS_DIR',
		'VEASEL_LLAMA_V_GPU',
		'VEASEL_MODEL_PROVIDER',
		'VEASEL_MODEL',
		'VEASEL_MODEL_API_KEY',
		'VEASEL_MODEL_BASE_URL',
		'VEASEL_DISABLE_CLI_AUTODETECT',
	]
	mut previous := map[string]string{}
	for key in keys {
		previous[key] = os.getenv(key)
		os.unsetenv(key)
	}
	for key, val in overrides {
		if val.len > 0 {
			os.setenv(key, val, true)
		}
	}
	defer {
		for key in keys {
			if previous[key].len > 0 {
				os.setenv(key, previous[key], true)
			} else {
				os.unsetenv(key)
			}
		}
	}
	f()
}

fn test_llama_v_gguf_path_validation_rejects_unsafe_inputs() {
	valid := validate_llama_v_gguf_path('/models/qwen2.5-coder-7b-q4_k_m.gguf') or { panic(err) }
	assert valid == '/models/qwen2.5-coder-7b-q4_k_m.gguf'

	for bad in [
		'',
		'   ',
		'../secret.gguf',
		'/models/../secret.gguf',
		'subdir\\..\\secret.gguf',
		'/models/model.bin',
		'/models/model.safetensors',
		'.gguf',
		'/models/bad\x00.gguf',
		'/models/bad\n.gguf',
		'/models/bad\r.gguf',
	] {
		if _ := validate_llama_v_gguf_path(bad) {
			assert false, 'expected invalid GGUF path to fail: ${bad}'
		}
	}
}

fn test_llama_v_model_discovery_and_resolution() {
	root := os.join_path(os.temp_dir(), 'veasel-llama-v-models-${uuid.new_v4().str()}')
	dir_a := os.join_path(root, 'a')
	dir_b := os.join_path(root, 'b')
	os.mkdir_all(dir_a) or { panic(err) }
	os.mkdir_all(dir_b) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	zeta_path := os.join_path(dir_a, 'zeta.gguf')
	alpha_path := os.join_path(dir_b, 'alpha.gguf')
	ignored_path := os.join_path(dir_a, 'notes.txt')
	os.write_file(zeta_path, 'gguf-zeta-bytes') or { panic(err) }
	os.write_file(alpha_path, 'gguf-alpha') or { panic(err) }
	os.write_file(ignored_path, 'not a gguf model') or { panic(err) }

	with_llama_v_env({
		'VEASEL_LLAMA_V_MODELS_DIR': dir_a
	}, fn [dir_b, alpha_path, zeta_path] () {
		models := discover_llama_v_models([dir_b])
		assert models.len >= 2
		mut names := []string{}
		for m in models {
			if m.path in [alpha_path, zeta_path] {
				names << m.name
			}
		}
		assert names == ['alpha.gguf', 'zeta.gguf']
		assert models.filter(it.path == alpha_path)[0].size_bytes == u64('gguf-alpha'.len)
		assert models.filter(it.path == zeta_path)[0].size_bytes == u64('gguf-zeta-bytes'.len)

		filtered := models.filter(it.path in [alpha_path, zeta_path])
		assert (resolve_llama_v_model_path('default', filtered) or { panic(err) }) == alpha_path
		assert (resolve_llama_v_model_path('zeta.gguf', filtered) or { panic(err) }) == zeta_path
		assert (resolve_llama_v_model_path('zeta', filtered) or { panic(err) }) == zeta_path
		assert (resolve_llama_v_model_path(zeta_path, filtered) or { panic(err) }) == zeta_path

		if _ := resolve_llama_v_model_path('../escape.gguf', filtered) {
			assert false, 'path traversal must be rejected'
		}
		if _ := resolve_llama_v_model_path('wrong.bin', filtered) {
			assert false, 'non-.gguf extension must be rejected'
		}
		if _ := resolve_llama_v_model_path('default', []LlamaVModelInfo{}) {
			assert false, 'empty model list must fail with actionable error'
		}
	})
}

fn test_llama_v_chatml_prompt_formatting() {
	prompt := format_llama_v_chat_prompt([
		ChatMessage{
			role:    'system'
			content: 'You are concise.'
		},
		ChatMessage{
			role:    'user'
			content: 'Hello llama.v'
		},
	])
	assert prompt == '<|im_start|>system\nYou are concise.<|im_end|>\n<|im_start|>user\nHello llama.v<|im_end|>\n<|im_start|>assistant\n'
}

fn test_llama_v_arg_builders_chat_and_fim() {
	with_llama_v_env({}, fn () {
		chat_args := build_llama_v_args('/models/qwen.gguf', 'hi', LlamaVRunOptions{
			max_tokens:   256
			temperature:  0.25
			seed:         42
			json_schema:  '{"type":"object"}'
			grammar:      'root ::= "ok"'
			thinking:     true
			until_answer: true
			use_gpu:      true
		}) or { panic(err) }
		assert chat_args == [
			'-m',
			'/models/qwen.gguf',
			'-p',
			'hi',
			'-n',
			'256',
			'--temp',
			'0.25',
			'--seed',
			'42',
			'--json-schema',
			'{"type":"object"}',
			'--grammar',
			'root ::= "ok"',
			'--thinking',
			'--until-answer',
			'--gpu',
		]

		auto_args := build_llama_v_args('/models/qwen.gguf', 'hi', LlamaVRunOptions{
			auto_tokens: true
		}) or { panic(err) }
		assert auto_args == ['-m', '/models/qwen.gguf', '-p', 'hi', '-n', 'auto']

		fim_args := build_llama_v_fim_args('/models/qwen-coder.gguf', 'fn add(a int, b int) int {\n',
			'\n}', 128) or { panic(err) }
		assert fim_args == [
			'-m',
			'/models/qwen-coder.gguf',
			'-p',
			'<|fim_prefix|>fn add(a int, b int) int {\n<|fim_suffix|>\n}<|fim_middle|>',
			'-n',
			'128',
			'--samplers',
			'top-k;infill;temperature',
			'--top-k',
			'8',
		]
	})

	with_llama_v_env({
		'VEASEL_LLAMA_V_GPU': '1'
	}, fn () {
		gpu_args := build_llama_v_args('/models/qwen.gguf', 'hi', LlamaVRunOptions{}) or {
			panic(err)
		}
		assert '--gpu' in gpu_args
	})

	if _ := build_llama_v_args('../bad.gguf', 'hi', LlamaVRunOptions{}) {
		assert false, 'build_llama_v_args must reject traversal'
	}
	if _ := build_llama_v_fim_args('/models/bad.txt', 'a', 'b', 32) {
		assert false, 'build_llama_v_fim_args must reject non-.gguf extension'
	}
}

fn test_llama_v_cli_status_states_and_execution() {
	$if windows {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-llama-v-exec-${uuid.new_v4().str()}')
	models_dir := os.join_path(root, 'models')
	empty_models_dir := os.join_path(root, 'empty-models')
	os.mkdir_all(models_dir) or { panic(err) }
	os.mkdir_all(empty_models_dir) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	// 1. Not installed state (invalid/nonexistent VEASEL_LLAMA_V_BIN).
	missing_bin := os.join_path(root, 'does-not-exist-llama-v')
	with_llama_v_env({
		'VEASEL_LLAMA_V_BIN':        missing_bin
		'VEASEL_LLAMA_V_MODELS_DIR': empty_models_dir
	}, fn () {
		st := detect_llama_v_cli_status()
		if resolve_llama_v_binary() == '' {
			assert !st.installed
			assert !st.launchable
			assert st.status == 'not_installed'
			assert st.launch_reason.contains('VEASEL_LLAMA_V_BIN')
		}
	})

	// Create fake llama-v executable.
	args_log := os.join_path(root, 'argv.txt')
	fake_bin := os.join_path(root, 'llama-v')
	script := '#!/bin/sh
if [ "\$1" = "--version" ]; then
  echo "llama.v 0.1.0-test"
  exit 0
fi
printf "%s\\n" "\$@" > "${args_log}"
if [ "\${VEASEL_TEST_LLAMA_SLEEP:-0}" = "1" ]; then
  sleep 5
  exit 0
fi
if [ "\${VEASEL_TEST_LLAMA_FAIL:-0}" = "1" ]; then
  echo "model load failed" >&2
  exit 2
fi
echo "hello from local llama.v<|im_end|>"
'
	os.write_file(fake_bin, script) or { panic(err) }
	os.chmod(fake_bin, 0o755) or { panic(err) }

	// 2. Installed without .gguf models (when host caches also have none).
	with_llama_v_env({
		'VEASEL_LLAMA_V_BIN':        fake_bin
		'VEASEL_LLAMA_V_MODELS_DIR': empty_models_dir
	}, fn [fake_bin] () {
		assert resolve_llama_v_binary() == fake_bin
		st := detect_llama_v_cli_status()
		assert st.installed
		assert st.version == 'llama.v 0.1.0-test'
		if discover_llama_v_models([]).len == 0 {
			assert !st.launchable
			assert st.status == 'installed'
			assert st.launch_reason.contains('.gguf')
		}
	})

	// 3. Ready state with a discovered .gguf model + end-to-end execution.
	model_file := os.join_path(models_dir, 'test-qwen.gguf')
	os.write_file(model_file, 'gguf-fixture') or { panic(err) }

	with_llama_v_env({
		'VEASEL_LLAMA_V_BIN':        fake_bin
		'VEASEL_LLAMA_V_MODELS_DIR': models_dir
	}, fn [model_file, args_log] () {
		st := detect_llama_v_cli_status()
		assert st.installed
		assert st.launchable
		assert st.status == 'ready'
		assert st.auth_state == 'verified'
		assert st.account_mode.contains('gguf model(s)')
		assert st.account_mode.contains('\$0 local')
		assert st.usage_reporting == 'zero-cost-local'

		mut ctx := vcontext.background()
		cfg := ModelConfig{
			provider:          'llama-v'
			model:             'test-qwen.gguf'
			max_output_tokens: 64
			request_deadline:  time.now().add(5 * time.second)
		}
		input := CompletionInput{
			messages: [
				ChatMessage{
					role:    'user'
					content: 'Say hello'
				},
			]
		}
		out := complete_with_llama_v(mut ctx, cfg, input, time.now().add(5 * time.second)) or {
			panic(err)
		}
		assert out.provider == 'llama-v'
		assert out.model == 'test-qwen.gguf'
		assert out.content == 'hello from local llama.v'
		assert (out.usage.reported_cost_usd or { -1.0 }) == f64(0.0)
		assert !out.usage.reported

		recorded := os.read_file(args_log) or { panic(err) }
		assert recorded.contains('-m\n${model_file}\n')
		assert recorded.contains('-n\n64\n')

		// Dispatch through complete_with_tools + streaming callback.
		mut streamed := &LlamaVTestStreamCapture{}
		routed := complete_with_tools(mut ctx, input.messages, [], fn [mut streamed] (delta string) ! {
			streamed.text += delta
		}, cfg) or { panic(err) }
		assert routed.provider == 'llama-v'
		assert routed.content == 'hello from local llama.v'
		assert streamed.text == 'hello from local llama.v'

		// Non-zero exit returns error with stderr detail.
		os.setenv('VEASEL_TEST_LLAMA_FAIL', '1', true)
		defer { os.unsetenv('VEASEL_TEST_LLAMA_FAIL') }
		if _ := complete_with_llama_v(mut ctx, cfg, input, time.now().add(5 * time.second)) {
			assert false, 'non-zero llama-v exit must fail'
		}
		os.unsetenv('VEASEL_TEST_LLAMA_FAIL')

		// Deadline exceeded kills child and returns deadline_exceeded.
		os.setenv('VEASEL_TEST_LLAMA_SLEEP', '1', true)
		defer { os.unsetenv('VEASEL_TEST_LLAMA_SLEEP') }
		complete_with_llama_v(mut ctx, cfg, input, time.now().add(150 * time.millisecond)) or {
			assert err.msg().contains('deadline_exceeded'), err.msg()
			return
		}
		assert false, 'expired deadline must abort llama-v execution'
	})
}

fn test_model_settings_accepts_llama_v_without_api_key() {
	with_llama_v_env({}, fn () {
		root := os.join_path(os.temp_dir(), 'veasel-llama-v-settings-${uuid.new_v4().str()}')
		os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
		defer { os.rmdir_all(root) or {} }

		mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
		mut app := new_app(store, os.join_path(root, 'plugins'))
		defer {
			app.close()
			store.close() or {}
		}

		// Save llama-v without API key or base_url.
		app.model_settings.update(ModelSettingsInput{
			provider: 'llama-v'
			model:    'default'
		}) or { panic(err) }

		cfg := app.model_config() or { panic(err) }
		assert cfg.provider == 'llama-v'
		assert cfg.model == 'default'
		assert cfg.api_key == ''
		assert cfg.base_url == ''
		assert (provider_call_cost_bound_usd(1000, cfg) or { -1.0 }) == 0.0

		view := app.model_settings_view()
		assert view.model_ready
		assert view.active_provider == 'llama-v'
		assert view.active_model == 'default'
		assert view.active_provider_source == 'saved'
		assert 'llama-v' in view.configured_providers

		// Explicit .gguf filename also saves cleanly.
		app.model_settings.update(ModelSettingsInput{
			provider: 'llama-v'
			model:    'qwen2.5-coder.gguf'
		}) or { panic(err) }
		assert (app.model_config() or { panic(err) }).model == 'qwen2.5-coder.gguf'

		// Reload from disk preserves llama-v profile.
		mut reloaded := new_model_settings_state(store.model_settings_path())
		assert reloaded.view().active_provider == 'llama-v'
		assert reloaded.view().profiles['llama-v'].model == 'qwen2.5-coder.gguf'

		// Traversal or non-.gguf extension is rejected in model_settings.
		if _ := app.model_settings.update(ModelSettingsInput{
			provider: 'llama-v'
			model:    '../evil.gguf'
		}) {
			assert false, 'path traversal in llama-v model must be rejected'
		}
		if _ := app.model_settings.update(ModelSettingsInput{
			provider: 'llama-v'
			model:    'model.bin'
		}) {
			assert false, 'non-.gguf extension in llama-v model must be rejected'
		}

		// Environment variable VEASEL_MODEL_PROVIDER=llama-v works without API key.
		root2 := os.join_path(os.temp_dir(), 'veasel-llama-v-env-${uuid.new_v4().str()}')
		os.mkdir_all(os.join_path(root2, 'plugins')) or { panic(err) }
		defer { os.rmdir_all(root2) or {} }
		mut store2 := open_store(os.join_path(root2, 'veasel.sqlite3')) or { panic(err) }
		mut app2 := new_app(store2, os.join_path(root2, 'plugins'))
		defer {
			app2.close()
			store2.close() or {}
		}
		os.setenv('VEASEL_MODEL_PROVIDER', 'llama-v', true)
		env_cfg := app2.model_config() or { panic(err) }
		assert env_cfg.provider == 'llama-v'
		assert env_cfg.model == 'default'
		assert app2.model_settings_view().model_ready
	})
}
