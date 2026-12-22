module main

import crypto.sha256
import json2
import os
import strings
import sync

const shadow_checkpoint_lock_stripes = 64

@[heap]
struct ShadowCheckpointLockRegistry {
mut:
	stripes [64]sync.Mutex
}

const shadow_checkpoint_locks = &ShadowCheckpointLockRegistry{}

fn shadow_checkpoint_workspace_lock(shadow_dir string) &sync.Mutex {
	idx := shadow_dir.hash() % shadow_checkpoint_lock_stripes
	mut reg := shadow_checkpoint_locks
	return &reg.stripes[idx]
}

const checkpoint_command_help = 'Usage: veasel checkpoint <create|list|restore|prune> [options]\n\nCreate and restore instant workspace checkpoints using an isolated shadow git store under $VEASEL_DATA_DIR/checkpoints (never touches the repository .git history or staging index).\n\nSubcommands:\n  create [--workspace <dir>] [--label <text>] [--json]\n      Capture current workspace state into a shadow checkpoint.\n  list [--workspace <dir>] [--limit <n>] [--json]\n      List shadow checkpoints newest-first.\n  restore <id> [--workspace <dir>] [--json]\n      Auto-save a pre-restore safety checkpoint, then restore tracked files to <id>.\n  prune [--workspace <dir>] [--keep <n>] [--json]\n      Keep only the newest <n> checkpoints (default: 20).\n\nExamples:\n  veasel checkpoint create --label "before-refactor"\n  veasel checkpoint list --json\n  veasel checkpoint restore <sha>'

pub struct ShadowCheckpointInfo {
pub:
	id         string
	label      string
	created_at string
	workspace  string
}

pub struct ShadowCheckpointRestoreResult {
pub:
	restored_id       string
	safety_checkpoint string
	workspace         string
}

pub struct ShadowCheckpointPruneResult {
pub:
	workspace string
	kept      int
	pruned    int
}

fn shadow_checkpoint_repo_dir(data_dir string, workspace string) !string {
	real_ws := os.real_path(workspace)
	if !os.is_dir(real_ws) {
		return error('workspace directory does not exist: ${workspace}')
	}
	hash := sha256.sum(real_ws.bytes()).hex()[..16]
	return os.join_path(data_dir, 'checkpoints', hash)
}

fn run_shadow_git(shadow_dir string, workspace string, args []string) !string {
	git_bin := os.find_abs_path_of_executable('git') or {
		return error('git executable not found in PATH')
	}
	mut full_args := ['--git-dir=${shadow_dir}', '--work-tree=${workspace}']
	full_args << args
	mut p := os.new_process(git_bin)
	p.set_args(full_args)
	p.set_redirect_stdio()
	p.wait()
	stdout := p.stdout_slurp()
	stderr := p.stderr_slurp()
	code := p.code
	p.close()
	if code != 0 {
		msg := stderr.trim_space()
		if msg.len > 0 {
			return error('shadow git failed: ${msg}')
		}
		return error('shadow git failed with exit code ${code}')
	}
	return stdout.trim_space()
}

fn ensure_shadow_checkpoint_repo_unlocked(shadow_dir string, workspace string) !string {
	if os.is_dir(os.join_path(shadow_dir, 'objects')) {
		return shadow_dir
	}
	os.mkdir_all(shadow_dir) or {
		return error('unable to create shadow checkpoint dir ${shadow_dir}: ${err}')
	}
	git_bin := os.find_abs_path_of_executable('git') or {
		return error('git executable not found in PATH')
	}
	mut init_proc := os.new_process(git_bin)
	init_proc.set_args(['init', '--bare', shadow_dir])
	init_proc.set_redirect_stdio()
	init_proc.wait()
	init_stderr := init_proc.stderr_slurp().trim_space()
	init_code := init_proc.code
	init_proc.close()
	if init_code != 0 {
		return error('shadow git init failed: ${init_stderr}')
	}
	// Write shadow-only excludes so we never snapshot .git or heavy dependency/build dirs
	exclude_dir := os.join_path(shadow_dir, 'info')
	os.mkdir_all(exclude_dir) or {}
	exclude_content := '.git/\n.git\nnode_modules/\n.veasel/\ndist/\ndist-electron/\nbuild/\ntarget/\n.cache/\n'
	os.write_file(os.join_path(exclude_dir, 'exclude'), exclude_content) or {
		return error('unable to write shadow exclude file: ${err}')
	}
	_ = run_shadow_git(shadow_dir, workspace, ['config', 'user.name', 'Veasel Checkpoint'])!
	_ = run_shadow_git(shadow_dir, workspace, ['config', 'user.email', 'checkpoint@veasel.local'])!
	_ = run_shadow_git(shadow_dir, workspace, ['config', 'commit.gpgsign', 'false'])!
	return shadow_dir
}

