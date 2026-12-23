module main

import context as vcontext
import json2
import os
import sync
import time
import uuid

const max_teamwork_prompt_bytes = 32 * 1024
const max_teamwork_interview_rounds = 2
const max_teamwork_tasks_per_run = 12
const max_teamwork_tasks_per_run_ceiling = 64
const max_teamwork_concurrent_workers = 3
const max_teamwork_concurrent_workers_ceiling = 24
const teamwork_worker_poll_interval_ms = 250

fn teamwork_max_concurrent_workers(requested int) int {
	if requested > 0 {
		if requested > max_teamwork_concurrent_workers_ceiling {
			return max_teamwork_concurrent_workers_ceiling
		}
		return requested
	}
	return parse_positive_clamped_env_int('VEASEL_MAX_TEAMWORK_WORKERS', max_teamwork_concurrent_workers,
		1, max_teamwork_concurrent_workers_ceiling)
}

fn teamwork_max_tasks_per_run(requested_workers int) int {
	workers := teamwork_max_concurrent_workers(requested_workers)
	default_tasks := if workers > max_teamwork_concurrent_workers {
		scaled := workers * 2
		if scaled > max_teamwork_tasks_per_run {
			if scaled > max_teamwork_tasks_per_run_ceiling {
				max_teamwork_tasks_per_run_ceiling
			} else {
				scaled
			}
		} else {
			max_teamwork_tasks_per_run
		}
	} else {
		max_teamwork_tasks_per_run
	}
	return parse_positive_clamped_env_int('VEASEL_MAX_TEAMWORK_TASKS', default_tasks,
		1, max_teamwork_tasks_per_run_ceiling)
}

pub enum TeamworkStatus {
	interviewing
	planning
	running
	verifying
	completed
	failed
	cancelled
}

pub enum TeamworkMemberRole {
	coordinator
	explorer
	implementer
	reviewer
}

pub struct TeamworkInterviewOption {
pub:
	label       string
	description string @[omitempty]
}

pub struct TeamworkInterviewQuestion {
pub:
	id          string
	header      string
	question    string
	options     []TeamworkInterviewOption @[omitempty]
	allow_other bool                      @[omitempty]
}

pub struct TeamworkInterviewAnswer {
pub:
	question_id string
	answer      string
}

pub struct TeamworkInterviewState {
pub:
	generating      bool
	round           int
	max_rounds      int
	ready_to_launch bool
	questions       []TeamworkInterviewQuestion
	answers         []TeamworkInterviewAnswer
	error           string @[omitempty]
}

pub struct TeamworkMember {
pub:
	id              string
	team_id         string
	name            string
	role            string // 'coordinator' | 'explorer' | 'implementer' | 'reviewer'
	agent_id        string // '' for coordinator, else 'explorer' | 'implementer' | 'reviewer'
	subagent_run_id string @[omitempty]
	task_id         string @[omitempty]
	status          string // 'queued' | 'working' | 'waiting' | 'completed' | 'failed' | 'cancelled' | 'uncertain'
	activity        string @[omitempty]
	owned_paths     []string
	provider        string   @[omitempty]
	model           string   @[omitempty]
	person_id       string   @[omitempty]
	ephemeral       bool     @[omitempty]
	specialty       string   @[omitempty]
	skills          []string @[omitempty]
	result_summary  string   @[omitempty]
	error           string   @[omitempty]
	created_at      string
	updated_at      string
}

pub struct TeamworkTask {
pub:
	id                        string
	team_id                   string
	seq                       int
	title                     string
	description               string
	role                      string // 'explorer' | 'implementer' | 'reviewer'
	specialty                 string @[omitempty]
	assigned_member           string @[omitempty]
	subagent_run_id           string @[omitempty]
	owned_paths               []string
	depends_on                []string // persisted teamwork_tasks.id UUIDs
	status                    string   // 'queued' | 'running' | 'verifying' | 'completed' | 'failed' | 'cancelled' | 'skipped'
	note                      string @[omitempty]
	created_at                string
	updated_at                string
	spec_review_status        string   @[omitempty]
	spec_review_summary       string   @[omitempty]
	quality_review_status     string   @[omitempty]
	quality_review_summary    string   @[omitempty]
	verification_stage        string   @[omitempty]
	topology                  string   @[omitempty] // single_direct | single_with_skills | parallel_specialists | sequential_pipeline | dynamic_team
	parent_permission_ceiling []string @[json: 'parent_permission_ceiling'; omitempty]
	held                      bool     @[omitempty]
	hold_reason               string   @[omitempty]
	held_by_task_id           string   @[omitempty]
	retry_count               int      @[omitempty]
	runner_target             string   @[omitempty]
	node_lease_id             string   @[omitempty]
}

pub struct TeamworkBoardPost {
pub:
	id         int
	team_id    string
	seq        int
	author     string
	kind       string // 'brief' | 'status' | 'checkpoint' | 'done' | 'review' | 'stall' | 'system' | 'interview' | 'answer'
	body       string
	refs       []string @[omitempty]
	created_at string
}

pub struct TeamworkRun {
pub:
	id                        string
	request_id                string
	session_id                string
	goal                      string
	refined_brief             string
	status                    string // 'interviewing' | 'planning' | 'running' | 'verifying' | 'completed' | 'failed' | 'cancelled'
	phase_label               string
	phase_index               int
	phase_total               int
	skip_interview            bool
	execution_policy          string
	target_provider           string @[omitempty]
	target_model              string @[omitempty]
	summary                   string @[omitempty]
	error                     string @[omitempty]
	cancel_requested          bool
	created_at                string
	updated_at                string
	spec_review_status        string   @[omitempty]
	spec_review_summary       string   @[omitempty]
	quality_review_status     string   @[omitempty]
	quality_review_summary    string   @[omitempty]
	verification_stage        string   @[omitempty]
	topology                  string   @[omitempty] // single_direct | single_with_skills | parallel_specialists | sequential_pipeline | dynamic_team
	parent_permission_ceiling []string @[json: 'parent_permission_ceiling'; omitempty]
	max_concurrent_workers    int      @[omitempty]
	runner_target             string   @[omitempty]
}

pub struct TeamworkRunSnapshot {
pub:
	run             TeamworkRun
	interview       TeamworkInterviewState
	members         []TeamworkMember
	tasks           []TeamworkTask
	board           []TeamworkBoardPost
	merge_queue     []RefineryQueueEntry @[omitempty]
	ci_remediations []CIRemediationRun   @[omitempty]
}

pub struct TeamworkVerifyInput {
pub:
	task_id         string @[omitempty]
	stage           string @[omitempty]
	spec_passed     ?bool  @[omitempty]
	spec_summary    string @[omitempty]
	quality_passed  ?bool  @[omitempty]
	quality_summary string @[omitempty]
}

pub struct TeamworkVerifyResponse {
pub:
	team_id                string
	verification_stage     string
	spec_review_status     string
	spec_review_summary    string
	quality_review_status  string
	quality_review_summary string
	passed                 bool
	snapshot               TeamworkRunSnapshot
}

pub struct TeamworkTargetInput {
pub:
	provider string @[omitempty]
	model    string @[omitempty]
}

pub struct TeamworkCreateInput {
pub:
	request_id             string @[omitempty]
	prompt                 string
	skip_interview         bool                 @[omitempty]
	execution_policy       string               @[omitempty]
	topology               string               @[omitempty]
	target                 ?TeamworkTargetInput @[omitempty]
	max_concurrent_workers int                  @[omitempty]
	runner_target          string               @[omitempty]
}

pub struct TeamworkTaskHoldInput {
pub:
	reason string @[omitempty]
}

pub struct TeamworkNodeTaskResult {
pub:
	summary       string   @[omitempty]
	response      string   @[omitempty]
	branch        string   @[omitempty]
	worktree_path string   @[omitempty]
	artifacts     []string @[omitempty]
	error         string   @[omitempty]
}

pub struct TeamworkInterviewInput {
pub:
	action           string
	answers          []TeamworkInterviewAnswer @[omitempty]
	additional_notes string                    @[omitempty]
}

pub struct TeamworkListResponse {
pub:
	session_id string
	active     ?TeamworkRunSnapshot
	runs       []TeamworkRun
}

pub struct TeamworkIntegrateMemberResult {
pub:
	member_name string
	run_id      string
	status      string
	proposals   []WorkspaceEditProposal
	conflicts   []SubagentIntegrationConflict
}

pub struct TeamworkIntegrateResponse {
pub:
	team_id         string
	results         []TeamworkIntegrateMemberResult
	total_proposals int
	total_conflicts int
}

pub struct TeamworkSlashCommand {
pub:
	kind           string // 'launch' | 'status' | 'cancel'
	skip_interview bool
	prompt         string
}

pub fn parse_teamwork_slash_command(raw string) ?TeamworkSlashCommand {
	trimmed := raw.trim_space()
	if trimmed.len < '/teamwork'.len || trimmed[..'/teamwork'.len].to_lower() != '/teamwork' {
		return none
	}
	if trimmed.len > '/teamwork'.len {
		next_ch := trimmed['/teamwork'.len]
		if next_ch !in [` `, `\t`, `\n`, `\r`] {
			return none
		}
	}
	mut rest := trimmed['/teamwork'.len..].trim_space()
	if rest.len == 0 {
		return TeamworkSlashCommand{
			kind:           'launch'
			skip_interview: false
			prompt:         ''
		}
	}
	lower_rest := rest.to_lower()
	if lower_rest == 'status' {
		return TeamworkSlashCommand{
			kind:           'status'
			skip_interview: false
			prompt:         ''
		}
	}
	if lower_rest == 'cancel' || lower_rest == 'stop' {
		return TeamworkSlashCommand{
			kind:           'cancel'
			skip_interview: false
			prompt:         ''
		}
	}
	mut skip_interview := false
	for rest.len > 0 {
		mut split_idx := -1
		for i, ch in rest {
			if ch in [` `, `\t`, `\n`, `\r`] {
				split_idx = i
				break
			}
		}
		token := if split_idx >= 0 { rest[..split_idx] } else { rest }
		if token.to_lower() in ['--skip-interview', '--fast', '--no-interview'] {
			skip_interview = true
			rest = if split_idx >= 0 { rest[split_idx..].trim_space() } else { '' }
			continue
		}
		break
	}
	return TeamworkSlashCommand{
		kind:           'launch'
		skip_interview: skip_interview
		prompt:         rest
	}
}

fn (app &App) resolve_teamwork_model_config(session Session, target_provider string, target_model string) !ModelConfig {
	tp := target_provider.trim_space()
	tm := target_model.trim_space()
	if tp.len > 0 || tm.len > 0 {
		return app.resolve_explicit_target(tp, tm)
	}
	if session.preferred_provider.len > 0 {
		return app.resolve_explicit_target(session.preferred_provider, session.preferred_model)
	}
	if session.harness.len > 0 && session.harness !in ['veasel', 'custom'] {
		return app.resolve_explicit_target(session.harness, session.preferred_model)
	}
	return app.model_config_for_session(session.id)
}

fn teamwork_cli_permission_mode(spec ProviderCliSpec) string {
	return if 'plan' in spec.permission_modes { 'plan' } else { 'ask' }
}

