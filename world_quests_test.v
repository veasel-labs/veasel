module main

fn drain_bus_events(sub &EventSubscription) []Event {
	mut out := []Event{}
	for {
		select {
			ev := <-sub.ch {
				out << ev
			}
			else {
				break
			}
		}
	}
	return out
}

fn test_world_squads_crud_and_events() {
	mut store := open_store(':memory:') or {
		assert false, err.msg()
		return
	}
	defer { store.close() or {} }

	sub := store.event_bus.subscribe(EventFilter{
		topic: 'world.*'
	})
	defer { store.event_bus.unsubscribe(sub.id) }

	// Empty list auto-initializes tables cleanly.
	initial := store.list_world_squads('') or {
		assert false, err.msg()
		return
	}
	assert initial.len == 0

	// Reject empty name and invalid district.
	if _ := store.create_world_squad(WorldSquadInput{
		name: ''
	})
	{
		assert false, 'expected empty squad name to fail'
	}
	if _ := store.create_world_squad(WorldSquadInput{
		name:          'Invalid Squad'
		home_district: 'nowhere'
	})
	{
		assert false, 'expected invalid home_district to fail'
	}

	// Create squad with deduplicated members.
	squad := store.create_world_squad(WorldSquadInput{
		id:                'squad-forge-alpha'
		name:              'Forge Alpha'
		lead_preset_id:    'lead-arch'
		member_preset_ids: ['lead-arch', 'dev-v', 'dev-v', '  qa-bot  ']
		home_district:     'forge'
	}) or {
		assert false, err.msg()
		return
	}
	assert squad.id == 'squad-forge-alpha'
	assert squad.name == 'Forge Alpha'
	assert squad.lead_preset_id == 'lead-arch'
	assert squad.member_preset_ids == ['lead-arch', 'dev-v', 'qa-bot']
	assert squad.home_district == 'forge'
	assert squad.created_at.len > 0

	// Duplicate ID fails cleanly.
	if _ := store.create_world_squad(WorldSquadInput{
		id:   'squad-forge-alpha'
		name: 'Duplicate'
	})
	{
		assert false, 'expected duplicate squad id to fail'
	}

	// Second squad in another district.
	squad2 := store.create_world_squad(WorldSquadInput{
		name:           'Atelier Guild'
		lead_preset_id: 'designer-1'
		home_district:  'creative_atelier'
	}) or {
		assert false, err.msg()
		return
	}
	assert squad2.id.len > 0

	// Filter by district.
	forge_only := store.list_world_squads('forge') or {
		assert false, err.msg()
		return
	}
	assert forge_only.len == 1
	assert forge_only[0].id == 'squad-forge-alpha'

	all_squads := store.list_world_squads('') or {
		assert false, err.msg()
		return
	}
	assert all_squads.len == 2

	fetched := store.get_world_squad('squad-forge-alpha') or {
		assert false, err.msg()
		return
	}
	assert fetched.name == 'Forge Alpha'

	// Delete existing and non-existing.
	deleted := store.delete_world_squad('squad-forge-alpha') or {
		assert false, err.msg()
		return
	}
	assert deleted == true

	deleted_again := store.delete_world_squad('squad-forge-alpha') or {
		assert false, err.msg()
		return
	}
	assert deleted_again == false

	events := drain_bus_events(sub)
	mut saw_created := false
	mut saw_deleted := false
	for ev in events {
		if ev.type == 'world.squad_created' && ev.data.operation_id == 'squad-forge-alpha' {
			saw_created = true
		}
		if ev.type == 'world.squad_deleted' && ev.data.operation_id == 'squad-forge-alpha' {
			saw_deleted = true
		}
	}
	assert saw_created
	assert saw_deleted
}

