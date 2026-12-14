module main

import sync

const default_event_bus_buffer_size = 128

pub struct EventBusConfig {
pub:
	buffer_size int = default_event_bus_buffer_size
}

pub struct EventFilter {
pub:
	// Optional event.type filter. Exact match, or prefix match when ending with '.*'
	// (for example, 'session.*' matches 'session.created' and 'session.turn_completed').
	topic string
	// Optional event.session_id exact match.
	session_id string
}

pub fn (f EventFilter) matches(event Event) bool {
	// Wakeup sentinels (id == 0, empty type) notify matching sessions (or all
	// subscribers when session_id is empty) to catch up from SQLite.
	if f.session_id.len > 0 && event.session_id.len > 0 && event.session_id != f.session_id {
		return false
	}
	if event.id == 0 && event.type.len == 0 {
		return true
	}
	if f.session_id.len > 0 && event.session_id != f.session_id {
		return false
	}
	if f.topic.len > 0 {
		if f.topic.ends_with('.*') {
			prefix := f.topic[..f.topic.len - 1]
			return event.type.starts_with(prefix)
		}
		return event.type == f.topic
	}
	return true
}

@[heap]
pub struct EventSubscription {
pub:
	id     u64
	filter EventFilter
	ch     chan Event
mut:
	mu         sync.Mutex
	overflowed bool
	closed     bool
}

pub fn (mut sub EventSubscription) mark_overflow() {
	sub.mu.lock()
	sub.overflowed = true
	sub.mu.unlock()
}

pub fn (mut sub EventSubscription) take_overflow() bool {
	sub.mu.lock()
	was_overflowed := sub.overflowed
	sub.overflowed = false
	sub.mu.unlock()
	return was_overflowed
}

pub fn (mut sub EventSubscription) is_closed() bool {
	sub.mu.lock()
	closed := sub.closed
	sub.mu.unlock()
	return closed
}

fn (mut sub EventSubscription) close() {
	sub.mu.lock()
	if sub.closed {
		sub.mu.unlock()
		return
	}
	sub.closed = true
	sub.mu.unlock()
	sub.ch.close()
}

@[heap]
pub struct EventBus {
mut:
	mu          sync.Mutex
	next_id     u64
	closed      bool
	buffer_size int
	subscribers map[u64]&EventSubscription
}

pub fn new_event_bus(config EventBusConfig) &EventBus {
	buf_size := if config.buffer_size > 0 {
		config.buffer_size
	} else {
		default_event_bus_buffer_size
	}
	return &EventBus{
		buffer_size: buf_size
		subscribers: map[u64]&EventSubscription{}
	}
}

pub fn (mut bus EventBus) subscribe(filter EventFilter) &EventSubscription {
	bus.mu.lock()
	bus.next_id++
	id := bus.next_id
	mut sub := &EventSubscription{
		id:     id
		filter: filter
		ch:     chan Event{cap: bus.buffer_size}
	}
	if bus.closed {
		bus.mu.unlock()
		sub.close()
		return sub
	}
	bus.subscribers[id] = sub
	bus.mu.unlock()
	return sub
}

pub fn (mut bus EventBus) unsubscribe(id u64) {
	bus.mu.lock()
	mut found := false
	mut sub := unsafe { &EventSubscription(nil) }
	if existing := bus.subscribers[id] {
		sub = existing
		found = true
		bus.subscribers.delete(id)
	}
	bus.mu.unlock()
	if found {
		sub.close()
	}
}

// publish fans out an event to all matching subscribers without blocking.
// Subscribers whose bounded buffer is full are marked overflowed so they can
// catch up from SQLite without stalling event producers.
pub fn (mut bus EventBus) publish(event Event) int {
	bus.mu.lock()
	if bus.closed || bus.subscribers.len == 0 {
		bus.mu.unlock()
		return 0
	}
	mut delivered := 0
	for _, mut sub in bus.subscribers {
		if !sub.filter.matches(event) {
			continue
		}
		ev := event
		state := sub.ch.try_push(&ev)
		if state == .success {
			delivered++
		} else if state == .not_ready {
			sub.mark_overflow()
		}
	}
	bus.mu.unlock()
	return delivered
}

// notify_wakeup wakes all subscribers with a lightweight sentinel event so they
// can drain newly committed events from SQLite immediately.
pub fn (mut bus EventBus) notify_wakeup() int {
	return bus.publish(Event{})
}

pub fn (mut bus EventBus) subscriber_count() int {
	bus.mu.lock()
	count := bus.subscribers.len
	bus.mu.unlock()
	return count
}

pub fn (mut bus EventBus) close() {
	bus.mu.lock()
	if bus.closed {
		bus.mu.unlock()
		return
	}
	bus.closed = true
	mut subs := []&EventSubscription{cap: bus.subscribers.len}
	for _, sub in bus.subscribers {
		subs << sub
	}
	bus.subscribers.clear()
	bus.mu.unlock()
	for mut sub in subs {
		sub.close()
	}
}