fn teamwork_direct_cli_permission_mode(spec ProviderCliSpec, execution_policy string,
	session_permission_mode string) string {
	if execution_policy == 'sandbox-auto' || session_permission_mode == 'bypass' {
		if 'bypass' in spec.permission_modes {
			return 'bypass'
		}
		if 'accept-edits' in spec.permission_modes {
			return 'accept-edits'
		}
		return 'ask'
	}
	if execution_policy == 'auto-edit' || session_permission_mode == 'accept-edits' {
		if 'accept-edits' in spec.permission_modes {
			return 'accept-edits'
		}
		return 'ask'
	}
	if session_permission_mode == 'plan' && 'plan' in spec.permission_modes {
		return 'plan'
	}
	return 'ask'
}

fn (app &App) complete_teamwork_json_prompt(mut turn_ctx vcontext.Context, config ModelConfig,
	cwd string, messages []ChatMessage, request_deadline time.Time) !CompletionOutput {
	return app.complete_teamwork_prompt_with_mode(mut turn_ctx, config, cwd, messages,
		request_deadline, '', '', true)
}

fn (app &App) complete_teamwork_direct_turn(mut turn_ctx vcontext.Context, config ModelConfig,
	cwd string, messages []ChatMessage, request_deadline time.Time, execution_policy string,
	session_permission_mode string) !CompletionOutput {
	return app.complete_teamwork_prompt_with_mode(mut turn_ctx, config, cwd, messages,
		request_deadline, execution_policy, session_permission_mode, false)
}

fn (app &App) complete_teamwork_prompt_with_mode(mut turn_ctx vcontext.Context, config ModelConfig,
	cwd string, messages []ChatMessage, request_deadline time.Time, execution_policy string,
	session_permission_mode string, readonly_json_only bool) !CompletionOutput {
	if context_error := turn_context_error(mut turn_ctx) {
		return error(context_error)
	}
	if spec := provider_cli_by_id(config.provider) {
		mut cli_config := config
		cli_config.permission_mode = if readonly_json_only {
			teamwork_cli_permission_mode(spec)
		} else {
			teamwork_direct_cli_permission_mode(spec, execution_policy, session_permission_mode)
		}
		cli_config.request_deadline = request_deadline
		cli_config.cli_cancel = fn [mut turn_ctx] () ?string {
			return turn_context_error(mut turn_ctx)
		}
		return complete_cli_provider_turn(messages, cli_config, cwd, ignore_provider_text_delta)
	}
	mut http_config := config
	http_config.request_deadline = request_deadline
	app.acquire_provider_slot(mut turn_ctx, .regular)!
	mut slots := app.provider_slots
	workers := app.begin_provider_worker() or {
		slots.post()
		return error('app_shutting_down')
	}
	result_chan := chan ProviderTurnResult{cap: 1}
	spawn fn (slots &sync.Semaphore, workers &sync.WaitGroup, turn_ctx vcontext.Context,
		messages []ChatMessage, config ModelConfig, result_chan chan ProviderTurnResult) {
		defer {
			mut provider_slots := slots
			provider_slots.post()
			mut provider_workers := workers
			provider_workers.done()
		}
		mut worker_ctx := turn_ctx
		result := complete_with_turn_context_retry(mut worker_ctx, messages, [],
			ignore_provider_text_delta, config)
		result_chan <- result
	}(slots, workers, turn_ctx, messages.clone(), http_config, result_chan)
	return wait_for_provider_turn(mut turn_ctx, result_chan)
}

struct TeamworkCancelEntry {
	token  string
	cancel vcontext.CancelFn @[required]
}

fn (app &App) register_teamwork_cancel(team_id string) (vcontext.Context, vcontext.CancelFn, string) {
	mut bg := vcontext.background()
	ctx, cancel := vcontext.with_cancel(mut bg)
	token := uuid.new_v4().str()
	mut old_cancel := ?vcontext.CancelFn(none)
	mut closing := false
	mut mu := app.teamwork_mutex
	mu.lock()
	if app.teamwork_closing {
		closing = true
	} else {
		mut cancels := app.teamwork_cancels
		if old := cancels[team_id] {
			old_cancel = old.cancel
		}
		cancels[team_id] = TeamworkCancelEntry{
			token:  token
			cancel: cancel
		}
	}
	mu.unlock()
	if prev := old_cancel {
		prev()
	}
	if closing {
		cancel()
	}
	return ctx, cancel, token
}

fn (app &App) clear_teamwork_cancel(team_id string, token string, cancel vcontext.CancelFn) {
	mut mu := app.teamwork_mutex
	mu.lock()
	mut cancels := app.teamwork_cancels
	if existing := cancels[team_id] {
		if existing.token == token {
			cancels.delete(team_id)
		}
	}
	mu.unlock()
	cancel()
}

fn (app &App) cancel_teamwork_context(team_id string) {
	mut mu := app.teamwork_mutex
	mu.lock()
	mut cancels := app.teamwork_cancels
	mut target := ?vcontext.CancelFn(none)
	if existing := cancels[team_id] {
		target = existing.cancel
		cancels.delete(team_id)
	}
	mu.unlock()
	if fn_cancel := target {
		fn_cancel()
	}
}

fn (mut app App) cancel_all_teamwork_runs() {
	mut mu := app.teamwork_mutex
	mu.lock()
	app.teamwork_closing = true
	mut cancels := app.teamwork_cancels
	entries := cancels.values()
	cancels.clear()
	mu.unlock()
	for entry in entries {
		entry.cancel()
	}
}

fn extract_teamwork_json_object(raw string) string {
	mut text := raw.trim_space()
	if text.starts_with('```') {
		if nl := text.index('\n') {
			text = text[nl + 1..]
		}
		if end_fence := text.last_index('```') {
			text = text[..end_fence]
		}
		text = text.trim_space()
	}
	start := text.index('{') or { return text }
	end := text.last_index('}') or { return text }
	if end >= start {
		return text[start..end + 1]
	}
	return text
}

struct TeamworkInterviewPromptResponse {
	ready_to_launch bool
	questions       []TeamworkInterviewQuestion
}

fn (app &App) spawn_teamwork_interview(session Session, run TeamworkRun, round int) ! {
	workers := app.begin_provider_worker() or { return error('app_shutting_down') }
	mut turn_ctx, cancel, cancel_token := app.register_teamwork_cancel(run.id)
	spawn fn (app &App, workers &sync.WaitGroup, mut turn_ctx vcontext.Context,
		cancel vcontext.CancelFn, cancel_token string, session Session, run TeamworkRun, round int) {
		defer {
			app.clear_teamwork_cancel(run.id, cancel_token, cancel)
			mut w := workers
			w.done()
		}
		app.generate_teamwork_interview(mut turn_ctx, session, run, round)
	}(app, workers, mut turn_ctx, cancel, cancel_token, session, run, round)
}

fn build_teamwork_interview_messages(round int, refined_brief string, project_context string) []ChatMessage {
	base_system_prompt := 'You are the Teamwork Scoping Coordinator. Ask 2 to 4 concise, high-signal clarifying questions to turn the user goal into an unambiguous multi-agent execution brief. Respond ONLY with strict JSON matching: {"ready_to_launch": false, "questions": [{"id": "q1", "header": "Short Label", "question": "Specific question?", "options": [{"label": "Option A", "description": "Why"}], "allow_other": true}]}. Keep headers <= 30 chars. Set ready_to_launch=true and questions=[] only if the brief already specifies exact scope, deliverables, and verification.'
	system_prompt := append_universal_project_context(base_system_prompt, project_context)
	user_prompt := 'Round ${round} of ${max_teamwork_interview_rounds}.\n\nCurrent Brief:\n${refined_brief}'
	return [
		ChatMessage{
			role:    'system'
			content: system_prompt
		},
		ChatMessage{
			role:    'user'
			content: user_prompt
		},
	]
}

fn sanitize_teamwork_provider_error_snippet(raw string) string {
	collapsed := raw.replace('\r', ' ').replace('\n', ' ').trim_space()
	if collapsed.len == 0 {
		return ''
	}
	redacted := redact_trace_text(collapsed, []string{})
	return truncate_utf8_bytes(redacted, 200)
}

// classify_teamwork_interview_provider_error detects provider quota, rate-limit,
// billing, and authentication failures returned as plain text by a provider or
// installed CLI so the UI surfaces an actionable message instead of "invalid JSON".
fn classify_teamwork_interview_provider_error(raw_content string) string {
	snippet := sanitize_teamwork_provider_error_snippet(raw_content)
	if snippet.len == 0 {
		return ''
	}
	low := snippet.to_lower()
	quota_markers := [
		'usage limit',
		'rate limit',
		'rate_limit',
		'too many requests',
		'insufficient_quota',
		'quota',
		'out of tokens',
		'credit balance',
		'spending limit',
		'billing limit',
		'billing hard limit',
		'check your billing',
		'http 429',
		'status 429',
		'error 429',
		'429 ',
		' 429',
	]
	for marker in quota_markers {
		if low.contains(marker) {
			return 'Provider hit a quota or rate limit during scoping interview: "${snippet}". Switch provider/model or click Skip & Launch.'
		}
	}
	auth_markers := [
		'not authenticated',
		'unauthenticated',
		'unauthorized',
		'authentication failed',
		'invalid api key',
		'invalid_api_key',
		'expired token',
		'login required',
		'please sign in',
		'please log in',
	]
	for marker in auth_markers {
		if low.contains(marker) {
			return 'Provider authentication failed during scoping interview: "${snippet}". Re-authenticate or switch provider/model, or click Skip & Launch.'
		}
	}
	return ''
}

fn (app &App) generate_teamwork_interview(mut turn_ctx vcontext.Context, session Session,
	run TeamworkRun, round int) {
	mut store := app.store
	config := app.resolve_teamwork_model_config(session, run.target_provider, run.target_model) or {
		_ = store.record_teamwork_interview_error(run.id, session.id, err.msg()) or { false }
		return
	}
	project_context := app.resolve_session_project_context_for_session(session)
	messages := build_teamwork_interview_messages(round, run.refined_brief, project_context)
	deadline := time.now().add(90 * time.second)
	output := app.complete_teamwork_json_prompt(mut turn_ctx, config, session.directory,
		messages, deadline) or {
		if turn_context_error(mut turn_ctx) != none {
			return
		}
		classified := classify_teamwork_interview_provider_error(err.msg())
		err_text := if classified.len > 0 { classified } else { err.msg() }
		_ = store.record_teamwork_interview_error(run.id, session.id, err_text) or { false }
		return
	}
	if turn_context_error(mut turn_ctx) != none {
		return
	}
	mut parsed := json2.decode[TeamworkInterviewPromptResponse](extract_teamwork_json_object(output.content)) or {
		initial_provider_err := classify_teamwork_interview_provider_error(output.content)
		if initial_provider_err.len > 0 {
			_ = store.record_teamwork_interview_error(run.id, session.id, initial_provider_err) or {
				false
			}
			return
		}
		// One strict JSON-repair attempt.
		repair_messages := [
			ChatMessage{
				role:    'system'
				content: 'Convert the provided text into valid JSON matching {"ready_to_launch": bool, "questions": [{"id": string, "header": string, "question": string, "options": [{"label": string, "description": string}], "allow_other": bool}]}. Return JSON only.'
			},
			ChatMessage{
				role:    'user'
				content: output.content
			},
		]
		repaired := app.complete_teamwork_json_prompt(mut turn_ctx, config, session.directory,
			repair_messages, time.now().add(45 * time.second)) or {
			if turn_context_error(mut turn_ctx) != none {
				return
			}
			repair_provider_err := classify_teamwork_interview_provider_error(err.msg())
			err_text := if repair_provider_err.len > 0 {
				repair_provider_err
			} else {
				'Scoping question generation returned invalid JSON; retry or skip interview to launch.'
			}
			_ = store.record_teamwork_interview_error(run.id, session.id, err_text) or { false }
			return
		}
		json2.decode[TeamworkInterviewPromptResponse](extract_teamwork_json_object(repaired.content)) or {
			repaired_provider_err := classify_teamwork_interview_provider_error(repaired.content)
			err_text := if repaired_provider_err.len > 0 {
				repaired_provider_err
			} else {
				'Scoping question generation returned invalid JSON; retry or skip interview to launch.'
			}
			_ = store.record_teamwork_interview_error(run.id, session.id, err_text) or { false }
			return
		}
	}
	mut sanitized := []TeamworkInterviewQuestion{}
	for idx, q in parsed.questions {
		if sanitized.len >= 4 {
			break
		}
		q_text := q.question.trim_space()
		if q_text.len == 0 {
			continue
		}
		qid := if q.id.trim_space().len > 0 { q.id.trim_space() } else { 'q${round}_${idx + 1}' }
		header := if q.header.trim_space().len > 0 {
			truncate_utf8_bytes(q.header.trim_space(), 48)
		} else {
			'Question ${idx + 1}'
		}
		mut opts := []TeamworkInterviewOption{}
		for opt in q.options {
			if opt.label.trim_space().len == 0 {
				continue
			}
			opts << TeamworkInterviewOption{
				label:       truncate_utf8_bytes(opt.label.trim_space(), 120)
				description: truncate_utf8_bytes(opt.description.trim_space(), 240)
			}
		}
		sanitized << TeamworkInterviewQuestion{
			id:          qid
			header:      header
			question:    truncate_utf8_bytes(q_text, 512)
			options:     opts
			allow_other: q.allow_other || opts.len == 0
		}
	}
	_ = store.record_teamwork_interview_round(run.id, session.id, round, parsed.ready_to_launch,
		sanitized) or { false }
}