fn test_world_quests_squad_routing_handoff_and_completion() {
	mut store := open_store(':memory:') or {
		assert false, err.msg()
		return
	}
	defer { store.close() or {} }

	sub := store.event_bus.subscribe(EventFilter{
		topic: 'world.*'
	})
	defer { store.event_bus.unsubscribe(sub.id) }

	squad := store.create_world_squad(WorldSquadInput{
		id:                'squad-citadel'
		name:              'Citadel Ops'
		lead_preset_id:    'michael-lead'
		member_preset_ids: ['michael-lead', 'coder-jim', 'reviewer-pam']
		home_district:     'citadel'
	}) or {
		assert false, err.msg()
		return
	}
	_ = drain_bus_events(sub)

	// Assigning a quest to a squad without explicit assignee/district routes to squad leader + home_district.
	quest := store.create_world_quest(WorldQuestInput{
		id:              'quest-958'
		project_id:      'proj-veasel'
		title:           'Ship Live World Quests'
		squad_id:        squad.id
		xp_reward:       250
		linked_issue_id: '958'
	}) or {
		assert false, err.msg()
		return
	}
	assert quest.id == 'quest-958'
	assert quest.district == 'citadel'
	assert quest.assignee_preset_id == 'michael-lead'
	assert quest.status == 'available'
	assert quest.xp_reward == 250

	// Squad summon spatial event should have been persisted & broadcast.
	summon_events := store.list_world_spatial_events(WorldSpatialEventFilter{
		event_kind: 'squad_summon'
	}) or {
		assert false, err.msg()
		return
	}
	assert summon_events.len == 1
	assert summon_events[0].district == 'citadel'
	assert summon_events[0].actor_preset_id == 'michael-lead'

	// Handoff from leader to specialist emits courier_envelope spatial event.
	active_quest := store.update_world_quest(quest.id, WorldQuestPatch{
		has_assignee_preset_id: true
		assignee_preset_id:     'coder-jim'
		has_status:             true
		status:                 'active'
		has_linked_session_id:  true
		linked_session_id:      'sess-live-1'
	}) or {
		assert false, err.msg()
		return
	}
	assert active_quest.assignee_preset_id == 'coder-jim'
	assert active_quest.status == 'active'
	assert active_quest.linked_session_id == 'sess-live-1'

	couriers := store.list_world_spatial_events(WorldSpatialEventFilter{
		event_kind: 'courier_envelope'
	}) or {
		assert false, err.msg()
		return
	}
	assert couriers.len == 1
	assert couriers[0].actor_preset_id == 'michael-lead'
	assert couriers[0].target_preset_id == 'coder-jim'

	// Completing quest emits quest_completed banner event.
	completed_quest := store.update_world_quest(quest.id, WorldQuestPatch{
		has_status: true
		status:     'completed'
	}) or {
		assert false, err.msg()
		return
	}
	assert completed_quest.status == 'completed'

	completions := store.list_world_spatial_events(WorldSpatialEventFilter{
		event_kind: 'quest_completed'
	}) or {
		assert false, err.msg()
		return
	}
	assert completions.len == 1
	assert completions[0].message.contains('+250 XP')

	// Filter queries work cleanly.
	filtered := store.list_world_quests(WorldQuestFilter{
		project_id: 'proj-veasel'
		district:   'citadel'
		status:     'completed'
	}) or {
		assert false, err.msg()
		return
	}
	assert filtered.len == 1
	assert filtered[0].id == 'quest-958'

	// Reject invalid patch values.
	if _ := store.update_world_quest(quest.id, WorldQuestPatch{
		has_status: true
		status:     'bogus'
	})
	{
		assert false, 'expected invalid status patch to fail'
	}
	if _ := store.update_world_quest(quest.id, WorldQuestPatch{
		has_xp_reward: true
		xp_reward:     -10
	})
	{
		assert false, 'expected negative xp_reward to fail'
	}

	// Delete quest.
	deleted := store.delete_world_quest(quest.id) or {
		assert false, err.msg()
		return
	}
	assert deleted == true

	bus_events := drain_bus_events(sub)
	mut saw_quest_created := false
	mut saw_quest_updated := false
	mut saw_quest_deleted := false
	mut spatial_broadcasts := 0
	for ev in bus_events {
		match ev.type {
			'world.quest_created' { saw_quest_created = true }
			'world.quest_updated' { saw_quest_updated = true }
			'world.quest_deleted' { saw_quest_deleted = true }
			'world.spatial_event' { spatial_broadcasts++ }
			else {}
		}
	}
	assert saw_quest_created
	assert saw_quest_updated
	assert saw_quest_deleted
	assert spatial_broadcasts == 3
}

fn test_world_spatial_events_persist_filter_and_broadcast() {
	mut store := open_store(':memory:') or {
		assert false, err.msg()
		return
	}
	defer { store.close() or {} }

	sub := store.event_bus.subscribe(EventFilter{
		topic: 'world.spatial_event'
	})
	defer { store.event_bus.unsubscribe(sub.id) }

	// Reject unknown event_kind.
	if _ := store.record_world_spatial_event(WorldSpatialEventInput{
		district:   'forge'
		event_kind: 'unknown_kind'
		message:    'nope'
	})
	{
		assert false, 'expected invalid event_kind to fail'
	}

	ev1 := store.record_world_spatial_event(WorldSpatialEventInput{
		district:        'forge'
		event_kind:      'forge_spark'
		actor_preset_id: 'ci-watcher'
		message:         'Build #42 green in Forge'
	}) or {
		assert false, err.msg()
		return
	}
	ev2 := store.record_world_spatial_event(WorldSpatialEventInput{
		district:         'compass_plaza'
		event_kind:       'incident_alert'
		actor_preset_id:  'guardian'
		target_preset_id: 'lead-arch'
		message:          'Circuit breaker tripped on staging'
	}) or {
		assert false, err.msg()
		return
	}
	assert ev1.id != ev2.id

	forge_events := store.list_world_spatial_events(WorldSpatialEventFilter{
		district: 'forge'
	}) or {
		assert false, err.msg()
		return
	}
	assert forge_events.len == 1
	assert forge_events[0].id == ev1.id

	limited := store.list_world_spatial_events(WorldSpatialEventFilter{
		limit: 1
	}) or {
		assert false, err.msg()
		return
	}
	assert limited.len == 1
	assert limited[0].id == ev2.id

	streamed := drain_bus_events(sub)
	assert streamed.len == 2
	assert streamed[0].data.outcome == 'forge_spark'
	assert streamed[1].data.outcome == 'incident_alert'
}

fn test_decode_world_quest_patch_json() {
	id, patch := decode_world_quest_patch_json('{"id":"q1","status":"in_review","xp_reward":150,"assignee_preset_id":""}') or {
		assert false, err.msg()
		return
	}
	assert id == 'q1'
	assert patch.has_status == true
	assert patch.status == 'in_review'
	assert patch.has_xp_reward == true
	assert patch.xp_reward == 150
	assert patch.has_assignee_preset_id == true
	assert patch.assignee_preset_id == ''
	assert patch.has_title == false
	assert patch.has_district == false

	if _, _ := decode_world_quest_patch_json('{"xp_reward":"not-an-int"}') {
		assert false, 'expected non-integer xp_reward to fail'
	}
}
