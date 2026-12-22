module main

import os
import sync
import time
import json2

// Durable per-turn outcomes (epic #689, item B).
//
// `session_operations.status` is the lifecycle of the turn (did it reach a
// recorded end). `outcome` is what the turn actually did, derived only from
// facts Veasel recorded while it ran: approval decisions, and edits/commands
// the CLI reported as applied. A turn that applied edits is never reduced to
// a generic failure, and applied work is never presented as verified.

const turn_outcome_values = ['completed', 'completed_with_denials', 'partial', 'failed', 'cancelled',
	'uncertain']

// TurnOutcomeFacts is the recorded evidence behind an outcome.
pub struct TurnOutcomeFacts {
pub mut:
	approvals_approved int
	approvals_denied   int
	approvals_expired  int
	// Edit-type tool calls the CLI reported as applied, e.g. "Edit math.js".
	edits_applied []string
	// Commands the CLI reported as run, by executable only (arguments can carry
	// secrets), e.g. "Bash (git)".
	commands_ran  []string
	expired_tools []string
	denied_tools  []string
	// Potentially effectful CLI items whose result is missing or ambiguous, plus
	// provider tools outside Veasel's observed effect contract.
	unresolved_effects int
	// True when the provider protocol lets Veasel see tool results (Claude
	// stream-json). When false, applied changes are unknown, not zero.
	effects_observed bool
	assistant_mode   bool
	// Veasel does not run or read tests for CLI turns, so verification is
	// always 'not_reported' unless a future adapter reports it.
	verification string = 'not_reported'
}

pub struct TurnOutcome {
pub:
	outcome string
	summary string
	facts   TurnOutcomeFacts
}

struct TurnOutcomeDetail {
pub:
	summary string
	facts   TurnOutcomeFacts
}

fn (facts TurnOutcomeFacts) has_effects() bool {
	return facts.edits_applied.len > 0 || facts.commands_ran.len > 0
}

fn (facts TurnOutcomeFacts) applied_list() string {
	mut items := facts.edits_applied.clone()
	items << facts.commands_ran
	return items.join(', ')
}

fn (facts TurnOutcomeFacts) approvals_clause() string {
	mut parts := []string{}
	if facts.approvals_denied > 0 {
		parts << '${facts.approvals_denied} denied'
	}
	if facts.approvals_expired > 0 {
		parts << '${facts.approvals_expired} expired'
	}
	if parts.len == 0 {
		return ''
	}
	mut tools := facts.denied_tools.clone()
	tools << facts.expired_tools
	return 'Approvals: ${parts.join(', ')} (${tools.join(', ')}).'
}

const unverified_notice = 'These changes are not verified by Veasel; review the diff and run your tests.'

// derive_turn_outcome maps the turn lifecycle plus recorded facts to the
// durable outcome and its public summary. lifecycle is the status the turn
// reached: completed, failed, cancelled or uncertain. public_error is the
// already-sanitized failure text for failed/cancelled/uncertain turns.
fn derive_turn_outcome(lifecycle string, facts TurnOutcomeFacts, public_error string) TurnOutcome {
	denied := facts.approvals_denied + facts.approvals_expired
	approvals := facts.approvals_clause()
	if facts.unresolved_effects > 0 && lifecycle != 'completed' {
		prefix := if public_error.len > 0 { '${public_error} ' } else { '' }
		return TurnOutcome{
			outcome: 'uncertain'
			summary: '${prefix}Veasel could not confirm the outcome of ${facts.unresolved_effects} potentially effectful item(s). Review the workspace before accepting the result.'
			facts:   facts
		}
	}
	match lifecycle {
		'completed' {
			if facts.unresolved_effects > 0 {
				summary := if facts.has_effects() {
					'${approvals} The turn completed with recorded actions (${facts.applied_list()}), but Veasel could not confirm the outcome of ${facts.unresolved_effects} potentially effectful item(s). Review the workspace before accepting the result.'
				} else {
					'${approvals} The turn completed, but Veasel could not confirm the outcome of ${facts.unresolved_effects} potentially effectful item(s). Review the workspace before accepting the result.'
				}
				return TurnOutcome{
					outcome: 'uncertain'
					summary: summary
					facts:   facts
				}
			}
			if facts.approvals_approved > 0 && !facts.effects_observed && !facts.assistant_mode {
				return TurnOutcome{
					outcome: 'uncertain'
					summary: 'The turn completed after ${facts.approvals_approved} approved action(s), but Veasel could not observe whether they took effect for this provider.'
					facts:   facts
				}
			}
			if denied > 0 {
				summary := if facts.has_effects() {
					'${approvals} Applied: ${facts.applied_list()}. ${unverified_notice}'
				} else if facts.effects_observed {
					'${approvals} No changes were applied.'
				} else {
					'${approvals} Veasel could not observe whether any changes were applied for this provider.'
				}
				return TurnOutcome{
					outcome: 'completed_with_denials'
					summary: summary
					facts:   facts
				}
			}
			if facts.has_effects() {
				return TurnOutcome{
					outcome: 'completed'
					summary: 'Applied: ${facts.applied_list()}. ${unverified_notice}'
					facts:   facts
				}
			}
			return TurnOutcome{
				outcome: 'completed'
				facts:   facts
			}
		}
		'cancelled' {
			summary := if facts.has_effects() {
				'${public_error} Already applied before the stop: ${facts.applied_list()}. ${unverified_notice}'
			} else {
				public_error
			}
			return TurnOutcome{
				outcome: 'cancelled'
				summary: summary
				facts:   facts
			}
		}
		'uncertain' {
			summary := if facts.has_effects() {
				'${public_error} Applied before the interruption: ${facts.applied_list()}. ${unverified_notice}'
			} else {
				public_error
			}
			return TurnOutcome{
				outcome: 'uncertain'
				summary: summary
				facts:   facts
			}
		}
		else {
			if facts.has_effects() {
				mut parts := [
					'The turn stopped before it finished (${public_error.trim_right('.')}).',
					'Already applied: ${facts.applied_list()}.',
				]
				if approvals.len > 0 {
					parts << approvals
				}
				parts << unverified_notice
				return TurnOutcome{
					outcome: 'partial'
					summary: parts.join(' ')
					facts:   facts
				}
			}
			if !facts.effects_observed && facts.approvals_approved > 0 {
				return TurnOutcome{
					outcome: 'uncertain'
					summary: '${public_error} ${facts.approvals_approved} approved action(s) ran, and Veasel could not observe whether they took effect for this provider.'
					facts:   facts
				}
			}
			return TurnOutcome{
				outcome: 'failed'
				summary: public_error
				facts:   facts
			}
		}
	}
}