struct TeamworkPlanDraftTask {
	key           string
	title         string
	description   string
	role          string
	owned_paths   []string
	depends_on    []string
	runner_target string
}

struct TeamworkPlanDraft {
	headline string
	tasks    []TeamworkPlanDraftTask
}

fn (app &App) spawn_teamwork_orchestrator(session Session, run TeamworkRun) ! {
	workers := app.begin_provider_worker() or { return error('app_shutting_down') }
	mut turn_ctx, cancel, cancel_token := app.register_teamwork_cancel(run.id)
	spawn fn (app &App, workers &sync.WaitGroup, mut turn_ctx vcontext.Context,
		cancel vcontext.CancelFn, cancel_token string, session Session, run TeamworkRun) {
		defer {
			app.clear_teamwork_cancel(run.id, cancel_token, cancel)
			mut w := workers
			w.done()
		}
		app.run_teamwork_orchestrator(mut turn_ctx, session, run)
	}(app, workers, mut turn_ctx, cancel, cancel_token, session, run)
}

fn select_teamwork_topology(goal string, is_git bool, has_bound_people bool) string {
	low := goal.trim_space().to_lower()
	// Simple deterministic single-step tasks execute via single_direct with zero subagents/worktrees.
	simple_direct_markers := ['convert ', 'resize ', 'loudnorm', 'normalize audio', 'extract frame',
		'check status', 'inspect ', 'format ', 'single-step', 'one-shot']
	multi_markers := [' and ', ' then ', 'pipeline', 'refactor', 'implement ', 'build ', 'multiple ',
		'parallel', 'end-to-end', 'todos los', 'todas las', 'issues', 'prs', 'pull request', 'triage',
		'merge', ' y ', 'luego', 'despues', 'después', 'paralel', 'múltiple', 'repos', 'arregl',
		'correg', 'ci ']
	if simple_direct_markers.any(low.contains(it)) && !multi_markers.any(low.contains(it))
		&& low.len < 220 {
		return 'single_direct'
	}
	if low.contains('skill') && !multi_markers.any(low.contains(it)) && low.len < 220 {
		return 'single_with_skills'
	}
	if !is_git && !multi_markers.any(low.contains(it)) && low.len < 220
		&& !low.contains('pipeline') && !low.contains('stage') && !low.contains('capture')
		&& !low.contains('render') {
		return 'single_direct'
	}
	if low.contains('pipeline') || low.contains('stage') || low.contains('capture')
		|| low.contains('render') {
		return 'sequential_pipeline'
	}
	if !has_bound_people
		&& (low.contains('parallel') || low.contains('paralel') || low.contains('disjoint')
			|| low.contains('across ') || low.contains('todos los') || low.contains('todas las')) {
		return 'parallel_specialists'
	}
	return 'dynamic_team'
}

fn (app &App) session_is_multi_repo_project(session Session) bool {
	scope := resolve_directory_scope(app.store, session.directory)
	if !scope.matched || scope.project_id.len == 0 {
		return false
	}
	mut store := app.store
	proj := store.get_universal_project(scope.project_id) or { return false }
	return proj.repositories.len > 1
}

fn enforce_parent_permission_ceiling(parent_ceiling []string, requested []string) ! {
	if parent_ceiling.len == 0 {
		return
	}
	for perm in requested {
		if perm !in parent_ceiling {
			return error('permission escalation blocked: "${perm}" exceeds parent_permission_ceiling')
		}
	}
}

