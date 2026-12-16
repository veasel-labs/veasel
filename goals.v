module main

import db.sqlite
import json2
import os
import time
import veb

struct GoalAdmission {
	schema_version          int
	id                      string
	title                   string
	project_id              string @[omitempty]
	authorized_repositories []GoalRepository
	authorized_paths        []string @[omitempty]
	acceptance_criteria     []GoalCriterion
	deadline                string
	budget                  GoalBudget
	delivery_mode           string
	policy_ceiling          []string @[omitempty]
	tasks                   []GoalTask
}

struct GoalRepository {
	owner string
	name  string
	path  string
}

struct GoalCriterion {
	id           string
	description  string
	verification string
}

struct GoalBudget {
	max_attempts   int
	wall_seconds   int
	provider_turns int
}

struct GoalTask {
	id                string
	title             string
	repository        string
	base_sha          string
	paths             []string
	depends_on        []string
	recipe            string
	runner            string
	verifier          string
	permissions       []string @[omitempty]
	verifier_provider string   @[omitempty]
	verifier_model    string   @[omitempty]
	evidence_type     string   @[omitempty]
	artifact_digest   string   @[omitempty]
}

struct AdmittedGoal {
	id         string
	title      string
	status     string
	created_at string
}

enum GoalAdmissionResult {
	created
	replayed
	conflict
}

const goal_permission_effects = [
	'repository.read',
	'repository.write',
	'workspace.read',
	'workspace.write',
	'creative.edit',
	'creative.render',
	'media.qa',
	'research.fetch',
	'social.draft',
	'social.publish',
	'process.execute',
	'network.access',
	'git.commit',
	'git.push',
	'github.read',
	'github.issue.create',
	'github.issue.update',
	'github.pr.create',
	'github.pr.update',
	'github.comment.create',
	'github.label.set',
	'github.assign',
	'github.close',
	'github.merge',
	'release.publish',
]

fn migrate_nongit_goals_and_acceptances(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'goal_admissions', 'authorized_paths_json', "TEXT NOT NULL DEFAULT '[]'")!
	add_column_if_missing(db, 'goal_task_acceptances', 'evidence_type', "TEXT NOT NULL DEFAULT 'engineering'")!
	add_column_if_missing(db, 'goal_task_acceptances', 'artifact_digest', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'goal_task_acceptances', 'receipt_json', "TEXT NOT NULL DEFAULT '{}'")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (57)')!
	db.commit()!
}

fn migrate_goal_admissions(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec('CREATE TABLE IF NOT EXISTS goal_admissions (
		id TEXT PRIMARY KEY NOT NULL,
		title TEXT NOT NULL,
		manifest TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)')!
	db.exec('INSERT INTO schema_migrations (version) VALUES (35)')!
	db.commit()!
}

fn valid_goal_id(value string) bool {
	if value.len == 0 || value.len > 100 || value in ['.', '..'] {
		return false
	}
	for ch in value {
		if !(ch >= `a` && ch <= `z`) && !(ch >= `A` && ch <= `Z`) && !(ch >= `0` && ch <= `9`) && ch !in [
			`-`,
			`_`,
			`.`,
		] {
			return false
		}
	}
	return true
}

fn valid_goal_sha(value string) bool {
	if value.len !in [40, 64] {
		return false
	}
	for ch in value {
		if !(ch >= `0` && ch <= `9`) && !(ch >= `a` && ch <= `f`) {
			return false
		}
	}
	return true
}

fn valid_goal_relative_path(value string) bool {
	if value.contains_any('\\:\x00') {
		return false
	}
	for segment in value.split('/') {
		if segment.trim_space() == '' || segment in ['.', '..'] || segment.to_lower() == '.git' {
			return false
		}
	}
	return true
}

