module main

import context as vcontext
import os
import strconv
import sync
import time
import uuid

const max_turn_duration_env = 'VEASEL_MAX_TURN_DURATION_MS'
const default_max_turn_duration_ms = i64(3_600_000)
const min_max_turn_duration_ms = i64(60_000)
const max_max_turn_duration_ms = i64(14_400_000)

const turn_idle_timeout_env = 'VEASEL_TURN_IDLE_TIMEOUT_MS'
const default_turn_idle_timeout_ms = i64(600_000)
const min_turn_idle_timeout_ms = i64(5_000)
const max_turn_idle_timeout_ms = i64(3_600_000)

const turn_idle_watchdog_poll_interval = 1_000 * time.millisecond

fn parse_clamped_env_i64(env_name string, default_val i64, min_val i64, max_val i64) i64 {
	raw := os.getenv_opt(env_name) or { return default_val }
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return default_val
	}
	parsed := strconv.parse_int(trimmed, 10, 64) or { return default_val }
	if parsed <= 0 {
		return default_val
	}
	if parsed < min_val {
		return min_val
	}
	if parsed > max_val {
		return max_val
	}
	return parsed
}

fn configured_max_turn_duration() time.Duration {
	ms := parse_clamped_env_i64(max_turn_duration_env, default_max_turn_duration_ms,
		min_max_turn_duration_ms, max_max_turn_duration_ms)
	return ms * time.millisecond
}

fn configured_turn_idle_timeout_ms() i64 {
	return parse_clamped_env_i64(turn_idle_timeout_env, default_turn_idle_timeout_ms,
		min_turn_idle_timeout_ms, max_turn_idle_timeout_ms)
}

@[heap]
struct TurnOperationRegistry {
mut:
	mutex            &sync.Mutex
	operations       map[string]ActiveTurnOperation
	provider_workers &sync.WaitGroup
	closing          bool
}

fn (r &TurnOperationRegistry) active_count() int {
	if r == unsafe { nil } || r.mutex == unsafe { nil } {
		return 0
	}
	mut l := r.mutex
	l.lock()
	defer {
		l.unlock()
	}
	return r.operations.len
}

struct ActiveTurnOperation {
	session_id        string
	cancel            vcontext.CancelFn @[required]
	durable_queue     bool
	persistence_ready chan int
	watchdog_stop     chan int
	watchdog_done     chan int
mut:
	persistence_resolved   bool
	last_activity_unix_ms  i64
	pending_approval_count int
	idle_timeout_ms        i64
	idle_expired           bool
	watchdog_active        bool
}

fn (app &App) begin_turn_operation(session_id string, requested_id string) !(string, vcontext.Context, vcontext.CancelFn, time.Time) {
	mut background := vcontext.background()
	deadline := time.now().add(configured_max_turn_duration())
	turn_ctx, cancel := vcontext.with_deadline(mut background, deadline)
	operation_id, registered_ctx, registered_cancel := app.register_turn_operation(session_id,
		requested_id, turn_ctx, cancel, false)!
	return operation_id, registered_ctx, registered_cancel, deadline
}

fn (app &App) begin_queued_turn_operation(session_id string, requested_id string) !(string, vcontext.Context, vcontext.CancelFn) {
	mut background := vcontext.background()
	turn_ctx, cancel := vcontext.with_cancel(mut background)
	return app.register_turn_operation(session_id, requested_id, turn_ctx, cancel, true)
}

fn (app &App) begin_requested_session_turn(session_id string, requested_id string, respond_async bool) !(string, vcontext.Context, vcontext.CancelFn, ?time.Time) {
	if respond_async {
		operation_id, turn_ctx, cancel := app.begin_queued_turn_operation(session_id, requested_id)!
		return operation_id, turn_ctx, cancel, none
	}
	operation_id, turn_ctx, cancel, deadline := app.begin_turn_operation(session_id, requested_id)!
	return operation_id, turn_ctx, cancel, deadline
}