fn ensure_shadow_checkpoint_repo(data_dir string, workspace string) !string {
	real_ws := os.real_path(workspace)
	shadow_dir := shadow_checkpoint_repo_dir(data_dir, real_ws)!
	mut ws_mu := shadow_checkpoint_workspace_lock(shadow_dir)
	ws_mu.lock()
	defer {
		ws_mu.unlock()
	}
	return ensure_shadow_checkpoint_repo_unlocked(shadow_dir, real_ws)
}

fn valid_shadow_checkpoint_id(id string) bool {
	if id.len < 7 || id.len > 64 {
		return false
	}
	for ch in id {
		is_hex := (ch >= `0` && ch <= `9`) || (ch >= `a` && ch <= `f`) || (ch >= `A` && ch <= `F`)
		if !is_hex {
			return false
		}
	}
	return true
}

fn create_shadow_checkpoint_unlocked(shadow_dir string, real_ws string, label string) !ShadowCheckpointInfo {
	_ = ensure_shadow_checkpoint_repo_unlocked(shadow_dir, real_ws)!
	_ = run_shadow_git(shadow_dir, real_ws, ['add', '-A'])!
	clean_label := if label.trim_space().len > 0 {
		label.trim_space().replace('\r', ' ').replace('\n', ' ')
	} else {
		'manual-checkpoint'
	}
	_ = run_shadow_git(shadow_dir, real_ws, ['commit', '--allow-empty', '-m', clean_label])!
	meta := run_shadow_git(shadow_dir, real_ws, ['log', '-1', '--format=%H\t%aI\t%s'])!
	parts := meta.split('\t')
	if parts.len < 3 {
		return error('unexpected shadow checkpoint metadata')
	}
	return ShadowCheckpointInfo{
		id:         parts[0]
		created_at: parts[1]
		label:      parts[2]
		workspace:  real_ws
	}
}

fn create_shadow_checkpoint(data_dir string, workspace string, label string) !ShadowCheckpointInfo {
	real_ws := os.real_path(workspace)
	shadow_dir := shadow_checkpoint_repo_dir(data_dir, real_ws)!
	mut ws_mu := shadow_checkpoint_workspace_lock(shadow_dir)
	ws_mu.lock()
	defer {
		ws_mu.unlock()
	}
	return create_shadow_checkpoint_unlocked(shadow_dir, real_ws, label)
}

fn list_shadow_checkpoints_unlocked(shadow_dir string, real_ws string, limit int) ![]ShadowCheckpointInfo {
	if !os.is_dir(os.join_path(shadow_dir, 'objects')) {
		return []ShadowCheckpointInfo{}
	}
	max_items := if limit > 0 { limit } else { 20 }
	raw := run_shadow_git(shadow_dir, real_ws, ['log', '-n', '${max_items}', '--format=%H\t%aI\t%s']) or {
		return []ShadowCheckpointInfo{}
	}
	mut items := []ShadowCheckpointInfo{}
	for line in raw.split_into_lines() {
		parts := line.split('\t')
		if parts.len >= 3 {
			items << ShadowCheckpointInfo{
				id:         parts[0]
				created_at: parts[1]
				label:      parts[2]
				workspace:  real_ws
			}
		}
	}
	return items
}

fn list_shadow_checkpoints(data_dir string, workspace string, limit int) ![]ShadowCheckpointInfo {
	real_ws := os.real_path(workspace)
	shadow_dir := shadow_checkpoint_repo_dir(data_dir, real_ws)!
	mut ws_mu := shadow_checkpoint_workspace_lock(shadow_dir)
	ws_mu.lock()
	defer {
		ws_mu.unlock()
	}
	return list_shadow_checkpoints_unlocked(shadow_dir, real_ws, limit)
}

fn restore_shadow_checkpoint(data_dir string, workspace string, checkpoint_id string) !ShadowCheckpointRestoreResult {
	if !valid_shadow_checkpoint_id(checkpoint_id) {
		return error('invalid checkpoint id "${checkpoint_id}" (expected hex SHA)')
	}
	real_ws := os.real_path(workspace)
	shadow_dir := shadow_checkpoint_repo_dir(data_dir, real_ws)!
	mut ws_mu := shadow_checkpoint_workspace_lock(shadow_dir)
	ws_mu.lock()
	defer {
		ws_mu.unlock()
	}
	_ = ensure_shadow_checkpoint_repo_unlocked(shadow_dir, real_ws)!
	resolved := run_shadow_git(shadow_dir, real_ws, ['rev-parse', '--verify',
		'${checkpoint_id}^{commit}']) or {
		return error('checkpoint "${checkpoint_id}" not found')
	}
	// Always capture a reversible pre-restore safety checkpoint first
	safety := create_shadow_checkpoint_unlocked(shadow_dir, real_ws, 'pre-restore:${resolved[..8]}')!
	_ = run_shadow_git(shadow_dir, real_ws, ['checkout', resolved, '--', '.'])!
	return ShadowCheckpointRestoreResult{
		restored_id:       resolved
		safety_checkpoint: safety.id
		workspace:         real_ws
	}
}

