module main

import os
import time
import uuid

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

fn test_nongit_goal_task_dispatch_links_workspace_and_allows_multiple_tasks() {
	tmp := os.join_path(os.temp_dir(), 'veasel-nongit-disp-${uuid.new_v4().str()}')
	ws := os.join_path(tmp, 'creative-ws')
	db_dir := os.join_path(tmp, 'db')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	os.mkdir_all(db_dir, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	goal := GoalAdmission{
		id:                      'goal-creative-nongit'
		schema_version:          2
		title:                   'Produce creative assets'
		authorized_repositories: []GoalRepository{}
		authorized_paths:        [os.real_path(ws)]
		acceptance_criteria:     [
			GoalCriterion{
				id:           'c1'
				description:  'Creative cut passes QA'
				verification: 'manual'
			},
		]
		delivery_mode:           'draft'
		policy_ceiling:          ['workspace.read', 'workspace.write', 'creative.edit', 'media.qa']
		deadline:                time.utc().add(time.hour).format_rfc3339()
		budget:                  GoalBudget{
			max_attempts:   4
			wall_seconds:   3600
			provider_turns: 4
		}
		tasks:                   [
			GoalTask{
				id:          'task-edit'
				title:       'Edit cut'
				paths:       ['export']
				recipe:      'creative'
				runner:      'local-v'
				verifier:    'review'
				permissions: ['workspace.read', 'creative.edit']
			},
			GoalTask{
				id:          'task-qa'
				title:       'QA cut'
				paths:       ['export']
				recipe:      'media_qa'
				runner:      'local-v'
				verifier:    'review'
				permissions: ['workspace.read', 'media.qa']
			},
		]
	}
	validate_goal_admission(goal) or {
		assert false, err.msg()
		panic(err)
	}
	_ = store.admit_goal(goal) or {
		assert false, err.msg()
		panic(err)
	}

	for tid in ['task-edit', 'task-qa'] {
		claim := store.claim_goal_task_for_dispatch(goal.id, tid) or {
			assert false, err.msg()
			panic(err)
		}
		nongit_ws := store.prepare_goal_task_attempt_nongit_workspace(goal.id, tid, claim,
			os.real_path(ws)) or {
			assert false, err.msg()
			panic(err)
		}
		assert nongit_ws.path == os.real_path(ws)
		assert nongit_ws.base_sha == ''
		assert nongit_ws.status == 'ready'

		sess := store.create_session(SessionInput{
			title:     'Task ${tid}'
			directory: nongit_ws.path
		}) or {
			assert false, err.msg()
			panic(err)
		}
		op_id := store.attach_goal_task_attempt_session(goal.id, tid, claim.state.attempt_count,
			claim.fencing_token, sess.id, '{"content":"Run ${tid}"}') or {
			assert false, err.msg()
			panic(err)
		}
		assert op_id.len > 0
	}
}
