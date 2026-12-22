module main

import json2
import os

const headless_review_help = 'Usage: veasel review [--uncommitted | --base <ref> | --commit <sha>] [options]

Review repository changes deterministically using Veasel hardened git inspection.

Options:
      --uncommitted       Review staged and unstaged working-tree changes (default)
      --base <ref>        Review changes against base git ref (<ref>...HEAD)
      --commit <sha>      Review a specific commit
  -w, --workspace <dir>   Repository directory (default: current directory)
      --json              Emit structured JSON findings
  -h, --help              Show this help

Examples:
  veasel review --uncommitted --json
  veasel review --base origin/main --json
  veasel review --commit HEAD~1'

pub struct ReviewCliOptions {
pub mut:
	mode      string = 'uncommitted' // uncommitted | base | commit
	target    string
	workspace string
	json      bool
}

pub struct ReviewFinding {
pub:
	severity   string
	confidence string
	path       string
	line       int
	title      string
	detail     string
}

pub struct ReviewReport {
pub:
	mode          string
	target        string @[omitempty]
	workspace     string
	files_changed []string
	additions     int
	deletions     int
	truncated     bool
	findings      []ReviewFinding
	summary       string
}

struct ReviewDiffBundle {
	mode      string
	target    string
	workspace string
	diff      string
	untracked []string
	truncated bool
}

fn validate_review_git_ref(raw string) !string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed.len > 256 || trimmed.starts_with('-')
		|| trimmed.contains('\x00') || trimmed.contains('..') && !trimmed.contains('...')
		&& trimmed.contains('..') == false {
		// keep single-dot/branch refs valid; reject whitespace or control chars
	}
	if trimmed.len == 0 || trimmed.len > 256 || trimmed.starts_with('-')
		|| trimmed.contains('\x00') || shell_text_has_unsafe_controls(trimmed) {
		return error('invalid git ref or commit "${raw}"')
	}
	for ch in trimmed {
		if ch in [` `, `\t`, `\r`, `\n`] {
			return error('git ref or commit must not contain whitespace')
		}
	}
	return trimmed
}

fn parse_review_cli_args(args []string, cwd string) !ReviewCliOptions {
	mut options := ReviewCliOptions{
		workspace: cwd
	}
	mut mode_set := false
	mut index := 0
	for index < args.len {
		arg := args[index]
		match arg {
			'--uncommitted' {
				if mode_set {
					return error('choose only one of --uncommitted, --base, or --commit')
				}
				mode_set = true
				options.mode = 'uncommitted'
			}
			'--base' {
				if mode_set {
					return error('choose only one of --uncommitted, --base, or --commit')
				}
				index++
				if index >= args.len {
					return error('--base expects a git ref')
				}
				mode_set = true
				options.mode = 'base'
				options.target = validate_review_git_ref(args[index])!
			}
			'--commit' {
				if mode_set {
					return error('choose only one of --uncommitted, --base, or --commit')
				}
				index++
				if index >= args.len {
					return error('--commit expects a git commit SHA or ref')
				}
				mode_set = true
				options.mode = 'commit'
				options.target = validate_review_git_ref(args[index])!
			}
			'--workspace', '-w' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--workspace expects a directory path')
				}
				options.workspace = args[index]
			}
			'--json' {
				options.json = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				return error('unknown review option: ${arg}')
			}
		}
		index++
	}
	return options
}

fn review_git_confined_root(directory string) !(string, string) {
	root := canonical_workspace_root(directory) or {
		return error('workspace directory is not available')
	}
	git_dir := workspace_git_directory(root)!
	return root, git_dir
}

fn review_git_refuse_command_config(git_dir string) ! {
	config := os.read_file(os.join_path(git_dir, 'config')) or { '' }
	mut section := ''
	for raw in config.split_into_lines() {
		line := raw.trim_space().to_lower()
		if line.starts_with('[') {
			section = line.trim_left('[').all_before(']').all_before(' ').all_before('"')
			for prefix in workspace_git_blocked_config_prefixes {
				if (section + '.').starts_with(prefix) {
					return error('this repository configures git filters or includes that run commands; open its terminal to review changes')
				}
			}
		}
	}
}

