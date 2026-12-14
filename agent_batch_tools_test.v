module main

import json2
import os

fn make_batch_tools_test_repo(name string) string {
	dir := os.join_path(os.temp_dir(), 'veasel-batch-tools-test-${name}-${os.getpid()}')
	os.rmdir_all(dir) or {}
	os.mkdir_all(os.join_path(dir, 'src')) or { panic(err) }
	os.write_file(os.join_path(dir, 'src', 'hello.v'), "module main\n\nfn greet() string {\n\treturn 'hello-batch-sentinel'\n}\n") or {
		panic(err)
	}
	os.write_file(os.join_path(dir, 'README.md'), '# Batch Tools Repo\n\nRead-only batch fixture.\n') or {
		panic(err)
	}
	os.write_file(os.join_path(dir, 'secret.env'), 'TOP_SECRET=do-not-read\n') or { panic(err) }

	// Initialize a minimal git repo so workspace_git_status and workspace_git_diff work deterministically.
	git := os.find_abs_path_of_executable('git') or { panic('git executable required for test') }
	run_git := fn [git, dir] (args []string) {
		mut p := os.new_process(git)
		p.set_args(args)
		p.set_work_folder(dir)
		p.set_redirect_stdio()
		p.run()
		p.wait()
		code := p.code
		p.close()
		if code != 0 {
			panic('git ${args.join(' ')} failed with exit code ${code}')
		}
	}
	run_git(['init'])
	run_git(['config', 'user.email', 'test@veasel.local'])
	run_git(['config', 'user.name', 'Veasel Test'])
	run_git(['add', 'README.md', 'src/hello.v'])
	run_git(['commit', '-m', 'initial'])
	// Modify README.md so git status and git diff have deterministic output.
	os.write_file(os.join_path(dir, 'README.md'), '# Batch Tools Repo\n\nRead-only batch fixture.\nModified line.\n') or {
		panic(err)
	}
	return dir
}

fn test_batch_read_tools_executes_multi_call_batch_in_one_turn() {
	root := make_batch_tools_test_repo('multi')
	defer {
		os.rmdir_all(root) or {}
	}
	policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
	}
	call := ProviderToolCall{
		id:       'call_batch_1'
		function: ProviderFunctionCall{
			name:      'batch_read_tools'
			arguments: '{"calls":[{"id":"c1","tool":"workspace_list","arguments":{}},{"id":"c2","tool":"workspace_read","arguments":{"path":"src/hello.v"}},{"id":"c3","tool":"workspace_search","arguments":{"query":"hello-batch-sentinel"}},{"id":"c4","tool":"workspace_git_status","arguments":{}},{"id":"c5","tool":"workspace_git_diff","arguments":{"path":"README.md"}}]}'
		}
	}
	raw := execute_batch_read_tools_call(root, call, policy, AgentToolPolicy{})
	decoded := json2.decode[BatchReadToolsResult](raw) or { panic(err) }
	assert decoded.total_calls == 5
	assert decoded.succeeded_calls == 5
	assert decoded.failed_calls == 0
	assert !decoded.truncated
	assert decoded.total_bytes > 0
	assert decoded.total_elapsed_ms >= 0
	assert decoded.results.len == 5

	assert decoded.results[0].id == 'c1'
	assert decoded.results[0].ok
	assert decoded.results[0].output.contains('src/hello.v')
	assert decoded.results[0].elapsed_ms >= 0

	assert decoded.results[1].id == 'c2'
	assert decoded.results[1].ok
	assert decoded.results[1].output.contains('hello-batch-sentinel')

	assert decoded.results[2].id == 'c3'
	assert decoded.results[2].ok
	assert decoded.results[2].output.contains('src/hello.v')

	assert decoded.results[3].id == 'c4'
	assert decoded.results[3].ok
	assert decoded.results[3].output.contains('README.md')

	assert decoded.results[4].id == 'c5'
	assert decoded.results[4].ok
	assert decoded.results[4].output.contains('+Modified line.')
}

fn test_batch_read_tools_rejects_mutating_and_shell_tools_fail_closed() {
	root := make_batch_tools_test_repo('failclosed')
	defer {
		os.rmdir_all(root) or {}
	}
	policy := ExecutionPolicyTurn{
		mode:        .sandbox_auto
		interactive: true
	}
	forbidden := [
		'workspace_propose_file_edit',
		'workspace_propose_file_content',
		'workspace_propose_shell_command',
		'batch_read_tools',
		'subagent_run',
		'mcp_github_create_issue',
		'unknown_tool',
	]
	for bad_tool in forbidden {
		calls := [
			BatchReadToolCall{
				id:        'ok_first'
				tool:      'workspace_read'
				arguments: {
					'path': json2.Any('README.md')
				}
			},
			BatchReadToolCall{
				id:        'bad_second'
				tool:      bad_tool
				arguments: map[string]json2.Any{}
			},
		]
		if _ := execute_batch_read_tools(root, calls, policy) {
			assert false, 'expected fail-closed rejection for ${bad_tool}'
		} else {
			assert err.msg().contains('fail-closed')
			assert err.msg().contains(bad_tool)
		}
	}
}

