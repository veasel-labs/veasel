module main

import json2
import os
import strconv

const headless_manifest_help = 'Usage: veasel manifest <export|apply> [options]

Commands:
  export [file] [--format json|yaml]   Export deterministic manifest (projects, groups, presets, automations)
  apply <file> [--json]                Idempotently upsert a manifest JSON file into SQLite

Options:
  --format <json|yaml>                 Export format (default: json; yaml inferred for .yaml/.yml output)
  --json                               Emit machine-readable JSON
  -h, --help                           Show this help'

const headless_gc_help = 'Usage: veasel gc [--days 14] [--json]

Sweep ephemeral artifacts in ~/.cache/veasel/artifacts/ older than TTL days.

Options:
  --days <N>                           Retention TTL in days (default: 14)
  --json                               Emit machine-readable JSON
  -h, --help                           Show this help'

struct HeadlessManifestOptions {
mut:
	action string
	file   string
	format string
	json   bool
}

struct HeadlessGCOptions {
mut:
	days int = default_gc_ttl_days
	json bool
}

fn parse_headless_manifest_args(args []string) !HeadlessManifestOptions {
	if args.len == 0 {
		return error('help')
	}
	action := args[0]
	if action in ['--help', '-h', 'help'] {
		return error('help')
	}
	if action !in ['export', 'apply'] {
		return error('unknown manifest command: ${action}')
	}
	mut opts := HeadlessManifestOptions{
		action: action
	}
	mut i := 1
	for i < args.len {
		arg := args[i]
		match arg {
			'--format' {
				i++
				if i >= args.len {
					return error('--format requires json or yaml')
				}
				fmt := args[i].trim_space().to_lower()
				if fmt !in ['json', 'yaml', 'yml'] {
					return error('unsupported manifest format: ${fmt}')
				}
				opts.format = if fmt == 'yml' { 'yaml' } else { fmt }
			}
			'--json' {
				opts.json = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				if arg.starts_with('-') {
					return error('unknown manifest option: ${arg}')
				}
				if opts.file.len == 0 {
					opts.file = arg
				} else {
					return error('unexpected argument: ${arg}')
				}
			}
		}
		i++
	}
	if action == 'apply' && opts.file.trim_space().len == 0 {
		return error('manifest apply requires a <file> path')
	}
	if opts.format.len == 0 {
		if opts.file.ends_with('.yaml') || opts.file.ends_with('.yml') {
			opts.format = 'yaml'
		} else {
			opts.format = 'json'
		}
	}
	return opts
}

fn parse_headless_gc_args(args []string) !HeadlessGCOptions {
	mut opts := HeadlessGCOptions{}
	mut i := 0
	for i < args.len {
		arg := args[i]
		match arg {
			'--days' {
				i++
				if i >= args.len {
					return error('--days requires a non-negative integer')
				}
				days := strconv.atoi(args[i]) or {
					return error('--days must be a non-negative integer')
				}
				if days < 0 {
					return error('--days must be >= 0')
				}
				opts.days = days
			}
			'--json' {
				opts.json = true
			}
			'--help', '-h', 'help' {
				return error('help')
			}
			else {
				return error('unknown gc option: ${arg}')
			}
		}
		i++
	}
	return opts
}

fn run_headless_manifest_action(port int, opts HeadlessManifestOptions) !string {
	match opts.action {
		'export' {
			path := '/v1/manifest/export?format=${opts.format}'
			resp := headless_json_request(port, .get, path, '', false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.file.trim_space().len > 0 {
				parent := os.dir(opts.file)
				if parent.len > 0 && parent != '.' {
					ensure_directory(parent)!
				}
				write_private_file_atomic(opts.file, resp.body + '\n')!
				return 'Exported manifest (${opts.format}) to ${opts.file}'
			}
			return resp.body
		}
		'apply' {
			raw := os.read_file(opts.file) or {
				return error('unable to read manifest file "${opts.file}": ${err}')
			}
			resp := headless_json_request(port, .post, '/v1/manifest/apply', raw, false, '')!
			if resp.status_code != 200 {
				return error(headless_skills_api_error(resp))
			}
			if opts.json {
				return resp.body
			}
			res := json2.decode[ManifestApplyResult](resp.body)!
			return 'Applied manifest: ${res.project_groups} groups, ${res.projects} projects, ${res.presets} presets, ${res.automations} automations'
		}
		else {
			return error('unknown manifest command: ${opts.action}')
		}
	}
}

fn run_headless_gc_action(port int, opts HeadlessGCOptions) !string {
	body := json2.encode(ArtifactGCInput{
		days: opts.days
	})
	resp := headless_json_request(port, .post, '/v1/gc', body, false, '')!
	if resp.status_code != 200 {
		return error(headless_skills_api_error(resp))
	}
	if opts.json {
		return resp.body
	}
	res := json2.decode[ArtifactGCResult](resp.body)!
	return 'GC complete (TTL ${res.days}d, ${res.cache_dir}): deleted ${res.deleted_files} files, reclaimed ${res.reclaimed_bytes} bytes'
}

fn execute_headless_manifest_command(port int, args []string) {
	opts := parse_headless_manifest_args(args) or {
		if err.msg() == 'help' {
			println(headless_manifest_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		println(headless_manifest_help)
		exit(2)
	}
	ensure_backend(port, '') or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	out := run_headless_manifest_action(port, opts) or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	println(out)
}

fn execute_headless_gc_command(port int, args []string) {
	opts := parse_headless_gc_args(args) or {
		if err.msg() == 'help' {
			println(headless_gc_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		println(headless_gc_help)
		exit(2)
	}
	ensure_backend(port, '') or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	out := run_headless_gc_action(port, opts) or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	println(out)
}