fn (app &App) run_teamwork_orchestrator(mut turn_ctx vcontext.Context, session Session,
	initial_run TeamworkRun) {
	mut store := app.store
	explicit_remote_runner := initial_run.runner_target.trim_space().len > 0
		&& initial_run.runner_target.trim_space().to_lower() != 'local'
	is_code_or_multirepo := os_is_git_repo(session.directory)
		|| app.session_is_multi_repo_project(session)
	mut topology := if initial_run.topology.len > 0 && initial_run.topology != 'auto' {
		initial_run.topology
	} else {
		select_teamwork_topology(initial_run.goal, is_code_or_multirepo, false)
	}
	if explicit_remote_runner && topology in ['single_direct', 'single_with_skills'] {
		topology = 'dynamic_team'
	}
	store.set_teamwork_run_topology(initial_run.id, topology, initial_run.parent_permission_ceiling) or {}
	config := app.resolve_teamwork_model_config(session, initial_run.target_provider,
		initial_run.target_model) or {
		store.finish_teamwork_run(initial_run.id, session.id, 'failed', 'Failed', '', err.msg()) or {}
		return
	}
	project_context := app.resolve_session_project_context_for_session(session)
	if topology in ['single_direct', 'single_with_skills'] {
		// Execute simple deterministic / single-step task directly with 1 turn:
		// zero worktrees, zero subagents, zero mandatory reviewer child task,
		// while preserving the caller's execution_policy and session permission_mode.
		store.upsert_teamwork_member(initial_run.id, session.id, 'coordinator', 'coordinator',
			'', 'working', 'Executing direct single-agent topology', []string{}, config.provider,
			config.model) or { TeamworkMember{} }
		direct_messages := build_teamwork_direct_messages(session.directory, initial_run.goal,
			project_context)
		result := app.complete_teamwork_direct_turn(mut turn_ctx, config, session.directory,
			direct_messages, time.now().add(20 * time.minute), initial_run.execution_policy,
			session.permission_mode) or {
			store.finish_teamwork_run(initial_run.id, session.id, 'failed', 'Failed', '',
				err.msg()) or {}
			return
		}
		summary := truncate_utf8_bytes(result.content.trim_space(), 8192)
		if summary.len > 0 {
			_ = store.append_exchange(session.id, '', initial_run.goal, summary, result.provider,
				result.model, '', ProviderUsage{}) or { []ChatTurn{} }
		}
		store.upsert_teamwork_member(initial_run.id, session.id, 'coordinator', 'coordinator',
			'', 'completed', 'Completed single_direct task', []string{}, config.provider,
			config.model) or { TeamworkMember{} }
		store.finish_teamwork_run(initial_run.id, session.id, 'completed', 'Completed', summary,
			'') or {}
		return
	}
	_ = store.upsert_teamwork_member(initial_run.id, session.id, 'coordinator', 'coordinator',
		'', 'working', 'Planning team execution', []string{}, config.provider, config.model) or {
		store.finish_teamwork_run(initial_run.id, session.id, 'failed', 'Failed', '', err.msg()) or {}
		return
	}
	if app.teamwork_is_cancelled(mut turn_ctx, initial_run.id, session.id) {
		store.finish_teamwork_run(initial_run.id, session.id, 'cancelled', 'Cancelled', '',
			'Cancelled by user.') or {}
		return
	}
	existing_snap := store.get_teamwork_snapshot(session.id, initial_run.id) or {
		TeamworkRunSnapshot{}
	}
	mut current_tasks := []TeamworkTask{}
	mut entered_verifying := false
	mut task_summaries := map[string]string{}
	mut completed_count := 0
	mut failed_count := 0
	if existing_snap.tasks.len > 0 {
		current_tasks = existing_snap.tasks.clone()
		for t in current_tasks {
			if t.status == 'completed' {
				completed_count++
				task_summaries[t.id] = t.note
			} else if t.status == 'failed' {
				failed_count++
			}
			if t.role == 'reviewer' && t.status in ['running', 'verifying'] {
				entered_verifying = true
			}
		}
		_ = store.upsert_teamwork_member(initial_run.id, session.id, 'coordinator', 'coordinator',
			'', 'working', 'Resuming team execution after recovery', []string{}, config.provider,
			config.model) or { TeamworkMember{} }
	} else {
		headline, tasks, members := app.plan_teamwork_tasks(mut turn_ctx, session, initial_run,
			config) or {
			if app.teamwork_is_cancelled(mut turn_ctx, initial_run.id, session.id)
				|| err.msg() == 'cancelled' {
				store.finish_teamwork_run(initial_run.id, session.id, 'cancelled', 'Cancelled', '',
					'Cancelled by user.') or {}
			} else {
				store.finish_teamwork_run(initial_run.id, session.id, 'failed', 'Failed', '',
					err.msg()) or {}
			}
			return
		}
		if app.teamwork_is_cancelled(mut turn_ctx, initial_run.id, session.id) {
			store.finish_teamwork_run(initial_run.id, session.id, 'cancelled', 'Cancelled', '',
				'Cancelled by user.') or {}
			return
		}
		store.persist_teamwork_plan(initial_run.id, session.id, headline, tasks, members) or {
			store.finish_teamwork_run(initial_run.id, session.id, 'failed', 'Failed', '',
				err.msg()) or {}
			return
		}
		current_tasks = tasks.clone()
	}

	policy := execution_policy_turn_from_input(initial_run.execution_policy, false, false)

	for {
		if app.teamwork_is_cancelled(mut turn_ctx, initial_run.id, session.id) {
			app.cancel_teamwork_active_workers(mut current_tasks, initial_run.id, session.id)
			store.finish_teamwork_run(initial_run.id, session.id, 'cancelled', 'Cancelled', '',
				'Cancelled by user.') or {}
			return
		}
		// Sync persisted hold and retry state so live hold/release API calls take effect immediately.
		if db_tasks := store.list_teamwork_tasks(initial_run.id) {
			mut db_by_id := map[string]TeamworkTask{}
			for dt in db_tasks {
				db_by_id[dt.id] = dt
			}
			for i in 0 .. current_tasks.len {
				if dt := db_by_id[current_tasks[i].id] {
					if current_tasks[i].held != dt.held || current_tasks[i].hold_reason != dt.hold_reason
						|| current_tasks[i].held_by_task_id != dt.held_by_task_id
						|| current_tasks[i].retry_count != dt.retry_count {
						current_tasks[i] = TeamworkTask{
							...current_tasks[i]
							held:            dt.held
							hold_reason:     dt.hold_reason
							held_by_task_id: dt.held_by_task_id
							retry_count:     dt.retry_count
						}
					}
				}
			}
		}
		// Poll active subagents and remote runner-node leases first.
		mut active_count := 0
		for i in 0 .. current_tasks.len {
			mut t := current_tasks[i]
			if t.status !in ['running', 'verifying'] {
				continue
			}
			if t.node_lease_id.len > 0 {
				done, task_terminal, note := reconcile_teamwork_node_lease(mut store, initial_run,
					t) or {
					active_count++
					continue
				}
				if done {
					if task_terminal == 'completed' {
						completed_count++
						task_summaries[t.id] = note
					} else {
						failed_count++
					}
					member_status := if task_terminal == 'completed' {
						'completed'
					} else if task_terminal == 'cancelled' {
						'cancelled'
					} else {
						'failed'
					}
					store.set_teamwork_task_node_lease(initial_run.id, session.id, t.id,
						task_terminal, t.node_lease_id, note, t.assigned_member) or {}
					store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
						member_status, 'Finished (${task_terminal})', '', t.id, config.provider,
						config.model, note, if task_terminal == 'completed' { '' } else { note }) or {}
					if t.role == 'implementer' {
						_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{
							session_id: session.id
							worker_id:  t.assigned_member
						}) or { 0 }
					}
					post_kind := if task_terminal == 'completed' {
						if t.role == 'reviewer' { 'review' } else { 'done' }
					} else {
						'system'
					}
					post_body := if note.len > 0 {
						'[#${t.seq} ${t.title}] ${note}'
					} else {
						'[#${t.seq} ${t.title}] Remote runner finished with status ${task_terminal}.'
					}
					_ = store.append_teamwork_board_post(initial_run.id, session.id, t.assigned_member,
						post_kind, post_body, [t.id]) or { TeamworkBoardPost{} }
					current_tasks[i] = TeamworkTask{
						...t
						status: task_terminal
						note:   note
					}
				} else {
					active_count++
				}
				continue
			}
			if t.subagent_run_id.len == 0 {
				continue
			}
			sub_run := store.get_subagent_run(t.subagent_run_id) or { continue }
			if sub_run.status in ['completed', 'failed', 'cancelled', 'uncertain'] {
				task_terminal := if sub_run.status == 'completed' {
					'completed'
				} else if sub_run.status == 'cancelled' {
					'cancelled'
				} else {
					'failed'
				}
				note := if sub_run.status == 'completed' {
					truncate_utf8_bytes(sub_run.result.trim_space(), 2048)
				} else {
					truncate_utf8_bytes(sub_run.error.trim_space(), 1024)
				}
				if task_terminal == 'completed' {
					completed_count++
					task_summaries[t.id] = note
				} else {
					failed_count++
				}
				store.update_teamwork_task_state(initial_run.id, session.id, t.id, task_terminal,
					sub_run.id, note, t.assigned_member) or {}
				store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
					sub_run.status, 'Finished (${sub_run.status})', sub_run.id, t.id, sub_run.provider,
					sub_run.model, note, sub_run.error) or {}
				if t.role == 'implementer' {
					_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{
						session_id: session.id
						worker_id:  t.assigned_member
					}) or { 0 }
				}
				post_kind := if task_terminal == 'completed' {
					if t.role == 'reviewer' { 'review' } else { 'done' }
				} else {
					'system'
				}
				post_body := if note.len > 0 {
					'[#${t.seq} ${t.title}] ${note}'
				} else {
					'[#${t.seq} ${t.title}] Finished with status ${sub_run.status}.'
				}
				_ = store.append_teamwork_board_post(initial_run.id, session.id, t.assigned_member,
					post_kind, post_body, [t.id]) or { TeamworkBoardPost{} }
				current_tasks[i] = TeamworkTask{
					...t
					status: task_terminal
					note:   note
				}
			} else {
				active_count++
			}
		}

		// Mark downstream tasks skipped when upstream dependencies failed/cancelled/skipped.
		mut status_by_id := map[string]string{}
		for t in current_tasks {
			status_by_id[t.id] = t.status
		}
		for i in 0 .. current_tasks.len {
			t := current_tasks[i]
			if t.status != 'queued' || t.held {
				continue
			}
			mut any_failed := false
			mut all_terminal := true
			mut any_completed := false
			for dep_id in t.depends_on {
				dep_status := status_by_id[dep_id] or { 'completed' }
				if dep_status in ['queued', 'running', 'verifying'] {
					all_terminal = false
				} else if dep_status == 'completed' {
					any_completed = true
				} else {
					any_failed = true
				}
			}
			should_skip := if t.role == 'reviewer' {
				all_terminal && t.depends_on.len > 0 && !any_completed
			} else {
				any_failed
			}
			if should_skip {
				skip_note := 'Skipped because an upstream dependency did not complete.'
				store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'skipped', '',
					skip_note, t.assigned_member) or {}
				store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
					'cancelled', skip_note, '', t.id, '', '', '', skip_note) or {}
				current_tasks[i] = TeamworkTask{
					...t
					status: 'skipped'
					note:   skip_note
				}
				status_by_id[t.id] = 'skipped'
			}
		}

		// Check if all non-reviewer tasks are terminal and we should enter verifying phase.
		if !entered_verifying {
			mut non_reviewer_pending := false
			mut has_queued_reviewer := false
			for t in current_tasks {
				if t.role != 'reviewer' && t.status in ['queued', 'running'] {
					non_reviewer_pending = true
				}
				if t.role == 'reviewer' && t.status == 'queued' && !t.held {
					has_queued_reviewer = true
				}
			}
			if !non_reviewer_pending && has_queued_reviewer {
				entered_verifying = true
				store.update_teamwork_phase(initial_run.id, session.id, 'verifying', 'Verifying',
					4) or {}
				store.update_teamwork_member_state(initial_run.id, session.id, 'coordinator',
					'working', 'Running verification review', '', '', config.provider, config.model,
					'', '') or {}
			}
		}

		// Dispatch ready queued tasks up to configurable concurrency bounds.
		mut worker_cap := teamwork_max_concurrent_workers(initial_run.max_concurrent_workers)
		parent_cap := subagent_max_active_per_parent()
		has_explicit_parent_cap := (os.getenv_opt('VEASEL_MAX_SUBAGENTS_PER_PARENT') or { '' }).trim_space().len > 0
		if has_explicit_parent_cap && parent_cap < worker_cap {
			worker_cap = parent_cap
		}
		effective_parent_cap := if has_explicit_parent_cap || parent_cap > worker_cap {
			parent_cap
		} else {
			worker_cap
		}
		mut available_slots := worker_cap - active_count
		parent_active := store.active_subagent_run_count(session.id)
		if effective_parent_cap - parent_active < available_slots {
			available_slots = effective_parent_cap - parent_active
		}
		total_subagent_cap := if has_explicit_parent_cap {
			subagent_max_runs_per_parent()
		} else {
			scaled_total := effective_parent_cap * 4
			base_total := subagent_max_runs_per_parent()
			if scaled_total > base_total {
				if scaled_total > max_subagent_runs_per_parent_ceiling {
					max_subagent_runs_per_parent_ceiling
				} else {
					scaled_total
				}
			} else {
				base_total
			}
		}
		for i in 0 .. current_tasks.len {
			if available_slots <= 0 {
				break
			}
			t := current_tasks[i]
			if t.status != 'queued' || t.held {
				continue
			}
			mut ready := true
			for dep_id in t.depends_on {
				dep_status := status_by_id[dep_id] or { 'completed' }
				if t.role == 'reviewer' {
					if dep_status !in ['completed', 'failed', 'cancelled', 'skipped'] {
						ready = false
						break
					}
				} else if dep_status != 'completed' {
					ready = false
					break
				}
			}
			if !ready {
				continue
			}
			eff_runner_target := if t.runner_target.trim_space().len > 0 {
				t.runner_target.trim_space()
			} else {
				initial_run.runner_target.trim_space()
			}
			if eff_runner_target.len > 0 && eff_runner_target.to_lower() != 'local' {
				nodes := store.list_runner_nodes('') or { []RunnerNode{} }
				target_task := TeamworkTask{
					...t
					runner_target: eff_runner_target
				}
				if matched_node := select_teamwork_runner_node(nodes, target_task) {
					brief := build_teamwork_worker_brief_with_project_context(initial_run.refined_brief,
						t, current_tasks, task_summaries, project_context)
					scope := resolve_directory_scope(app.store, session.directory)
					project_slug := if scope.matched && scope.project_id.len > 0 {
						scope.project_id
					} else {
						os.base(session.directory)
					}
					lease := enqueue_teamwork_task_runner_lease_with_context(mut store, initial_run,
						target_task, matched_node, matched_node.org_id, brief, scope.project_id,
						project_slug, config.provider, config.model) or {
						failed_count++
						err_text := truncate_utf8_bytes(err.msg(), 1024)
						store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'failed',
							'', err_text, t.assigned_member) or {}
						current_tasks[i] = TeamworkTask{
							...t
							status: 'failed'
							note:   err_text
						}
						status_by_id[t.id] = 'failed'
						continue
					}
					task_state := if t.role == 'reviewer' { 'verifying' } else { 'running' }
					current_tasks[i] = TeamworkTask{
						...t
						node_lease_id: lease.id
						status:        task_state
					}
					status_by_id[t.id] = task_state
					active_count++
					available_slots--
					continue
				} else if eff_runner_target.to_lower() != 'auto' {
					failed_count++
					err_text := 'No eligible online runner node available for runner_target "${eff_runner_target}".'
					store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'failed', '',
						err_text, t.assigned_member) or {}
					store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
						'failed', 'No matching runner node', '', t.id, config.provider, config.model,
						'', err_text) or {}
					current_tasks[i] = TeamworkTask{
						...t
						status: 'failed'
						note:   err_text
					}
					status_by_id[t.id] = 'failed'
					continue
				}
			}
			if store.total_subagent_run_count(session.id) >= total_subagent_cap {
				cap_err := 'Subagent run ceiling (${total_subagent_cap}) reached for this session.'
				app.fail_remaining_queued_teamwork_tasks(mut current_tasks, initial_run.id,
					session.id, cap_err)
				app.cancel_teamwork_active_workers(mut current_tasks, initial_run.id, session.id)
				store.finish_teamwork_run(initial_run.id, session.id, 'failed', 'Failed', '',
					cap_err) or {}
				return
			}
			if t.role == 'implementer' && t.owned_paths.len > 0 {
				acquire_teamwork_worker_symbol_locks(mut store, session.id, session.directory,
					t.assigned_member, t.owned_paths) or {
					if err.msg().starts_with('symbol_intent_conflict:') && active_count > 0 {
						// Intra-team active lock: serialize cleanly until the owning worker finishes.
						continue
					}
					failed_count++
					err_text := truncate_utf8_bytes(err.msg(), 1024)
					store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'failed', '',
						err_text, t.assigned_member) or {}
					store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
						'failed', 'Symbol lock conflict', '', t.id, config.provider, config.model,
						'', err_text) or {}
					current_tasks[i] = TeamworkTask{
						...t
						status: 'failed'
						note:   err_text
					}
					status_by_id[t.id] = 'failed'
					continue
				}
			}
			brief := build_teamwork_worker_brief_with_project_context(initial_run.refined_brief,
				t, current_tasks, task_summaries, project_context)
			req_id := if t.retry_count > 0 {
				'tw-${initial_run.id}-${t.seq}-r${t.retry_count}'
			} else {
				'tw-${initial_run.id}-${t.seq}'
			}
			mut worker_provider := config.provider
			mut worker_model := config.model
			snap_for_member := store.get_teamwork_snapshot(session.id, initial_run.id) or {
				TeamworkRunSnapshot{}
			}
			for m in snap_for_member.members {
				if m.name == t.assigned_member && m.provider.len > 0 && m.model.len > 0 {
					worker_provider = m.provider
					worker_model = m.model
					break
				}
			}
			// Enforce parent_permission_ceiling before spawning any worker subagent.
			worker_scope := if t.role == 'implementer' {
				['repository.read', 'repository.write']
			} else {
				['repository.read']
			}
			enforce_parent_permission_ceiling(initial_run.parent_permission_ceiling, worker_scope) or {
				failed_count++
				err_text := truncate_utf8_bytes(err.msg(), 1024)
				store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'failed', '',
					err_text, t.assigned_member) or {}
				current_tasks[i] = TeamworkTask{
					...t
					status: 'failed'
					note:   err_text
				}
				status_by_id[t.id] = 'failed'
				continue
			}
			// Pass resolved provider/model explicitly so Person, CLI, and session preferences propagate cleanly.
			prepared := app.prepare_subagent_task_with_attribution(session.id, '', req_id, t.role,
				brief, worker_provider, worker_model, policy, AgentToolPolicy{}, initial_run.id,
				t.assigned_member) or {
				if t.role == 'implementer' {
					_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{
						session_id: session.id
						worker_id:  t.assigned_member
					}) or { 0 }
				}
				failed_count++
				err_text := truncate_utf8_bytes(err.msg(), 1024)
				store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'failed', '',
					err_text, t.assigned_member) or {}
				store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
					'failed', 'Failed to start', '', t.id, config.provider, config.model, '',
					err_text) or {}
				_ = store.append_teamwork_board_post(initial_run.id, session.id, t.assigned_member,
					'system', '[#${t.seq} ${t.title}] Unable to start worker: ${err_text}',
					[t.id]) or { TeamworkBoardPost{} }
				current_tasks[i] = TeamworkTask{
					...t
					status: 'failed'
					note:   err_text
				}
				status_by_id[t.id] = 'failed'
				continue
			}
			launched := app.launch_prepared_subagent_task(prepared) or {
				if t.role == 'implementer' {
					_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{
						session_id: session.id
						worker_id:  t.assigned_member
					}) or { 0 }
				}
				failed_count++
				err_text := truncate_utf8_bytes(err.msg(), 1024)
				store.update_teamwork_task_state(initial_run.id, session.id, t.id, 'failed',
					prepared.run.id, err_text, t.assigned_member) or {}
				store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
					'failed', 'Failed to launch', prepared.run.id, t.id, prepared.run.provider,
					prepared.run.model, '', err_text) or {}
				current_tasks[i] = TeamworkTask{
					...t
					subagent_run_id: prepared.run.id
					status:          'failed'
					note:            err_text
				}
				status_by_id[t.id] = 'failed'
				continue
			}
			task_state := if t.role == 'reviewer' { 'verifying' } else { 'running' }
			store.update_teamwork_task_state(initial_run.id, session.id, t.id, task_state,
				launched.id, 'Dispatched to ${t.assigned_member}', t.assigned_member) or {}
			store.update_teamwork_member_state(initial_run.id, session.id, t.assigned_member,
				'working', 'Working on #${t.seq}: ${t.title}', launched.id, t.id,
				launched.provider, launched.model, '', '') or {}
			current_tasks[i] = TeamworkTask{
				...t
				subagent_run_id: launched.id
				status:          task_state
			}
			status_by_id[t.id] = task_state
			active_count++
			available_slots--
		}

		// Check if all tasks are terminal.
		mut any_pending := false
		for t in current_tasks {
			if t.status in ['queued', 'running', 'verifying'] {
				any_pending = true
				break
			}
		}
		if !any_pending {
			break
		}
		time.sleep(teamwork_worker_poll_interval_ms * time.millisecond)
	}

	if app.teamwork_is_cancelled(mut turn_ctx, initial_run.id, session.id) {
		store.finish_teamwork_run(initial_run.id, session.id, 'cancelled', 'Cancelled', '',
			'Cancelled by user.') or {}
		return
	}
	mut final_status := if completed_count == 0 && failed_count > 0 {
		'failed'
	} else {
		'completed'
	}
	mut final_phase := if final_status == 'completed' { 'Completed' } else { 'Failed' }
	mut final_err := if final_status == 'failed' {
		'All teamwork execution tasks failed.'
	} else {
		''
	}
	if final_status == 'completed' {
		store.update_teamwork_phase(initial_run.id, session.id, 'verifying', 'Two-Stage Verification',
			4) or {}
		verify_res := app.verify_teamwork_run(session.id, initial_run.id, TeamworkVerifyInput{}) or {
			TeamworkVerifyResponse{
				passed:                 false
				verification_stage:     'failed'
				spec_review_status:     'failed'
				spec_review_summary:    err.msg()
				quality_review_status:  'skipped'
				quality_review_summary: ''
			}
		}
		if !verify_res.passed {
			final_status = 'failed'
			final_phase = 'Verification Failed'
			final_err = if verify_res.quality_review_status == 'failed' {
				verify_res.quality_review_summary
			} else {
				verify_res.spec_review_summary
			}
		} else {
			app.enqueue_verified_teamwork_branches(session.id, initial_run.id)
		}
	}
	mut has_worktree_changes := false
	for t in current_tasks {
		if t.role == 'implementer' && t.subagent_run_id.len > 0 {
			if sub := store.get_subagent_run(t.subagent_run_id) {
				if sub.workspace_ready && sub.workspace_base_commit.len > 0 {
					has_worktree_changes = true
					break
				}
			}
		}
	}
	summary := build_teamwork_final_summary_with_options(initial_run, current_tasks,
		has_worktree_changes)
	store.finish_teamwork_run(initial_run.id, session.id, final_status, final_phase, summary,
		final_err) or {}
}