fn collect_review_diff(options ReviewCliOptions) !ReviewDiffBundle {
	root, git_dir := review_git_confined_root(options.workspace)!
	review_git_refuse_command_config(git_dir)!
	mut diff_text := ''
	mut truncated := false
	mut untracked := []string{}
	match options.mode {
		'uncommitted' {
			status_out, _ := run_untrusted_git(root, ['status', '--porcelain=v1', '-z', '--no-renames',
				'--untracked-files=all'], max_workspace_git_status_bytes)!
			for entry in status_out.split('\0') {
				if entry.len >= 4 && entry.starts_with('??') {
					untracked << entry[3..]
				}
			}
			// Try diff against HEAD first; fall back to plain working-tree diff on unborn repos.
			if head_diff, cut := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv',
				'--no-color', '--no-renames', 'HEAD'], max_workspace_git_diff_bytes) {
				diff_text = head_diff
				truncated = cut
			} else {
				wt_diff, cut := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv',
					'--no-color', '--no-renames'], max_workspace_git_diff_bytes)!
				diff_text = wt_diff
				truncated = cut
			}
		}
		'unstaged' {
			status_out, _ := run_untrusted_git(root, ['status', '--porcelain=v1', '-z', '--no-renames',
				'--untracked-files=all'], max_workspace_git_status_bytes)!
			for entry in status_out.split('\0') {
				if entry.len >= 4 && entry.starts_with('??') {
					untracked << entry[3..]
				}
			}
			wt_diff, cut := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv',
				'--no-color', '--no-renames'], max_workspace_git_diff_bytes)!
			diff_text = wt_diff
			truncated = cut
		}
		'staged' {
			staged_diff, cut := run_untrusted_git(root, ['diff', '--cached', '--no-ext-diff',
				'--no-textconv', '--no-color', '--no-renames'], max_workspace_git_diff_bytes)!
			diff_text = staged_diff
			truncated = cut
		}
		'base' {
			if out, cut := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv',
				'--no-color', '--no-renames', '${options.target}...HEAD'], max_workspace_git_diff_bytes) {
				diff_text = out
				truncated = cut
			} else {
				out, cut := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv',
					'--no-color', '--no-renames', options.target, 'HEAD'], max_workspace_git_diff_bytes)!
				diff_text = out
				truncated = cut
			}
		}
		'commit' {
			out, cut := run_untrusted_git(root, ['show', '--format=', '--no-ext-diff', '--no-textconv',
				'--no-color', '--no-renames', options.target], max_workspace_git_diff_bytes)!
			diff_text = out
			truncated = cut
		}
		else {
			return error('unsupported review mode: ${options.mode}')
		}
	}
	return ReviewDiffBundle{
		mode:      options.mode
		target:    options.target
		workspace: root
		diff:      diff_text
		untracked: untracked
		truncated: truncated
	}
}

fn review_parse_hunk_new_start(line string) int {
	// Format: @@ -a,b +c,d @@
	plus_idx := line.index('+') or { return 1 }
	rest := line[plus_idx + 1..]
	mut digits := ''
	for ch in rest {
		if ch >= `0` && ch <= `9` {
			digits += ch.ascii_str()
		} else {
			break
		}
	}
	if digits.len == 0 {
		return 1
	}
	return digits.int()
}

fn review_file_is_sensitive(path string) bool {
	lower := path.replace('\\', '/').to_lower()
	base := os.file_name(lower)
	return base == '.env' || base.starts_with('.env.') || base.ends_with('.pem')
		|| base.ends_with('.key') || base.ends_with('.p12')
		|| lower.starts_with('.github/workflows/')
}

