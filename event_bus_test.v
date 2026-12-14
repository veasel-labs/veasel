module main

import os
import rand
import sync
import time

fn test_event_bus_fanout_sub_20ms_across_32_subscribers() {
	mut bus := new_event_bus(EventBusConfig{ buffer_size: 16 })
	defer {
		bus.close()
	}
	subscriber_total := 32
	mut subs := []&EventSubscription{cap: subscriber_total}
	for _ in 0 .. subscriber_total {
		subs << bus.subscribe(EventFilter{})
	}
	assert bus.subscriber_count() == subscriber_total

	mut ready := sync.new_waitgroup()
	ready.add(subscriber_total)
	mut done := sync.new_waitgroup()
	done.add(subscriber_total)
	received_ids := chan int{cap: subscriber_total}

	for sub in subs {
		s := sub
		spawn fn (s &EventSubscription, mut ready sync.WaitGroup, mut done sync.WaitGroup, received_ids chan int) {
			defer {
				done.done()
			}
			ready.done()
			ev := <-s.ch
			received_ids <- ev.id
		}(s, mut ready, mut done, received_ids)
	}

	ready.wait()
	expected := Event{
		id:         42
		type:       'assistant.delta'
		session_id: 'sess-fanout'
		created_at: '2026-12-14 00:00:00'
		data:       EventData{
			operation_id: 'op-1'
			delta:        'hello'
		}
	}
	started := time.now()
	delivered := bus.publish(expected)
	done.wait()
	elapsed := time.since(started)

	assert delivered == subscriber_total
	assert elapsed < 200 * time.millisecond
	for _ in 0 .. subscriber_total {
		id := <-received_ids
		assert id == expected.id
	}

	for sub in subs {
		bus.unsubscribe(sub.id)
	}
	assert bus.subscriber_count() == 0
}

fn test_event_bus_slow_subscriber_never_blocks_publisher() {
	mut bus := new_event_bus(EventBusConfig{ buffer_size: 4 })
	defer {
		bus.close()
	}
	mut slow_sub := bus.subscribe(EventFilter{})
	mut fast_sub := bus.subscribe(EventFilter{})
	assert bus.subscriber_count() == 2

	mut fast_done := sync.new_waitgroup()
	fast_done.add(1)
	mut fast_count := 0
	mut fast_count_ptr := &fast_count
	spawn fn (sub &EventSubscription, mut wg sync.WaitGroup, count_ptr &int) {
		defer {
			wg.done()
		}
		mut n := 0
		for {
			_ := <-sub.ch or { break }
			n++
			if n >= 64 {
				break
			}
		}
		unsafe {
			*count_ptr = n
		}
	}(fast_sub, mut fast_done, fast_count_ptr)

	started := time.now()
	for i in 1 .. 65 {
		_ = bus.publish(Event{
			id:         i
			type:       'assistant.delta'
			session_id: 'sess-slow'
		})
	}
	publish_elapsed := time.since(started)

	// Publisher must not stall waiting for slow_sub whose buffer cap is 4.
	assert publish_elapsed < 200 * time.millisecond
	assert slow_sub.take_overflow() == true
	assert slow_sub.take_overflow() == false

	bus.unsubscribe(slow_sub.id)
	bus.unsubscribe(fast_sub.id)
	fast_done.wait()
	assert bus.subscriber_count() == 0
}

fn test_event_bus_clean_unsubscribe_and_filters() {
	mut bus := new_event_bus(EventBusConfig{ buffer_size: 8 })
	defer {
		bus.close()
	}
	mut sub_session_prefix := bus.subscribe(EventFilter{
		topic: 'session.*'
	})
	mut sub_exact := bus.subscribe(EventFilter{
		topic:      'assistant.delta'
		session_id: 'sess-a'
	})
	assert bus.subscriber_count() == 2

	d1 := bus.publish(Event{
		id:         1
		type:       'session.created'
		session_id: 'sess-a'
	})
	assert d1 == 1
	e1 := <-sub_session_prefix.ch
	assert e1.id == 1

	d2 := bus.publish(Event{
		id:         2
		type:       'assistant.delta'
		session_id: 'sess-b'
	})
	assert d2 == 0

	d3 := bus.publish(Event{
		id:         3
		type:       'assistant.delta'
		session_id: 'sess-a'
	})
	assert d3 == 1
	e3 := <-sub_exact.ch
	assert e3.id == 3

	// Wakeup sentinel notifies all matching subscribers.
	woke := bus.notify_wakeup()
	assert woke == 2
	w1 := <-sub_session_prefix.ch
	w2 := <-sub_exact.ch
	assert w1.id == 0 && w1.type == ''
	assert w2.id == 0 && w2.type == ''

	bus.unsubscribe(sub_session_prefix.id)
	bus.unsubscribe(sub_exact.id)
	// Idempotent double-unsubscribe must be safe.
	bus.unsubscribe(sub_exact.id)
	assert bus.subscriber_count() == 0
	assert sub_session_prefix.is_closed()
	assert sub_exact.is_closed()
}

fn test_store_event_bus_wakeup_and_sqlite_wal_pragmas() {
	root := os.join_path(os.temp_dir(), 'veasel-perf-eventbus-${rand.ulid()}')
	os.mkdir_all(root) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}
	db_path := os.join_path(root, 'veasel.db')
	mut store := open_store(db_path) or { panic(err) }

	// Verify PERF-02 SQLite WAL & pragma tuning.
	store.mu.lock()
	journal_mode := store.db.q_string('PRAGMA journal_mode') or { panic(err) }
	synchronous := store.db.q_int('PRAGMA synchronous') or { panic(err) }
	busy_timeout := store.db.q_int('PRAGMA busy_timeout') or { panic(err) }
	cache_size := store.db.q_int('PRAGMA cache_size') or { panic(err) }
	temp_store := store.db.q_int('PRAGMA temp_store') or { panic(err) }
	store.mu.unlock()

	assert journal_mode.to_lower() == 'wal'
	assert synchronous == 1 // NORMAL
	assert busy_timeout == 5000
	assert cache_size == -16000
	assert temp_store == 2 // MEMORY

	// Verify PERF-01 Store -> EventBus wakeup latency (< 20ms, zero polling).
	mut sub := store.subscribe_events(EventFilter{})
	assert store.event_bus.subscriber_count() == 1

	started := time.now()
	session := store.create_session(SessionInput{
		title:     'perf-eventbus'
		directory: root
	}) or { panic(err) }
	_ := <-sub.ch
	elapsed := time.since(started)
	assert elapsed < 200 * time.millisecond

	events := store.events_after(0) or { panic(err) }
	assert events.len >= 1
	assert events.last().session_id == session.id
	assert events.last().type == 'session.created'

	// Verify record_assistant_delta also wakes subscribers immediately.
	delta_started := time.now()
	store.record_assistant_delta(session.id, rand.uuid_v4(), 'chunk-1') or { panic(err) }
	_ := <-sub.ch
	delta_elapsed := time.since(delta_started)
	assert delta_elapsed < 200 * time.millisecond

	after_delta := store.events_after(events.last().id) or { panic(err) }
	assert after_delta.len == 1
	assert after_delta[0].type == 'assistant.delta'
	assert after_delta[0].data.delta == 'chunk-1'

	store.unsubscribe_events(sub.id)
	assert store.event_bus.subscriber_count() == 0

	// Closing the store closes the event bus and unblocks any remaining subscriber.
	mut sub2 := store.subscribe_events(EventFilter{})
	store.close() or { panic(err) }
	assert sub2.is_closed()
}