fn evaluate_teamwork_spec_review(snap TeamworkRunSnapshot) (bool, string) {
	if snap.run.refined_brief.trim_space().len == 0 && snap.run.goal.trim_space().len == 0 {
		return false, 'Spec review failed: teamwork run has no refined brief or goal.'
	}
	mut completed := 0
	for t in snap.tasks {
		if t.status == 'completed' {
			completed++
		}
		lower := t.note.to_lower()
		if lower.contains('spec_fail') || lower.contains('spec_reject')
			|| lower.contains('spec review failed') {
			return false, 'Spec review failed on #${t.seq} (${t.title}): ${truncate_utf8_bytes(t.note, 240)}'
		}
	}
	if snap.tasks.len > 0 && completed == 0 {
		return false, 'Spec review failed: no tasks completed against the acceptance criteria.'
	}
	return true, 'Spec review passed: deliverables align with refined brief and acceptance criteria.'
}

fn evaluate_teamwork_quality_review(mut store Store, snap TeamworkRunSnapshot, workspace_dir string) (bool, string) {
	if snap.run.spec_review_status != 'passed' {
		return false, 'Quality review blocked: spec_review has not passed.'
	}
	for t in snap.tasks {
		if t.status != 'completed' {
			continue
		}
		if t.role in ['implementer', 'reviewer'] && t.note.trim_space().len == 0 {
			return false, 'Quality review failed: #${t.seq} (${t.title}) has no verification summary or receipt.'
		}
		lower := t.note.to_lower()
		if lower.contains('unverified_pass') || lower.contains('quality_fail')
			|| lower.contains('skipped_tests') {
			return false, 'Quality review failed on #${t.seq} (${t.title}): unverified pass or quality marker detected.'
		}
	}
	for entry in snap.merge_queue {
		if entry.status in ['conflict', 'failed'] {
			return false, 'Quality review failed: merge queue entry ${entry.branch} is ${entry.status}.'
		}
	}
	// Inspect ready implementer worktrees for leftover conflict markers if git is present.
	if workspace_dir.len > 0 && os_is_git_repo(workspace_dir) {
		for m in snap.members {
			if m.role != 'implementer' || m.subagent_run_id.len == 0 {
				continue
			}
			sub := store.get_subagent_run(m.subagent_run_id) or { continue }
			if sub.workspace_ready && sub.workspace_base_commit.len > 0 {
				wt := os_subagent_worktree_dir(store.path, sub.id)
				if wt.len > 0 {
					_ = run_workspace_git_command_output(wt, ['diff', '--check',
						sub.workspace_base_commit, '--'], 32 * 1024) or {
						if err.msg().contains('conflict') {
							return false, 'Quality review failed: conflict markers detected in ${m.name} worktree.'
						}
						''
					}
				}
			}
		}
	}
	return true, 'Quality review passed: verification receipts and diff cleanliness confirmed.'
}

fn os_is_git_repo(dir string) bool {
	_ = workspace_git_common_directory(dir) or { return false }
	return true
}

fn os_subagent_worktree_dir(store_path string, run_id string) string {
	if store_path == ':memory:' || store_path.len == 0 {
		return ''
	}
	candidate := store_worktree_path(store_path, run_id)
	return candidate
}

fn (app &App) verify_teamwork_run(session_id string, team_id string, input TeamworkVerifyInput) !TeamworkVerifyResponse {
	stage := input.stage.trim_space()
	if stage !in ['', 'spec_review', 'quality_review'] {
		return error('verification stage must be spec_review or quality_review')
	}
	mut store := app.store
	session := store.get_session(session_id)!
	mut snap := store.get_teamwork_snapshot(session_id, team_id)!
	if stage == 'quality_review' {
		if snap.run.spec_review_status != 'passed' {
			return error('spec_review_must_pass_first')
		}
		auto_ok, auto_msg := evaluate_teamwork_quality_review(mut store, snap, session.directory)
		q_ok := input.quality_passed or { auto_ok }
		q_msg := if input.quality_summary.trim_space().len > 0 {
			input.quality_summary.trim_space()
		} else if q_ok && !auto_ok {
			'Quality review passed.'
		} else if !q_ok && auto_ok {
			'Quality review failed.'
		} else {
			auto_msg
		}
		snap = store.record_teamwork_quality_review(team_id, session_id, input.task_id, q_ok,
			q_msg)!
		return TeamworkVerifyResponse{
			team_id:                team_id
			verification_stage:     snap.run.verification_stage
			spec_review_status:     snap.run.spec_review_status
			spec_review_summary:    snap.run.spec_review_summary
			quality_review_status:  snap.run.quality_review_status
			quality_review_summary: snap.run.quality_review_summary
			passed:                 q_ok
			snapshot:               snap
		}
	}
	// Stage 1: spec_review
	auto_spec_ok, auto_spec_msg := evaluate_teamwork_spec_review(snap)
	s_ok := input.spec_passed or { auto_spec_ok }
	s_msg := if input.spec_summary.trim_space().len > 0 {
		input.spec_summary.trim_space()
	} else if s_ok && !auto_spec_ok {
		'Spec review passed.'
	} else if !s_ok && auto_spec_ok {
		'Spec review failed.'
	} else {
		auto_spec_msg
	}
	snap = store.record_teamwork_spec_review(team_id, session_id, input.task_id, s_ok, s_msg)!
	if !s_ok || stage == 'spec_review' {
		return TeamworkVerifyResponse{
			team_id:                team_id
			verification_stage:     snap.run.verification_stage
			spec_review_status:     snap.run.spec_review_status
			spec_review_summary:    snap.run.spec_review_summary
			quality_review_status:  snap.run.quality_review_status
			quality_review_summary: snap.run.quality_review_summary
			passed:                 s_ok && stage == 'spec_review'
			snapshot:               snap
		}
	}
	// Stage 2: quality_review (only reached after spec_review passes)
	auto_q_ok, auto_q_msg := evaluate_teamwork_quality_review(mut store, snap, session.directory)
	q_ok := input.quality_passed or { auto_q_ok }
	q_msg := if input.quality_summary.trim_space().len > 0 {
		input.quality_summary.trim_space()
	} else if q_ok && !auto_q_ok {
		'Quality review passed.'
	} else if !q_ok && auto_q_ok {
		'Quality review failed.'
	} else {
		auto_q_msg
	}
	snap = store.record_teamwork_quality_review(team_id, session_id, input.task_id, q_ok, q_msg)!
	return TeamworkVerifyResponse{
		team_id:                team_id
		verification_stage:     snap.run.verification_stage
		spec_review_status:     snap.run.spec_review_status
		spec_review_summary:    snap.run.spec_review_summary
		quality_review_status:  snap.run.quality_review_status
		quality_review_summary: snap.run.quality_review_summary
		passed:                 s_ok && q_ok
		snapshot:               snap
	}
}

