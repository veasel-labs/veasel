module main

import json2
import os

const headless_stats_help = 'Usage: veasel stats [options]

Summarize local Veasel session usage, prompt-cache telemetry, and tool reliability from SQLite.

Options:
      --days <n>          Restrict stats to the last N days (1-3650)
      --project <path>    Restrict stats to sessions rooted at <path>
      --models            Include per-provider/model breakdown
      --tools             Include workspace edit, shell, MCP, and subagent reliability
      --db <path>         Read from an alternate SQLite store path
      --json              Emit machine-readable JSON
  -h, --help              Show this help

Examples:
  veasel stats --json
  veasel stats --days 7 --models --tools
  veasel stats --project . --json'

pub struct StatsCliOptions {
pub mut:
	days    int
	project string
	models  bool
	tools   bool
	json    bool
	db_path string
}

pub struct StatsToolReliability {
pub:
	workspace_edits_total    int
	workspace_edits_applied  int
	workspace_edits_rejected int
	workspace_edits_conflict int
	shell_commands_total     int
	shell_commands_succeeded int
	shell_commands_failed    int
	shell_commands_rejected  int
	mcp_calls_total          int
	mcp_calls_completed      int
	mcp_calls_failed         int
	mcp_calls_rejected       int
	subagent_runs_total      int
	subagent_runs_completed  int
	subagent_runs_failed     int
}

pub struct StatsReport {
pub:
	days                  int    @[omitempty]
	project               string @[omitempty]
	sessions              int
	completed_turns       int
	failed_turns          int
	reported_turns        int
	input_tokens          i64
	output_tokens         i64
	usage_reported        bool
	cache_read_tokens     i64
	cache_creation_tokens i64
	cache_reported        bool
	cache_hit_ratio       ?f64 @[omitempty]
	reasoning_tokens      i64
	reasoning_reported    bool
	cost                  string = 'unavailable'
	models                []GlobalUsageModelSummary @[omitempty]
	tools                 ?StatsToolReliability     @[omitempty]
}

fn parse_stats_cli_args(args []string, default_db string) !StatsCliOptions {
	mut options := StatsCliOptions{
		db_path: default_db
	}
	mut index := 0
	for index < args.len {
		arg := args[index]
		match arg {
			'--days' {
				index++
				if index >= args.len {
					return error('--days expects an integer from 1 to 3650')
				}
				days := args[index].int()
				if days < 1 || days > 3650 {
					return error('--days expects an integer from 1 to 3650')
				}
				options.days = days
			}
			'--project' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--project expects a directory path')
				}
				resolved := canonical_workspace_root(args[index]) or {
					os.real_path(args[index])
				}
				options.project = resolved
			}
			'--db' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--db expects a SQLite file path')
				}
				options.db_path = args[index]
			}
			'--models' {
				options.models = true
			}
			'--tools' {
				options.tools = true
			}
			'--json' {
				options.json = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				return error('unknown stats option: ${arg}')
			}
		}
		index++
	}
	if !options.models && !options.tools {
		options.models = true
		options.tools = true
	}
	return options
}

