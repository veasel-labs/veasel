module main

import os

fn sample_primary_model_config() ModelConfig {
	return ModelConfig{
		provider:          'anthropic'
		base_url:          'https://api.anthropic.com'
		model:             'claude-sonnet-4-5'
		api_key:           'test-key'
		session_id:        'sess_router_1'
		max_output_tokens: 4096
		permission_mode:   'ask'
	}
}

fn test_model_role_router_routes_planning_and_review_to_architect_model() {
	primary := sample_primary_model_config()
	cfg := ModelRoleRouterConfig{
		architect_model: 'claude-opus-4-6'
		editor_model:    'claude-haiku-4-5'
	}

	plan_routed, plan_decision := route_model_config_for_turn(primary, cfg, ModelRoleTurnContext{
		messages: [
			ChatMessage{
				role:    'user'
				content: 'Design an architecture plan and evaluate tradeoffs for tool batching.'
			},
		]
	})
	assert plan_decision.role == .architect
	assert plan_decision.role_label == 'architect'
	assert !plan_decision.fallback_used
	assert plan_decision.selected_model == 'claude-opus-4-6'
	assert plan_routed.model == 'claude-opus-4-6'
	assert plan_routed.provider == primary.provider
	assert plan_routed.api_key == primary.api_key
	assert plan_routed.session_id == primary.session_id

	review_routed, review_decision := route_model_config_for_turn(primary, cfg, ModelRoleTurnContext{
		messages:          [
			ChatMessage{
				role:    'user'
				content: 'Fix the bug in auth.v'
			},
		]
		acceptance_review: true
	})
	assert review_decision.role == .architect
	assert review_decision.reason == 'acceptance_review'
	assert review_routed.model == 'claude-opus-4-6'
}

fn test_model_role_router_routes_edits_and_tool_followups_to_editor_model() {
	primary := sample_primary_model_config()
	cfg := ModelRoleRouterConfig{
		architect_model: 'claude-opus-4-6'
		editor_model:    'claude-haiku-4-5'
	}

	edit_routed, edit_decision := route_model_config_for_turn(primary, cfg, ModelRoleTurnContext{
		messages:            [
			ChatMessage{
				role:    'user'
				content: 'Fix the failing unit test in execution_policy_test.v and patch the bug.'
			},
		]
		code_change_request: true
	})
	assert edit_decision.role == .editor
	assert edit_decision.role_label == 'editor'
	assert !edit_decision.fallback_used
	assert edit_routed.model == 'claude-haiku-4-5'

	// Tool-followup on a code-change turn routes to editor_model.
	followup_routed, followup_decision := route_model_config_for_turn(primary, cfg, ModelRoleTurnContext{
		messages:            [
			ChatMessage{
				role:    'user'
				content: 'Analyze this module and fix the bug.'
			},
			ChatMessage{
				role:    'tool'
				content: '{"files":["a.v"]}'
			},
		]
		round:               1
		code_change_request: true
	})
	assert followup_decision.role == .editor
	assert followup_decision.reason == 'tool_followup'
	assert followup_routed.model == 'claude-haiku-4-5'

	// Read-only architecture/review turn with tool results stays on architect_model.
	readonly_arch_routed, readonly_arch_decision := route_model_config_for_turn(primary, cfg,
		ModelRoleTurnContext{
			messages:            [
				ChatMessage{
					role:    'user'
					content: 'Analyze this module architecture and review tradeoffs.'
				},
				ChatMessage{
					role:    'tool'
					content: '{"files":["a.v"]}'
				},
			]
			round:               1
			code_change_request: false
			has_tool_results:    true
		})
	assert readonly_arch_decision.role == .architect
	assert readonly_arch_decision.reason == 'architect_prompt'
	assert readonly_arch_routed.model == 'claude-opus-4-6'

	// Active edit phase routes to editor_model.
	phase_routed, phase_decision := route_model_config_for_turn(primary, cfg, ModelRoleTurnContext{
		messages:          [
			ChatMessage{
				role:    'user'
				content: 'Continue'
			},
		]
		edit_phase_active: true
	})
	assert phase_decision.role == .editor
	assert phase_decision.reason == 'edit_phase_active'
	assert phase_routed.model == 'claude-haiku-4-5'
}

fn test_model_role_router_falls_back_gracefully_when_unconfigured() {
	primary := sample_primary_model_config()

	// Completely unconfigured: architect and editor turns fall back to primary.
	empty_cfg := ModelRoleRouterConfig{}
	assert !empty_cfg.has_any_override()

	arch_routed, arch_decision := route_model_config_for_turn(primary, empty_cfg, ModelRoleTurnContext{
		messages: [
			ChatMessage{
				role:    'user'
				content: 'Review the architecture and write an ADR.'
			},
		]
	})
	assert arch_decision.role == .architect
	assert arch_decision.fallback_used
	assert arch_routed.model == primary.model

	ed_routed, ed_decision := route_model_config_for_turn(primary, empty_cfg, ModelRoleTurnContext{
		messages:            [
			ChatMessage{
				role:    'user'
				content: 'Edit main.v to fix the panic.'
			},
		]
		code_change_request: true
	})
	assert ed_decision.role == .editor
	assert ed_decision.fallback_used
	assert ed_routed.model == primary.model

	// Partial configuration: architect set, editor unset -> editor falls back cleanly.
	partial_cfg := ModelRoleRouterConfig{
		architect_model: 'claude-opus-4-6'
	}
	assert partial_cfg.has_any_override()
	partial_arch, partial_arch_dec := route_model_config_for_turn(primary, partial_cfg,
		ModelRoleTurnContext{
			messages: [
				ChatMessage{
					role:    'user'
					content: 'Plan the refactor.'
				},
			]
		})
	assert partial_arch.model == 'claude-opus-4-6'
	assert !partial_arch_dec.fallback_used

	partial_ed, partial_ed_dec := route_model_config_for_turn(primary, partial_cfg, ModelRoleTurnContext{
		messages:            [
			ChatMessage{
				role:    'user'
				content: 'Patch main.v'
			},
		]
		code_change_request: true
		has_tool_results:    true
	})
	assert partial_ed.model == primary.model
	assert partial_ed_dec.role == .editor
	assert partial_ed_dec.fallback_used

	// Neutral prompt -> default primary without fallback flag.
	def_routed, def_decision := route_model_config_for_turn(primary, ModelRoleRouterConfig{
		architect_model: 'claude-opus-4-6'
		editor_model:    'claude-haiku-4-5'
	}, ModelRoleTurnContext{
		messages: [
			ChatMessage{
				role:    'user'
				content: 'Hello there!'
			},
		]
	})
	assert def_decision.role == .default
	assert def_decision.role_label == 'default'
	assert !def_decision.fallback_used
	assert def_routed.model == primary.model
}