fn turn_outcome_detail_json(outcome TurnOutcome) string {
	if outcome.outcome.len == 0 {
		return ''
	}
	return json2.encode(TurnOutcomeDetail{
		summary: outcome.summary
		facts:   outcome.facts
	})
}

fn turn_outcome_detail_from_json(raw string) TurnOutcomeDetail {
	if raw.len == 0 {
		return TurnOutcomeDetail{}
	}
	return json2.decode[TurnOutcomeDetail](raw) or { TurnOutcomeDetail{} }
}

// TurnFacts collects the facts of the turn that currently runs in one
// session. Sessions run one turn at a time, so it is keyed by session id.
@[heap]
pub struct TurnFacts {
mut:
	mu                &sync.Mutex = sync.new_mutex()
	facts             TurnOutcomeFacts
	tools             map[string]PendingToolCall
	gated_tool        map[string]bool
	untracked_effects map[string]bool
}

struct PendingToolCall {
	name    string
	summary string
}

fn new_turn_facts(effects_observed bool) &TurnFacts {
	return &TurnFacts{
		facts: TurnOutcomeFacts{
			effects_observed: effects_observed
		}
	}
}

fn (mut facts TurnFacts) snapshot() TurnOutcomeFacts {
	facts.mu.lock()
	defer {
		facts.mu.unlock()
	}
	mut unresolved_effects := facts.untracked_effects.len
	for _, call in facts.tools {
		if call.name in ['Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'Bash'] {
			unresolved_effects++
		}
	}
	return TurnOutcomeFacts{
		...facts.facts
		edits_applied:      facts.facts.edits_applied.clone()
		commands_ran:       facts.facts.commands_ran.clone()
		expired_tools:      facts.facts.expired_tools.clone()
		denied_tools:       facts.facts.denied_tools.clone()
		unresolved_effects: unresolved_effects
	}
}

fn (mut facts TurnFacts) set_effects_observed(observed bool) {
	facts.mu.lock()
	facts.facts.effects_observed = observed
	facts.mu.unlock()
}

fn (mut facts TurnFacts) set_assistant_mode(assistant_mode bool) {
	facts.mu.lock()
	facts.facts.assistant_mode = assistant_mode
	facts.mu.unlock()
}

// note_approval records one human (or policy) decision.
fn (mut facts TurnFacts) note_approval(tool_name string, decision string) {
	facts.mu.lock()
	defer {
		facts.mu.unlock()
	}
	match decision {
		'approved' { facts.facts.approvals_approved++ }
		'expired' {
			facts.facts.approvals_expired++
			facts.facts.expired_tools << tool_name
		}
		else {
			facts.facts.approvals_denied++
			facts.facts.denied_tools << tool_name
		}
	}
}

// note_tool_use remembers a tool call so its result can be classified.
fn (mut facts TurnFacts) note_tool_use(tool_id string, tool_name string, input_json string) {
	if tool_id.len == 0 {
		return
	}
	facts.mu.lock()
	facts.tools[tool_id] = PendingToolCall{
		name:    tool_name
		summary: tool_call_summary(tool_name, input_json)
	}
	facts.mu.unlock()
}

// note_gated marks a tool call that required an approval.
fn (mut facts TurnFacts) note_gated(tool_id string) {
	if tool_id.len == 0 {
		return
	}
	facts.mu.lock()
	facts.gated_tool[tool_id] = true
	facts.mu.unlock()
}

