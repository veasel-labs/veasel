module main

import os

// Asymmetric Architect / Editor Model Routing (#900).
// Routes planning, architecture, reasoning, and code-review turns to a
// configured architect model while routing code-edit, test-fix, and
// tool-followup turns to a fast editor model. Falls back gracefully to the
// session's primary model whenever a role model is unset.

const architect_model_env = 'VEASEL_ARCHITECT_MODEL'
const editor_model_env = 'VEASEL_EDITOR_MODEL'
const max_routed_model_name_bytes = 256

pub enum ModelRole {
	default
	architect
	editor
}

pub struct ModelRoleRouterConfig {
pub:
	architect_model string @[omitempty]
	editor_model    string @[omitempty]
}

pub struct ModelRoleTurnContext {
pub:
	messages            []ChatMessage
	round               int
	code_change_request bool
	edit_phase_active   bool
	has_tool_results    bool
	acceptance_review   bool
	explicit_role       string @[omitempty]
}

pub struct ModelRoleRoutingDecision {
pub:
	role           ModelRole
	role_label     string
	selected_model string
	fallback_used  bool
	reason         string
}

fn model_role_label(role ModelRole) string {
	return match role {
		.architect { 'architect' }
		.editor { 'editor' }
		.default { 'default' }
	}
}

fn parse_model_role(raw string) ?ModelRole {
	return match raw.trim_space().to_lower() {
		'architect', 'plan', 'planner', 'review', 'reviewer' { .architect }
		'editor', 'edit', 'coder', 'implementer' { .editor }
		'default', 'primary' { .default }
		else { none }
	}
}

fn sanitize_routed_model_name(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed.len > max_routed_model_name_bytes {
		return ''
	}
	for b in trimmed.bytes() {
		if b < 0x20 || b == 0x7f {
			return ''
		}
	}
	return trimmed
}

fn model_role_router_config_from_env() ModelRoleRouterConfig {
	return ModelRoleRouterConfig{
		architect_model: sanitize_routed_model_name(os.getenv(architect_model_env))
		editor_model:    sanitize_routed_model_name(os.getenv(editor_model_env))
	}
}

fn (cfg ModelRoleRouterConfig) has_any_override() bool {
	return sanitize_routed_model_name(cfg.architect_model).len > 0
		|| sanitize_routed_model_name(cfg.editor_model).len > 0
}

fn model_role_latest_user_text(messages []ChatMessage) string {
	for i := messages.len - 1; i >= 0; i-- {
		if messages[i].role == 'user' {
			trimmed := messages[i].content.trim_space()
			if trimmed.len > 0 {
				return trimmed
			}
		}
	}
	return ''
}

fn model_role_has_recent_tool_followup(messages []ChatMessage) bool {
	if messages.len == 0 {
		return false
	}
	for i := messages.len - 1; i >= 0; i-- {
		role := messages[i].role
		if role == 'tool' {
			return true
		}
		if role == 'user' {
			return false
		}
	}
	return false
}

fn model_role_contains_word_or_phrase(lower string, token string) bool {
	if token.contains(' ') {
		return lower.contains(token)
	}
	mut search_from := 0
	for search_from < lower.len {
		rel := lower[search_from..].index(token) or { return false }
		pos := search_from + rel
		end := pos + token.len
		left_ok := pos == 0 || !model_role_is_word_byte(lower[pos - 1])
		right_ok := end >= lower.len || !model_role_is_word_byte(lower[end])
		if left_ok && right_ok {
			return true
		}
		search_from = pos + 1
	}
	return false
}

fn model_role_is_word_byte(b u8) bool {
	return (b >= `a` && b <= `z`) || (b >= `0` && b <= `9`) || b == `_`
}

