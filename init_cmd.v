module main

import os

const headless_init_help = 'Usage: veasel init [--dir <path>] [--force]

Scaffold repo-local Veasel configuration (AGENTS.md, .veasel/project.json, and .veasel/memory.md)
without overwriting existing files unless --force is passed.

Options:
  --dir, -d <path>  Target repository directory (default: current directory)
  --force, -f       Overwrite existing starter files
  --help, -h        Show this help'

const init_agents_md_template = '# AGENTS.md

Repository-level instructions for coding agents (Veasel Code, Claude Code, Codex, OpenCode, Cursor, Antigravity CLI, Copilot CLI, Muse Code).

## Project Overview

- **Repository**: `<owner>/<repo>`
- **Primary language / runtime**: `<fill in>`
- **Package manager / build tool**: `<fill in>`

## Verification Commands

Run these before opening or updating a pull request:

```bash
# Build
<build-command>

# Test
<test-command>

# Lint / format
<lint-command>
```

## Working Rules

- Read existing code and tests before proposing structural changes.
- Keep diffs focused on the requested task; avoid unrelated refactors.
- Prefer isolated Git worktrees (managed automatically by Veasel via `.veasel/project.json`).
- Check `.veasel/memory.md` (if present) for repo-specific gotchas before asking repeated questions.
- Write commit messages, pull request descriptions, and code comments in English.
'

const init_project_json_template = '{
  "setup": [
    "echo \\"Worktree ready: $(pwd)\\""
  ],
  "copy_files": [
    ".env.local"
  ],
  "memory_file": ".veasel/memory.md"
}
'

const init_memory_md_template = '# Project Memory (Opt-In)

Optional, version-controlled notes for coding agents working in this repository.
Keep this file short, concrete, and reviewed in pull requests alongside code changes.

## Architecture Notes

- Document non-obvious invariants, module boundaries, or ownership rules here.

## Recurring Gotchas

- Record environment quirks, flaky test workarounds, or build constraints here.

## Useful Commands

- List repo-specific diagnostic or verification commands that save round trips.
'

struct InitRepoResult {
	created []string
	skipped []string
}

fn default_veasel_workspace_dir() string {
	return os.join_path(default_data_dir(), 'workspace')
}

fn resolve_default_workspace_candidates() []string {
	mut out := []string{}
	veasel_ws := default_veasel_workspace_dir()
	if os.is_dir(veasel_ws) {
		out << veasel_ws
	}
	legacy_ai_ws := os.join_path(os.home_dir(), '.ai-workspace')
	if os.is_dir(legacy_ai_ws) && legacy_ai_ws !in out {
		out << legacy_ai_ws
	}
	return out
}

fn init_veasel_repo_starter(target_dir string, force bool) !InitRepoResult {
	clean_dir := target_dir.trim_space()
	if clean_dir.len == 0 {
		return error('target directory is required')
	}
	if !os.is_dir(clean_dir) {
		return error('target directory does not exist: ${clean_dir}')
	}
	abs_dir := os.real_path(clean_dir)
	veasel_dir := os.join_path(abs_dir, '.veasel')
	os.mkdir_all(veasel_dir) or {
		return error('unable to create ${veasel_dir}: ${err}')
	}

	files := {
		'AGENTS.md':            init_agents_md_template
		'.veasel/project.json': init_project_json_template
		'.veasel/memory.md':    init_memory_md_template
	}
	ordered_keys := ['AGENTS.md', '.veasel/project.json', '.veasel/memory.md']
	mut created := []string{}
	mut skipped := []string{}
	for rel in ordered_keys {
		full := os.join_path(abs_dir, rel)
		if os.exists(full) && !force {
			skipped << rel
			continue
		}
		os.write_file(full, files[rel]) or {
			return error('unable to write ${rel}: ${err}')
		}
		created << rel
	}
	return InitRepoResult{
		created: created
		skipped: skipped
	}
}

fn execute_headless_init_command(args []string) {
	mut dir := os.getwd()
	mut force := false
	mut i := 0
	for i < args.len {
		arg := args[i]
		match arg {
			'--help', '-h' {
				println(headless_init_help)
				return
			}
			'--force', '-f' {
				force = true
				i++
			}
			'--dir', '-d' {
				if i + 1 >= args.len {
					eprintln('veasel init: --dir requires a path')
					exit(2)
				}
				dir = args[i + 1]
				i += 2
			}
			else {
				eprintln('veasel init: unknown argument: ${arg}')
				exit(2)
			}
		}
	}
	res := init_veasel_repo_starter(dir, force) or {
		eprintln('veasel init: ${err}')
		exit(1)
	}
	for rel in res.created {
		println('created ${rel}')
	}
	for rel in res.skipped {
		println('skipped ${rel} (already exists; pass --force to overwrite)')
	}
}