// note_cli_approval records a redacted placeholder when approval arrives
// before item/started, so missing lifecycle events remain uncertain.
fn (mut facts TurnFacts) note_cli_approval(tool_id string, tool_name string) {
	if tool_id.len == 0 {
		facts.note_untracked_effect('')
		return
	}
	facts.mu.lock()
	if _ := facts.tools[tool_id] {
	} else {
		facts.tools[tool_id] = PendingToolCall{
			name:    tool_name
			summary: tool_name
		}
	}
	facts.gated_tool[tool_id] = true
	facts.mu.unlock()
}

// note_untracked_effect marks a provider tool whose external effects Veasel
// cannot independently reduce. Keep its identifier out of public receipts.
fn (mut facts TurnFacts) note_untracked_effect(tool_id string) {
	facts.mu.lock()
	key := if tool_id.len > 0 { tool_id } else { '__unknown_effect__' }
	facts.untracked_effects[key] = true
	facts.mu.unlock()
}

// note_tool_result records what the CLI reported for a tool call. Only a
// successful edit, or a successful approval-gated command, counts as an
// applied side effect; read-only tool calls never do.
fn (mut facts TurnFacts) note_tool_result(tool_id string, is_error bool) {
	facts.note_tool_result_with_ungated_command(tool_id, is_error, false, false, false)
}

fn (mut facts TurnFacts) note_cli_tool_result(tool_id string, tool_name string, is_error bool,
	effect_free bool) {
	if tool_id.len == 0 {
		if !effect_free {
			facts.note_untracked_effect('')
		}
		return
	}
	facts.mu.lock()
	if _ := facts.tools[tool_id] {
	} else if !effect_free {
		facts.tools[tool_id] = PendingToolCall{
			name:    tool_name
			summary: tool_name
		}
	}
	facts.mu.unlock()
	facts.note_tool_result_with_ungated_command(tool_id, is_error, true, true, effect_free)
}

fn (mut facts TurnFacts) note_tool_result_with_ungated_command(tool_id string, is_error bool,
	include_ungated_command bool, preserve_failed_effect bool, effect_free bool) {
	facts.mu.lock()
	defer {
		facts.mu.unlock()
	}
	call := facts.tools[tool_id] or { return }
	if is_error {
		if effect_free {
			facts.tools.delete(tool_id)
			facts.gated_tool.delete(tool_id)
			return
		}
		if preserve_failed_effect {
			// Failed native commands can still have partial effects. Keep them
			// unresolved so the caller cannot report a clean completed turn.
			return
		}
		facts.tools.delete(tool_id)
		facts.gated_tool.delete(tool_id)
		return
	}
	if call.name in ['Edit', 'Write', 'MultiEdit', 'NotebookEdit'] {
		facts.facts.edits_applied << call.summary
	} else if call.name == 'Bash' && (facts.gated_tool[tool_id] || include_ungated_command) {
		facts.facts.commands_ran << call.summary
	}
	facts.tools.delete(tool_id)
	facts.gated_tool.delete(tool_id)
}

// tool_call_summary names the tool and its target without arguments that
// could carry secrets: a path for edits, the executable for commands.
fn tool_call_summary(tool_name string, input_json string) string {
	input := json2.decode[map[string]json2.Any](input_json) or { return tool_name }
	if tool_name == 'Bash' {
		command := if value := input['command'] {
			if value is string { value.trim_space() } else { '' }
		} else {
			''
		}
		executable := command.split(' ')[0]
		return if executable.len > 0 { 'Bash (${executable})' } else { 'Bash' }
	}
	for key in ['file_path', 'notebook_path', 'path'] {
		if value := input[key] {
			if value is string && value.len > 0 {
				return '${tool_name} ${path_base_name(value)}'
			}
		}
	}
	return tool_name
}

fn path_base_name(path string) string {
	parts := path.replace('\\', '/').split('/')
	return if parts.len > 0 { parts[parts.len - 1] } else { path }
}

@[heap]
struct TurnFactsRegistry {
mut:
	mu         &sync.Mutex = sync.new_mutex()
	by_session map[string]&TurnFacts
}

fn new_turn_facts_registry() &TurnFactsRegistry {
	return &TurnFactsRegistry{}
}

fn (mut registry TurnFactsRegistry) begin(session_id string) &TurnFacts {
	registry.mu.lock()
	defer {
		registry.mu.unlock()
	}
	facts := new_turn_facts(false)
	registry.by_session[session_id] = facts
	return facts
}

// get_or_begin returns the facts of the turn running in the session, starting
// them when the caller is the first to need them (direct provider calls).
fn (mut registry TurnFactsRegistry) get_or_begin(session_id string) &TurnFacts {
	registry.mu.lock()
	defer {
		registry.mu.unlock()
	}
	if existing := registry.by_session[session_id] {
		return existing
	}
	// Child-session turns never call finish; bound the map instead of
	// tracking their lifecycle.
	if registry.by_session.len >= 512 {
		registry.by_session.clear()
	}
	facts := new_turn_facts(false)
	registry.by_session[session_id] = facts
	return facts
}

fn (mut registry TurnFactsRegistry) snapshot(session_id string) TurnOutcomeFacts {
	registry.mu.lock()
	mut facts := registry.by_session[session_id] or {
		registry.mu.unlock()
		return TurnOutcomeFacts{}
	}
	registry.mu.unlock()
	return facts.snapshot()
}