fn analyze_review_diff(bundle ReviewDiffBundle) ReviewReport {
	mut files_changed := []string{}
	mut seen_files := map[string]bool{}
	mut findings := []ReviewFinding{}
	mut additions := 0
	mut deletions := 0
	mut current_file := ''
	mut current_line := 1

	for path in bundle.untracked {
		if path !in seen_files {
			seen_files[path] = true
			files_changed << path
		}
		if review_file_is_sensitive(path) {
			findings << ReviewFinding{
				severity:   'high'
				confidence: 'high'
				path:       path
				line:       1
				title:      'Sensitive or privileged file added'
				detail:     'Untracked file "${path}" matches a secret, key, or CI workflow path.'
			}
		}
	}

	for raw_line in bundle.diff.split_into_lines() {
		if raw_line.starts_with('diff --git ') {
			current_file = raw_line.all_after(' b/').trim_space()
			if current_file.len > 0 && current_file !in seen_files {
				seen_files[current_file] = true
				files_changed << current_file
				if review_file_is_sensitive(current_file) {
					findings << ReviewFinding{
						severity:   'high'
						confidence: 'high'
						path:       current_file
						line:       1
						title:      'Sensitive or privileged file modified'
						detail:     'Changed file "${current_file}" matches a secret, key, or CI workflow path.'
					}
				}
			}
			continue
		}
		if raw_line.starts_with('+++ b/') {
			current_file = raw_line[6..].trim_space()
			if current_file.len > 0 && current_file !in seen_files {
				seen_files[current_file] = true
				files_changed << current_file
			}
			continue
		}
		if raw_line.starts_with('--- ') || raw_line.starts_with('index ') {
			continue
		}
		if raw_line.starts_with('@@ ') {
			current_line = review_parse_hunk_new_start(raw_line)
			continue
		}
		if raw_line.starts_with('+') {
			additions++
			added := raw_line[1..]
			inspect_added_review_line(current_file, current_line, added, mut findings)
			current_line++
			continue
		}
		if raw_line.starts_with('-') {
			deletions++
			continue
		}
		if raw_line.starts_with(' ') {
			current_line++
		}
	}

	summary := if files_changed.len == 0 {
		'No changes detected for review.'
	} else {
		'Reviewed ${files_changed.len} file(s) (+${additions}/-${deletions}); found ${findings.len} finding(s).'
	}
	return ReviewReport{
		mode:          bundle.mode
		target:        bundle.target
		workspace:     bundle.workspace
		files_changed: files_changed
		additions:     additions
		deletions:     deletions
		truncated:     bundle.truncated
		findings:      findings
		summary:       summary
	}
}

fn inspect_added_review_line(path string, line int, text string, mut findings []ReviewFinding) {
	if text.starts_with('<<<<<<<') || text.starts_with('>>>>>>>') || text.trim_space() == '=======' {
		findings << ReviewFinding{
			severity:   'critical'
			confidence: 'high'
			path:       path
			line:       line
			title:      'Unresolved merge conflict marker'
			detail:     'Merge conflict marker present in added line.'
		}
	}
	if text.contains('BEGIN RSA PRIVATE KEY') || text.contains('BEGIN OPENSSH PRIVATE KEY')
		|| text.contains('BEGIN PRIVATE KEY') || text.contains('sk-ant-')
		|| text.contains('ghp_') || text.contains('AKIA') {
		findings << ReviewFinding{
			severity:   'critical'
			confidence: 'high'
			path:       path
			line:       line
			title:      'Potential hardcoded secret or private key'
			detail:     'Added line contains a token or private key material prefix.'
		}
	}
	lower := text.to_lower()
	if lower.contains('# type: ignore') || lower.contains('eslint-disable')
		|| lower.contains('@ts-ignore') || lower.contains('dangerouslysetinnerhtml')
		|| lower.contains('shell=true') {
		findings << ReviewFinding{
			severity:   'medium'
			confidence: 'medium'
			path:       path
			line:       line
			title:      'Type/lint suppression or unsafe execution pattern'
			detail:     'Verify that static-check suppression or unsafe execution is strictly justified.'
		}
	}
	if text.contains('console.log(') || text.contains('debugger;') || text.contains('pdb.set_trace(') {
		findings << ReviewFinding{
			severity:   'low'
			confidence: 'medium'
			path:       path
			line:       line
			title:      'Debug statement in added code'
			detail:     'Remove temporary debugging output before merge.'
		}
	}
	if text.contains('TODO') || text.contains('FIXME') || text.contains('XXX') {
		findings << ReviewFinding{
			severity:   'info'
			confidence: 'low'
			path:       path
			line:       line
			title:      'Deferred work marker (TODO/FIXME)'
			detail:     'Added line introduces a TODO/FIXME/XXX marker.'
		}
	}
}

fn format_review_report_text(report ReviewReport) string {
	mut lines := [report.summary]
	if report.findings.len > 0 {
		lines << ''
		for f in report.findings {
			loc := if f.path.len > 0 { '${f.path}:${f.line}' } else { '<workspace>' }
			lines << '[${f.severity.to_upper()} / ${f.confidence}] ${loc} — ${f.title}: ${f.detail}'
		}
	}
	return lines.join('\n')
}

fn execute_headless_review_command(args []string) {
	options := parse_review_cli_args(args, os.getwd()) or {
		if err.msg() == 'help' {
			println(headless_review_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		eprintln(headless_review_help)
		exit(2)
	}
	bundle := collect_review_diff(options) or {
		if options.json {
			println(json2.encode(APIError{ error: err.msg() }))
		} else {
			eprintln('veasel: ${err.msg()}')
		}
		exit(1)
	}
	report := analyze_review_diff(bundle)
	if options.json {
		println(json2.encode(report))
	} else {
		println(format_review_report_text(report))
	}
}