fn model_role_architect_prompt_score(lower string) int {
	architect_signals := [
		'architect',
		'architecture',
		'design',
		'plan',
		'planning',
		'review',
		'code review',
		'audit',
		'analyze',
		'analyse',
		'tradeoff',
		'trade-off',
		'rfc',
		'adr',
		'strategy',
		'critique',
		'evaluate',
		'assess',
		'compare',
		'explain why',
		'how should we',
		'propose an architecture',
	]
	mut score := 0
	for signal in architect_signals {
		if model_role_contains_word_or_phrase(lower, signal) {
			score++
		}
	}
	return score
}

fn model_role_editor_prompt_score(lower string) int {
	editor_signals := [
		'edit',
		'fix',
		'fix test',
		'fix the test',
		'fix bug',
		'implement',
		'patch',
		'refactor',
		'rename',
		'update',
		'modify',
		'replace',
		'add test',
		'write code',
		'apply change',
		'change the',
		'delete',
		'remove',
		'create file',
	]
	mut score := 0
	for signal in editor_signals {
		if model_role_contains_word_or_phrase(lower, signal) {
			score++
		}
	}
	return score
}

// classify_model_role deterministically classifies a turn into architect,
// editor, or default along with a short machine-readable reason.
fn classify_model_role(ctx ModelRoleTurnContext) (ModelRole, string) {
	if ctx.explicit_role.trim_space().len > 0 {
		if explicit := parse_model_role(ctx.explicit_role) {
			return explicit, 'explicit_role'
		}
	}
	if ctx.acceptance_review {
		return .architect, 'acceptance_review'
	}
	if ctx.edit_phase_active {
		return .editor, 'edit_phase_active'
	}
	if ctx.code_change_request
		&& (ctx.has_tool_results || model_role_has_recent_tool_followup(ctx.messages)) {
		return .editor, 'tool_followup'
	}
	latest := model_role_latest_user_text(ctx.messages).to_lower()
	if latest.len > 0 {
		architect_score := model_role_architect_prompt_score(latest)
		editor_score := model_role_editor_prompt_score(latest)
		if architect_score > 0 && architect_score >= editor_score && !ctx.code_change_request {
			return .architect, 'architect_prompt'
		}
		if editor_score > 0 && editor_score > architect_score {
			return .editor, 'editor_prompt'
		}
		if architect_score > 0 && editor_score == 0 {
			return .architect, 'architect_prompt'
		}
	}
	if ctx.code_change_request {
		return .editor, 'code_change_request'
	}
	return .default, 'default_primary'
}

// route_model_config_for_turn selects the effective ModelConfig for a turn,
// preserving provider credentials and session settings while swapping the model
// when the classified role has a configured override. Falls back cleanly to
// primary when unset.
fn route_model_config_for_turn(primary ModelConfig, router_cfg ModelRoleRouterConfig, ctx ModelRoleTurnContext) (ModelConfig, ModelRoleRoutingDecision) {
	role, reason := classify_model_role(ctx)
	architect_model := sanitize_routed_model_name(router_cfg.architect_model)
	editor_model := sanitize_routed_model_name(router_cfg.editor_model)

	match role {
		.architect {
			if architect_model.len > 0 {
				routed := ModelConfig{
					...primary
					model: architect_model
				}
				return routed, ModelRoleRoutingDecision{
					role:           .architect
					role_label:     model_role_label(.architect)
					selected_model: architect_model
					fallback_used:  false
					reason:         reason
				}
			}
			return primary, ModelRoleRoutingDecision{
				role:           .architect
				role_label:     model_role_label(.architect)
				selected_model: primary.model
				fallback_used:  true
				reason:         '${reason}_fallback_primary'
			}
		}
		.editor {
			if editor_model.len > 0 {
				routed := ModelConfig{
					...primary
					model: editor_model
				}
				return routed, ModelRoleRoutingDecision{
					role:           .editor
					role_label:     model_role_label(.editor)
					selected_model: editor_model
					fallback_used:  false
					reason:         reason
				}
			}
			return primary, ModelRoleRoutingDecision{
				role:           .editor
				role_label:     model_role_label(.editor)
				selected_model: primary.model
				fallback_used:  true
				reason:         '${reason}_fallback_primary'
			}
		}
		.default {
			return primary, ModelRoleRoutingDecision{
				role:           .default
				role_label:     model_role_label(.default)
				selected_model: primary.model
				fallback_used:  false
				reason:         reason
			}
		}
	}
}