fn (mut registry TurnFactsRegistry) finish(session_id string) {
	registry.mu.lock()
	registry.by_session.delete(session_id)
	registry.mu.unlock()
}

// Default time a person has to answer one CLI approval. It is deliberately
// shorter than the CLI turn timeout (120s): when it lapses the request is
// denied in-band and the CLI can wrap up, instead of the whole turn timing
// out underneath an unanswered approval.
const default_cli_approval_timeout_seconds = 60

fn cli_approval_timeout() time.Duration {
	raw := os.getenv_opt('VEASEL_CLI_APPROVAL_TIMEOUT_SECONDS') or { '' }
	seconds := raw.int()
	if seconds < 1 || seconds > 3600 {
		return default_cli_approval_timeout_seconds * time.second
	}
	return seconds * time.second
}

fn cli_approval_path_is_sensitive(raw_path string) bool {
	lower := raw_path.replace('\\', '/').trim_space().to_lower()
	if lower.len == 0 {
		return false
	}
	for seg in lower.split('/') {
		if seg in ['.git', '.ssh', '.gnupg', '.audit-private'] {
			return true
		}
		if seg == '.env' || seg.starts_with('.env.') {
			return true
		}
		if seg in ['api-token', 'session-secret', 'master.key', 'credentials.json', 'auth.json',
			'oauth_creds.json', 'secrets.json', 'id_rsa', 'id_ed25519'] {
			return true
		}
	}
	return false
}

fn cli_approval_resolve_candidate_path(candidate string) !string {
	if os.exists(candidate) {
		return os.real_path(candidate)
	}
	mut tail := []string{}
	mut probe := candidate
	for {
		name := os.file_name(probe)
		parent := os.dir(probe)
		if name.len == 0 || name == '.' || parent == probe {
			return error('unable to resolve path ancestor')
		}
		if name == '..' {
			return error('unsafe parent segment in non-existent path')
		}
		tail << name
		if os.exists(parent) {
			mut resolved := os.real_path(parent)
			for i := tail.len - 1; i >= 0; i-- {
				resolved = os.join_path(resolved, tail[i])
			}
			return resolved
		}
		probe = parent
	}
	return error('unable to resolve path')
}

fn cli_approval_path_within_roots(raw_path string, session_dir string, project_roots []string) bool {
	trimmed := raw_path.trim_space()
	if trimmed.len == 0 || trimmed.contains('\0') {
		return false
	}
	if cli_approval_path_is_sensitive(trimmed) {
		return false
	}
	candidate := if os.is_abs_path(trimmed) {
		trimmed
	} else if session_dir.trim_space().len > 0 {
		os.join_path(session_dir, trimmed)
	} else {
		return false
	}
	resolved := cli_approval_resolve_candidate_path(candidate) or { return false }
	if cli_approval_path_is_sensitive(resolved) {
		return false
	}
	mut roots := []string{}
	if session_dir.trim_space().len > 0 && os.exists(session_dir) {
		roots << os.real_path(session_dir)
	}
	for pr in project_roots {
		if pr.len > 0 && !pr.contains('\0') && pr !in roots {
			roots << pr
		}
	}
	for root in roots {
		clean_root := root.trim_right('/')
		if resolved == clean_root || resolved.starts_with(clean_root + '/') {
			return true
		}
	}
	return false
}

fn parse_safe_single_gh_argv(raw_cmd string) ![]string {
	cmd := raw_cmd.trim_space()
	if cmd.len == 0 || cmd.len > 8192 || cmd.contains('\0') {
		return error('empty or oversized gh command')
	}
	mut tokens := []string{}
	mut current := []u8{}
	mut has_token := false
	mut quote := u8(0) // 0=none, `'`=single, `"`=double
	backtick := u8(0x60)
	mut i := 0
	for i < cmd.len {
		ch := cmd[i]
		if quote == `'` {
			if ch == `'` {
				quote = 0
			} else {
				current << ch
			}
			i++
			continue
		}
		if quote == `"` {
			if ch == `"` {
				quote = 0
				i++
				continue
			}
			if ch == `\\` && i + 1 < cmd.len {
				next := cmd[i + 1]
				if next in [`"`, `\\`, `$`, backtick] {
					current << next
					i += 2
					continue
				}
				if next in [`\n`, `\r`] {
					i += 2
					continue
				}
				current << ch
				current << next
				i += 2
				continue
			}
			// Reject unescaped expansion/command substitution inside double quotes.
			if ch == `$` || ch == backtick {
				return error('unsafe expansion inside double quotes')
			}
			current << ch
			i++
			continue
		}
		// Unquoted mode.
		if ch in [` `, `\t`] {
			if has_token {
				tokens << current.bytestr()
				current.clear()
				has_token = false
			}
			i++
			continue
		}
		if ch in [`\n`, `\r`, `;`, `&`, `|`, backtick, `$`, `>`, `<`, `(`, `)`, `{`, `}`] {
			return error('unsafe shell metacharacter outside quotes')
		}
		if ch == `'` || ch == `"` {
			quote = ch
			has_token = true
			i++
			continue
		}
		if ch == `\\` {
			if i + 1 >= cmd.len || cmd[i + 1] in [`\n`, `\r`] {
				return error('invalid trailing backslash')
			}
			current << cmd[i + 1]
			has_token = true
			i += 2
			continue
		}
		current << ch
		has_token = true
		i++
	}
	if quote != 0 {
		return error('unclosed quote in command')
	}
	if has_token {
		tokens << current.bytestr()
	}
	return tokens
}