fn (app &App) register_turn_operation(session_id string, requested_id string, turn_ctx vcontext.Context,
	cancel vcontext.CancelFn, durable_queue bool) !(string, vcontext.Context, vcontext.CancelFn) {
	operation_id := if requested_id.trim_space().len == 0 {
		uuid.new_v4().str()
	} else {
		parsed := uuid.parse(requested_id) or { return error('invalid_operation_id') }
		if parsed == uuid.nil_uuid {
			return error('invalid_operation_id')
		}
		parsed.str()
	}
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	if registry.closing {
		registry_lock.unlock()
		cancel()
		return error('app_shutting_down')
	}
	if operation_id in registry.operations {
		registry_lock.unlock()
		cancel()
		return error('operation_id_in_use')
	}
	if registry.operations.len >= max_active_turn_operations {
		registry_lock.unlock()
		cancel()
		return error('operations_busy')
	}
	watchdog_stop := chan int{cap: 1}
	watchdog_done := chan int{cap: 1}
	idle_timeout_ms := configured_turn_idle_timeout_ms()
	now_ms := time.now().unix_milli()
	registry.operations[operation_id] = ActiveTurnOperation{
		session_id:            session_id
		cancel:                cancel
		durable_queue:         durable_queue
		persistence_ready:     chan int{cap: 1}
		watchdog_stop:         watchdog_stop
		watchdog_done:         watchdog_done
		last_activity_unix_ms: now_ms
		idle_timeout_ms:       idle_timeout_ms
		watchdog_active:       false
	}
	mut workers := registry.provider_workers
	workers.add(1)
	registry_lock.unlock()
	spawn app.run_turn_idle_watchdog(operation_id, watchdog_stop, watchdog_done, workers)
	return operation_id, turn_ctx, cancel
}

fn (app &App) run_turn_idle_watchdog(operation_id string, watchdog_stop chan int, watchdog_done chan int, workers &sync.WaitGroup) {
	defer {
		_ = watchdog_done.try_push(0)
		mut w := unsafe { workers }
		w.done()
	}
	for {
		select {
			_ := <-watchdog_stop {
				return
			}
			turn_idle_watchdog_poll_interval {
			}
		}
		mut registry := app.operation_registry
		mut registry_lock := registry.mutex
		registry_lock.lock()
		if registry.closing {
			registry_lock.unlock()
			return
		}
		mut op := registry.operations[operation_id] or {
			registry_lock.unlock()
			return
		}
		if op.watchdog_active && op.pending_approval_count == 0 && op.idle_timeout_ms > 0 {
			now_ms := time.now().unix_milli()
			if now_ms - op.last_activity_unix_ms > op.idle_timeout_ms {
				op.idle_expired = true
				registry.operations[operation_id] = op
				cancel := op.cancel
				registry_lock.unlock()
				cancel()
				return
			}
		}
		registry_lock.unlock()
	}
}

fn (app &App) touch_turn_operation_activity(operation_id string) {
	if operation_id.len == 0 {
		return
	}
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	mut op := registry.operations[operation_id] or {
		registry_lock.unlock()
		return
	}
	op.last_activity_unix_ms = time.now().unix_milli()
	registry.operations[operation_id] = op
	registry_lock.unlock()
}

fn (app &App) activate_turn_operation_idle_watchdog(operation_id string) {
	if operation_id.len == 0 {
		return
	}
	idle_timeout_ms := configured_turn_idle_timeout_ms()
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	mut op := registry.operations[operation_id] or {
		registry_lock.unlock()
		return
	}
	op.last_activity_unix_ms = time.now().unix_milli()
	op.idle_timeout_ms = idle_timeout_ms
	op.watchdog_active = true
	registry.operations[operation_id] = op
	registry_lock.unlock()
}

fn (app &App) begin_turn_approval_wait(operation_id string) {
	if operation_id.len == 0 {
		return
	}
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	mut op := registry.operations[operation_id] or {
		registry_lock.unlock()
		return
	}
	op.pending_approval_count += 1
	op.last_activity_unix_ms = time.now().unix_milli()
	registry.operations[operation_id] = op
	registry_lock.unlock()
}

fn (app &App) end_turn_approval_wait(operation_id string) {
	if operation_id.len == 0 {
		return
	}
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	mut op := registry.operations[operation_id] or {
		registry_lock.unlock()
		return
	}
	if op.pending_approval_count > 0 {
		op.pending_approval_count -= 1
	}
	op.last_activity_unix_ms = time.now().unix_milli()
	registry.operations[operation_id] = op
	registry_lock.unlock()
}

fn (app &App) is_turn_operation_idle_expired(operation_id string) bool {
	if operation_id.len == 0 {
		return false
	}
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	op := registry.operations[operation_id] or {
		registry_lock.unlock()
		return false
	}
	expired := op.idle_expired
	registry_lock.unlock()
	return expired
}

fn (app &App) finish_turn_operation(operation_id string) {
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	op := registry.operations[operation_id] or {
		registry_lock.unlock()
		return
	}
	registry.operations.delete(operation_id)
	registry_lock.unlock()
	_ = op.watchdog_stop.try_push(0)
	_ = <-op.watchdog_done
	op.watchdog_stop.close()
	op.watchdog_done.close()
}

fn (app &App) begin_provider_worker() ?&sync.WaitGroup {
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	if registry.closing {
		registry_lock.unlock()
		return none
	}
	mut workers := registry.provider_workers
	workers.add(1)
	registry_lock.unlock()
	return registry.provider_workers
}

