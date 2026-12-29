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
		if seg in ['.git', '.ssh', '.gnupg', '.aws', '.audit-private'] {
			return true
		}
		if seg == '.env' || seg.starts_with('.env.') {
			return true
		}
		if seg in ['api-token', 'session-secret', 'master.key', 'credentials.json', 'auth.json',
			'oauth_creds.json', 'secrets.json', '.netrc', '.npmrc', '.pypirc', 'id_rsa', 'id_ed25519',
			'id_ecdsa'] {
			return true
		}
	}
	return false
}

fn cli_approval_is_copilot_tmp_file(raw_path string) bool {
	trimmed := raw_path.trim_space()
	if trimmed.len == 0 || trimmed.contains('\0') {
		return false
	}
	for seg in trimmed.replace('\\', '/').split('/') {
		if seg == '..' {
			return false
		}
	}
	if cli_approval_path_is_sensitive(trimmed) {
		return false
	}
	tmp_base := os.temp_dir().trim_right('/')
	mut prefixes := ['/tmp/copilot-']
	if tmp_base.len > 0 && tmp_base != '/tmp' {
		prefixes << tmp_base + '/copilot-'
	}
	mut matched_prefix := false
	for p in prefixes {
		if trimmed.starts_with(p) {
			matched_prefix = true
			break
		}
	}
	if !matched_prefix {
		return false
	}
	resolved := cli_approval_resolve_candidate_path(trimmed) or { return false }
	if cli_approval_path_is_sensitive(resolved) {
		return false
	}
	for p in prefixes {
		if resolved.starts_with(p) {
			return true
		}
	}
	if tmp_base.len > 0 {
		real_tmp := os.real_path(tmp_base)
		if real_tmp.len > 0 && resolved.starts_with(real_tmp.trim_right('/') + '/copilot-') {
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
		ep := low.trim_left('/')
		if ep == 'user' || ep.starts_with('user/') {
			if ep !in ['user', 'user/orgs', 'user/repos'] {
				return false
			}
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
	if sub == 'release' && action in ['list', 'view'] {
		return true
	}
	if sub == 'label' && action in ['list'] {
		return true
	}
	if sub == 'auth' && action == 'status' {
		return true
	}
	if sub == 'api' {
		return is_safe_accept_edits_gh_api_get(fields[2..])
	}
	return false
}

fn is_safe_plan_gh_triage_command(raw_cmd string) bool {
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
	if sub == 'issue' && action in ['list', 'view', 'status'] {
		return true
	}
	if sub == 'pr' && action in ['list', 'view', 'status', 'checks', 'diff'] {
		return true
	}
	if sub == 'repo' && action in ['list', 'view'] {
		return true
	}
	if sub == 'release' && action in ['list', 'view'] {
		return true
	}
	if sub == 'label' && action in ['list'] {
		return true
	}
	if sub == 'auth' && action == 'status' {
		return true
	}
	if sub == 'api' {
		return is_safe_accept_edits_gh_api_get(fields[2..])
	}
	return false
}

struct SafeShellAtom {
	kind                  string // word|sep|pipe|and|or|redir
	text                  string
	quoted                bool
	single_quoted         bool
	vars                  []string
	substs                []string
	has_unsafe_var_concat bool
}

fn is_shell_ident_start(ch u8) bool {
	return (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || ch == `_`
}

fn is_shell_ident_char(ch u8) bool {
	return is_shell_ident_start(ch) || (ch >= `0` && ch <= `9`)
}

fn consume_safe_shell_param_expansion(cmd string, dollar_pos int) !(string, int) {
	// Expects `${ident}` or trailing-slash trim `${ident%/}` / `${ident%%/}`.
	// Rejects arbitrary prefix/suffix pattern slicing that could strip decoy suffixes/prefixes.
	mut end := dollar_pos + 2
	if end >= cmd.len || !is_shell_ident_start(cmd[end]) {
		return error('unsafe parameter expansion')
	}
	ident_start := end
	for end < cmd.len && is_shell_ident_char(cmd[end]) {
		end++
	}
	vname := cmd[ident_start..end]
	if end >= cmd.len {
		return error('unclosed parameter expansion')
	}
	if cmd[end] == `}` {
		return vname, end + 1
	}
	if cmd[end] != `%` {
		return error('unsafe parameter expansion modifier')
	}
	end++
	if end < cmd.len && cmd[end] == `%` {
		end++
	}
	if end + 1 >= cmd.len || cmd[end] != `/` || cmd[end + 1] != `}` {
		return error('unsafe parameter expansion pattern')
	}
	return vname, end + 2
}

fn consume_safe_cmd_subst(cmd string, dollar_pos int) !(string, int) {
	// Expects non-nested `$(...)`; rejects `$((...))`, backticks, nested `$(`, and unclosed parens.
	if dollar_pos + 2 >= cmd.len || cmd[dollar_pos + 1] != `(` {
		return error('expected command substitution')
	}
	if cmd[dollar_pos + 2] == `(` {
		return error('arithmetic expansion is disallowed')
	}
	backtick := u8(0x60)
	mut k := dollar_pos + 2
	mut depth := 1
	mut q := u8(0)
	for k < cmd.len {
		ch := cmd[k]
		if ch == `\0` {
			return error('nul byte in command substitution')
		}
		if q == `'` {
			if ch == `'` {
				q = 0
			}
			k++
			continue
		}
		if q == `"` {
			if ch == `"` {
				q = 0
				k++
				continue
			}
			if ch == `\\` && k + 1 < cmd.len {
				k += 2
				continue
			}
			if ch == backtick || (ch == `$` && k + 1 < cmd.len && cmd[k + 1] == `(`) {
				return error('nested command substitution is disallowed')
			}
			k++
			continue
		}
		if ch == backtick || (ch == `$` && k + 1 < cmd.len && cmd[k + 1] == `(`) {
			return error('nested command substitution is disallowed')
		}
		if ch == `'` || ch == `"` {
			q = ch
			k++
			continue
		}
		if ch == `\\` && k + 1 < cmd.len {
			k += 2
			continue
		}
		if ch == `(` {
			depth++
		} else if ch == `)` {
			depth--
			if depth == 0 {
				inner := cmd[dollar_pos + 2..k].trim_space()
				if inner.len == 0 {
					return error('empty command substitution')
				}
				return inner, k + 1
			}
		}
		k++
	}
	return error('unclosed command substitution')
}

fn tokenize_safe_shell_stream(raw_cmd string) ![]SafeShellAtom {
	cmd := raw_cmd.trim_space()
	if cmd.len == 0 || cmd.len > 8192 || cmd.contains('\0') {
		return error('empty or oversized shell command')
	}
	backtick := u8(0x60)
	mut atoms := []SafeShellAtom{}
	mut cur := []u8{}
	mut vars := []string{}
	mut substs := []string{}
	mut has_word := false
	mut quoted := false
	mut single_quoted := false
	mut has_unsafe_var_concat := false
	mut just_ended_var := false
	mut quote := u8(0)
	mut i := 0
	for i < cmd.len {
		ch := cmd[i]
		if quote == `'` {
			if ch == `'` {
				quote = 0
			} else {
				if just_ended_var {
					if ch !in [`/`, ` `, `\t`] {
						has_unsafe_var_concat = true
					}
					just_ended_var = false
				}
				cur << ch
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
					if just_ended_var {
						if next !in [`/`, ` `, `\t`] {
							has_unsafe_var_concat = true
						}
						just_ended_var = false
					}
					cur << next
					i += 2
					continue
				}
				if next in [`\n`, `\r`] {
					i += 2
					continue
				}
				if just_ended_var {
					has_unsafe_var_concat = true
					just_ended_var = false
				}
				cur << ch
				if next !in [`/`, ` `, `\t`] {
					// Escaped non-separator char cannot precede var cleanly anyway.
				}
				cur << next
				i += 2
				continue
			}
			if ch == backtick {
				return error('backtick inside double quotes is disallowed')
			}
			if ch == `$` {
				if just_ended_var {
					has_unsafe_var_concat = true
				} else if cur.len > 0 && cur[cur.len - 1] !in [`/`, ` `, `\t`] {
					has_unsafe_var_concat = true
				}
				if i + 1 >= cmd.len {
					return error('dangling $ inside double quotes')
				}
				if cmd[i + 1] == `{` {
					vname, next_i := consume_safe_shell_param_expansion(cmd, i)!
					if vname !in vars {
						vars << vname
					}
					cur << cmd[i..next_i].bytes()
					just_ended_var = true
					i = next_i
					continue
				}
				if cmd[i + 1] == `(` {
					inner, next_i := consume_safe_cmd_subst(cmd, i)!
					substs << inner
					cur << cmd[i..next_i].bytes()
					just_ended_var = true
					i = next_i
					continue
				}
				if !is_shell_ident_start(cmd[i + 1]) {
					return error('command substitution or special variable is disallowed')
				}
				mut end := i + 2
				for end < cmd.len && is_shell_ident_char(cmd[end]) {
					end++
				}
				vname := cmd[i + 1..end]
				if vname !in vars {
					vars << vname
				}
				cur << cmd[i..end].bytes()
				just_ended_var = true
				i = end
				continue
			}
			if just_ended_var {
				if ch !in [`/`, ` `, `\t`] {
					has_unsafe_var_concat = true
				}
				just_ended_var = false
			}
			cur << ch
			i++
			continue
		}
		// Unquoted mode.
		if ch in [` `, `\t`] {
			if has_word {
				atoms << SafeShellAtom{
					kind:                  'word'
					text:                  cur.bytestr()
					quoted:                quoted
					single_quoted:         single_quoted
					vars:                  vars.clone()
					substs:                substs.clone()
					has_unsafe_var_concat: has_unsafe_var_concat
				}
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
			}
			i++
			continue
		}
		if ch in [`;`, `\n`, `\r`] {
			if has_word {
				atoms << SafeShellAtom{
					kind:                  'word'
					text:                  cur.bytestr()
					quoted:                quoted
					single_quoted:         single_quoted
					vars:                  vars.clone()
					substs:                substs.clone()
					has_unsafe_var_concat: has_unsafe_var_concat
				}
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
			}
			atoms << SafeShellAtom{
				kind: 'sep'
				text: ';'
			}
			i++
			continue
		}
		if ch == `|` {
			if has_word {
				atoms << SafeShellAtom{
					kind:                  'word'
					text:                  cur.bytestr()
					quoted:                quoted
					single_quoted:         single_quoted
					vars:                  vars.clone()
					substs:                substs.clone()
					has_unsafe_var_concat: has_unsafe_var_concat
				}
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
			}
			if i + 1 < cmd.len && cmd[i + 1] == `|` {
				atoms << SafeShellAtom{
					kind: 'or'
					text: '||'
				}
				i += 2
			} else {
				atoms << SafeShellAtom{
					kind: 'pipe'
					text: '|'
				}
				i++
			}
			continue
		}
		if ch == `&` {
			if !has_word && i + 1 < cmd.len && cmd[i + 1] == `&` {
				atoms << SafeShellAtom{
					kind: 'and'
					text: '&&'
				}
				i += 2
				continue
			}
			if has_word && i + 1 < cmd.len && cmd[i + 1] == `&` {
				atoms << SafeShellAtom{
					kind:                  'word'
					text:                  cur.bytestr()
					quoted:                quoted
					single_quoted:         single_quoted
					vars:                  vars.clone()
					substs:                substs.clone()
					has_unsafe_var_concat: has_unsafe_var_concat
				}
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
				atoms << SafeShellAtom{
					kind: 'and'
					text: '&&'
				}
				i += 2
				continue
			}
			if !has_word && cmd[i..].starts_with('&>/dev/null') {
				atoms << SafeShellAtom{
					kind: 'redir'
					text: '&>/dev/null'
				}
				i += '&>/dev/null'.len
				continue
			}
			return error('background & is disallowed')
		}
		if ch == `>` {
			prefix := if has_word { cur.bytestr() } else { '' }
			if prefix in ['', '1', '2'] && cmd[i..].starts_with('>/dev/null') {
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
				atoms << SafeShellAtom{
					kind: 'redir'
					text: '${prefix}>/dev/null'
				}
				i += '>/dev/null'.len
				continue
			}
			if prefix == '2' && cmd[i..].starts_with('>&1') {
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
				atoms << SafeShellAtom{
					kind: 'redir'
					text: '2>&1'
				}
				i += '>&1'.len
				continue
			}
			if prefix == '1' && cmd[i..].starts_with('>&2') {
				cur.clear()
				vars.clear()
				substs.clear()
				has_word = false
				quoted = false
				single_quoted = false
				has_unsafe_var_concat = false
				just_ended_var = false
				atoms << SafeShellAtom{
					kind: 'redir'
					text: '1>&2'
				}
				i += '>&2'.len
				continue
			}
			return error('file output redirection is disallowed')
		}
		if ch in [backtick, `<`, `(`, `)`, `{`, `}`] {
			return error('unsafe shell metacharacter outside quotes')
		}
		if ch == `$` {
			if just_ended_var {
				has_unsafe_var_concat = true
			} else if cur.len > 0 && cur[cur.len - 1] !in [`/`, ` `, `\t`] {
				has_unsafe_var_concat = true
			}
			if i + 1 >= cmd.len {
				return error('dangling $')
			}
			if cmd[i + 1] == `{` {
				vname, next_i := consume_safe_shell_param_expansion(cmd, i)!
				if vname !in vars {
					vars << vname
				}
				cur << cmd[i..next_i].bytes()
				has_word = true
				just_ended_var = true
				i = next_i
				continue
			}
			if cmd[i + 1] == `(` {
				inner, next_i := consume_safe_cmd_subst(cmd, i)!
				substs << inner
				cur << cmd[i..next_i].bytes()
				has_word = true
				just_ended_var = true
				i = next_i
				continue
			}
			if !is_shell_ident_start(cmd[i + 1]) {
				return error('command substitution or special variable is disallowed')
			}
			mut end := i + 2
			for end < cmd.len && is_shell_ident_char(cmd[end]) {
				end++
			}
			vname := cmd[i + 1..end]
			if vname !in vars {
				vars << vname
			}
			cur << cmd[i..end].bytes()
			has_word = true
			just_ended_var = true
			i = end
			continue
		}
		if ch == `'` {
			quote = `'`
			has_word = true
			quoted = true
			single_quoted = true
			i++
			continue
		}
		if ch == `"` {
			quote = `"`
			has_word = true
			quoted = true
			i++
			continue
		}
		if ch == `\\` {
			if i + 1 >= cmd.len || cmd[i + 1] in [`\n`, `\r`] {
				return error('invalid trailing backslash')
			}
			if just_ended_var {
				if cmd[i + 1] !in [`/`, ` `, `\t`] {
					has_unsafe_var_concat = true
				}
				just_ended_var = false
			}
			cur << cmd[i + 1]
			has_word = true
			i += 2
			continue
		}
		if just_ended_var {
			if ch !in [`/`, ` `, `\t`] {
				has_unsafe_var_concat = true
			}
			just_ended_var = false
		}
		cur << ch
		has_word = true
		i++
	}
	if quote != 0 {
		return error('unclosed quote in command')
	}
	if has_word {
		atoms << SafeShellAtom{
			kind:                  'word'
			text:                  cur.bytestr()
			quoted:                quoted
			single_quoted:         single_quoted
			vars:                  vars.clone()
			substs:                substs.clone()
			has_unsafe_var_concat: has_unsafe_var_concat
		}
	}
	return atoms
}

fn is_safe_shell_loop_var_name(name string) bool {
	if name.len == 0 || !is_shell_ident_start(name[0]) {
		return false
	}
	for ch in name {
		if !is_shell_ident_char(ch) {
			return false
		}
	}
	return true
}

fn is_safe_for_loop_item_word(atom SafeShellAtom, session_dir string, project_roots []string) bool {
	if atom.vars.len > 0 || atom.substs.len > 0 || atom.has_unsafe_var_concat {
		return false
	}
	w := atom.text.trim_space()
	if w.len == 0 || w.contains('\0') || w.starts_with('~') || w.starts_with('-')
		|| w.contains('=') {
		return false
	}
	for seg in w.replace('\\', '/').split('/') {
		if seg == '..' {
			return false
		}
	}
	if cli_approval_path_is_sensitive(w) {
		return false
	}
	if os.is_abs_path(w) {
		clean_glob := w.trim_right('*').trim_right('/')
		if clean_glob.len == 0 {
			return false
		}
		return cli_approval_path_within_roots(clean_glob, session_dir, project_roots)
	}
	for ch in w {
		if ch in [`;`, `&`, `|`, `>`, `<`, `(`, `)`, `{`, `}`, `$`] {
			return false
		}
	}
	return true
}

fn is_safe_shell_path_arg(atom SafeShellAtom, loop_vars map[string]bool, session_dir string, project_roots []string, allow_copilot_tmp bool, allow_git_dir_probe bool) bool {
	t := atom.text.trim_space()
	if t.len == 0 || t.contains('\0') {
		return false
	}
	for v in atom.vars {
		if v !in loop_vars {
			return false
		}
	}
	if t in ['.', './', '*', '*/', './*', '-', '/dev/null'] {
		return true
	}
	for seg in t.replace('\\', '/').split('/') {
		if seg == '..' {
			return false
		}
	}
	if t.starts_with('~') {
		return false
	}
	norm := t.replace('\\', '/').trim_right('/')
	if allow_git_dir_probe && (norm == '.git' || norm.ends_with('/.git')) {
		prefix := if norm == '.git' { '.' } else { norm[..norm.len - '/.git'.len] }
		if prefix.len == 0 {
			return false
		}
		if atom.vars.len > 0 {
			return !cli_approval_path_is_sensitive(prefix)
		}
		return cli_approval_path_within_roots(prefix, session_dir, project_roots)
	}
	if cli_approval_path_is_sensitive(t) {
		return false
	}
	if atom.vars.len > 0 {
		// Relative or loop-bound prefix paths without traversal or sensitive segments are confined
		// when loop variables are strictly bound to safe workspace items.
		if os.is_abs_path(t) {
			return false
		}
		return true
	}
	if allow_copilot_tmp && cli_approval_is_copilot_tmp_file(t) {
		return true
	}
	// Strip simple trailing glob characters (e.g. vulpi/*.md) when checking root containment.
	if t.contains('*') || t.contains('?') {
		if os.is_abs_path(t) {
			dir_part := os.dir(t)
			return cli_approval_path_within_roots(dir_part, session_dir, project_roots)
		}
		dir_part := os.dir(t)
		if dir_part == '.' || dir_part == '' {
			return true
		}
		return cli_approval_path_within_roots(dir_part, session_dir, project_roots)
	}
	return cli_approval_path_within_roots(t, session_dir, project_roots)
}

fn is_safe_readonly_sed_script(expr string) bool {
	trimmed := expr.trim_space()
	if trimmed.len == 0 || trimmed.len > 256 {
		return false
	}
	for part in trimmed.split(';') {
		p := part.trim_space()
		if p.len == 0 {
			continue
		}
		// Allow line/range print/delete/quit such as "1,20p", "5p", "$p".
		if p.ends_with('p') || p.ends_with('d') || p.ends_with('q') {
			body := p[..p.len - 1]
			mut simple_addr := true
			for ch in body {
				if !((ch >= `0` && ch <= `9`) || ch in [`,`, `$`, ` `]) {
					simple_addr = false
					break
				}
			}
			if simple_addr {
				return true
			}
		}
		return false
	}
	return false
}

fn is_safe_readonly_awk_program(expr string) bool {
	low := expr.to_lower()
	if low.contains('system') || low.contains('getline') || low.contains('|')
		|| low.contains('>') {
		return false
	}
	return true
}

fn is_safe_readonly_git_command(tokens []SafeShellAtom, loop_vars map[string]bool, session_dir string, project_roots []string) bool {
	if tokens.len < 2 {
		return false
	}
	mut idx := 1
	for idx < tokens.len {
		tok := tokens[idx].text
		if tokens[idx].vars.len > 0 && tok != '-C' {
			return false
		}
		if tok == '--no-pager' || tok == '--literal-pathspecs' {
			idx++
			continue
		}
		if tok == '-C' {
			if idx + 1 >= tokens.len {
				return false
			}
			if !is_safe_shell_path_arg(tokens[idx + 1], loop_vars, session_dir, project_roots,
				false, false) {
				return false
			}
			idx += 2
			continue
		}
		if tok.starts_with('-C') && tok.len > 2 {
			if tokens[idx].vars.len > 0 {
				return false
			}
			dir_atom := SafeShellAtom{
				kind: 'word'
				text: tok[2..]
				vars: tokens[idx].vars
			}
			if !is_safe_shell_path_arg(dir_atom, loop_vars, session_dir, project_roots,
				false, false) {
				return false
			}
			idx++
			continue
		}
		if tok.starts_with('-') {
			return false
		}
		break
	}
	if idx >= tokens.len || tokens[idx].vars.len > 0 {
		return false
	}
	sub := tokens[idx].text.to_lower()
	rest := tokens[idx + 1..]
	for arg in rest {
		if arg.vars.len > 0 && arg.text.starts_with('-') {
			return false
		}
		if cli_approval_path_is_sensitive(arg.text) {
			return false
		}
		low := arg.text.to_lower()
		if low in ['--ext-diff', '--textconv', '--exec'] || low.starts_with('--output=')
			|| low.starts_with('--upload-pack=') || low.starts_with('--receive-pack=') {
			return false
		}
	}
	match sub {
		'status', 'log', 'rev-parse', 'show', 'diff', 'ls-files', 'describe', 'ls-remote' {
			return true
		}
		'fetch' {
			mut has_dry_run := false
			for arg in rest {
				low := arg.text.to_lower()
				if low == '--dry-run' {
					has_dry_run = true
					continue
				}
				if low in ['-f', '--force', '-p', '--prune', '--prune-tags', '-u', '--update-head-ok',
					'--write-fetch-head', '--recurse-submodules']
					|| arg.text == '-P' || low.starts_with('--refmap')
					|| low.starts_with('--recurse-submodules=') || low.contains(':') {
					return false
				}
			}
			return has_dry_run
		}
		'branch' {
			for arg in rest {
				low := arg.text.to_lower()
				if low in ['-d', '-m', '-c', '-f', '--delete', '--move', '--copy', '--force',
					'--set-upstream-to', '--unset-upstream', '--edit-description']
					|| arg.text in ['-D', '-M', '-C'] || low.starts_with('--set-upstream-to=') {
					return false
				}
			}
			return true
		}
		'tag' {
			for arg in rest {
				low := arg.text.to_lower()
				if low in ['-d', '--delete', '-a', '-s', '-u', '-f', '--force', '--sign', '-m'] {
					return false
				}
			}
			return true
		}
		'remote' {
			if rest.len == 0 {
				return true
			}
			if rest[0].vars.len > 0 {
				return false
			}
			first := rest[0].text.to_lower()
			return first in ['-v', '--verbose', 'show', 'get-url']
		}
		'config' {
			if rest.len == 2 && rest[0].vars.len == 0 && rest[1].vars.len == 0
				&& rest[0].text in ['--get', '--get-all'] {
				key := rest[1].text.to_lower()
				return key.starts_with('remote.') && key.ends_with('.url')
			}
			return false
		}
		else {
			return false
		}
	}
}

fn shell_quote_token_for_gh(tok string) string {
	return "'" + tok.replace("'", "'\\''") + "'"
}

fn replace_safe_shell_loop_vars(raw string, loop_vars map[string]bool) ?string {
	mut out := []u8{cap: raw.len}
	mut i := 0
	for i < raw.len {
		if raw[i] == `$` && i + 1 < raw.len {
			if raw[i + 1] == `{` {
				vname, next_i := consume_safe_shell_param_expansion(raw, i) or { return none }
				if vname !in loop_vars {
					return none
				}
				out << 'repo_item'.bytes()
				i = next_i
				continue
			}
			if is_shell_ident_start(raw[i + 1]) {
				mut end := i + 2
				for end < raw.len && is_shell_ident_char(raw[end]) {
					end++
				}
				vname := raw[i + 1..end]
				if vname !in loop_vars {
					return none
				}
				out << 'repo_item'.bytes()
				i = end
				continue
			}
		}
		out << raw[i]
		i++
	}
	return out.bytestr()
}

fn is_safe_gh_api_var_endpoint(raw string) bool {
	ep := raw.trim_space().trim_left('/')
	if ep.len == 0 {
		return false
	}
	segs := ep.split('/')
	if segs.len < 2 || segs[0].contains('$') {
		return false
	}
	prefix := segs[0].to_lower()
	match prefix {
		'repos' {
			return segs.len >= 3 && segs[1].len > 0 && !segs[1].contains('$') && segs[2].len > 0
		}
		'orgs', 'users' {
			return segs[1].len > 0 && (segs.len == 2 || !segs[1].contains('$'))
		}
		else {
			return false
		}
	}
}

fn is_safe_shell_gh_clause(tokens []SafeShellAtom, loop_vars map[string]bool, allow_gh_mutations bool) bool {
	if tokens.len < 2 || tokens[1].vars.len > 0 {
		return false
	}
	sub := tokens[1].text.to_lower()
	if sub != 'api' && tokens.len >= 3 && tokens[2].vars.len > 0 {
		return false
	}
	mut expect_flag_val := false
	mut expect_repo_val := false
	for idx := 2; idx < tokens.len; idx++ {
		tok := tokens[idx]
		if expect_flag_val {
			if tok.vars.len > 0 {
				return false
			}
			expect_flag_val = false
			continue
		}
		if expect_repo_val {
			expect_repo_val = false
			continue
		}
		low := tok.text.to_lower()
		if tok.text.starts_with('-') {
			if tok.vars.len > 0 {
				return false
			}
			if low in ['-r', '--repo'] {
				expect_repo_val = true
			} else if low in ['-q', '--jq', '-t', '--template', '-h', '--header', '--cache',
				'--hostname', '-x', '--method', '--state', '--limit', '-l', '--label', '--assignee',
				'--author', '--search', '-s', '--body', '-b', '--title'] {
				expect_flag_val = true
			}
			continue
		}
		if sub == 'api' && tok.vars.len > 0 && !is_safe_gh_api_var_endpoint(tok.text) {
			return false
		}
	}
	mut parts := []string{cap: tokens.len}
	for tok in tokens {
		mut text := tok.text
		if tok.vars.len > 0 {
			text = replace_safe_shell_loop_vars(text, loop_vars) or { return false }
		}
		parts << shell_quote_token_for_gh(text)
	}
	reconstructed := parts.join(' ')
	if allow_gh_mutations {
		return is_safe_accept_edits_gh_triage_command(reconstructed)
	}
	return is_safe_plan_gh_triage_command(reconstructed)
}

fn is_safe_shell_simple_command(raw_tokens []SafeShellAtom, loop_vars map[string]bool, session_dir string, project_roots []string, allow_gh_mutations bool, copilot_tmp_only bool, in_loop bool, depth int, gh_only_mode bool) bool {
	mut tokens := []SafeShellAtom{cap: raw_tokens.len}
	for tok in raw_tokens {
		if tok.kind == 'redir' {
			continue
		}
		tokens << tok
	}
	if tokens.len == 0 {
		return true
	}
	for tok in tokens {
		if tok.has_unsafe_var_concat {
			return false
		}
		for v in tok.vars {
			if v !in loop_vars {
				return false
			}
		}
	}
	cmd_raw := tokens[0].text
	if cmd_raw.contains('=') || tokens[0].vars.len > 0 || tokens[0].substs.len > 0 {
		return false
	}
	if cmd_raw.contains('/') && !cmd_raw.starts_with('/bin/') && !cmd_raw.starts_with('/usr/bin/') {
		return false
	}
	bin := os.file_name(cmd_raw)
	if gh_only_mode && bin !in ['gh', 'echo', 'printf', 'true', 'false', ':'] {
		return false
	}
	mut has_substs := false
	for tok in tokens {
		if tok.substs.len > 0 {
			has_substs = true
			break
		}
	}
	if has_substs {
		if copilot_tmp_only || gh_only_mode || depth >= 3 || bin in ['gh', 'sed', 'awk'] {
			return false
		}
		for tok in tokens {
			for sub_cmd in tok.substs {
				sub_atoms := tokenize_safe_shell_stream(sub_cmd) or { return false }
				if sub_atoms.len == 0 || sub_atoms.any(it.substs.len > 0) {
					return false
				}
				if !validate_safe_shell_atoms(sub_atoms, loop_vars, session_dir, project_roots,
					false, false, in_loop, depth + 1, false) {
					return false
				}
			}
		}
	}
	if copilot_tmp_only {
		if bin !in ['cat', 'head', 'tail', 'jq', 'grep', 'rg', 'wc'] {
			return false
		}
		mut skip_next := false
		mut skipped_expr := bin !in ['jq', 'grep', 'rg']
		mut has_tmp_file := false
		for idx := 1; idx < tokens.len; idx++ {
			if skip_next {
				skip_next = false
				continue
			}
			t := tokens[idx].text
			if t.starts_with('-') && t != '-' {
				low := t.to_lower()
				if low in ['-f', '--file', '--from-file', '--rawfile', '--slurpfile', '--pre',
					'--pre-glob', '--exclude-from', '--ignore-file', '--follow'] {
					return false
				}
				if bin in ['head', 'tail'] && low in ['-n', '-c'] {
					skip_next = true
				} else if bin in ['grep', 'rg'] && low in ['-e', '--regexp', '-m', '--max-count',
					'-a', '-b', '-c'] {
					if low in ['-e', '--regexp'] {
						skipped_expr = true
					}
					skip_next = true
				}
				continue
			}
			if !skipped_expr {
				skipped_expr = true
				continue
			}
			if !cli_approval_is_copilot_tmp_file(t) {
				return false
			}
			has_tmp_file = true
		}
		return has_tmp_file || bin == 'jq'
	}
	match bin {
		'true', 'false', ':' {
			return true
		}
		'continue', 'break' {
			if !in_loop || tokens.len > 2 {
				return false
			}
			if tokens.len == 2 {
				n := tokens[1].text.int()
				if n <= 0 {
					return false
				}
			}
			return true
		}
		'[', 'test' {
			mut end := tokens.len
			if bin == '[' {
				if tokens.len < 2 || tokens[tokens.len - 1].text != ']' || tokens[tokens.len - 1].vars.len > 0 {
					return false
				}
				end = tokens.len - 1
			}
			for idx := 1; idx < end; idx++ {
				tok := tokens[idx]
				if tok.text in ['-d', '-f', '-e', '-r', '-s', '-L', '-z', '-n', '!', '=', '!=',
					'-eq', '-ne', '-lt', '-le', '-gt', '-ge'] {
					if tok.vars.len > 0 {
						return false
					}
					continue
				}
				if tok.vars.len > 0 && tok.text.starts_with('-') {
					return false
				}
				prev := if idx > 1 { tokens[idx - 1].text } else { '' }
				allow_git_probe := prev in ['-d', '-e', '-L']
				if prev in ['-d', '-f', '-e', '-r', '-s', '-L'] {
					if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
						true, allow_git_probe) {
						return false
					}
				}
			}
			return true
		}
		'echo', 'printf', 'pwd', 'basename', 'dirname' {
			for tok in tokens[1..] {
				if tok.text.starts_with('/') && tok.text != '/dev/null'
					&& !tok.text.starts_with('===') {
					if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
						true, false) {
						return false
					}
				}
			}
			return true
		}
		'wc', 'tr', 'sort', 'uniq', 'cut' {
			for tok in tokens[1..] {
				if tok.text.starts_with('-') && tok.text != '-' {
					if tok.vars.len > 0 || tok.text.to_lower().starts_with('--files0-from') {
						return false
					}
					continue
				}
				if bin == 'tr' || bin == 'cut' {
					// Positional charset/delimiter args are non-paths unless path-like.
					if tok.text.contains('/') && !is_safe_shell_path_arg(tok, loop_vars,
						session_dir, project_roots, true, false) {
						return false
					}
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					true, false) {
					return false
				}
			}
			return true
		}
		'ls', 'stat', 'readlink', 'realpath', 'cat', 'head', 'tail' {
			mut skip_next := false
			for tok in tokens[1..] {
				if skip_next {
					if tok.vars.len > 0 {
						return false
					}
					skip_next = false
					continue
				}
				if tok.text.starts_with('-') && tok.text != '-' {
					if tok.vars.len > 0 {
						return false
					}
					low := tok.text.to_lower()
					if bin == 'tail' && (low == '-f' || low == '--follow') {
						return false
					}
					if bin in ['head', 'tail'] && low in ['-n', '-c'] {
						skip_next = true
					}
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					true, false) {
					return false
				}
			}
			return true
		}
		'find' {
			mut in_predicates := false
			for tok in tokens[1..] {
				low := tok.text.to_lower()
				if low in ['-exec', '-execdir', '-ok', '-okdir', '-delete', '-fls', '-fprint',
					'-fprint0', '-fprintf'] {
					return false
				}
				if !in_predicates && (tok.text.starts_with('-') || tok.text in ['!', '(']) {
					if tok.vars.len > 0 {
						return false
					}
					in_predicates = true
				}
				if in_predicates {
					if tok.vars.len > 0 {
						return false
					}
					if tok.text.starts_with('-') && low !in ['-maxdepth', '-mindepth', '-name',
						'-iname', '-path', '-ipath', '-type', '-size', '-empty', '-readable',
						'-writable', '-executable', '-newer', '-mtime', '-mmin', '-ctime', '-atime',
						'-links', '-samefile', '-l', '-h', '-p', '-xdev', '-mount', '-not', '-and',
						'-or', '-a', '-o', '-print', '-print0', '-ls', '-prune', '-true', '-false',
						'-quit', '-regex', '-iregex', '-regextype', '-follow'] {
						return false
					}
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					false, false) {
					return false
				}
			}
			return true
		}
		'grep', 'rg' {
			mut has_explicit_pattern := false
			mut seen_pattern := false
			mut skip_next := false
			for tok in tokens[1..] {
				if skip_next {
					if tok.vars.len > 0 {
						return false
					}
					skip_next = false
					continue
				}
				low := tok.text.to_lower()
				if tok.text.starts_with('-') && tok.text != '-' {
					if tok.vars.len > 0 {
						return false
					}
					if low in ['-f', '--file', '--pre', '--pre-glob', '--exclude-from', '--ignore-file'] || low.starts_with('--file=')
						|| low.starts_with('--pre=') || low.starts_with('--exclude-from=') {
						return false
					}
					if low in ['-e', '--regexp'] {
						has_explicit_pattern = true
						seen_pattern = true
						skip_next = true
					} else if low in ['-m', '--max-count', '-g', '--glob', '-t', '--type', '-A',
						'-B', '-C', '--after-context', '--before-context', '--context'] {
						skip_next = true
					}
					continue
				}
				if !has_explicit_pattern && !seen_pattern {
					seen_pattern = true
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					true, false) {
					return false
				}
			}
			return true
		}
		'jq' {
			mut seen_filter := false
			mut skip_next := false
			for tok in tokens[1..] {
				if skip_next {
					if tok.vars.len > 0 {
						return false
					}
					skip_next = false
					continue
				}
				low := tok.text.to_lower()
				if tok.text.starts_with('-') && tok.text != '-' {
					if tok.vars.len > 0 {
						return false
					}
					if low in ['-f', '--from-file', '--rawfile', '--slurpfile', '-L']
						|| low.starts_with('--from-file=') || low.starts_with('--rawfile=')
						|| low.starts_with('--slurpfile=') {
						return false
					}
					if low in ['--arg', '--argjson'] {
						skip_next = true
					}
					continue
				}
				if !seen_filter {
					if tok.vars.len > 0 {
						return false
					}
					seen_filter = true
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					true, false) {
					return false
				}
			}
			return seen_filter
		}
		'sed' {
			mut quiet := false
			mut seen_script := false
			mut idx := 1
			for idx < tokens.len {
				tok := tokens[idx]
				low := tok.text.to_lower()
				if tok.text.starts_with('-') && tok.text != '-' {
					if tok.vars.len > 0 {
						return false
					}
					if low in ['-i', '--in-place', '-f', '--file']
						|| low.starts_with('--in-place=') || low.starts_with('--file=') {
						return false
					}
					if low in ['-n', '--quiet', '--silent'] {
						quiet = true
						idx++
						continue
					}
					if low == '-e' {
						if idx + 1 >= tokens.len || tokens[idx + 1].vars.len > 0
							|| !is_safe_readonly_sed_script(tokens[idx + 1].text) {
							return false
						}
						seen_script = true
						idx += 2
						continue
					}
					return false
				}
				if !seen_script {
					if tok.vars.len > 0 || !is_safe_readonly_sed_script(tok.text) {
						return false
					}
					seen_script = true
					idx++
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					true, false) {
					return false
				}
				idx++
			}
			return quiet && seen_script
		}
		'awk' {
			mut seen_program := false
			mut skip_next := false
			for tok in tokens[1..] {
				if skip_next {
					if tok.vars.len > 0 {
						return false
					}
					skip_next = false
					continue
				}
				low := tok.text.to_lower()
				if tok.text.starts_with('-') && tok.text != '-' {
					if tok.vars.len > 0 {
						return false
					}
					if low in ['-f', '--file', '-i', '--include', '-e', '--source'] {
						return false
					}
					if low in ['-F', '--field-separator'] || tok.text == '-F' {
						skip_next = true
					}
					continue
				}
				if !seen_program {
					if tok.vars.len > 0 || !is_safe_readonly_awk_program(tok.text) {
						return false
					}
					seen_program = true
					continue
				}
				if !is_safe_shell_path_arg(tok, loop_vars, session_dir, project_roots,
					true, false) {
					return false
				}
			}
			return seen_program
		}
		'git' {
			return is_safe_readonly_git_command(tokens, loop_vars, session_dir, project_roots)
		}
		'gh' {
			return is_safe_shell_gh_clause(tokens, loop_vars, allow_gh_mutations)
		}
		else {
			return false
		}
	}
}

fn validate_safe_if_clause(atoms []SafeShellAtom, start_idx int, loop_vars map[string]bool, session_dir string, project_roots []string, allow_gh_mutations bool, in_loop bool, depth int, gh_only_mode bool) ?int {
	// Parses `if <cond>; then <body>; [elif <cond>; then <body>;]* [else <body>;] fi`
	// returning the index of the matching `fi` token.
	mut if_depth := 1
	mut k := start_idx + 1
	mut fi_idx := -1
	mut branch_starts := []int{}
	mut branch_kinds := []string{}
	for k < atoms.len {
		if atoms[k].kind == 'word' && !atoms[k].quoted {
			at_cmd_pos := k == start_idx + 1 || atoms[k - 1].kind in ['sep', 'and', 'or', 'pipe']
			if at_cmd_pos {
				w := atoms[k].text
				if w == 'if' {
					if_depth++
				} else if w == 'fi' {
					if_depth--
					if if_depth == 0 {
						fi_idx = k
						break
					}
				} else if if_depth == 1 && w in ['then', 'elif', 'else'] {
					branch_starts << k
					branch_kinds << w
				}
			}
		}
		k++
	}
	if fi_idx < 0 || branch_starts.len == 0 || branch_kinds[0] != 'then' {
		return none
	}
	// Validate initial `if <cond>` up to first `then`.
	cond_slice := atoms[start_idx + 1..branch_starts[0]]
	if !validate_safe_shell_atoms(cond_slice, loop_vars, session_dir, project_roots,
		allow_gh_mutations, false, in_loop, depth + 1, gh_only_mode) {
		return none
	}
	mut bi := 0
	for bi < branch_starts.len {
		bkind := branch_kinds[bi]
		bstart := branch_starts[bi] + 1
		bend := if bi + 1 < branch_starts.len { branch_starts[bi + 1] } else { fi_idx }
		if bkind == 'elif' {
			if bi + 1 >= branch_starts.len || branch_kinds[bi + 1] != 'then' {
				return none
			}
		}
		body_slice := atoms[bstart..bend]
		if !validate_safe_shell_atoms(body_slice, loop_vars, session_dir, project_roots,
			allow_gh_mutations, false, in_loop, depth + 1, gh_only_mode) {
			return none
		}
		bi++
	}
	return fi_idx
}

fn validate_safe_shell_atoms(atoms []SafeShellAtom, loop_vars map[string]bool, session_dir string, project_roots []string, allow_gh_mutations bool, copilot_tmp_only bool, in_loop bool, depth int, initial_gh_only bool) bool {
	if depth > 4 {
		return false
	}
	mut effective_cwd := session_dir
	mut all_roots := project_roots.clone()
	if session_dir.trim_space().len > 0 && session_dir !in all_roots {
		all_roots << session_dir
	}
	mut gh_only_mode := initial_gh_only
	mut i := 0
	for i < atoms.len {
		// Skip empty separators.
		for i < atoms.len && atoms[i].kind == 'sep' {
			i++
		}
		if i >= atoms.len {
			break
		}
		if atoms[i].kind in ['pipe', 'and', 'or'] {
			return false
		}
		// Handle `if <cond>; then <body>; [elif ...; then ...;] [else ...;] fi`.
		if atoms[i].kind == 'word' && !atoms[i].quoted && atoms[i].text == 'if' {
			if copilot_tmp_only {
				return false
			}
			fi_idx := validate_safe_if_clause(atoms, i, loop_vars, effective_cwd, all_roots,
				allow_gh_mutations, in_loop, depth, gh_only_mode) or { return false }
			i = fi_idx + 1
			if i < atoms.len && atoms[i].kind !in ['sep', 'pipe', 'and', 'or'] {
				return false
			}
			if i < atoms.len {
				i++
			}
			continue
		}
		// Handle `for <var> in <items...>; do <body>; done`.
		if atoms[i].kind == 'word' && !atoms[i].quoted && atoms[i].text == 'for' {
			if copilot_tmp_only || in_loop {
				return false
			}
			if i + 4 >= atoms.len {
				return false
			}
			var_atom := atoms[i + 1]
			in_atom := atoms[i + 2]
			if var_atom.quoted || !is_safe_shell_loop_var_name(var_atom.text) {
				return false
			}
			if in_atom.quoted || in_atom.text != 'in' {
				return false
			}
			mut k := i + 3
			mut item_count := 0
			for k < atoms.len && atoms[k].kind == 'word' {
				if !is_safe_for_loop_item_word(atoms[k], effective_cwd, all_roots) {
					return false
				}
				item_count++
				k++
			}
			if item_count == 0 || k >= atoms.len || atoms[k].kind != 'sep' {
				return false
			}
			k++
			for k < atoms.len && atoms[k].kind == 'sep' {
				k++
			}
			if k >= atoms.len || atoms[k].kind != 'word' || atoms[k].quoted
				|| atoms[k].text != 'do' {
				return false
			}
			k++
			body_start := k
			mut done_idx := -1
			for k < atoms.len {
				if atoms[k].kind == 'word' && !atoms[k].quoted {
					if atoms[k].text == 'for' {
						return false
					}
					if atoms[k].text == 'done' {
						// Must be at command position (after sep or start of body).
						if k == body_start || atoms[k - 1].kind == 'sep' {
							done_idx = k
							break
						}
					}
				}
				k++
			}
			if done_idx < 0 || done_idx <= body_start {
				return false
			}
			mut inner_vars := loop_vars.clone()
			inner_vars[var_atom.text] = true
			if !validate_safe_shell_atoms(atoms[body_start..done_idx], inner_vars, effective_cwd,
				all_roots, allow_gh_mutations, false, true, depth + 1, gh_only_mode) {
				return false
			}
			i = done_idx + 1
			if i < atoms.len && atoms[i].kind !in ['sep', 'pipe', 'and', 'or'] {
				return false
			}
			if i < atoms.len {
				i++
			}
			continue
		}
		// Simple command clause until sep/pipe/and/or.
		mut end := i
		for end < atoms.len && atoms[end].kind !in ['sep', 'pipe', 'and', 'or'] {
			if atoms[end].kind != 'word' && atoms[end].kind != 'redir' {
				return false
			}
			end++
		}
		clause := atoms[i..end]
		if clause.len >= 1 && clause[0].kind == 'word' && !clause[0].quoted
			&& clause[0].text == 'cd' {
			if copilot_tmp_only || in_loop || depth > 0 || clause.len != 2
				|| clause[1].kind != 'word' || clause[1].vars.len > 0
				|| clause[1].substs.len > 0 || end >= atoms.len
				|| atoms[end].kind !in ['sep', 'and'] {
				return false
			}
			raw_target := clause[1].text.trim_space()
			if raw_target.len == 0 || raw_target.starts_with('~') {
				return false
			}
			for seg in raw_target.replace('\\', '/').split('/') {
				if seg == '..' {
					return false
				}
			}
			target_dir := raw_target.trim_right('/')
			tmp_dir := os.temp_dir().trim_right('/')
			if target_dir == '/tmp' || (tmp_dir.len > 0 && target_dir == tmp_dir) {
				gh_only_mode = true
			} else {
				target_abs := if os.is_abs_path(raw_target) {
					raw_target
				} else if effective_cwd.trim_space().len > 0 {
					os.join_path(effective_cwd, raw_target)
				} else {
					return false
				}
				if !cli_approval_path_within_roots(target_abs, effective_cwd, all_roots) {
					return false
				}
				resolved_target := cli_approval_resolve_candidate_path(target_abs) or {
					return false
				}
				if os.exists(resolved_target) && !os.is_dir(resolved_target) {
					return false
				}
				effective_cwd = resolved_target
			}
			i = end + 1
			if i >= atoms.len {
				return false
			}
			continue
		}
		if !is_safe_shell_simple_command(clause, loop_vars, effective_cwd, all_roots,
			allow_gh_mutations, copilot_tmp_only, in_loop, depth, gh_only_mode) {
			return false
		}
		if end < atoms.len {
			if atoms[end].kind in ['pipe', 'and', 'or'] && end + 1 >= atoms.len {
				return false
			}
			i = end + 1
		} else {
			i = end
		}
	}
	return true
}

fn is_safe_readonly_or_triage_shell_command(raw_cmd string, session_dir string, project_roots []string, allow_gh_mutations bool) bool {
	if allow_gh_mutations && is_safe_accept_edits_gh_triage_command(raw_cmd) {
		return true
	}
	if !allow_gh_mutations && is_safe_plan_gh_triage_command(raw_cmd) {
		return true
	}
	atoms := tokenize_safe_shell_stream(raw_cmd) or { return false }
	if atoms.len == 0 {
		return false
	}
	return validate_safe_shell_atoms(atoms, map[string]bool{}, session_dir, project_roots,
		allow_gh_mutations, false, false, 0, false)
}

fn is_safe_copilot_tmp_read_request(tool_name string, input_json string) bool {
	tool_class, _, _ := cli_tool_classify_for_policy(tool_name, input_json)
	if tool_class == 'read' {
		decoded := json2.decode[map[string]json2.Any](input_json.trim_space()) or {
			return false
		}
		paths := cli_approval_extract_paths_from_map(decoded)
		if paths.len == 0 {
			return false
		}
		for p in paths {
			if !cli_approval_is_copilot_tmp_file(p) {
				return false
			}
		}
		return true
	}
	if tool_class == 'shell' {
		cmds := cli_approval_extract_commands(input_json)
		if cmds.len == 0 {
			return false
		}
		for c in cmds {
			atoms := tokenize_safe_shell_stream(c) or { return false }
			if atoms.len == 0 {
				return false
			}
			if !validate_safe_shell_atoms(atoms, map[string]bool{}, '', []string{}, false,
				true, false, 0, false) {
				return false
			}
		}
		return true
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
	for key in ['file_path', 'path', 'target_file', 'notebook_path', 'directory', 'Path', 'FilePath',
		'TargetFile', 'Directory', 'AbsolutePath', 'SearchPath', 'SearchDirectory'] {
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

fn cli_unwrap_shell_launcher_argv(parts []string) string {
	if parts.len == 3 && os.file_name(parts[0]) in ['sh', 'bash', 'zsh', 'dash']
		&& parts[1] in ['-c', '-lc', '-ec', '-ce', '-lec'] {
		return parts[2].trim_space()
	}
	return ''
}

fn cli_unwrap_shell_launcher_string(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return trimmed
	}
	// Check simple `<shell> -lc '<inner>'` / `<shell> -lc "<inner>"` wrappers used by Codex app-server.
	mut toks := []string{}
	mut cur := []u8{}
	mut in_tok := false
	mut quote := u8(0)
	mut i := 0
	for i < trimmed.len {
		ch := trimmed[i]
		if quote != 0 {
			if ch == quote {
				quote = 0
			} else if quote == `"` && ch == `\\` && i + 1 < trimmed.len
				&& trimmed[i + 1] in [`"`, `\\`, `$`, u8(0x60)] {
				cur << trimmed[i + 1]
				i += 2
				continue
			} else {
				cur << ch
			}
			i++
			continue
		}
		if ch in [` `, `\t`] {
			if in_tok {
				toks << cur.bytestr()
				cur.clear()
				in_tok = false
			}
			i++
			continue
		}
		if ch == `'` || ch == `"` {
			quote = ch
			in_tok = true
			i++
			continue
		}
		cur << ch
		in_tok = true
		i++
	}
	if quote == 0 && in_tok {
		toks << cur.bytestr()
	}
	unwrapped := cli_unwrap_shell_launcher_argv(toks)
	if unwrapped.len > 0 {
		return unwrapped
	}
	return trimmed
}

fn cli_approval_extract_commands_from_map(decoded map[string]json2.Any) []string {
	mut cmds := []string{}
	if single := decoded['command'] {
		if single is string {
			t := cli_unwrap_shell_launcher_string(single as string)
			if t.len > 0 {
				cmds << t
			}
		} else if single is []json2.Any {
			mut argv := []string{}
			for item in single {
				if item is string {
					argv << (item as string)
				}
			}
			unwrapped := cli_unwrap_shell_launcher_argv(argv)
			if unwrapped.len > 0 {
				cmds << unwrapped
			} else if argv.len > 0 {
				joined := argv.join(' ').trim_space()
				if joined.len > 0 {
					cmds << joined
				}
			}
		}
	}
	if cmds.len == 0 {
		if multi := decoded['commands'] {
			if multi is []json2.Any {
				for item in multi {
					if item is string {
						t := cli_unwrap_shell_launcher_string(item as string)
						if t.len > 0 && t !in cmds {
							cmds << t
						}
					}
				}
			}
		}
	}
	if cmds.len == 0 {
		for action_key in ['commandActions', 'parsedCmd'] {
			if arr := decoded[action_key] {
				if arr is []json2.Any {
					mut action_cmds := []string{}
					for entry in arr {
						if entry is map[string]json2.Any {
							c := assistant_cli_map_string(entry, ['command', 'cmd'])
							if c.len > 0 {
								action_cmds << cli_unwrap_shell_launcher_string(c)
							}
						}
					}
					if action_cmds.len > 0 {
						cmds << action_cmds.join(' && ')
						break
					}
				}
			}
		}
	}
	if cmds.len == 0 {
		fallback := assistant_cli_map_string(decoded, ['cmd', 'Cmd', 'Command', 'CommandLine',
			'script', 'Script'])
		if fallback.len > 0 {
			cmds << cli_unwrap_shell_launcher_string(fallback)
		}
	}
	return cmds
}

fn cli_approval_extract_commands(input_json string) []string {
	trimmed := input_json.trim_space()
	if trimmed.len == 0 {
		return []string{}
	}
	decoded := json2.decode[map[string]json2.Any](trimmed) or { return []string{} }
	return cli_approval_extract_commands_from_map(decoded)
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
	all_cmds := cli_approval_extract_commands_from_map(decoded)
	cmd_target := if all_cmds.len > 0 { all_cmds[0] } else { '' }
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
			if eff_perm == 'plan' && is_veasel_assistant_write_call(asst_tool, input_json) {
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

		// 3. Enforce plan mode: allow scoped workspace reads and safe read-only shell/git/gh inspection, deny edits and mutations.
		if eff_perm == 'plan' {
			if tool_class == 'read' {
				if path_trust && all_paths.len == 0 {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
				for p in all_paths {
					if !cli_approval_path_within_roots(p, session_dir, project_roots)
						&& !cli_approval_is_copilot_tmp_file(p) {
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
				mut all_safe_ro := true
				for c in all_cmds {
					if !is_safe_readonly_or_triage_shell_command(c, session_dir, project_roots,
						false) {
						all_safe_ro = false
						break
					}
				}
				if all_safe_ro {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'approved')
					}
					return true
				}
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

		// 5. In accept-edits mode, auto-approve workspace-confined read/edit requests,
		// safe read-only workspace/git inspection commands, and non-destructive gh triage commands
		// without waiting for a UI click.
		if eff_perm == 'accept-edits' {
			if tool_class in ['read', 'edit'] {
				if path_trust && all_paths.len == 0 {
					if facts != unsafe { nil } {
						observed.note_approval(tool_name, 'denied')
					}
					return false
				}
				for p in all_paths {
					if !cli_approval_path_within_roots(p, session_dir, project_roots)
						&& !(tool_class == 'read' && cli_approval_is_copilot_tmp_file(p)) {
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
				mut all_safe_shell := true
				for c in all_cmds {
					if !is_safe_readonly_or_triage_shell_command(c, session_dir, project_roots,
						true) {
						all_safe_shell = false
						break
					}
				}
				if all_safe_shell {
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
	for prefix in ['mcp__veasel-assistant__', 'mcp__veasel_assistant__', 'mcp__veasel_assistant.',
		'mcp__veasel-assistant.', 'veasel-assistant/', 'veasel-assistant:', 'veasel-assistant_',
		'veasel-assistant.', 'veasel_assistant.', 'mcp_veasel-assistant_', 'mcp_veasel-assistant.',
		'mcp_veasel_assistant.'] {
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
// MCP tools (respecting plan_mode for write tools) and read-only /tmp/copilot-*
// spill-file reads, while fail-closed denying all other native CLI file/bash/edit tools.
fn (app &App) assistant_cli_approval_decider(plan_mode bool, facts &TurnFacts) CliApprovalDecisionFn {
	return fn [plan_mode, facts] (request_id string, tool_name string, input_json string) bool {
		mut observed := unsafe { facts }
		allowed, resolved_name := assistant_cli_resolve_mcp_tool(tool_name, input_json)
		if allowed {
			if plan_mode && is_veasel_assistant_write_call(resolved_name, input_json) {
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
		if is_safe_copilot_tmp_read_request(tool_name, input_json) {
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
}