fn validate_goal_admission(goal GoalAdmission) ! {
	if goal.schema_version !in [1, 2, 3] || !valid_goal_id(goal.id) || !valid_session_title(goal.title) {
		return error('Goal requires schema_version 1, 2, or 3, a valid id and a title')
	}
	validate_goal_permission_fields(goal)!
	if goal.delivery_mode !in ['report', 'draft'] {
		return error('Goal delivery_mode must be report or draft')
	}
	time.parse_rfc3339(goal.deadline) or { return error('Goal deadline must use RFC 3339') }
	if goal.budget.max_attempts <= 0 || goal.budget.wall_seconds <= 0 || goal.budget.provider_turns <= 0 {
		return error('Goal budget limits must be positive')
	}
	has_nongit_scope := goal.authorized_paths.len > 0 || goal.project_id.trim_space().len > 0
	if (goal.authorized_repositories.len == 0 && !has_nongit_scope) || goal.acceptance_criteria.len == 0
		|| goal.tasks.len == 0 {
		return error('Goal requires repositories or authorized paths, acceptance criteria and tasks')
	}
	for ap in goal.authorized_paths {
		clean_ap := ap.trim_space()
		if clean_ap.len == 0 || clean_ap.contains('\x00') || !os.is_abs_path(clean_ap) {
			return error('Goal authorized_paths entries must be non-empty absolute paths')
		}
		if os.is_link(clean_ap) {
			return error('Goal authorized_paths must not be symbolic links')
		}
	}
	mut repositories := map[string]bool{}
	for repository in goal.authorized_repositories {
		key := '${repository.owner}/${repository.name}'.to_lower()
		if !valid_goal_id(repository.owner) || !valid_goal_id(repository.name)
			|| repository.path.trim_space() == '' || repository.path.contains('\x00') || repositories[key] {
			return error('Goal has an invalid or repeated authorized repository')
		}
		repositories[key] = true
	}
	mut criteria := map[string]bool{}
	for criterion in goal.acceptance_criteria {
		if !valid_goal_id(criterion.id) || criteria[criterion.id]
			|| criterion.description.trim_space() == '' || criterion.verification.trim_space() == '' {
			return error('Goal has an invalid or repeated acceptance criterion')
		}
		criteria[criterion.id] = true
	}
	validate_goal_tasks_with_scope(goal.tasks, repositories, has_nongit_scope)!
}

fn validate_goal_permission_fields(goal GoalAdmission) ! {
	if goal.schema_version == 1 {
		if goal.policy_ceiling.len > 0 || goal.tasks.any(it.permissions.len > 0) {
			return error('Goal permission declarations require schema_version 2 or 3')
		}
		return
	}
	validate_goal_permission_list(goal.policy_ceiling, 'policy_ceiling')!
	if goal.authorized_repositories.len > 0 {
		if 'repository.read' !in goal.policy_ceiling {
			return error('Goal v2 policy_ceiling must include repository.read')
		}
	} else {
		if 'repository.read' !in goal.policy_ceiling && 'workspace.read' !in goal.policy_ceiling {
			return error('Non-git Goal policy_ceiling must include workspace.read or repository.read')
		}
	}
	for task in goal.tasks {
		validate_goal_permission_list(task.permissions, 'task ${task.id} permissions')!
		if goal.authorized_repositories.len > 0 {
			if 'repository.read' !in task.permissions {
				return error('Goal v2 task ${task.id} permissions must include repository.read')
			}
		} else {
			if 'repository.read' !in task.permissions && 'workspace.read' !in task.permissions {
				return error('Non-git Goal task ${task.id} permissions must include workspace.read or repository.read')
			}
		}
		for effect in task.permissions {
			if effect !in goal.policy_ceiling {
				return error('Goal task ${task.id} requests effect outside policy_ceiling: ${effect}')
			}
		}
	}
}

fn validate_goal_permission_list(effects []string, label string) ! {
	mut seen := map[string]bool{}
	for effect in effects {
		if effect !in goal_permission_effects {
			return error('${label} contains unknown effect: ${effect}')
		}
		if seen[effect] {
			return error('${label} repeats effect: ${effect}')
		}
		seen[effect] = true
	}
}

