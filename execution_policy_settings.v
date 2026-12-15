module main

import json2
import os
import sync

pub const valid_execution_policy_defaults = ['ask', 'auto-edit', 'sandbox-auto']

struct PersistedExecutionPolicySettings {
mut:
	allow_auto_edit  bool
	allow_autonomous bool
	default_policy   string = 'ask'
}

pub struct ExecutionPolicySettingsInput {
pub:
	allow_auto_edit  ?bool
	allow_autonomous ?bool
	default_policy   ?string
}

pub struct ExecutionPolicySettingsView {
pub:
	allow_auto_edit            bool
	allow_autonomous           bool
	default_policy             string
	effective_allow_auto_edit  bool
	effective_allow_autonomous bool
	env_allow_auto_edit        bool
	env_allow_autonomous       bool
}

@[heap]
pub struct ExecutionPolicySettingsState {
mut:
	mu       sync.Mutex
	path     string
	settings PersistedExecutionPolicySettings
}

pub fn new_execution_policy_settings_state(path string) &ExecutionPolicySettingsState {
	mut state := &ExecutionPolicySettingsState{
		path:     path
		settings: PersistedExecutionPolicySettings{
			default_policy: 'ask'
		}
	}
	state.load_from_disk()
	return state
}

fn (mut state ExecutionPolicySettingsState) load_from_disk() {
	if state.path == '' || !os.is_file(state.path) {
		return
	}
	loaded := json2.decode[PersistedExecutionPolicySettings](os.read_file(state.path) or { '' }) or {
		return
	}
	policy := loaded.default_policy.trim_space()
	normalized_policy := if policy in valid_execution_policy_defaults {
		policy
	} else {
		'ask'
	}
	state.settings = PersistedExecutionPolicySettings{
		allow_auto_edit:  loaded.allow_auto_edit
		allow_autonomous: loaded.allow_autonomous
		default_policy:   normalized_policy
	}
}

pub fn (mut state ExecutionPolicySettingsState) snapshot() PersistedExecutionPolicySettings {
	state.mu.lock()
	defer { state.mu.unlock() }
	return state.settings
}

pub fn (mut state ExecutionPolicySettingsState) update(input ExecutionPolicySettingsInput) !PersistedExecutionPolicySettings {
	state.mu.lock()
	defer { state.mu.unlock() }
	mut next := state.settings
	if allow_auto_edit := input.allow_auto_edit {
		next.allow_auto_edit = allow_auto_edit
	}
	if allow_autonomous := input.allow_autonomous {
		next.allow_autonomous = allow_autonomous
	}
	if raw_policy := input.default_policy {
		trimmed := raw_policy.trim_space()
		if trimmed !in valid_execution_policy_defaults {
			return error('default_policy must be ask, auto-edit, or sandbox-auto')
		}
		next.default_policy = trimmed
	}
	if state.path != '' {
		ensure_directory(os.dir(state.path))!
		write_private_file_atomic(state.path, json2.encode(next))!
	}
	state.settings = next
	return next
}

pub fn (app &App) auto_edit_allowed() bool {
	if app.allow_auto_edit || app.allow_autonomous {
		return true
	}
	mut state := app.execution_policy_settings
	persisted := state.snapshot()
	return persisted.allow_auto_edit || persisted.allow_autonomous
}

pub fn (app &App) autonomous_allowed() bool {
	if app.allow_autonomous {
		return true
	}
	mut state := app.execution_policy_settings
	persisted := state.snapshot()
	return persisted.allow_autonomous
}

fn (app &App) execution_policy_settings_view() ExecutionPolicySettingsView {
	mut state := app.execution_policy_settings
	persisted := state.snapshot()
	return ExecutionPolicySettingsView{
		allow_auto_edit:            persisted.allow_auto_edit
		allow_autonomous:           persisted.allow_autonomous
		default_policy:             persisted.default_policy
		effective_allow_auto_edit:  app.auto_edit_allowed()
		effective_allow_autonomous: app.autonomous_allowed()
		env_allow_auto_edit:        app.allow_auto_edit
		env_allow_autonomous:       app.allow_autonomous
	}
}