fn test_batch_read_tools_enforces_execution_policy_per_subcall() {
	root := make_batch_tools_test_repo('policy')
	defer {
		os.rmdir_all(root) or {}
	}
	policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
		deny_rules:  ['read(secret.env)', 'workspace_search']
	}
	calls := [
		BatchReadToolCall{
			id:        'allowed_read'
			tool:      'workspace_read_file'
			arguments: {
				'path': json2.Any('README.md')
			}
		},
		BatchReadToolCall{
			id:        'denied_secret'
			tool:      'workspace_read'
			arguments: {
				'path': json2.Any('secret.env')
			}
		},
		BatchReadToolCall{
			id:        'denied_search'
			tool:      'workspace_search'
			arguments: {
				'query': json2.Any('hello-batch-sentinel')
			}
		},
	]
	result := execute_batch_read_tools(root, calls, policy) or { panic(err) }
	assert result.total_calls == 3
	assert result.succeeded_calls == 1
	assert result.failed_calls == 2

	assert result.results[0].ok
	assert result.results[0].output.contains('Batch Tools Repo')

	assert !result.results[1].ok
	assert result.results[1].output == ''
	assert !result.results[1].output.contains('TOP_SECRET')
	assert result.results[1].error.contains('denied by execution policy')

	assert !result.results[2].ok
	assert result.results[2].output == ''
	assert result.results[2].error.contains('denied by execution policy')
}

fn test_batch_read_tools_enforces_max_batch_size_16() {
	root := make_batch_tools_test_repo('maxsize')
	defer {
		os.rmdir_all(root) or {}
	}
	policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
	}

	// Empty batch rejected.
	if _ := execute_batch_read_tools(root, []BatchReadToolCall{}, policy) {
		assert false, 'expected empty batch to be rejected'
	}

	// 16 calls succeeds.
	mut sixteen := []BatchReadToolCall{cap: 16}
	for i in 0 .. 16 {
		sixteen << BatchReadToolCall{
			id:        'r${i}'
			tool:      'workspace_read_file'
			arguments: {
				'path': json2.Any('README.md')
			}
		}
	}
	ok_res := execute_batch_read_tools(root, sixteen, policy) or { panic(err) }
	assert ok_res.total_calls == 16
	assert ok_res.succeeded_calls == 16
	assert ok_res.failed_calls == 0

	// 17 calls rejected.
	mut seventeen := sixteen.clone()
	seventeen << BatchReadToolCall{
		id:        'r16'
		tool:      'workspace_read_file'
		arguments: {
			'path': json2.Any('README.md')
		}
	}
	if _ := execute_batch_read_tools(root, seventeen, policy) {
		assert false, 'expected 17-call batch to be rejected'
	} else {
		assert err.msg().contains('1 to 16')
	}
}

fn test_batch_read_tools_caps_total_output_bytes_cleanly() {
	root := make_batch_tools_test_repo('bytecap')
	defer {
		os.rmdir_all(root) or {}
	}
	policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
	}
	calls := [
		BatchReadToolCall{
			id:        'first'
			tool:      'workspace_read_file'
			arguments: {
				'path': json2.Any('src/hello.v')
			}
		},
		BatchReadToolCall{
			id:        'second'
			tool:      'workspace_read_file'
			arguments: {
				'path': json2.Any('README.md')
			}
		},
	]
	// Tight 64-byte cap forces truncation on the first call and budget error on the second.
	res := execute_batch_read_tools_with_limit(root, calls, policy, 64) or { panic(err) }
	assert res.truncated
	assert res.total_bytes <= 64
	assert res.results[0].ok
	assert res.results[0].truncated
	assert res.results[0].output.len <= 64
	assert !res.results[1].ok
	assert res.results[1].truncated
	assert res.results[1].error.contains('byte budget exceeded')
}

fn test_batch_read_tools_enforces_skill_tool_policy_allowlist_and_serial_dispatch() {
	// batch_read_tools must stay on the serial execution path (which enforces policy),
	// while still counting toward read-only exploration budgets.
	assert !agent_tool_allows_parallel_readonly('batch_read_tools')
	assert agent_tool_is_readonly_exploration('batch_read_tools')

	root := make_batch_tools_test_repo('skillpolicy')
	defer {
		os.rmdir_all(root) or {}
	}
	policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
	}
	restricted_skill_policy := AgentToolPolicy{
		restricted:    true
		allowed_tools: {
			'batch_read_tools':    true
			'workspace_read_file': true
		}
	}
	call := ProviderToolCall{
		id:       'call_batch_restricted'
		function: ProviderFunctionCall{
			name:      'batch_read_tools'
			arguments: '{"calls":[{"id":"r_ok","tool":"workspace_read","arguments":{"path":"README.md"}},{"id":"s_denied","tool":"workspace_search","arguments":{"query":"hello-batch-sentinel"}},{"id":"g_denied","tool":"workspace_git_status","arguments":{}}]}'
		}
	}
	raw := execute_batch_read_tools_call(root, call, policy, restricted_skill_policy)
	decoded := json2.decode[BatchReadToolsResult](raw) or { panic(err) }
	assert decoded.total_calls == 3
	assert decoded.succeeded_calls == 1
	assert decoded.failed_calls == 2

	assert decoded.results[0].ok
	assert decoded.results[0].output.contains('Batch Tools Repo')

	assert !decoded.results[1].ok
	assert decoded.results[1].output == ''
	assert decoded.results[1].error.contains('Agent Skill tool restrictions')

	assert !decoded.results[2].ok
	assert decoded.results[2].output == ''
	assert decoded.results[2].error.contains('Agent Skill tool restrictions')
}