fn (app &App) enqueue_verified_teamwork_branches(session_id string, team_id string) {
	mut store := app.store
	snap := store.get_teamwork_snapshot(session_id, team_id) or { return }
	for member in snap.members {
		if member.role != 'implementer' || member.subagent_run_id.len == 0 {
			continue
		}
		sub := store.get_subagent_run(member.subagent_run_id) or { continue }
		if !sub.workspace_ready || sub.workspace_base_commit.len == 0 {
			continue
		}
		wt_path := store_worktree_path(store.path, sub.id)
		if wt_path.len == 0 {
			continue
		}
		branch := 'veasel/subagents/${sub.id}'
		_ = store.enqueue_refinery_merge(team_id, member.id, branch, wt_path) or { continue }
	}
}

fn (app &App) teamwork_is_cancelled(mut turn_ctx vcontext.Context, team_id string, session_id string) bool {
	if turn_context_error(mut turn_ctx) != none {
		return true
	}
	mut store := app.store
	run := store.get_teamwork_run(session_id, team_id) or { return true }
	return run.cancel_requested || run.status == 'cancelled'
}

fn (app &App) cancel_teamwork_active_workers(mut tasks []TeamworkTask, team_id string, session_id string) {
	mut store := app.store
	for i in 0 .. tasks.len {
		t := tasks[i]
		if t.status in ['running', 'verifying'] && (t.subagent_run_id.len > 0 || t.node_lease_id.len > 0) {
			if t.subagent_run_id.len > 0 {
				_ = app.cancel_subagent_run(session_id, t.subagent_run_id) or { SubagentRun{} }
			}
			if t.node_lease_id.len > 0 {
				store.mu.lock()
				_ = store.db.exec_param_many("UPDATE node_dispatch_leases SET status = 'cancelled', lease_expires_at = 0, error = 'Cancelled by teamwork stop.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued', 'leased', 'running')",
					[t.node_lease_id]) or { [] }
				store.mu.unlock()
			}
			if t.role == 'implementer' {
				_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{
					session_id: session_id
					worker_id:  t.assigned_member
				}) or { 0 }
			}
			store.update_teamwork_task_state(team_id, session_id, t.id, 'cancelled',
				t.subagent_run_id, 'Cancelled by teamwork stop.', t.assigned_member) or {}
			store.update_teamwork_member_state(team_id, session_id, t.assigned_member,
				'cancelled', 'Cancelled', t.subagent_run_id, t.id, '', '', '',
				'Cancelled by teamwork stop.') or {}
			tasks[i] = TeamworkTask{
				...t
				status: 'cancelled'
			}
		} else if t.status == 'queued' {
			store.update_teamwork_task_state(team_id, session_id, t.id, 'cancelled', '',
				'Cancelled before dispatch.', t.assigned_member) or {}
			store.update_teamwork_member_state(team_id, session_id, t.assigned_member,
				'cancelled', 'Cancelled', '', t.id, '', '', '', 'Cancelled before dispatch.') or {}
			tasks[i] = TeamworkTask{
				...t
				status: 'cancelled'
			}
		}
	}
}

fn (app &App) fail_remaining_queued_teamwork_tasks(mut tasks []TeamworkTask, team_id string,
	session_id string, err_msg string) {
	mut store := app.store
	for i in 0 .. tasks.len {
		t := tasks[i]
		if t.status == 'queued' {
			store.update_teamwork_task_state(team_id, session_id, t.id, 'failed', '', err_msg,
				t.assigned_member) or {}
			store.update_teamwork_member_state(team_id, session_id, t.assigned_member, 'failed',
				err_msg, '', t.id, '', '', '', err_msg) or {}
			tasks[i] = TeamworkTask{
				...t
				status: 'failed'
				note:   err_msg
			}
		}
	}
}

fn build_teamwork_direct_messages(workspace string, goal string, project_context string) []ChatMessage {
	base_system_prompt := 'Execute this focused single-step request concisely and summarize the exact result.'
	system_prompt := append_universal_project_context(base_system_prompt, project_context)
	return [
		ChatMessage{
			role:    'system'
			content: system_prompt
		},
		ChatMessage{
			role:    'user'
			content: 'Workspace: ${workspace}\nRequest: ${goal}'
		},
	]
}

fn build_teamwork_planner_messages(workspace string, refined_brief string, project_context string) []ChatMessage {
	base_system_prompt := 'You are the Teamwork Lead Coordinator. Decompose the brief into 1 to 6 focused milestone tasks with disjoint owned_paths for implementers. Allowed roles: "explorer" (read-only discovery), "implementer" (isolated worktree changes), "reviewer" (read-only verification). Respond ONLY with strict JSON: {"headline": "...", "tasks": [{"key": "t1", "title": "...", "description": "...", "role": "explorer|implementer|reviewer", "owned_paths": ["path/or/dir"], "depends_on": ["t0"]}]}.'
	system_prompt := append_universal_project_context(base_system_prompt, project_context)
	user_prompt := 'Workspace: ${workspace}\n\nRefined Brief:\n${refined_brief}'
	return [
		ChatMessage{
			role:    'system'
			content: system_prompt
		},
		ChatMessage{
			role:    'user'
			content: user_prompt
		},
	]
}

fn (app &App) plan_teamwork_tasks(mut turn_ctx vcontext.Context, session Session, run TeamworkRun,
	config ModelConfig) !(string, []TeamworkTask, []TeamworkMember) {
	project_context := app.resolve_session_project_context_for_session(session)
	messages := build_teamwork_planner_messages(session.directory, run.refined_brief,
		project_context)
	output := app.complete_teamwork_json_prompt(mut turn_ctx, config, session.directory,
		messages, time.now().add(90 * time.second))!
	if context_err := turn_context_error(mut turn_ctx) {
		return error(context_err)
	}
	mut draft := json2.decode[TeamworkPlanDraft](extract_teamwork_json_object(output.content)) or {
		repair_messages := [
			ChatMessage{
				role:    'system'
				content: 'Convert the provided text into valid JSON matching {"headline": string, "tasks": [{"key": string, "title": string, "description": string, "role": string, "owned_paths": [string], "depends_on": [string]}]}. Return JSON only.'
			},
			ChatMessage{
				role:    'user'
				content: output.content
			},
		]
		if repaired := app.complete_teamwork_json_prompt(mut turn_ctx, config, session.directory,
			repair_messages, time.now().add(45 * time.second)) {
			if repaired_draft := json2.decode[TeamworkPlanDraft](extract_teamwork_json_object(repaired.content)) {
				repaired_draft
			} else {
				TeamworkPlanDraft{}
			}
		} else {
			if turn_context_error(mut turn_ctx) != none {
				return error('cancelled')
			}
			TeamworkPlanDraft{}
		}
	}
	if draft.tasks.len == 0 {
		fb_title, fb_tasks, fb_members := fallback_teamwork_plan(run.id, run.refined_brief,
			config.provider, config.model)
		resolved_members := resolve_teamwork_members_with_people(session.directory, fb_members,
			config.provider, config.model, map[string]string{})!
		return fb_title, fb_tasks, resolved_members
	}
	tasks, members := normalize_teamwork_plan(run.id, draft.tasks, config.provider, config.model)
	resolved_members := resolve_teamwork_members_with_people(session.directory, members,
		config.provider, config.model, map[string]string{})!
	return truncate_utf8_bytes(draft.headline.trim_space(), 200), tasks, resolved_members
}

fn resolve_teamwork_members_with_people(workspace string, members []TeamworkMember,
	default_provider string, default_model string, explicit_bindings map[string]string) ![]TeamworkMember {
	mut resolved := []TeamworkMember{cap: members.len}
	for m in members {
		exp_id := explicit_bindings[m.role] or { '' }
		p := resolve_teamwork_person(workspace, m.role, exp_id)!
		eff_provider := if p.provider.len > 0 && p.model.len > 0 {
			p.provider
		} else {
			default_provider
		}
		eff_model := if p.provider.len > 0 && p.model.len > 0 {
			p.model
		} else {
			default_model
		}
		resolved << TeamworkMember{
			...m
			person_id: p.person_id
			ephemeral: p.ephemeral
			provider:  eff_provider
			model:     eff_model
		}
	}
	return resolved
}

fn fallback_teamwork_plan(team_id string, refined_brief string, provider string,
	model string) (string, []TeamworkTask, []TeamworkMember) {
	drafts := [
		TeamworkPlanDraftTask{
			key:         'explore'
			title:       'Explore relevant workspace context'
			description: 'Inspect the repository structure, files, and tests relevant to: ${refined_brief}'
			role:        'explorer'
			owned_paths: []string{}
			depends_on:  []string{}
		},
		TeamworkPlanDraftTask{
			key:         'implement'
			title:       'Implement requested changes'
			description: 'Implement the requested work in an isolated worktree according to the brief: ${refined_brief}'
			role:        'implementer'
			owned_paths: []string{}
			depends_on:  ['explore']
		},
	]
	tasks, members := normalize_teamwork_plan(team_id, drafts, provider, model)
	return 'Structured team plan', tasks, members
}