fn is_safe_accept_edits_gh_api_get(args []string) bool {
	if args.len == 0 {
		return false
	}
	mut has_endpoint := false
	mut skip_next := false
	for idx, tok in args {
		if skip_next {
			skip_next = false
			continue
		}
		low := tok.to_lower()
		// Reject mutation fields, raw stdin/body files, and non-GET HTTP methods.
		if low in ['-f', '--field', '--raw-field', '--input'] || low.starts_with('-f=')
			|| low.starts_with('--field=') || low.starts_with('--raw-field=')
			|| low.starts_with('--input=') || low.starts_with('-f') && low.len > 2 {
			return false
		}
		if low == '-x' || low == '--method' {
			if idx + 1 >= args.len || args[idx + 1].to_lower() != 'get' {
				return false
			}
			skip_next = true
			continue
		}
		if low.starts_with('-x') && low.len > 2 {
			if low[2..] != 'get' {
				return false
			}
			continue
		}
		if low.starts_with('--method=') {
			if low['--method='.len..] != 'get' {
				return false
			}
			continue
		}
		if low in ['-q', '--jq', '-t', '--template', '-h', '--header', '--cache', '--hostname'] {
			if idx + 1 >= args.len {
				return false
			}
			skip_next = true
			continue
		}
		if low.starts_with('-') {
			if low in ['--paginate', '--slurp', '-i', '--include', '--silent', '-s', '--verbose']
				|| low.starts_with('--jq=') || low.starts_with('--template=')
				|| low.starts_with('--header=') || low.starts_with('--cache=')
				|| low.starts_with('--hostname=') {
				continue
			}
			return false
		}
		has_endpoint = true
	}
	return has_endpoint
}

fn is_safe_accept_edits_gh_triage_command(raw_cmd string) bool {
	fields := parse_safe_single_gh_argv(raw_cmd) or { return false }
	if fields.len < 2 {
		return false
	}
	bin := os.file_name(fields[0])
	if bin != 'gh' {
		return false
	}
	sub := fields[1].to_lower()
	action := if fields.len >= 3 { fields[2].to_lower() } else { '' }
	if sub == 'issue' && action in ['list', 'view', 'status', 'comment', 'edit'] {
		if action in ['comment', 'edit'] {
			for tok in fields[3..] {
				low := tok.to_lower()
				if low in ['--body-file', '-f', '--editor', '-e', '--web', '-w']
					|| low.starts_with('--body-file=') {
					return false
				}
			}
		}
		if action == 'edit' {
			// Only allow label/milestone/title/body triage updates via edit, never closing or transferring.
			for tok in fields[3..] {
				low := tok.to_lower()
				if low in ['--remove-assignee', '--state'] || low.starts_with('--state=') {
					return false
				}
			}
		}
		return true
	}
	if sub == 'pr' && action in ['list', 'view', 'status', 'checks', 'diff'] {
		return true
	}
	if sub == 'repo' && action in ['list', 'view'] {
		return true
	}
	if sub == 'label' && action in ['list'] {
		return true
	}
	if sub == 'api' {
		return is_safe_accept_edits_gh_api_get(fields[2..])
	}
	return false
}

fn cli_approval_append_unique_path(mut out []string, raw string) {
	trimmed := raw.trim_space()
	if trimmed.len > 0 && trimmed !in out {
		out << trimmed
	}
}

fn cli_approval_extract_paths_from_map(decoded map[string]json2.Any) []string {
	mut paths := []string{}
	for key in ['file_path', 'path', 'target_file', 'notebook_path', 'directory'] {
		if val := decoded[key] {
			if val is string {
				cli_approval_append_unique_path(mut paths, val as string)
			}
		}
	}
	for arr_key in ['paths', 'directories', 'files'] {
		if arr := decoded[arr_key] {
			if arr is []json2.Any {
				for item in arr {
					if item is string {
						cli_approval_append_unique_path(mut paths, item as string)
					}
				}
			}
		}
	}
	if locs := decoded['_acp_locations'] {
		if locs is []json2.Any {
			for loc in locs {
				if loc is map[string]json2.Any {
					if p := loc['path'] {
						if p is string {
							cli_approval_append_unique_path(mut paths, p as string)
						}
					}
				} else if loc is string {
					cli_approval_append_unique_path(mut paths, loc as string)
				}
			}
		}
	}
	return paths
}