fn prune_shadow_checkpoints(data_dir string, workspace string, keep int) !ShadowCheckpointPruneResult {
	real_ws := os.real_path(workspace)
	keep_count := if keep > 0 { keep } else { 20 }
	shadow_dir := shadow_checkpoint_repo_dir(data_dir, real_ws)!
	mut ws_mu := shadow_checkpoint_workspace_lock(shadow_dir)
	ws_mu.lock()
	defer {
		ws_mu.unlock()
	}
	all := list_shadow_checkpoints_unlocked(shadow_dir, real_ws, 1000)!
	if all.len <= keep_count {
		return ShadowCheckpointPruneResult{
			workspace: real_ws
			kept:      all.len
			pruned:    0
		}
	}
	cutoff := all[keep_count - 1].id
	// Graft cutoff as root commit so older history becomes unreachable and is GC'd
	graft_path := os.join_path(shadow_dir, 'info', 'grafts')
	os.write_file(graft_path, '${cutoff}\n') or {
		return error('unable to write shadow checkpoint prune graft: ${err}')
	}
	_ = run_shadow_git(shadow_dir, real_ws, ['gc', '--prune=now', '--quiet']) or { '' }
	return ShadowCheckpointPruneResult{
		workspace: real_ws
		kept:      keep_count
		pruned:    all.len - keep_count
	}
}

fn render_checkpoint_list_text(items []ShadowCheckpointInfo) string {
	if items.len == 0 {
		return 'No shadow checkpoints recorded for this workspace.\n'
	}
	mut sb := strings.new_builder(256)
	sb.writeln('Shadow Checkpoints (${items.len}):')
	for item in items {
		short_id := if item.id.len >= 12 { item.id[..12] } else { item.id }
		sb.writeln('  ${short_id}  ${item.created_at}  ${item.label}')
	}
	return sb.str()
}

fn execute_checkpoint_command(data_dir string, args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(checkpoint_command_help)
		return
	}
	sub := args[0]
	rest := args[1..]
	mut workspace := os.getwd()
	mut label := ''
	mut target_id := ''
	mut limit := 20
	mut as_json := false

	mut i := 0
	for i < rest.len {
		a := rest[i]
		match a {
			'--json' {
				as_json = true
			}
			'--workspace', '-w' {
				if i + 1 >= rest.len {
					eprintln('veasel checkpoint: --workspace requires a path')
					exit(2)
				}
				i++
				workspace = rest[i]
			}
			'--label', '-m' {
				if i + 1 >= rest.len {
					eprintln('veasel checkpoint: --label requires text')
					exit(2)
				}
				i++
				label = rest[i]
			}
			'--limit', '--keep' {
				if i + 1 >= rest.len {
					eprintln('veasel checkpoint: ${a} requires an integer')
					exit(2)
				}
				i++
				limit = rest[i].int()
			}
			else {
				if a.starts_with('-') {
					eprintln('veasel checkpoint: unknown flag "${a}"')
					exit(2)
				}
				if target_id.len == 0 {
					target_id = a
				}
			}
		}
		i++
	}

	match sub {
		'create' {
			info := create_shadow_checkpoint(data_dir, workspace, label) or {
				eprintln('veasel checkpoint create: ${err}')
				exit(1)
			}
			if as_json {
				println(json2.encode(info))
			} else {
				println('Created checkpoint ${info.id[..12]} (${info.label})')
			}
		}
		'list' {
			items := list_shadow_checkpoints(data_dir, workspace, limit) or {
				eprintln('veasel checkpoint list: ${err}')
				exit(1)
			}
			if as_json {
				println(json2.encode(items))
			} else {
				print(render_checkpoint_list_text(items))
			}
		}
		'restore' {
			if target_id.len == 0 {
				eprintln('veasel checkpoint restore: checkpoint ID is required')
				exit(2)
			}
			res := restore_shadow_checkpoint(data_dir, workspace, target_id) or {
				eprintln('veasel checkpoint restore: ${err}')
				exit(1)
			}
			if as_json {
				println(json2.encode(res))
			} else {
				println('Restored workspace to ${res.restored_id[..12]} (safety checkpoint: ${res.safety_checkpoint[..12]})')
			}
		}
		'prune' {
			res := prune_shadow_checkpoints(data_dir, workspace, limit) or {
				eprintln('veasel checkpoint prune: ${err}')
				exit(1)
			}
			if as_json {
				println(json2.encode(res))
			} else {
				println('Pruned ${res.pruned} checkpoint(s), kept ${res.kept}.')
			}
		}
		else {
			eprintln('veasel checkpoint: unknown subcommand "${sub}"\n\n${checkpoint_command_help}')
			exit(2)
		}
	}
}