fn collect_store_stats(mut store Store, options StatsCliOptions) !StatsReport {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	mut session_clauses := []string{}
	mut session_params := []string{}
	if options.project.len > 0 {
		session_clauses << 'directory = ?'
		session_params << options.project
	}
	if options.days > 0 {
		session_clauses << "datetime(created_at) >= datetime('now', ?)"
		session_params << '-${options.days} days'
	}
	session_where := if session_clauses.len > 0 {
		' WHERE ' + session_clauses.join(' AND ')
	} else {
		''
	}
	session_rows := store.db.exec_param_many('SELECT COUNT(*) FROM sessions${session_where}',
		session_params)!
	sessions := if session_rows.len == 1 { session_rows[0].val(0).int() } else { 0 }

	mut op_clauses := []string{}
	mut op_params := []string{}
	if options.project.len > 0 {
		op_clauses << 's.directory = ?'
		op_params << options.project
	}
	if options.days > 0 {
		op_clauses << "datetime(o.created_at) >= datetime('now', ?)"
		op_params << '-${options.days} days'
	}
	op_filter := if op_clauses.len > 0 { ' AND ' + op_clauses.join(' AND ') } else { '' }

	failed_rows := store.db.exec_param_many("SELECT COUNT(*) FROM session_operations o JOIN sessions s ON s.id = o.session_id WHERE o.status IN ('failed', 'cancelled', 'uncertain')${op_filter}",
		op_params)!
	failed_turns := if failed_rows.len == 1 { failed_rows[0].val(0).int() } else { 0 }

	model_rows := store.db.exec_param_many("SELECT o.provider, o.model, COUNT(*), SUM(CASE WHEN o.usage_reported = 1 THEN 1 ELSE 0 END), SUM(CASE WHEN o.usage_reported = 1 THEN o.input_tokens ELSE 0 END), SUM(CASE WHEN o.usage_reported = 1 THEN o.output_tokens ELSE 0 END), SUM(CASE WHEN o.cache_reported = 1 THEN o.cache_read_tokens ELSE 0 END), SUM(CASE WHEN o.cache_reported = 1 THEN o.cache_creation_tokens ELSE 0 END), SUM(CASE WHEN o.cache_reported = 1 THEN 1 ELSE 0 END), SUM(CASE WHEN o.reasoning_reported = 1 THEN o.reasoning_tokens ELSE 0 END), SUM(CASE WHEN o.usage_reported = 1 AND o.cache_reported = 1 AND o.cache_read_tokens > o.input_tokens THEN 1 ELSE 0 END), SUM(CASE WHEN o.usage_reported = 1 AND o.cache_reported = 1 THEN o.cache_read_tokens ELSE 0 END), SUM(CASE WHEN o.usage_reported = 1 AND o.cache_reported = 1 THEN o.cache_creation_tokens ELSE 0 END), SUM(CASE WHEN o.usage_reported = 1 AND o.cache_reported = 1 THEN 1 ELSE 0 END), SUM(CASE WHEN o.reasoning_reported = 1 THEN 1 ELSE 0 END) FROM session_operations o JOIN sessions s ON s.id = o.session_id WHERE o.status = 'completed'${op_filter} GROUP BY o.provider, o.model ORDER BY o.provider, o.model",
		op_params)!

	model_schedule := active_cost_schedule()
	mut models := []GlobalUsageModelSummary{cap: model_rows.len}
	mut completed_turns := 0
	mut reported_turns := 0
	mut input_tokens := i64(0)
	mut output_tokens := i64(0)
	mut cache_read_tokens := i64(0)
	mut cache_creation_tokens := i64(0)
	mut cache_reported_turns := 0
	mut reasoning_tokens := i64(0)
	mut reasoning_reported_turns := 0
	mut cost_turns := []CostScheduleTurn{cap: model_rows.len}
	mut invalid_subset_cache := false

	for row in model_rows {
		provider := row.val(0)
		model := row.val(1)
		row_completed := row.val(2).int()
		row_reported := row.val(3).int()
		row_in := row.val(4).i64()
		row_out := row.val(5).i64()
		row_cache_read := row.val(6).i64()
		row_cache_create := row.val(7).i64()
		row_cache_turns := row.val(8).int()
		row_reason := row.val(9).i64()
		row_subset_err := row.val(10).int()
		row_priced_cache_read := row.val(11).i64()
		row_priced_cache_create := row.val(12).i64()
		row_priced_cache_turns := row.val(13).int()
		row_reason_turns := row.val(14).int()

		completed_turns += row_completed
		reported_turns += row_reported
		input_tokens += row_in
		output_tokens += row_out
		cache_read_tokens += row_cache_read
		cache_creation_tokens += row_cache_create
		cache_reported_turns += row_cache_turns
		reasoning_tokens += row_reason
		reasoning_reported_turns += row_reason_turns

		mut model_cost := cost_unavailable
		if row_reported > 0 && model_schedule.entries.len > 0 {
			mut invalid_model_cache := false
			if entry := lookup_cost_schedule_entry(model_schedule, provider, model) {
				invalid_model_cache = cost_input_is_subset_provider(entry.provider)
					&& row_subset_err > 0
			}
			turn := CostScheduleTurn{
				provider:              provider
				model:                 model
				input_tokens:          row_in
				output_tokens:         row_out
				usage_reported:        true
				cache_read_tokens:     row_priced_cache_read
				cache_creation_tokens: row_priced_cache_create
				cache_reported:        row_priced_cache_turns > 0
			}
			if invalid_model_cache {
				invalid_subset_cache = true
			} else {
				model_cost = usage_cost_label(model_schedule, [turn])
				cost_turns << turn
			}
		}
		if options.models {
			models << GlobalUsageModelSummary{
				provider:                 provider
				model:                    model
				completed_turns:          row_completed
				reported_turns:           row_reported
				input_tokens:             row_in
				output_tokens:            row_out
				cache_read_tokens:        row_cache_read
				cache_creation_tokens:    row_cache_create
				cache_reported:           row_cache_turns > 0
				cache_reported_turns:     row_cache_turns
				reasoning_tokens:         row_reason
				reasoning_reported:       row_reason_turns > 0
				reasoning_reported_turns: row_reason_turns
				cost:                     model_cost
			}
		}
	}

	cost := if !invalid_subset_cache && cost_turns.len > 0 {
		usage_cost_label(model_schedule, cost_turns)
	} else {
		cost_unavailable
	}
	cache_reported := cache_reported_turns > 0
	cache_hit_ratio := if cache_reported && input_tokens + cache_read_tokens > 0 {
		?f64(f64(cache_read_tokens) / f64(input_tokens + cache_read_tokens))
	} else {
		?f64(none)
	}

	mut tools_view := ?StatsToolReliability(none)
	if options.tools {
		tools_view = collect_store_tool_reliability(mut store, options)!
	}

	return StatsReport{
		days:                  options.days
		project:               options.project
		sessions:              sessions
		completed_turns:       completed_turns
		failed_turns:          failed_turns
		reported_turns:        reported_turns
		input_tokens:          input_tokens
		output_tokens:         output_tokens
		usage_reported:        reported_turns > 0
		cache_read_tokens:     cache_read_tokens
		cache_creation_tokens: cache_creation_tokens
		cache_reported:        cache_reported
		cache_hit_ratio:       cache_hit_ratio
		reasoning_tokens:      reasoning_tokens
		reasoning_reported:    reasoning_reported_turns > 0
		cost:                  cost
		models:                models
		tools:                 tools_view
	}
}