fn test_model_role_router_explicit_role_and_env_config() {
	primary := sample_primary_model_config()
	prev_arch := os.getenv(architect_model_env)
	prev_ed := os.getenv(editor_model_env)
	defer {
		if prev_arch.len > 0 {
			os.setenv(architect_model_env, prev_arch, true)
		} else {
			os.unsetenv(architect_model_env)
		}
		if prev_ed.len > 0 {
			os.setenv(editor_model_env, prev_ed, true)
		} else {
			os.unsetenv(editor_model_env)
		}
	}

	os.setenv(architect_model_env, '  o3-architect  ', true)
	os.setenv(editor_model_env, 'gpt-5-mini-editor', true)
	env_cfg := model_role_router_config_from_env()
	assert env_cfg.architect_model == 'o3-architect'
	assert env_cfg.editor_model == 'gpt-5-mini-editor'

	// Explicit role override takes precedence over prompt heuristics.
	forced_arch, dec := route_model_config_for_turn(primary, env_cfg, ModelRoleTurnContext{
		messages:      [
			ChatMessage{
				role:    'user'
				content: 'Fix typo in README.md'
			},
		]
		explicit_role: 'architect'
	})
	assert dec.role == .architect
	assert dec.reason == 'explicit_role'
	assert forced_arch.model == 'o3-architect'

	// Control characters in env var are rejected safely.
	os.setenv(architect_model_env, 'bad\nmodel', true)
	sanitized := model_role_router_config_from_env()
	assert sanitized.architect_model == ''
}

fn test_plan_first_role_route_routes_complex_multifile_tasks_through_architect_first() {
	primary := sample_primary_model_config()
	cfg := ModelRoleRouterConfig{
		architect_model: 'claude-opus-4-6'
		editor_model:    'claude-haiku-4-5'
	}

	// Complex multi-file task -> architect (plan) -> implementer -> reviewer.
	complex := plan_first_role_route(primary, cfg, PlanFirstTaskProfile{
		prompt:       'Refactor storage and API routing across modules'
		target_files: ['store.v', 'api.v', 'teamwork.v']
		cross_module: true
	})
	assert complex.plan_first
	assert complex.complexity_score >= 4
	assert complex.stages.len == 3
	assert complex.stages[0].stage_name == 'plan'
	assert complex.stages[0].role == 'architect'
	assert complex.stages[0].model_role == .architect
	assert complex.stages[0].selected_model == 'claude-opus-4-6'
	assert complex.stages[0].read_only
	assert complex.stages[0].requires_approval
	assert complex.stages[1].stage_name == 'implement'
	assert complex.stages[1].role == 'implementer'
	assert complex.stages[1].model_role == .editor
	assert complex.stages[1].selected_model == 'claude-haiku-4-5'
	assert !complex.stages[1].read_only
	assert complex.stages[2].stage_name == 'review'
	assert complex.stages[2].role == 'reviewer'
	assert complex.stages[2].model_role == .architect
	assert complex.stages[2].selected_model == 'claude-opus-4-6'
	assert complex.stages[2].read_only

	// Pre-approved plan clears approval gate on the plan stage.
	approved := plan_first_role_route(primary, cfg, PlanFirstTaskProfile{
		prompt:        'High-risk auth change'
		target_files:  ['api_auth.v']
		high_risk:     true
		plan_approved: true
	})
	assert approved.plan_first
	assert !approved.stages[0].requires_approval

	// Simple single-file fix skips plan stage and goes implementer -> reviewer.
	simple := plan_first_role_route(primary, cfg, PlanFirstTaskProfile{
		prompt:       'Fix typo in comment'
		target_files: ['README.md']
	})
	assert !simple.plan_first
	assert simple.stages.len == 2
	assert simple.stages[0].stage_name == 'implement'
	assert simple.stages[0].role == 'implementer'
	assert simple.stages[1].stage_name == 'review'
	assert simple.stages[1].role == 'reviewer'

	// Unconfigured overrides fall back cleanly to primary model.
	fallback := plan_first_role_route(primary, ModelRoleRouterConfig{}, PlanFirstTaskProfile{
		prompt:       'Multi-file migration'
		target_files: ['a.v', 'b.v', 'c.v']
	})
	assert fallback.plan_first
	assert fallback.stages[0].selected_model == primary.model
	assert fallback.stages[1].selected_model == primary.model
	assert fallback.stages[2].selected_model == primary.model
}