fn cli_approval_extract_commands(input_json string) []string {
	trimmed := input_json.trim_space()
	if trimmed.len == 0 {
		return []string{}
	}
	decoded := json2.decode[map[string]json2.Any](trimmed) or { return []string{} }
	mut cmds := []string{}
	if single := decoded['command'] {
		if single is string {
			t := (single as string).trim_space()
			if t.len > 0 {
				cmds << t
			}
		}
	}
	if multi := decoded['commands'] {
		if multi is []json2.Any {
			for item in multi {
				if item is string {
					t := (item as string).trim_space()
					if t.len > 0 && t !in cmds {
						cmds << t
					}
				}
			}
		}
	}
	if cmds.len == 0 {
		fallback := assistant_cli_map_string(decoded, ['cmd', 'script'])
		if fallback.len > 0 {
			cmds << fallback
		}
	}
	return cmds
}

fn is_acp_path_trust_request(tool_name string, decoded map[string]json2.Any) bool {
	low_name := tool_name.trim_space().to_lower()
	low_title := assistant_cli_map_string(decoded, ['_acp_title', 'title']).to_lower()
	return low_name == 'access paths outside trusted directories'
		|| low_name.contains('outside trusted directories')
		|| low_title == 'access paths outside trusted directories'
		|| low_title.contains('outside trusted directories')
}

fn cli_tool_classify_for_policy(tool_name string, input_json string) (string, string, string) {
	trimmed := tool_name.trim_space()
	lower := trimmed.to_lower()
	decoded := json2.decode[map[string]json2.Any](input_json.trim_space()) or {
		map[string]json2.Any{}
	}
	all_paths := cli_approval_extract_paths_from_map(decoded)
	path_target := if all_paths.len > 0 { all_paths[0] } else { '' }
	cmd_target := assistant_cli_map_string(decoded, ['command', 'cmd', 'script'])
	acp_kind := assistant_cli_map_string(decoded, ['_acp_kind', 'kind']).to_lower()
	if lower in ['read', 'view', 'glob', 'grep', 'ls', 'list', 'find', 'search', 'read_file',
		'list_files', 'list_dir', 'view_file', 'view_file_outline', 'grep_search', 'find_by_name'] {
		return 'read', 'workspace_read_file', path_target
	}
	if lower in ['edit', 'write', 'multiedit', 'notebookedit', 'create', 'patch', 'write_file',
		'edit_file', 'replace_file_content', 'multi_replace_file_content', 'write_to_file',
		'apply_patch'] {
		return 'edit', 'workspace_propose_file_edit', path_target
	}
	if lower in ['bash', 'shell', 'run_command', 'exec', 'terminal', 'execute_command',
		'command_execution'] {
		return 'shell', 'workspace_propose_shell_command', cmd_target
	}
	if acp_kind in ['read', 'search', 'list'] {
		return 'read', 'workspace_read_file', path_target
	}
	if acp_kind in ['edit', 'write', 'create', 'delete', 'move'] {
		return 'edit', 'workspace_propose_file_edit', path_target
	}
	if acp_kind in ['execute', 'bash', 'shell', 'command'] {
		return 'shell', 'workspace_propose_shell_command', cmd_target
	}
	if is_acp_path_trust_request(trimmed, decoded) {
		// Without an explicit read kind, treat directory/path-trust requests as edit-level scope.
		return 'edit', 'workspace_propose_file_edit', path_target
	}
	return 'mcp', trimmed, if path_target.len > 0 { path_target } else { cmd_target }
}

// cli_approval_decider builds the per-turn approval callback for an
// installed-CLI session turn.
fn (app &App) cli_approval_decider(session_id string, request_deadline time.Time, facts &TurnFacts, cancel CliCancelFn) CliApprovalDecisionFn {
	return app.cli_approval_decider_for_turn(session_id, '', request_deadline, facts, cancel)
}