fn collect_store_tool_reliability(mut store Store, options StatsCliOptions) !StatsToolReliability {
	mut clauses := []string{}
	mut params := []string{}
	if options.project.len > 0 {
		clauses << 's.directory = ?'
		params << options.project
	}
	if options.days > 0 {
		clauses << "datetime(t.created_at) >= datetime('now', ?)"
		params << '-${options.days} days'
	}
	where_sql := if clauses.len > 0 { ' WHERE ' + clauses.join(' AND ') } else { '' }

	edit_rows := store.db.exec_param_many("SELECT COUNT(*), COALESCE(SUM(CASE WHEN t.status = 'applied' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status = 'rejected' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status = 'conflict' THEN 1 ELSE 0 END), 0) FROM workspace_edits t JOIN sessions s ON s.id = t.session_id${where_sql}",
		params)!
	shell_rows := store.db.exec_param_many("SELECT COUNT(*), COALESCE(SUM(CASE WHEN t.status = 'succeeded' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status IN ('failed', 'timed_out', 'output_limited', 'uncertain') THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status = 'rejected' THEN 1 ELSE 0 END), 0) FROM shell_commands t JOIN sessions s ON s.id = t.session_id${where_sql}",
		params)!
	mcp_rows := store.db.exec_param_many("SELECT COUNT(*), COALESCE(SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status IN ('failed', 'cancelled', 'uncertain') THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status = 'rejected' THEN 1 ELSE 0 END), 0) FROM plugin_mcp_tool_calls t JOIN sessions s ON s.id = t.session_id${where_sql}",
		params)!
	sub_rows := store.db.exec_param_many("SELECT COUNT(*), COALESCE(SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN t.status IN ('failed', 'cancelled', 'uncertain') THEN 1 ELSE 0 END), 0) FROM subagent_runs t JOIN sessions s ON s.id = t.parent_session_id${where_sql}",
		params)!

	return StatsToolReliability{
		workspace_edits_total:    if edit_rows.len == 1 { edit_rows[0].val(0).int() } else { 0 }
		workspace_edits_applied:  if edit_rows.len == 1 { edit_rows[0].val(1).int() } else { 0 }
		workspace_edits_rejected: if edit_rows.len == 1 { edit_rows[0].val(2).int() } else { 0 }
		workspace_edits_conflict: if edit_rows.len == 1 { edit_rows[0].val(3).int() } else { 0 }
		shell_commands_total:     if shell_rows.len == 1 { shell_rows[0].val(0).int() } else { 0 }
		shell_commands_succeeded: if shell_rows.len == 1 { shell_rows[0].val(1).int() } else { 0 }
		shell_commands_failed:    if shell_rows.len == 1 { shell_rows[0].val(2).int() } else { 0 }
		shell_commands_rejected:  if shell_rows.len == 1 { shell_rows[0].val(3).int() } else { 0 }
		mcp_calls_total:          if mcp_rows.len == 1 { mcp_rows[0].val(0).int() } else { 0 }
		mcp_calls_completed:      if mcp_rows.len == 1 { mcp_rows[0].val(1).int() } else { 0 }
		mcp_calls_failed:         if mcp_rows.len == 1 { mcp_rows[0].val(2).int() } else { 0 }
		mcp_calls_rejected:       if mcp_rows.len == 1 { mcp_rows[0].val(3).int() } else { 0 }
		subagent_runs_total:      if sub_rows.len == 1 { sub_rows[0].val(0).int() } else { 0 }
		subagent_runs_completed:  if sub_rows.len == 1 { sub_rows[0].val(1).int() } else { 0 }
		subagent_runs_failed:     if sub_rows.len == 1 { sub_rows[0].val(2).int() } else { 0 }
	}
}