// Validate presence separately from typed decoding: empty permission arrays
// are still forbidden in v1, and required in v2.
fn validate_goal_permission_json_fields(raw string, goal GoalAdmission) ! {
	fields := json2.decode[map[string]json2.Any](raw) or {
		return error('Goal manifest must be a JSON object')
	}
	has_ceiling := 'policy_ceiling' in fields
	tasks_value := fields['tasks'] or { return error('Goal tasks are required') }
	if tasks_value !is []json2.Any {
		return error('Goal tasks must be an array')
	}
	mut task_permissions_present := []bool{}
	for value in tasks_value as []json2.Any {
		if value !is map[string]json2.Any {
			return error('Goal tasks must contain objects')
		}
		task_permissions_present << ('permissions' in (value as map[string]json2.Any))
	}
	if goal.schema_version == 1 && (has_ceiling || task_permissions_present.any(it)) {
		return error('Goal permission declarations require schema_version 2 or 3')
	}
	if goal.schema_version in [2, 3] && (!has_ceiling || task_permissions_present.any(!it)) {
		return error('Goal v2/v3 requires policy_ceiling and permissions on every task')
	}
}

fn validate_goal_tasks(tasks []GoalTask, repositories map[string]bool) ! {
	validate_goal_tasks_with_scope(tasks, repositories, false)!
}

fn validate_goal_tasks_with_scope(tasks []GoalTask, repositories map[string]bool, has_nongit_scope bool) ! {
	mut seen_tasks := map[string]bool{}
	for task in tasks {
		if seen_tasks[task.id] || !valid_goal_id(task.id) || !valid_session_title(task.title) {
			return error('Goal has an invalid or repeated task')
		}
		seen_tasks[task.id] = true
		repo := task.repository.trim_space()
		if repo.len > 0 {
			if !repositories[repo.to_lower()] || !valid_goal_sha(task.base_sha)
				|| task.paths.len == 0 || task.runner.trim_space() == '' || task.verifier.trim_space() == ''
				|| task.recipe !in ['research', 'bug', 'feature', 'migration', 'release', 'creative',
					'distribution', 'media_qa'] {
				return error('Goal task requires an authorized repository, pinned base, paths, recipe, runner and verifier')
			}
		} else {
			if !has_nongit_scope || task.paths.len == 0 || task.runner.trim_space() == ''
				|| task.verifier.trim_space() == ''
				|| task.recipe !in ['research', 'creative', 'distribution', 'media_qa'] {
				return error('Non-git Goal task requires authorized paths/project, paths, recipe, runner and verifier')
			}
			if task.base_sha.trim_space().len > 0 && !valid_goal_sha(task.base_sha) {
				return error('Goal task base_sha must be empty or a valid 40/64-hex SHA')
			}
		}
		if task.evidence_type.len > 0
			&& task.evidence_type !in ['engineering', 'creative', 'research', 'distribution', 'media_qa'] {
			return error('invalid task evidence_type: ${task.evidence_type}')
		}
		if (task.verifier_provider.trim_space().len == 0) != (task.verifier_model.trim_space().len == 0)
			|| task.verifier_provider.len > 128 || task.verifier_model.len > 256
			|| task.verifier_provider.contains('\0') || task.verifier_model.contains('\0') {
			return error('Goal task verifier provider and model must be supplied together with valid lengths')
		}
		if task.paths.any(!valid_goal_relative_path(it)) {
			return error('Goal task paths must be relative to an authorized repository or path')
		}
	}
	_ := ordered_goal_tasks(tasks)!
}

