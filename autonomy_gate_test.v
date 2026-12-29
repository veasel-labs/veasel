module main

struct AutonomyGateCase {
	mode                  AutonomyMode
	action                AutonomyAction
	expected_allowed      bool
	expected_approval     bool
	expected_verification bool
}

fn test_autonomy_gate_exhaustive_matrix() {
	cases := [
		// manual: allows read_only and plan; blocks every mutating/execution action.
		AutonomyGateCase{.manual, .read_only, true, false, false},
		AutonomyGateCase{.manual, .plan, true, false, false},
		AutonomyGateCase{.manual, .edit_workspace, false, true, false},
		AutonomyGateCase{.manual, .run_tests, false, true, false},
		AutonomyGateCase{.manual, .schedule_autopilot, false, true, false},
		AutonomyGateCase{.manual, .dispatch_worker, false, true, false},
		AutonomyGateCase{.manual, .merge_pr, false, true, true},
		AutonomyGateCase{.manual, .publish_external, false, true, true},
		// supervised: allows through dispatch_worker; requires approval for merge_pr and publish_external.
		AutonomyGateCase{.supervised, .read_only, true, false, false},
		AutonomyGateCase{.supervised, .plan, true, false, false},
		AutonomyGateCase{.supervised, .edit_workspace, true, false, false},
		AutonomyGateCase{.supervised, .run_tests, true, false, false},
		AutonomyGateCase{.supervised, .schedule_autopilot, true, false, false},
		AutonomyGateCase{.supervised, .dispatch_worker, true, false, false},
		AutonomyGateCase{.supervised, .merge_pr, false, true, true},
		AutonomyGateCase{.supervised, .publish_external, false, true, true},
		// auto: allows up to merge_pr (verification required); publish_external still requires approval.
		AutonomyGateCase{.auto, .read_only, true, false, false},
		AutonomyGateCase{.auto, .plan, true, false, false},
		AutonomyGateCase{.auto, .edit_workspace, true, false, false},
		AutonomyGateCase{.auto, .run_tests, true, false, false},
		AutonomyGateCase{.auto, .schedule_autopilot, true, false, false},
		AutonomyGateCase{.auto, .dispatch_worker, true, false, false},
		AutonomyGateCase{.auto, .merge_pr, true, false, true},
		AutonomyGateCase{.auto, .publish_external, false, true, true},
	]
	assert cases.len == 24
	for c in cases {
		dec := evaluate_autonomy_gate(c.mode, c.action)
		assert dec.mode == c.mode
		assert dec.action == c.action
		assert dec.allowed == c.expected_allowed, 'mode=${c.mode} action=${c.action} allowed=${dec.allowed}'
		assert dec.requires_approval == c.expected_approval, 'mode=${c.mode} action=${c.action} approval=${dec.requires_approval}'
		assert dec.requires_verification == c.expected_verification, 'mode=${c.mode} action=${c.action} verify=${dec.requires_verification}'
		assert dec.reason.len > 0
	}
}

fn test_autonomy_gate_verification_and_publish_override_context() {
	// Auto mode MUST block merge_pr if verification has NOT passed.
	unverified_merge := evaluate_autonomy_gate_with_context(.auto, .merge_pr, AutonomyPolicyContext{
		verification_passed:    false
		allow_publish_override: false
	})
	assert !unverified_merge.allowed
	assert unverified_merge.requires_verification

	// Auto mode allows merge_pr once verification passes.
	verified_merge := evaluate_autonomy_gate_with_context(.auto, .merge_pr, AutonomyPolicyContext{
		verification_passed:    true
		allow_publish_override: false
	})
	assert verified_merge.allowed
	assert !verified_merge.requires_approval

	// Auto mode blocks publish_external even with override if verification failed.
	unverified_pub := evaluate_autonomy_gate_with_context(.auto, .publish_external, AutonomyPolicyContext{
		verification_passed:    false
		allow_publish_override: true
	})
	assert !unverified_pub.allowed
	assert unverified_pub.requires_approval

	// Auto mode allows publish_external only when BOTH override and verification pass.
	overridden_pub := evaluate_autonomy_gate_with_context(.auto, .publish_external, AutonomyPolicyContext{
		verification_passed:    true
		allow_publish_override: true
	})
	assert overridden_pub.allowed
	assert !overridden_pub.requires_approval

	// Supervised and manual modes NEVER allow publish_external even if override flag is set.
	sup_pub := evaluate_autonomy_gate_with_context(.supervised, .publish_external, AutonomyPolicyContext{
		verification_passed:    true
		allow_publish_override: true
	})
	assert !sup_pub.allowed
	assert sup_pub.requires_approval

	man_pub := evaluate_autonomy_gate_with_context(.manual, .publish_external, AutonomyPolicyContext{
		verification_passed:    true
		allow_publish_override: true
	})
	assert !man_pub.allowed
	assert man_pub.requires_approval
}

fn test_autonomy_gate_fail_closed_defaults_for_unknown_or_empty_inputs() {
	assert parse_autonomy_mode('') == .manual
	assert parse_autonomy_mode('   ') == .manual
	assert parse_autonomy_mode('yolo') == .manual
	assert parse_autonomy_mode('SUPERVISED') == .supervised
	assert parse_autonomy_mode('Auto') == .auto

	// Unknown mode defaults to manual and blocks dispatch_worker.
	unknown_mode := evaluate_autonomy_gate_from_strings('', 'dispatch_worker')
	assert unknown_mode.mode == .manual
	assert !unknown_mode.allowed
	assert unknown_mode.requires_approval

	unknown_mode2 := evaluate_autonomy_gate_from_strings('unrestricted', 'schedule_autopilot')
	assert unknown_mode2.mode == .manual
	assert !unknown_mode2.allowed
	assert unknown_mode2.requires_approval

	// Unknown or empty action fails closed even in auto mode.
	unknown_action := evaluate_autonomy_gate_from_strings('auto', '')
	assert !unknown_action.allowed
	assert unknown_action.requires_approval

	unknown_action2 := evaluate_autonomy_gate_from_strings('auto', 'rm_rf_prod')
	assert !unknown_action2.allowed
	assert unknown_action2.requires_approval
}