fn normalize_teamwork_plan(team_id string, raw_drafts []TeamworkPlanDraftTask, provider string,
	model string) ([]TeamworkTask, []TeamworkMember) {
	max_input := teamwork_max_tasks_per_run(0) - 1
	limit := if raw_drafts.len > max_input { max_input } else { raw_drafts.len }
	mut drafts := []TeamworkPlanDraftTask{cap: limit + 1}
	mut uuids := []string{cap: limit + 1}
	mut key_to_idx := map[string]int{}
	for i in 0 .. limit {
		raw := raw_drafts[i]
		role := match raw.role.trim_space().to_lower() {
			'explorer', 'implementer', 'reviewer' { raw.role.trim_space().to_lower() }
			else { 'implementer' }
		}
		title := if raw.title.trim_space().len > 0 {
			truncate_utf8_bytes(raw.title.trim_space(), 160)
		} else {
			'Task ${i + 1}'
		}
		desc := if raw.description.trim_space().len > 0 {
			truncate_utf8_bytes(raw.description.trim_space(), 4096)
		} else {
			title
		}
		mut clean_paths := []string{}
		for p in raw.owned_paths {
			cleaned := p.trim_space().replace('\\', '/').trim_left('./').trim_right('/')
			if cleaned.len > 0 && cleaned !in clean_paths {
				clean_paths << cleaned
			}
		}
		key := if raw.key.trim_space().len > 0 {
			raw.key.trim_space()
		} else {
			'task-${i + 1}'
		}
		if key !in key_to_idx {
			key_to_idx[key] = drafts.len
		}
		drafts << TeamworkPlanDraftTask{
			key:           key
			title:         title
			description:   desc
			role:          role
			owned_paths:   clean_paths
			depends_on:    raw.depends_on
			runner_target: raw.runner_target.trim_space()
		}
		uuids << uuid.new_v4().str()
	}

	mut deps := [][]int{len: drafts.len, init: []int{}}
	for i, d in drafts {
		for dep_key in d.depends_on {
			dep_idx := key_to_idx[dep_key.trim_space()] or { continue }
			if dep_idx == i || dep_idx in deps[i] {
				continue
			}
			deps[i] << dep_idx
		}
	}

	// Break cycles via 3-color DFS (0=unvisited, 1=visiting, 2=visited).
	mut color := []int{len: drafts.len, init: 0}
	for i in 0 .. drafts.len {
		if color[i] == 0 {
			break_teamwork_cycles_dfs(i, mut color, mut deps)
		}
	}

	// Enforce disjoint owned_paths across parallel implementer tasks.
	for i in 0 .. drafts.len {
		if drafts[i].role != 'implementer' {
			continue
		}
		for j in (i + 1) .. drafts.len {
			if drafts[j].role != 'implementer' {
				continue
			}
			if !teamwork_owned_paths_conflict(drafts[i].owned_paths, drafts[j].owned_paths) {
				continue
			}
			if teamwork_depends_on_reachable(j, i, deps)
				|| teamwork_depends_on_reachable(i, j, deps) {
				continue
			}
			deps[j] << i
		}
	}

	// Auto-append a final reviewer task whenever implementer tasks exist
	// unless the plan already ends with a reviewer task.
	mut impl_indices := []int{}
	for i, d in drafts {
		if d.role == 'implementer' {
			impl_indices << i
		}
	}
	if impl_indices.len > 0 {
		if drafts.len > 0 && drafts[drafts.len - 1].role == 'reviewer' {
			rev_idx := drafts.len - 1
			for impl_idx in impl_indices {
				if impl_idx !in deps[rev_idx]
					&& !teamwork_depends_on_reachable(impl_idx, rev_idx, deps) {
					deps[rev_idx] << impl_idx
				}
			}
		} else {
			drafts << TeamworkPlanDraftTask{
				key:         'auto-reviewer'
				title:       'Verify team implementation'
				description: 'Review all implementer changes, diffs, and verification evidence read-only against the brief.'
				role:        'reviewer'
				owned_paths: []string{}
				depends_on:  []string{}
			}
			uuids << uuid.new_v4().str()
			deps << impl_indices.clone()
		}
	}

	// Deterministic topological order (Kahn's algorithm, lowest index tie-break).
	mut in_degree := []int{len: drafts.len, init: 0}
	mut dependents := [][]int{len: drafts.len, init: []int{}}
	for u in 0 .. drafts.len {
		in_degree[u] = deps[u].len
		for v in deps[u] {
			dependents[v] << u
		}
	}
	mut topo := []int{cap: drafts.len}
	mut placed := []bool{len: drafts.len, init: false}
	for topo.len < drafts.len {
		mut picked := -1
		for i in 0 .. drafts.len {
			if !placed[i] && in_degree[i] == 0 {
				picked = i
				break
			}
		}
		if picked == -1 {
			for i in 0 .. drafts.len {
				if !placed[i] {
					picked = i
					break
				}
			}
		}
		placed[picked] = true
		topo << picked
		for dep_of in dependents[picked] {
			if in_degree[dep_of] > 0 {
				in_degree[dep_of]--
			}
		}
	}

	mut role_counts := map[string]int{}
	mut tasks := []TeamworkTask{cap: drafts.len}
	mut members := []TeamworkMember{cap: drafts.len}
	for seq_idx, idx in topo {
		d := drafts[idx]
		task_id := uuids[idx]
		role_counts[d.role] = (role_counts[d.role] or { 0 }) + 1
		member_name := '${d.role}-${role_counts[d.role]}'
		mut dep_uuids := []string{cap: deps[idx].len}
		for dep_idx in deps[idx] {
			dep_uuids << uuids[dep_idx]
		}
		tasks << TeamworkTask{
			id:              task_id
			team_id:         team_id
			seq:             seq_idx + 1
			title:           d.title
			description:     d.description
			role:            d.role
			assigned_member: member_name
			owned_paths:     d.owned_paths
			depends_on:      dep_uuids
			status:          'queued'
			runner_target:   d.runner_target
		}
		members << TeamworkMember{
			id:          uuid.new_v4().str()
			team_id:     team_id
			name:        member_name
			role:        d.role
			agent_id:    d.role
			task_id:     task_id
			status:      'queued'
			activity:    'Queued for #${seq_idx + 1}'
			owned_paths: d.owned_paths
			provider:    provider
			model:       model
		}
	}
	return tasks, members
}

fn break_teamwork_cycles_dfs(u int, mut color []int, mut deps [][]int) {
	color[u] = 1
	mut kept := []int{cap: deps[u].len}
	for v in deps[u] {
		if color[v] == 1 {
			continue // Drop cycle back-edge.
		}
		if color[v] == 0 {
			break_teamwork_cycles_dfs(v, mut color, mut deps)
		}
		kept << v
	}
	deps[u] = kept
	color[u] = 2
}

fn teamwork_depends_on_reachable(start int, target int, deps [][]int) bool {
	mut visited := []bool{len: deps.len, init: false}
	mut stack := [start]
	for stack.len > 0 {
		curr := stack.pop()
		if curr == target {
			return true
		}
		if visited[curr] {
			continue
		}
		visited[curr] = true
		for nxt in deps[curr] {
			if !visited[nxt] {
				stack << nxt
			}
		}
	}
	return false
}

fn teamwork_owned_paths_conflict(a []string, b []string) bool {
	if a.len == 0 || b.len == 0 {
		return true
	}
	for pa in a {
		for pb in b {
			if teamwork_paths_overlap(pa, pb) {
				return true
			}
		}
	}
	return false
}

fn teamwork_split_path_symbol(raw string) (string, string) {
	trimmed := raw.trim_space().replace('\\', '/').trim_left('./').trim_right('/')
	if idx := trimmed.index('#') {
		return trimmed[..idx].trim_right('/'), trimmed[idx + 1..].trim_space()
	}
	return trimmed, ''
}

fn acquire_teamwork_worker_symbol_locks(mut store Store, session_id string, root string,
	worker_id string, owned_paths []string) ! {
	mut acquired := []string{}
	for raw in owned_paths {
		path, sym := teamwork_split_path_symbol(raw)
		if path.len == 0 || path in ['.', '*', '**'] {
			continue
		}
		target_sym := if sym.len > 0 { sym } else { '*' }
		sym_lock := store.acquire_symbol_intent_lock_in_root(root, SymbolLockAcquireInput{
			session_id:    session_id
			worker_id:     worker_id
			path:          path
			symbol_name:   target_sym
			lease_seconds: default_symbol_lock_lease_seconds
		}) or {
			for id in acquired {
				_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{ id: id }) or { 0 }
			}
			return err
		}
		acquired << sym_lock.id
	}
}

fn teamwork_paths_overlap(raw_a string, raw_b string) bool {
	a, sym_a := teamwork_split_path_symbol(raw_a)
	b, sym_b := teamwork_split_path_symbol(raw_b)
	if a.len == 0 || b.len == 0 || a in ['.', '*', '**'] || b in ['.', '*', '**'] {
		return true
	}
	if a == b && sym_a.len > 0 && sym_b.len > 0 && sym_a != sym_b {
		return false
	}
	return a == b || a.starts_with('${b}/') || b.starts_with('${a}/')
}

fn build_teamwork_worker_brief(refined_brief string, task TeamworkTask, all_tasks []TeamworkTask,
	summaries map[string]string) string {
	return build_teamwork_worker_brief_with_project_context(refined_brief, task, all_tasks,
		summaries, '')
}

fn build_teamwork_worker_brief_with_project_context(refined_brief string, task TeamworkTask,
	all_tasks []TeamworkTask, summaries map[string]string, project_context string) string {
	mut parts := [
		'Teamwork Goal & Brief:\n${truncate_utf8_bytes(refined_brief, 2500)}',
		'Assigned Milestone (#${task.seq} - ${task.title}):\n${task.description}',
	]
	clean_ctx := project_context.trim_space()
	if clean_ctx.len > 0 && !refined_brief.contains('<veasel_project_context>') {
		parts << clean_ctx
	}
	if task.owned_paths.len > 0 {
		parts << 'Owned Paths (stay strictly within these paths): ${task.owned_paths.join(', ')}'
	}
	if task.depends_on.len > 0 {
		mut dep_lines := ['Prior Dependency Outcomes:']
		for dep_id in task.depends_on {
			for other in all_tasks {
				if other.id == dep_id {
					summary := summaries[dep_id] or { other.note }
					dep_lines << '- #${other.seq} (${other.title}, ${other.status}): ${truncate_utf8_bytes(summary, 800)}'
				}
			}
		}
		parts << dep_lines.join('\n')
	}
	return truncate_utf8_bytes(parts.join('\n\n'), 8000)
}

fn truncate_summary_clean(raw string, max_bytes int) string {
	trimmed := raw.trim_space()
	if trimmed.len <= max_bytes {
		return trimmed
	}
	cut := truncate_utf8_bytes(trimmed, max_bytes)
	if sp := cut.last_index(' ') {
		if sp > max_bytes / 2 {
			return cut[..sp].trim_space() + '...'
		}
	}
	return cut.trim_space() + '...'
}

fn build_teamwork_final_summary(run TeamworkRun, tasks []TeamworkTask) string {
	has_impl := tasks.any(it.role == 'implementer' && it.subagent_run_id.len > 0)
	return build_teamwork_final_summary_with_options(run, tasks, has_impl)
}

fn build_teamwork_final_summary_with_options(run TeamworkRun, tasks []TeamworkTask,
	has_worktree_changes bool) string {
	mut lines := ['### Teamwork Summary', '', '**Goal:** ${truncate_summary_clean(run.goal, 240)}',
		'']
	for t in tasks {
		icon := match t.status {
			'completed' { '✓' }
			'failed' { '✗' }
			'cancelled', 'skipped' { '○' }
			else { '•' }
		}
		lines << '#### ${icon} #${t.seq} ${t.title} (${t.assigned_member} · ${t.status})'
		clean_note := t.note.trim_space()
		if clean_note.len > 0 {
			lines << truncate_summary_clean(clean_note, 1400)
		}
		lines << ''
	}
	if has_worktree_changes {
		lines << '_Implementer changes are isolated in child worktrees. Use **Integrate Changes** in the Teamwork panel to review and apply them._'
	}
	return truncate_utf8_bytes(lines.join('\n').trim_space(), 16 * 1024)
}

fn parse_runner_target_labels(raw string) []string {
	mut trimmed := raw.trim_space()
	if trimmed.to_lower().starts_with('labels:') {
		trimmed = trimmed['labels:'.len..].trim_space()
	} else if trimmed.to_lower().starts_with('label:') {
		trimmed = trimmed['label:'.len..].trim_space()
	}
	mut labels := []string{}
	for part in trimmed.split(',') {
		p := part.trim_space()
		if p.len > 0 && p !in labels {
			labels << p
		}
	}
	return labels
}