// ordered_goal_tasks validates and returns a stable Kahn traversal. Ready
// tasks and each dependent list retain manifest order, so task-id spelling
// never changes tie ordering. Both admission and the read-only task projection
// use this one O(V+E) graph walk.
fn ordered_goal_tasks(tasks []GoalTask) ![]GoalTask {
	mut task_ids := map[string]bool{}
	mut tasks_by_id := map[string]GoalTask{}
	mut remaining := map[string]int{}
	mut dependents := map[string][]string{}
	for task in tasks {
		if task.id in task_ids {
			return error('Goal has an invalid or repeated task')
		}
		task_ids[task.id] = true
		tasks_by_id[task.id] = task
		remaining[task.id] = task.depends_on.len
	}
	mut ready := []string{}
	for task in tasks {
		if task.depends_on.len == 0 {
			ready << task.id
		}
		mut seen := map[string]bool{}
		for dependency in task.depends_on {
			if dependency !in remaining || seen[dependency] {
				return error('Goal task has an unknown or repeated dependency')
			}
			seen[dependency] = true
			dependents[dependency] << task.id
		}
	}
	for index := 0; index < ready.len; index++ {
		for child in dependents[ready[index]] {
			remaining[child]--
			if remaining[child] == 0 {
				ready << child
			}
		}
	}
	if ready.len != tasks.len {
		return error('Goal task dependencies contain a cycle')
	}
	return ready.map(tasks_by_id[it])
}

fn (mut store Store) admit_goal(goal GoalAdmission) !GoalAdmissionResult {
	store.mu.lock()
	defer { store.mu.unlock() }
	manifest := json2.encode(goal, escape_unicode: true, time_as_unix: true)
	store.db.begin()!
	defer { store.db.rollback() or {} }
	rows := store.db.exec_param('SELECT manifest FROM goal_admissions WHERE id = ?', goal.id)!
	if rows.len != 0 {
		store.db.commit()!
		return if rows[0].val(0) == manifest { .replayed } else { .conflict }
	}
	store.db.exec_param_many('INSERT INTO goal_admissions (id, title, manifest, project_id, authorized_paths_json) VALUES (?, ?, ?, ?, ?)', [
		goal.id,
		goal.title,
		manifest,
		goal.project_id.trim_space(),
		json2.encode(goal.authorized_paths),
	])!
	seed_goal_task_state(mut store.db, goal)!
	store.db.commit()!
	return .created
}

fn (mut store Store) admitted_goals() ![]AdmittedGoal {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, title, created_at FROM goal_admissions ORDER BY created_at DESC, id ASC LIMIT 100')!
	return rows.map(AdmittedGoal{ id: it.val(0), title: it.val(1), status: 'admitted', created_at: it.val(2) })
}

fn (mut store Store) admitted_goal_manifest(id string) !string {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT manifest FROM goal_admissions WHERE id = ?', id)!
	return if rows.len == 0 { '' } else { rows[0].val(0) }
}

@['/v1/goals'; post]
pub fn (app &App) admit_goal(mut ctx Context) veb.Result {
	if ctx.req.data.len > 1024 * 1024 {
		return json_request_error(mut ctx, 'Goal manifest exceeds 1 MiB')
	}
	goal := json2.decode[GoalAdmission](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a Goal v1 or v2 JSON object')
	}
	validate_goal_permission_json_fields(ctx.req.data, goal) or {
		return json_request_error(mut ctx, err.msg())
	}
	validate_goal_admission(goal) or { return json_request_error(mut ctx, err.msg()) }
	mut store := app.store
	result := store.admit_goal(goal) or {
		return json_server_error(mut ctx, 'Unable to admit goal')
	}
	if result == .conflict {
		return json_conflict_error(mut ctx, 'Goal id already identifies a different manifest')
	}
	if result == .created {
		ctx.res.set_status(.created)
	}
	return ctx.json(goal)
}

@['/v1/goals'; get]
pub fn (app &App) list_admitted_goals(mut ctx Context) veb.Result {
	mut store := app.store
	goals := store.admitted_goals() or {
		return json_server_error(mut ctx, 'Unable to list goals')
	}
	return ctx.json(goals)
}

@['/v1/goals/:id'; get]
pub fn (app &App) get_admitted_goal(mut ctx Context, id string) veb.Result {
	mut store := app.store
	manifest := store.admitted_goal_manifest(id) or {
		return json_server_error(mut ctx, 'Unable to read goal')
	}
	if manifest == '' {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{ error: 'Goal not found' })
	}
	goal := json2.decode[GoalAdmission](manifest) or {
		return json_server_error(mut ctx, 'Unable to decode stored goal')
	}
	return ctx.json(goal)
}