fn (app &App) mark_turn_operation_persistence_resolved(operation_id string) {
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	mut operation := registry.operations[operation_id] or {
		registry_lock.unlock()
		return
	}
	if operation.durable_queue && !operation.persistence_resolved {
		operation.persistence_resolved = true
		registry.operations[operation_id] = operation
		operation.persistence_ready <- 0
		operation.persistence_ready.close()
	}
	registry_lock.unlock()
}

fn (app &App) cancel_turn_operation(session_id string, operation_id string) !(bool, string) {
	parsed_id := uuid.parse(operation_id) or { return false, '' }
	canonical_id := parsed_id.str()
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	operation := registry.operations[canonical_id] or {
		registry_lock.unlock()
		return false, ''
	}
	if session_id.len > 0 && operation.session_id != session_id {
		registry_lock.unlock()
		return false, ''
	}
	registry_lock.unlock()
	operation.cancel()
	mut status := 'cancelling'
	if operation.durable_queue {
		_ = <-operation.persistence_ready
		mut store := app.store
		store.get_session_operation(operation.session_id, canonical_id) or {
			return error('queued session operation was not persisted')
		}
		status = store.cancel_session_operation(operation.session_id, canonical_id) or {
			return error('unable to persist queued cancellation')
		}
	}
	return true, status
}

fn (mut app App) cancel_all_turn_operations() {
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	registry.closing = true
	operations := registry.operations.values()
	for operation in operations {
		_ = operation.watchdog_stop.try_push(0)
	}
	registry_lock.unlock()
	for operation in operations {
		operation.cancel()
	}
}

fn (app &App) wait_for_turn_operations() {
	for {
		mut registry := app.operation_registry
		mut registry_lock := registry.mutex
		registry_lock.lock()
		active := registry.operations.len
		registry_lock.unlock()
		if active == 0 {
			return
		}
		time.sleep(10 * time.millisecond)
	}
}

fn (app &App) acquire_session_turn(mut turn_ctx vcontext.Context, session_id string) ! {
	mut slot := app.session_turn_lock(session_id)
	for {
		if context_error := turn_context_error(mut turn_ctx) {
			return error(context_error)
		}
		if slot.timed_wait(10 * time.millisecond) {
			if context_error := turn_context_error(mut turn_ctx) {
				slot.post()
				return error(context_error)
			}
			return
		}
	}
}

// Durable jobs may wake from the session semaphore in any order. Recheck the
// persisted queue while holding it so only the oldest queued operation can
// claim the session; later workers yield and retry after a short pause.
fn (app &App) acquire_queued_session_turn(turn_done chan int, session_id string, operation_id string) ! {
	mut slot := app.session_turn_lock(session_id)
	for {
		if operation_cancelled(turn_done) {
			return error('cancelled')
		}
		if !slot.timed_wait(10 * time.millisecond) {
			continue
		}
		queued := app.store.first_queued_session_operation(session_id) or {
			slot.post()
			return error('unable to inspect queued session operations')
		}
		if queued.len == 0 {
			slot.post()
			return error('queued_operation_no_longer_pending')
		}
		first_for_session := queued[0]
		if first_for_session.id == operation_id {
			if operation_cancelled(turn_done) {
				slot.post()
				return error('cancelled')
			}
			return
		}
		slot.post()
		time.sleep(10 * time.millisecond)
	}
}

fn operation_cancelled(turn_done chan int) bool {
	mut done_channel := turn_done
	mut ignored := 0
	return done_channel.try_pop(mut ignored) != .not_ready
}

fn turn_context_error(mut ctx vcontext.Context) ?string {
	err := ctx.err()
	if err !is none {
		return if err.msg().contains('deadline') { 'deadline_exceeded' } else { 'cancelled' }
	}
	return none
}

fn wait_for_provider_turn(mut turn_ctx vcontext.Context,
	result_chan chan ProviderTurnResult) !CompletionOutput {
	done := turn_ctx.done()
	select {
		result := <-result_chan {
			if context_error := turn_context_error(mut turn_ctx) {
				return error(context_error)
			}
			if result.error.len > 0 {
				return error(result.error)
			}
			return result.output
		}
		_ := <-done {
			if context_error := turn_context_error(mut turn_ctx) {
				return error(context_error)
			}
			return error('cancelled')
		}
	}
	return error('cancelled')
}

fn validate_operation_id(id string) bool {
	if id.trim_space().len == 0 {
		return true
	}
	parsed := uuid.parse(id) or { return false }
	return parsed != uuid.nil_uuid
}

fn canonical_operation_id(id string) !string {
	parsed := uuid.parse(id)!
	if parsed == uuid.nil_uuid {
		return error('invalid_operation_id')
	}
	return parsed.str()
}
