module main

import os

fn test_init_veasel_repo_starter_creates_files_and_skips_without_force() {
	tmp := os.join_path(os.temp_dir(), 'veasel-init-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer {
		os.rmdir_all(tmp) or {}
	}

	first := init_veasel_repo_starter(tmp, false) or { panic(err) }
	assert first.created == ['AGENTS.md', '.veasel/project.json', '.veasel/memory.md']
	assert first.skipped.len == 0
	assert os.is_file(os.join_path(tmp, 'AGENTS.md'))
	assert os.is_file(os.join_path(tmp, '.veasel', 'project.json'))
	assert os.is_file(os.join_path(tmp, '.veasel', 'memory.md'))

	// Customize AGENTS.md and confirm non-force preserves it.
	os.write_file(os.join_path(tmp, 'AGENTS.md'), '# Custom Agents\n') or { panic(err) }
	second := init_veasel_repo_starter(tmp, false) or { panic(err) }
	assert second.created.len == 0
	assert second.skipped == ['AGENTS.md', '.veasel/project.json', '.veasel/memory.md']
	assert (os.read_file(os.join_path(tmp, 'AGENTS.md')) or { '' }) == '# Custom Agents\n'

	// Force overwrites starter files cleanly.
	third := init_veasel_repo_starter(tmp, true) or { panic(err) }
	assert third.created == ['AGENTS.md', '.veasel/project.json', '.veasel/memory.md']
	assert third.skipped.len == 0
	assert (os.read_file(os.join_path(tmp, 'AGENTS.md')) or { '' }).contains('Veasel Code')
}

fn test_parse_agent_skill_accepts_multiline_wrapped_plain_description() {
	content := '---
name: brag-slim
description: Turn a project directory or a website URL into a short, shareable launch video with music,
  motion, and share copy. Use when someone says "/brag-slim" or "make a launch video".
origin:
  type: upstream
metadata:
  author: community
  tags: "video, launch"
---
# Brag Slim
'
	skill := parse_agent_skill('brag-slim', '/tmp/brag-slim/SKILL.md', content) or {
		panic('expected multiline plain scalar description to parse: ${err}')
	}
	assert skill.name == 'brag-slim'
	assert skill.description.contains('shareable launch video')
	assert skill.description.contains('/brag-slim')
}
