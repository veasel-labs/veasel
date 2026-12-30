module main

// Canonical Autonomy Gate (#1048).
// Provides a single fail-closed decision table across manual, supervised, and
// auto modes covering read-only inspection, planning, workspace edits, tests,
// autopilot scheduling, worker dispatch, PR merge, and external publishing.

pub enum AutonomyMode {
	manual
	supervised
	auto
}

pub enum AutonomyAction {
	read_only
	plan
	edit_workspace
	run_tests
	schedule_autopilot
	dispatch_worker
	merge_pr
	publish_external
}

pub struct AutonomyPolicyContext {
pub:
	verification_passed    bool
	allow_publish_override bool
}

pub struct AutonomyDecision {
pub:
	mode                  AutonomyMode
	action                AutonomyAction
	allowed               bool
	requires_approval     bool
	requires_verification bool
	reason                string
}

pub fn autonomy_mode_label(mode AutonomyMode) string {
	return match mode {
		.manual { 'manual' }
		.supervised { 'supervised' }
		.auto { 'auto' }
	}
}

pub fn autonomy_action_label(action AutonomyAction) string {
	return match action {
		.read_only { 'read_only' }
		.plan { 'plan' }
		.edit_workspace { 'edit_workspace' }
		.run_tests { 'run_tests' }
		.schedule_autopilot { 'schedule_autopilot' }
		.dispatch_worker { 'dispatch_worker' }
		.merge_pr { 'merge_pr' }
		.publish_external { 'publish_external' }
	}
}

// parse_autonomy_mode parses a mode label and fails closed to .manual on
// empty or unknown input.
pub fn parse_autonomy_mode(raw string) AutonomyMode {
	return match raw.trim_space().to_lower() {
		'auto' { .auto }
		'supervised' { .supervised }
		'manual' { .manual }
		else { .manual }
	}
}

pub fn parse_autonomy_action(raw string) !AutonomyAction {
	return match raw.trim_space().to_lower() {
		'read_only', 'read' { .read_only }
		'plan' { .plan }
		'edit_workspace', 'edit' { .edit_workspace }
		'run_tests', 'test' { .run_tests }
		'schedule_autopilot', 'schedule' { .schedule_autopilot }
		'dispatch_worker', 'dispatch' { .dispatch_worker }
		'merge_pr', 'auto_merge', 'merge' { .merge_pr }
		'publish_external', 'publish' { .publish_external }
		else { error('unknown autonomy action: ${raw}') }
	}
}

// evaluate_autonomy_gate evaluates the canonical fail-closed policy table for
// (mode, action):
// - manual: allows read_only and plan; blocks all mutating/execution actions
//   requiring explicit human approval (including schedule_autopilot and
//   dispatch_worker).
// - supervised: allows read_only, plan, edit_workspace, run_tests,
//   schedule_autopilot, and dispatch_worker; requires human approval for
//   merge_pr and publish_external.
// - auto: allows up to merge_pr (subject to verification passing); still
//   requires explicit human approval for publish_external unless overridden by
//   policy via evaluate_autonomy_gate_with_context.
pub fn evaluate_autonomy_gate(mode AutonomyMode, action AutonomyAction) AutonomyDecision {
	return evaluate_autonomy_gate_with_context(mode, action, AutonomyPolicyContext{
		verification_passed:    true
		allow_publish_override: false
	})
}

// evaluate_autonomy_gate_with_context evaluates the autonomy gate with
// explicit verification and policy-override context.
pub fn evaluate_autonomy_gate_with_context(mode AutonomyMode, action AutonomyAction, ctx AutonomyPolicyContext) AutonomyDecision {
	if action in [.read_only, .plan] {
		return AutonomyDecision{
			mode:                  mode
			action:                action
			allowed:               true
			requires_approval:     false
			requires_verification: false
			reason:                'non-mutating action permitted in ${autonomy_mode_label(mode)} mode'
		}
	}

	match mode {
		.manual {
			return AutonomyDecision{
				mode:                  .manual
				action:                action
				allowed:               false
				requires_approval:     true
				requires_verification: action in [.merge_pr, .publish_external]
				reason:                'manual mode blocks mutating action ${autonomy_action_label(action)} pending human approval'
			}
		}
		.supervised {
			if action in [.edit_workspace, .run_tests, .schedule_autopilot, .dispatch_worker] {
				return AutonomyDecision{
					mode:                  .supervised
					action:                action
					allowed:               true
					requires_approval:     false
					requires_verification: false
					reason:                'supervised mode permits ${autonomy_action_label(action)}'
				}
			}
			return AutonomyDecision{
				mode:                  .supervised
				action:                action
				allowed:               false
				requires_approval:     true
				requires_verification: true
				reason:                'supervised mode requires human approval for ${autonomy_action_label(action)}'
			}
		}
		.auto {
			if action in [.edit_workspace, .run_tests, .schedule_autopilot, .dispatch_worker] {
				return AutonomyDecision{
					mode:                  .auto
					action:                action
					allowed:               true
					requires_approval:     false
					requires_verification: false
					reason:                'auto mode permits ${autonomy_action_label(action)}'
				}
			}
			if action == .merge_pr {
				if !ctx.verification_passed {
					return AutonomyDecision{
						mode:                  .auto
						action:                .merge_pr
						allowed:               false
						requires_approval:     false
						requires_verification: true
						reason:                'auto mode blocks merge_pr until verification passes'
					}
				}
				return AutonomyDecision{
					mode:                  .auto
					action:                .merge_pr
					allowed:               true
					requires_approval:     false
					requires_verification: true
					reason:                'auto mode permits merge_pr with passing verification'
				}
			}
			// publish_external still requires explicit approval unless explicitly
			// overridden by policy AND verification has passed.
			if ctx.allow_publish_override && ctx.verification_passed {
				return AutonomyDecision{
					mode:                  .auto
					action:                .publish_external
					allowed:               true
					requires_approval:     false
					requires_verification: true
					reason:                'auto mode permits publish_external under explicit policy override after verification'
				}
			}
			return AutonomyDecision{
				mode:                  .auto
				action:                .publish_external
				allowed:               false
				requires_approval:     true
				requires_verification: true
				reason:                'publish_external requires explicit approval even in auto mode'
			}
		}
	}
}

// evaluate_autonomy_gate_from_strings parses mode and action strings and fails
// closed whenever either input is empty or unrecognized.
pub fn evaluate_autonomy_gate_from_strings(raw_mode string, raw_action string) AutonomyDecision {
	mode := parse_autonomy_mode(raw_mode)
	action := parse_autonomy_action(raw_action) or {
		return AutonomyDecision{
			mode:                  mode
			action:                .publish_external
			allowed:               false
			requires_approval:     true
			requires_verification: true
			reason:                'unknown action rejected fail-closed: ${raw_action}'
		}
	}
	return evaluate_autonomy_gate(mode, action)
}