fn format_stats_report_text(report StatsReport) string {
	mut lines := [
		'Sessions: ${report.sessions}  Completed turns: ${report.completed_turns}  Failed turns: ${report.failed_turns}',
		'Tokens: ${report.input_tokens} in / ${report.output_tokens} out  Cost: ${report.cost}',
	]
	if report.cache_reported {
		ratio_str := if ratio := report.cache_hit_ratio {
			' (${ratio * 100.0:.1f}%)'
		} else {
			''
		}
		lines << 'Cache: ${report.cache_read_tokens} read / ${report.cache_creation_tokens} write${ratio_str}'
	}
	if report.models.len > 0 {
		lines << ''
		lines << 'Models:'
		for m in report.models {
			lines << '  ${m.provider}/${m.model}: ${m.completed_turns} turns, ${m.input_tokens} in, ${m.output_tokens} out, cost ${m.cost}'
		}
	}
	if t := report.tools {
		lines << ''
		lines << 'Tools:'
		lines << '  Edits: ${t.workspace_edits_applied}/${t.workspace_edits_total} applied (${t.workspace_edits_rejected} rejected, ${t.workspace_edits_conflict} conflict)'
		lines << '  Shell: ${t.shell_commands_succeeded}/${t.shell_commands_total} succeeded (${t.shell_commands_failed} failed, ${t.shell_commands_rejected} rejected)'
		lines << '  MCP:   ${t.mcp_calls_completed}/${t.mcp_calls_total} completed (${t.mcp_calls_failed} failed, ${t.mcp_calls_rejected} rejected)'
		lines << '  Subagents: ${t.subagent_runs_completed}/${t.subagent_runs_total} completed (${t.subagent_runs_failed} failed)'
	}
	return lines.join('\n')
}

fn collect_stats_for_cli(options StatsCliOptions) !StatsReport {
	if options.db_path != ':memory:' && !os.is_file(options.db_path) {
		return StatsReport{
			days:    options.days
			project: options.project
			tools:   if options.tools { StatsToolReliability{} } else { none }
		}
	}
	mut store := open_store(options.db_path)!
	defer {
		store.close() or {}
	}
	return collect_store_stats(mut store, options)
}

fn execute_headless_stats_command(data_dir string, args []string) {
	default_db := os.join_path(data_dir, 'veasel.sqlite3')
	options := parse_stats_cli_args(args, default_db) or {
		if err.msg() == 'help' {
			println(headless_stats_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		eprintln(headless_stats_help)
		exit(2)
	}
	report := collect_stats_for_cli(options) or {
		if options.json {
			println(json2.encode(APIError{ error: err.msg() }))
		} else {
			eprintln('veasel: ${err.msg()}')
		}
		exit(1)
	}
	if options.json {
		println(json2.encode(report))
	} else {
		println(format_stats_report_text(report))
	}
}