fn select_teamwork_runner_node(nodes []RunnerNode, task TeamworkTask) ?RunnerNode {
	target := task.runner_target.trim_space()
	if target.len == 0 || target.to_lower() == 'local' {
		return none
	}
	mut eligible := []RunnerNode{}
	for node in nodes {
		if node.status != 'online' || node.max_concurrent_runs <= 0
			|| node.active_runs >= node.max_concurrent_runs {
			continue
		}
		eligible << node
	}
	if eligible.len == 0 {
		return none
	}
	mut candidates := []RunnerNode{}
	if target.to_lower() == 'auto' {
		candidates = eligible.clone()
	} else {
		for node in eligible {
			if node.id == target || node.name == target {
				candidates << node
			}
		}
		if candidates.len == 0 {
			req_labels := parse_runner_target_labels(target)
			if req_labels.len > 0 {
				for node in eligible {
					if node_matches_required_labels(node.labels, req_labels) {
						candidates << node
					}
				}
			}
		}
	}
	if candidates.len == 0 {
		return none
	}
	mut best := candidates[0]
	mut best_free := best.max_concurrent_runs - best.active_runs
	for cand in candidates[1..] {
		free := cand.max_concurrent_runs - cand.active_runs
		if free > best_free || (free == best_free && cand.active_runs < best.active_runs) {
			best = cand
			best_free = free
		}
	}
	return best
}

fn teamwork_target_required_labels(target string, node RunnerNode) []string {
	clean := target.trim_space()
	if clean.len == 0 || clean.to_lower() in ['local', 'auto'] || clean == node.id
		|| clean == node.name {
		return []string{}
	}
	return parse_runner_target_labels(clean)
}

fn enqueue_teamwork_task_runner_lease(mut store Store, run TeamworkRun, task TeamworkTask,
	node RunnerNode, org_id string, brief string) !NodeDispatchLease {
	return enqueue_teamwork_task_runner_lease_with_context(mut store, run, task, node, org_id,
		brief, '', run.id, run.target_provider, run.target_model)
}

fn enqueue_teamwork_task_runner_lease_with_context(mut store Store, run TeamworkRun,
	task TeamworkTask, node RunnerNode, org_id string, brief string, project_id string,
	project_slug string, provider string, model string) !NodeDispatchLease {
	eff_org := if org_id.trim_space().len > 0 { org_id.trim_space() } else { node.org_id }
	if eff_org.len == 0 {
		return error('runner node organization is required to enqueue dispatch lease')
	}
	required_labels := teamwork_target_required_labels(task.runner_target, node)
	eff_slug := if project_slug.trim_space().len > 0 {
		project_slug.trim_space()
	} else {
		run.id
	}
	member_name := if task.assigned_member.trim_space().len > 0 {
		task.assigned_member.trim_space()
	} else {
		'worker-${task.seq}'
	}
	payload := NodeDispatchPayload{
		project_slug:     eff_slug
		branch:           'veasel/teamwork/${run.id}/${task.id}'
		fleet_spec:       PortableFleetBundle{
			schema_version:   1
			kind:             'veasel.fleet.json'
			slug:             'teamwork-${run.id[..if run.id.len > 8 { 8 } else { run.id.len }]}'
			name:             'Teamwork: ${truncate_utf8_bytes(task.title, 80)}'
			description:      truncate_utf8_bytes(run.goal, 240)
			handoff_mode:     'direct'
			execution_policy: run.execution_policy
			members:          [
				SharedFleetMember{
					name:             member_name
					role:             task.role
					specialty:        task.title
					provider:         provider
					model:            model
					execution_policy: run.execution_policy
				},
			]
		}
		prompt:           brief
		execution_policy: run.execution_policy
		node_labels:      required_labels
	}
	lease := store.enqueue_node_dispatch_lease(eff_org, node.id, project_id, run.id, run.session_id,
		'teamwork_task', payload, 'teamwork:${run.id}')!
	task_state := if task.role == 'reviewer' { 'verifying' } else { 'running' }
	note := 'Dispatched to runner node ${node.name} (${node.id}) via lease ${lease.id}'
	store.set_teamwork_task_node_lease(run.id, run.session_id, task.id, task_state, lease.id,
		note, task.assigned_member)!
	if task.assigned_member.len > 0 {
		store.update_teamwork_member_state(run.id, run.session_id, task.assigned_member, 'working',
			'Running on node ${node.name}', '', task.id, provider, model, '', '') or {}
	}
	return lease
}

fn reconcile_teamwork_node_lease(mut store Store, run TeamworkRun, task TeamworkTask) !(bool, string, string) {
	if task.node_lease_id.len == 0 {
		return false, '', ''
	}
	lease := store.get_node_dispatch_lease(task.node_lease_id)!
	if lease.status in ['queued', 'leased', 'running'] {
		return false, '', ''
	}
	if lease.status == 'completed' {
		res := json2.decode[TeamworkNodeTaskResult](lease.result_json) or {
			TeamworkNodeTaskResult{
				summary: lease.result_json
			}
		}
		branch := res.branch.trim_space()
		if branch.len > 0 {
			member_id := if task.assigned_member.len > 0 { task.assigned_member } else { task.id }
			_ = store.enqueue_refinery_merge(run.id, member_id, branch, res.worktree_path.trim_space()) or {
				RefineryQueueEntry{}
			}
		}
		mut note_parts := []string{}
		primary_summary := if res.summary.trim_space().len > 0 {
			res.summary.trim_space()
		} else {
			res.response.trim_space()
		}
		if primary_summary.len > 0 {
			note_parts << primary_summary
		}
		if branch.len > 0 {
			note_parts << 'branch: ${branch}'
		}
		if res.artifacts.len > 0 {
			note_parts << 'artifacts: ${res.artifacts.join(', ')}'
		}
		note := if note_parts.len > 0 {
			truncate_utf8_bytes(note_parts.join(' | '), 2048)
		} else {
			'Completed on remote runner node.'
		}
		return true, 'completed', note
	}
	terminal := if lease.status == 'cancelled' { 'cancelled' } else { 'failed' }
	err_note := if lease.error.trim_space().len > 0 {
		truncate_utf8_bytes(lease.error.trim_space(), 1024)
	} else {
		'Remote runner lease finished with status ${lease.status}.'
	}
	return true, terminal, err_note
}

fn recover_interrupted_teamwork_runs(mut app App) !int {
	mut store := app.store
	store.mu.lock()
	run_rows := store.db.exec("SELECT id, session_id FROM teamwork_runs WHERE status IN ('planning', 'running', 'verifying') ORDER BY created_at ASC, rowid ASC")!
	store.mu.unlock()
	mut recovered := 0
	for row in run_rows {
		team_id := row.val(0)
		session_id := row.val(1)
		mut mu := app.teamwork_mutex
		mu.lock()
		already_active := team_id in app.teamwork_cancels
		closing := app.teamwork_closing
		mu.unlock()
		if already_active {
			continue
		}
		snap := store.get_teamwork_snapshot(session_id, team_id) or { continue }
		if snap.run.cancel_requested {
			store.mu.lock()
			store.db.begin() or {
				store.mu.unlock()
				continue
			}
			_ = store.db.exec_param_many("UPDATE teamwork_tasks SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND status IN ('queued', 'running', 'verifying')",
				[team_id]) or { [] }
			_ = store.db.exec_param_many("UPDATE teamwork_members SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND status IN ('queued', 'working', 'waiting')",
				[team_id]) or { [] }
			store.db.commit() or {}
			store.mu.unlock()
			store.finish_teamwork_run(team_id, session_id, 'cancelled', 'Cancelled', '',
				'Cancelled before restart.') or {}
			recovered++
			continue
		}
		session := store.get_session(session_id) or {
			store.finish_teamwork_run(team_id, session_id, 'failed', 'Failed', '',
				'Teamwork session missing during crash recovery.') or {}
			recovered++
			continue
		}
		if snap.tasks.len == 0 {
			if snap.run.status == 'planning' {
				_ = store.append_teamwork_board_post(team_id, session_id, 'coordinator', 'system',
					'[recovery] Resuming interrupted planning phase after server restart.', []string{}) or {
					TeamworkBoardPost{}
				}
				store.mu.lock()
				store.db.begin() or {
					store.mu.unlock()
					continue
				}
				insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.recovered',
					EventData{
						teamwork_id:     team_id
						teamwork_status: snap.run.status
						teamwork_phase:  snap.run.phase_label
					}) or {}
				store.db.commit() or {}
				store.mu.unlock()
				store.notify_events_published()
				if !closing {
					if _ := app.resolve_teamwork_model_config(session, snap.run.target_provider,
						snap.run.target_model)
					{
						app.spawn_teamwork_orchestrator(session, snap.run) or {}
					}
				}
				recovered++
			} else {
				store.finish_teamwork_run(team_id, session_id, 'failed', 'Failed', '',
					'The server restarted before this teamwork run recorded any tasks.') or {}
				recovered++
			}
			continue
		}
		mut reset_task_ids := []string{}
		mut reset_members := []string{}
		mut lease_ids := []string{}
		mut sub_ids := []string{}
		for t in snap.tasks {
			if t.status in ['running', 'verifying'] {
				reset_task_ids << t.id
				if t.assigned_member.len > 0 && t.assigned_member !in reset_members {
					reset_members << t.assigned_member
				}
				if t.node_lease_id.len > 0 {
					lease_ids << t.node_lease_id
				}
				if t.subagent_run_id.len > 0 {
					sub_ids << t.subagent_run_id
				}
			}
		}
		store.mu.lock()
		store.db.begin() or {
			store.mu.unlock()
			continue
		}
		for tid in reset_task_ids {
			_ = store.db.exec_param_many("UPDATE teamwork_tasks SET status = 'queued', subagent_run_id = '', node_lease_id = '', retry_count = retry_count + 1, note = 'Re-queued after server restart for safe retry.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?",
				[tid, team_id]) or { [] }
		}
		for sid in sub_ids {
			_ = store.db.exec_param_many("UPDATE subagent_runs SET status = 'uncertain', error = 'The server stopped before this child run reached a recorded result.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued', 'running')",
				[sid]) or { [] }
		}
		for lid in lease_ids {
			_ = store.db.exec_param_many("UPDATE node_dispatch_leases SET status = 'cancelled', lease_expires_at = 0, error = 'Re-queued after control plane restart.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued', 'leased', 'running')",
				[lid]) or { [] }
		}
		_ = store.db.exec_param_many("UPDATE teamwork_members SET status = 'queued', activity = 'Recovered after restart; awaiting dispatch', subagent_run_id = '', updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND role != 'coordinator' AND status = 'working'",
			[team_id]) or { [] }
		_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'system',
			'[recovery] Server restarted; re-queued ${reset_task_ids.len} interrupted task(s) for safe retry.',
			reset_task_ids) or { TeamworkBoardPost{} }
		insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.recovered', EventData{
			teamwork_id:     team_id
			teamwork_status: snap.run.status
			teamwork_phase:  snap.run.phase_label
		}) or {}
		store.db.commit() or {}
		store.mu.unlock()
		store.notify_events_published()
		for member_name in reset_members {
			_ = store.release_symbol_intent_locks(SymbolLockReleaseInput{
				session_id: session_id
				worker_id:  member_name
			}) or { 0 }
		}
		if !closing {
			if _ := app.resolve_teamwork_model_config(session, snap.run.target_provider,
				snap.run.target_model)
			{
				app.spawn_teamwork_orchestrator(session, snap.run) or {}
			}
		}
		recovered++
	}
	return recovered
}
