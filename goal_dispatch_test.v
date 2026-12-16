module main

fn test_goal_v2_dispatch_fails_closed_without_permissions() {
	goal := GoalAdmission{
		schema_version: 2
	}
	goal_task_dispatch_policy_supported(goal) or {
		assert err.msg().contains('policy_ceiling and task permissions')
		return
	}
	assert false, 'dispatched a Goal v2 task without enforced permissions'
}

fn test_goal_v2_dispatch_enforces_task_permissions() {
	goal := GoalAdmission{
		schema_version: 2
		policy_ceiling: ['workspace.read', 'creative.edit', 'creative.render']
		tasks:          [
			GoalTask{
				id:          'render-scene'
				title:       'Render trailer'
				paths:       ['export']
				recipe:      'creative'
				runner:      'local-v'
				verifier:    'review'
				permissions: ['workspace.read', 'creative.edit']
			},
		]
	}
	goal_task_dispatch_policy_supported(goal) or { panic(err) }
	enforce_goal_task_dispatch_permissions(goal, goal.tasks[0], 'accept-edits') or { panic(err) }
	if _ := enforce_goal_task_dispatch_permissions(goal, goal.tasks[0], 'bypass') {
		assert false, 'bypass mode without process.execute permission must fail closed'
	}
}

fn test_goal_v1_dispatch_policy_remains_supported() {
	goal_task_dispatch_policy_supported(GoalAdmission{ schema_version: 1 }) or { panic(err) }
}