fn (app &App) cli_approval_decider_for_turn(session_id string, turn_permission_mode string, request_deadline time.Time, facts &TurnFacts, cancel CliCancelFn) CliApprovalDecisionFn {
	mut st := app.store
	sess := st.get_session(session_id) or { Session{} }
	eff_perm := if turn_permission_mode.trim_space().len > 0 {
		turn_permission_mode.trim_space()
	} else if sess.permission_mode.trim_space().len > 0 {
		sess.permission_mode.trim_space()
	} else {
		'ask'
	}
	mut allow_rules := []string{}
	mut deny_rules := []string{}
	if perms := sess.permissions {
		allow_rules = perms.allow_tools.clone()
		deny_rules = perms.deny_tools.clone()
	}
	session_dir := sess.directory
	project_roots := if session_dir.len > 0 {
		resolve_authorized_project_roots(app.store, session_dir)
	} else {
		[]string{}
	}
	interactive := os.getenv_opt('VEASEL_CLI_INTERACTIVE_APPROVALS') or { '' } == '1'
	timeout_deadline := time.now().add(cli_approval_timeout())
	wait_deadline := if timeout_deadline < request_deadline {
		timeout_deadline
	} else {
		request_deadline
	}
	return fn [app, session_id, eff_perm, allow_rules, deny_rules, session_dir, project_roots, interactive, wait_deadline, facts, cancel] (request_id string, tool_name string, input_json string) bool {
		mut observed := unsafe { facts }
		// 1. Auto-approve Veasel Assistant MCP bridge tools (respecting plan mode & deny_tools).
		is_asst_mcp, asst_tool := assistant_cli_resolve_mcp_tool(tool_name, input_json)
		if is_asst_mcp {
			if eff_perm == 'plan' && is_veasel_assistant_write_tool(asst_tool) {
				if facts != unsafe { nil } {
					observed.note_approval(asst_tool, 'denied')
				}
				return false
			}
			if rule_deny := evaluate_execution_tool_rules([], deny_rules, asst_tool, '') {
				if rule_deny == .deny {
					if facts != unsafe { nil } {
						observed.note_approval(asst_tool, 'denied')
					}
					return false
				}
			}
			if facts != unsafe { nil } {
				observed.note_approval(asst_tool, 'approved')
			}
			return true
		}

		// 2. Enforce deny_tools and secret-path protections first.
		decoded_map := json2.decode[map[string]json2.Any](input_json.trim_space()) or {
			map[string]json2.Any{}
		}
		path_trust := is_acp_path_trust_request(tool_name, decoded_map)
		tool_class, mapped_tool, target := cli_tool_classify_for_policy(tool_name, input_json)
		all_paths := if tool_class in ['read', 'edit'] {
			cli_approval_extract_paths_from_map(decoded_map)
		} else {
			[]string{}
		}
		all_cmds := if tool_class == 'shell' {
			cli_approval_extract_commands(input_json)
		} else {
			[]string{}
		}
		if tool_class in ['read', 'edit'] {
			if target.len > 0 && cli_approval_path_is_sensitive(target) {
				if facts != unsafe { nil } {
					observed.note_approval(tool_name, 'denied')
				}
				return false
			}
			for p in all_paths {
				if cli_approval_path_is_sensitive(p) {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
			}
		}
		if rule_deny := evaluate_execution_tool_rules([], deny_rules, mapped_tool, target) {
			if rule_deny == .deny {
				if facts != unsafe { nil } {
					observed.note_approval(tool_name, 'denied')
				}
				return false
			}
		}
		for p in all_paths {
			if rule_deny := evaluate_execution_tool_rules([], deny_rules, mapped_tool, p) {
				if rule_deny == .deny {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
			}
		}
		for c in all_cmds {
			if rule_deny := evaluate_execution_tool_rules([], deny_rules, mapped_tool, c) {
				if rule_deny == .deny {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
			}
		}

		// 3. Enforce plan mode: allow scoped workspace reads, deny edits and shells.
		if eff_perm == 'plan' {
			if tool_class == 'read' {
				if path_trust && all_paths.len == 0 {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
				for p in all_paths {
					if !cli_approval_path_within_roots(p, session_dir, project_roots) {
						if facts != unsafe { nil } {
							observed.note_approval(tool_name, 'denied')
						}
						return false
					}
				}
				if facts != unsafe { nil } {
					observed.note_approval(tool_name, 'approved')
				}
				return true
			}
			if facts != unsafe { nil } {
				observed.note_approval(tool_name, 'denied')
			}
			return false
		}

		// 4. Honor explicit session/autopilot allow_tools rules (scoped for file tools).
		if allow_rules.len > 0 {
			if rule_dec := evaluate_execution_tool_rules(allow_rules, deny_rules, mapped_tool,
				target)
			{
				if rule_dec == PermissionDecision.allow {
					if tool_class in ['read', 'edit'] {
						if path_trust && all_paths.len == 0 {
							if facts != unsafe { nil } {
								observed.note_approval(tool_name, 'denied')
							}
							return false
						}
						for p in all_paths {
							if !cli_approval_path_within_roots(p, session_dir, project_roots) {
								if facts != unsafe { nil } {
									observed.note_approval(tool_name, 'denied')
								}
								return false
							}
						}
					}
					if tool_class == 'shell' {
						for c in all_cmds {
							c_dec := evaluate_execution_tool_rules(allow_rules, deny_rules,
								mapped_tool, c) or { PermissionDecision.ask }
							if c_dec != PermissionDecision.allow {
								if facts != unsafe { nil } {
									observed.note_approval(tool_name, 'denied')
								}
								return false
							}
						}
					}
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'approved')
					}
					return true
				}
			}
		}

		// 5. In accept-edits mode, auto-approve workspace-confined read/edit requests
		// and safe non-destructive gh triage commands without waiting for a UI click.
		if eff_perm == 'accept-edits' {
			if tool_class in ['read', 'edit'] {
				if path_trust && all_paths.len == 0 {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
				for p in all_paths {
					if !cli_approval_path_within_roots(p, session_dir, project_roots) {
						if facts != unsafe { nil } {
							observed.note_approval(tool_name, 'denied')
						}
						return false
					}
				}
				if facts != unsafe { nil } {
					observed.note_approval(tool_name, 'approved')
				}
				return true
			}
			if tool_class == 'shell' && all_cmds.len > 0 {
				mut all_safe_gh := true
				for c in all_cmds {
					if !is_safe_accept_edits_gh_triage_command(c) {
						all_safe_gh = false
						break
					}
				}
				if all_safe_gh {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'approved')
					}
					return true
				}
			}
		}

		// 6. Ask mode (or un-matched commands): fail closed unless interactive approvals are active.
		if !interactive {
			if facts != unsafe { nil } {
				observed.note_approval(tool_name, 'denied')
			}
			return false
		}

		mut store := app.store
		approval := store.create_cli_tool_approval(session_id, request_id, tool_name, input_json) or {
			if facts != unsafe { nil } {
				observed.note_approval(tool_name, 'denied')
			}
			return false
		}
		for time.now() < wait_deadline {
			if _ := cli_cancel_reason(cancel) {
				store.expire_cli_tool_approval(approval.id) or {}
				if facts != unsafe { nil } {
					observed.note_approval(tool_name, 'expired')
				}
				return false
			}
			current := store.get_cli_tool_approval(approval.id) or {
				if facts != unsafe { nil } {
					observed.note_approval(tool_name, 'denied')
				}
				return false
			}
			match current.status {
				'approved' {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'approved')
					}
					return true
				}
				'denied', 'expired' {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
				else {}
			}
			time.sleep(200 * time.millisecond)
		}
		store.expire_cli_tool_approval(approval.id) or {}
		if facts != unsafe { nil } {
			observed.note_approval(tool_name, 'expired')
		}
		return false
	}
}