// Plan-First Role Routing (#1048).
// Routes complex, cross-module, high-risk, or multi-file tasks through a
// read-only architect/planner stage before dispatching implementer and
// reviewer stages. Simple single-file tasks proceed directly to implementer
// and optional reviewer.

pub struct PlanFirstTaskProfile {
pub:
	prompt                string
	target_files          []string
	cross_module          bool
	high_risk             bool
	plan_approved         bool
	requires_verification bool = true
}

pub struct PlanFirstStage {
pub:
	stage_name        string // 'plan' | 'implement' | 'review'
	role              string // 'architect' | 'implementer' | 'reviewer'
	model_role        ModelRole
	selected_model    string
	read_only         bool
	requires_approval bool
}

pub struct PlanFirstRoutePlan {
pub:
	plan_first       bool
	complexity_score int
	reason           string
	stages           []PlanFirstStage
}

fn plan_first_unique_file_count(files []string) int {
	mut seen := map[string]bool{}
	for raw in files {
		trimmed := raw.trim_space()
		if trimmed.len > 0 {
			seen[trimmed] = true
		}
	}
	return seen.len
}

fn plan_first_prompt_signals_complexity(prompt string) bool {
	lower := prompt.to_lower()
	signals := [
		'refactor',
		'migrate',
		'migration',
		'architecture',
		'multi-file',
		'across modules',
		'redesign',
		'breaking change',
	]
	for sig in signals {
		if model_role_contains_word_or_phrase(lower, sig) {
			return true
		}
	}
	return false
}

pub fn plan_first_role_route(primary ModelConfig, router_cfg ModelRoleRouterConfig, profile PlanFirstTaskProfile) PlanFirstRoutePlan {
	unique_files := plan_first_unique_file_count(profile.target_files)
	mut score := 0
	mut reasons := []string{}
	if unique_files >= 3 {
		score += 2
		reasons << 'multi_file(${unique_files})'
	} else if unique_files == 2 {
		score += 1
		reasons << 'two_files'
	}
	if profile.cross_module {
		score += 2
		reasons << 'cross_module'
	}
	if profile.high_risk {
		score += 2
		reasons << 'high_risk'
	}
	if plan_first_prompt_signals_complexity(profile.prompt) {
		score += 1
		reasons << 'complex_prompt'
	}

	plan_first := score >= 2

	arch_cfg, _ := route_model_config_for_turn(primary, router_cfg, ModelRoleTurnContext{
		explicit_role: 'architect'
	})
	impl_cfg, _ := route_model_config_for_turn(primary, router_cfg, ModelRoleTurnContext{
		explicit_role: 'implementer'
	})
	rev_cfg, _ := route_model_config_for_turn(primary, router_cfg, ModelRoleTurnContext{
		explicit_role: 'reviewer'
	})

	mut stages := []PlanFirstStage{cap: 3}
	if plan_first {
		stages << PlanFirstStage{
			stage_name:        'plan'
			role:              'architect'
			model_role:        .architect
			selected_model:    arch_cfg.model
			read_only:         true
			requires_approval: !profile.plan_approved
		}
	}
	stages << PlanFirstStage{
		stage_name:        'implement'
		role:              'implementer'
		model_role:        .editor
		selected_model:    impl_cfg.model
		read_only:         false
		requires_approval: false
	}
	if profile.requires_verification {
		stages << PlanFirstStage{
			stage_name:        'review'
			role:              'reviewer'
			model_role:        .architect
			selected_model:    rev_cfg.model
			read_only:         true
			requires_approval: false
		}
	}

	reason := if plan_first {
		'plan_first:' + reasons.join('+')
	} else {
		'direct_implement'
	}
	return PlanFirstRoutePlan{
		plan_first:       plan_first
		complexity_score: score
		reason:           reason
		stages:           stages
	}
}