fn assistant_cli_tool_base_name(tool_name string) string {
	trimmed := tool_name.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	if is_veasel_assistant_tool(trimmed) {
		return trimmed
	}
	lower := trimmed.to_lower()
	for prefix in ['mcp__veasel-assistant__', 'mcp__veasel_assistant__', 'veasel-assistant/',
		'veasel-assistant:', 'veasel-assistant_', 'mcp_veasel-assistant_'] {
		if lower.starts_with(prefix) {
			suffix := trimmed[prefix.len..]
			if is_veasel_assistant_tool(suffix) {
				return suffix
			}
		}
	}
	return ''
}

fn assistant_cli_map_string(m map[string]json2.Any, keys []string) string {
	for key in keys {
		if val := m[key] {
			if val is string {
				trimmed := (val as string).trim_space()
				if trimmed.len > 0 {
					return trimmed
				}
			}
		}
	}
	return ''
}

fn assistant_cli_resolve_mcp_tool(tool_name string, input_json string) (bool, string) {
	direct := assistant_cli_tool_base_name(tool_name)
	if direct.len > 0 {
		return true, direct
	}
	lower := tool_name.trim_space().to_lower()
	if lower !in ['call_mcp_tool', 'use_mcp_tool', 'mcp_tool', 'mcp_call_tool'] {
		return false, ''
	}
	trimmed_input := input_json.trim_space()
	if trimmed_input.len == 0 {
		return false, ''
	}
	decoded := json2.decode[map[string]json2.Any](trimmed_input) or { return false, '' }
	mut server_name := assistant_cli_map_string(decoded, ['ServerName', 'server_name', 'serverName',
		'server'])
	mut nested_tool_name := assistant_cli_map_string(decoded, ['ToolName', 'tool_name', 'toolName',
		'name', 'tool'])
	if server_name.len == 0 || nested_tool_name.len == 0 {
		for wrapper_key in ['rawInput', 'raw_input', 'input', 'arguments'] {
			if inner := decoded[wrapper_key] {
				if inner is map[string]json2.Any {
					if server_name.len == 0 {
						server_name = assistant_cli_map_string(inner, ['ServerName', 'server_name',
							'serverName', 'server'])
					}
					if nested_tool_name.len == 0 {
						nested_tool_name = assistant_cli_map_string(inner, ['ToolName', 'tool_name',
							'toolName', 'name', 'tool'])
					}
				}
			}
		}
	}
	if server_name.to_lower().replace('_', '-') != 'veasel-assistant' {
		return false, ''
	}
	resolved := assistant_cli_tool_base_name(nested_tool_name)
	if resolved.len == 0 {
		return false, ''
	}
	return true, resolved
}

fn is_assistant_allowed_cli_tool_name(tool_name string) bool {
	return assistant_cli_tool_base_name(tool_name).len > 0
}

fn is_assistant_write_cli_tool_name(tool_name string) bool {
	base := assistant_cli_tool_base_name(tool_name)
	return base.len > 0 && is_veasel_assistant_write_tool(base)
}

// assistant_cli_approval_decider auto-approves ONLY veasel_* / veasel-assistant
// MCP tools (respecting plan_mode for write tools) and fail-closed denies all
// native CLI file/bash/edit tools.
fn (app &App) assistant_cli_approval_decider(plan_mode bool, facts &TurnFacts) CliApprovalDecisionFn {
	return fn [plan_mode, facts] (request_id string, tool_name string, input_json string) bool {
		mut observed := unsafe { facts }
		allowed, resolved_name := assistant_cli_resolve_mcp_tool(tool_name, input_json)
		if allowed {
			if plan_mode && is_veasel_assistant_write_tool(resolved_name) {
				if facts != unsafe { nil } {
					observed.note_approval(resolved_name, 'denied')
				}
				return false
			}
			if facts != unsafe { nil } {
				observed.note_approval(resolved_name, 'approved')
			}
			return true
		}
		if facts != unsafe { nil } {
			observed.note_approval(tool_name, 'denied')
		}
		return false
	}
}
