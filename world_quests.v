module main

import db.sqlite
import json2
import time
import uuid

const valid_world_districts = ['citadel', 'town_square', 'forge', 'creative_atelier', 'compass_plaza']
const valid_world_quest_statuses = ['available', 'active', 'in_review', 'completed']
const valid_world_spatial_event_kinds = ['courier_envelope', 'forge_spark', 'quest_completed',
	'squad_summon', 'quest_assigned', 'incident_alert', 'hearth_flare']
const default_world_events_limit = 50
const max_world_events_limit = 500
const max_world_request_bytes = 65_536

pub struct WorldSquad {
pub:
	id                string
	name              string
	lead_preset_id    string
	member_preset_ids []string
	home_district     string
	created_at        string
	updated_at        string
}

pub struct WorldSquadInput {
pub:
	id                string
	name              string
	lead_preset_id    string
	member_preset_ids []string
	home_district     string
}

pub struct WorldQuest {
pub:
	id                 string
	project_id         string
	title              string
	district           string
	squad_id           string
	assignee_preset_id string
	status             string
	xp_reward          int
	linked_issue_id    string
	linked_session_id  string
	created_at         string
	updated_at         string
}

pub struct WorldQuestInput {
pub:
	id                 string
	project_id         string
	title              string
	district           string
	squad_id           string
	assignee_preset_id string
	status             string
	xp_reward          int
	linked_issue_id    string
	linked_session_id  string
}

pub struct WorldQuestPatch {
pub:
	has_project_id         bool
	project_id             string
	has_title              bool
	title                  string
	has_district           bool
	district               string
	has_squad_id           bool
	squad_id               string
	has_assignee_preset_id bool
	assignee_preset_id     string
	has_status             bool
	status                 string
	has_xp_reward          bool
	xp_reward              int
	has_linked_issue_id    bool
	linked_issue_id        string
	has_linked_session_id  bool
	linked_session_id      string
}

pub struct WorldQuestFilter {
pub:
	project_id         string
	district           string
	squad_id           string
	assignee_preset_id string
	status             string
}

pub struct WorldSpatialEvent {
pub:
	id               string
	district         string
	event_kind       string
	actor_preset_id  string
	target_preset_id string
	message          string
	created_at       string
}

pub struct WorldSpatialEventInput {
pub:
	id               string
	district         string
	event_kind       string
	actor_preset_id  string
	target_preset_id string
	message          string
}

pub struct WorldSpatialEventFilter {
pub:
	district   string
	event_kind string
	limit      int
}

pub struct WorldSquadsResponse {
pub:
	ok     bool
	squads []WorldSquad
}

pub struct WorldSquadResponse {
pub:
	ok    bool
	squad WorldSquad
}

pub struct WorldQuestsResponse {
pub:
	ok     bool
	quests []WorldQuest
}

pub struct WorldQuestResponse {
pub:
	ok    bool
	quest WorldQuest
}

pub struct WorldSpatialEventsResponse {
pub:
	ok     bool
	events []WorldSpatialEvent
}

pub struct WorldSpatialEventResponse {
pub:
	ok    bool
	event WorldSpatialEvent
}

pub struct WorldDeleteResponse {
pub:
	ok      bool
	deleted bool
	id      string
}

fn ensure_world_quests_tables_locked(mut db sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS world_squads (
		id TEXT PRIMARY KEY NOT NULL,
		name TEXT NOT NULL,
		lead_preset_id TEXT NOT NULL DEFAULT '',
		member_preset_ids_json TEXT NOT NULL DEFAULT '[]',
		home_district TEXT NOT NULL DEFAULT 'town_square' CHECK (home_district IN ('citadel', 'town_square', 'forge', 'creative_atelier', 'compass_plaza')),
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS world_squads_district_idx ON world_squads (home_district, updated_at DESC)')!

	db.exec("CREATE TABLE IF NOT EXISTS world_quests (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL DEFAULT '',
		title TEXT NOT NULL,
		district TEXT NOT NULL DEFAULT 'town_square' CHECK (district IN ('citadel', 'town_square', 'forge', 'creative_atelier', 'compass_plaza')),
		squad_id TEXT NOT NULL DEFAULT '',
		assignee_preset_id TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'active', 'in_review', 'completed')),
		xp_reward INTEGER NOT NULL DEFAULT 0,
		linked_issue_id TEXT NOT NULL DEFAULT '',
		linked_session_id TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS world_quests_status_district_idx ON world_quests (status, district, updated_at DESC)')!
	db.exec('CREATE INDEX IF NOT EXISTS world_quests_project_idx ON world_quests (project_id, updated_at DESC)')!
	db.exec('CREATE INDEX IF NOT EXISTS world_quests_squad_idx ON world_quests (squad_id, updated_at DESC)')!

	db.exec("CREATE TABLE IF NOT EXISTS world_spatial_events (
		id TEXT PRIMARY KEY NOT NULL,
		district TEXT NOT NULL DEFAULT 'town_square' CHECK (district IN ('citadel', 'town_square', 'forge', 'creative_atelier', 'compass_plaza')),
		event_kind TEXT NOT NULL,
		actor_preset_id TEXT NOT NULL DEFAULT '',
		target_preset_id TEXT NOT NULL DEFAULT '',
		message TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS world_spatial_events_created_idx ON world_spatial_events (created_at DESC, id DESC)')!
	db.exec('CREATE INDEX IF NOT EXISTS world_spatial_events_district_idx ON world_spatial_events (district, created_at DESC)')!
}

fn normalize_world_district(raw string, fallback string) !string {
	trimmed := raw.trim_space().to_lower()
	val := if trimmed.len == 0 { fallback } else { trimmed }
	if val !in valid_world_districts {
		return error('invalid district: must be one of citadel, town_square, forge, creative_atelier, compass_plaza')
	}
	return val
}

fn normalize_world_quest_status(raw string) !string {
	trimmed := raw.trim_space().to_lower()
	val := if trimmed.len == 0 { 'available' } else { trimmed }
	if val !in valid_world_quest_statuses {
		return error('invalid status: must be one of available, active, in_review, completed')
	}
	return val
}

fn normalize_world_spatial_event_kind(raw string) !string {
	val := raw.trim_space().to_lower()
	if val.len == 0 {
		return error('event_kind is required')
	}
	if val !in valid_world_spatial_event_kinds {
		return error('invalid event_kind: must be one of courier_envelope, forge_spark, quest_completed, squad_summon, quest_assigned, incident_alert, hearth_flare')
	}
	return val
}

fn normalize_preset_id_list(ids []string) []string {
	mut out := []string{}
	mut seen := map[string]bool{}
	for raw in ids {
		trimmed := raw.trim_space()
		if trimmed.len == 0 || trimmed in seen {
			continue
		}
		seen[trimmed] = true
		out << trimmed
	}
	return out
}

fn world_squad_from_row(row sqlite.Row) WorldSquad {
	members := json2.decode[[]string](row.vals[3]) or { []string{} }
	return WorldSquad{
		id:                row.vals[0]
		name:              row.vals[1]
		lead_preset_id:    row.vals[2]
		member_preset_ids: members
		home_district:     row.vals[4]
		created_at:        row.vals[5]
		updated_at:        row.vals[6]
	}
}

fn world_quest_from_row(row sqlite.Row) WorldQuest {
	return WorldQuest{
		id:                 row.vals[0]
		project_id:         row.vals[1]
		title:              row.vals[2]
		district:           row.vals[3]
		squad_id:           row.vals[4]
		assignee_preset_id: row.vals[5]
		status:             row.vals[6]
		xp_reward:          row.vals[7].int()
		linked_issue_id:    row.vals[8]
		linked_session_id:  row.vals[9]
		created_at:         row.vals[10]
		updated_at:         row.vals[11]
	}
}

fn world_spatial_event_from_row(row sqlite.Row) WorldSpatialEvent {
	return WorldSpatialEvent{
		id:               row.vals[0]
		district:         row.vals[1]
		event_kind:       row.vals[2]
		actor_preset_id:  row.vals[3]
		target_preset_id: row.vals[4]
		message:          row.vals[5]
		created_at:       row.vals[6]
	}
}

fn get_world_squad_locked(mut db sqlite.DB, id string) !WorldSquad {
	rows := db.exec_param('SELECT id, name, lead_preset_id, member_preset_ids_json, home_district, created_at, updated_at FROM world_squads WHERE id = ? LIMIT 1',
		id)!
	if rows.len == 0 {
		return error('world squad not found')
	}
	return world_squad_from_row(rows[0])
}

fn get_world_quest_locked(mut db sqlite.DB, id string) !WorldQuest {
	rows := db.exec_param('SELECT id, project_id, title, district, squad_id, assignee_preset_id, status, xp_reward, linked_issue_id, linked_session_id, created_at, updated_at FROM world_quests WHERE id = ? LIMIT 1',
		id)!
	if rows.len == 0 {
		return error('world quest not found')
	}
	return world_quest_from_row(rows[0])
}

fn insert_world_spatial_event_locked(mut db sqlite.DB, district string, event_kind string, actor_preset_id string, target_preset_id string, message string, now string) !WorldSpatialEvent {
	ev := WorldSpatialEvent{
		id:               uuid.new_v4().str()
		district:         district
		event_kind:       event_kind
		actor_preset_id:  actor_preset_id
		target_preset_id: target_preset_id
		message:          message
		created_at:       now
	}
	_ = db.exec_param_many('INSERT INTO world_spatial_events (id, district, event_kind, actor_preset_id, target_preset_id, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
		[ev.id, ev.district, ev.event_kind, ev.actor_preset_id, ev.target_preset_id, ev.message,
			ev.created_at])!
	return ev
}

fn (mut store Store) broadcast_world_spatial_event(ev WorldSpatialEvent) {
	store.publish_system_event('world.spatial_event', EventData{
		operation_id: ev.id
		outcome:      ev.event_kind
		status:       ev.district
		person_id:    ev.actor_preset_id
		delta:        ev.message
	})
}

pub fn (mut store Store) create_world_squad(input WorldSquadInput) !WorldSquad {
	name := input.name.trim_space()
	if name.len == 0 {
		return error('squad name is required')
	}
	home_district := normalize_world_district(input.home_district, 'town_square')!
	id := if input.id.trim_space().len > 0 {
		input.id.trim_space()
	} else {
		uuid.new_v4().str()
	}
	lead_preset_id := input.lead_preset_id.trim_space()
	members := normalize_preset_id_list(input.member_preset_ids)
	members_json := json2.encode(members)
	now := time.utc().format_rfc3339()

	store.mu.lock()
	ensure_world_quests_tables_locked(mut store.db) or {
		store.mu.unlock()
		return err
	}
	existing := store.db.exec_param('SELECT 1 FROM world_squads WHERE id = ? LIMIT 1',
		id) or {
		store.mu.unlock()
		return err
	}
	if existing.len > 0 {
		store.mu.unlock()
		return error('world squad already exists')
	}
	_ = store.db.exec_param_many('INSERT INTO world_squads (id, name, lead_preset_id, member_preset_ids_json, home_district, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
		[id, name, lead_preset_id, members_json, home_district, now, now]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()

	squad := WorldSquad{
		id:                id
		name:              name
		lead_preset_id:    lead_preset_id
		member_preset_ids: members
		home_district:     home_district
		created_at:        now
		updated_at:        now
	}
	store.publish_system_event('world.squad_created', EventData{
		operation_id: squad.id
		status:       squad.home_district
		person_id:    squad.lead_preset_id
		delta:        squad.name
	})
	return squad
}

pub fn (mut store Store) list_world_squads(district_filter string) ![]WorldSquad {
	trimmed_district := district_filter.trim_space().to_lower()
	if trimmed_district.len > 0 {
		_ = normalize_world_district(trimmed_district, 'town_square')!
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_world_quests_tables_locked(mut store.db)!
	rows := if trimmed_district.len > 0 {
		store.db.exec_param('SELECT id, name, lead_preset_id, member_preset_ids_json, home_district, created_at, updated_at FROM world_squads WHERE home_district = ? ORDER BY updated_at DESC, id ASC',
			trimmed_district)!
	} else {
		store.db.exec('SELECT id, name, lead_preset_id, member_preset_ids_json, home_district, created_at, updated_at FROM world_squads ORDER BY updated_at DESC, id ASC')!
	}
	mut out := []WorldSquad{cap: rows.len}
	for row in rows {
		out << world_squad_from_row(row)
	}
	return out
}

pub fn (mut store Store) get_world_squad(id string) !WorldSquad {
	norm := id.trim_space()
	if norm.len == 0 {
		return error('squad id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_world_quests_tables_locked(mut store.db)!
	return get_world_squad_locked(mut store.db, norm)
}

pub fn (mut store Store) delete_world_squad(id string) !bool {
	norm := id.trim_space()
	if norm.len == 0 {
		return error('squad id is required')
	}
	store.mu.lock()
	ensure_world_quests_tables_locked(mut store.db) or {
		store.mu.unlock()
		return err
	}
	_ = store.db.exec_param('DELETE FROM world_squads WHERE id = ?', norm) or {
		store.mu.unlock()
		return err
	}
	deleted := store.db.get_affected_rows_count() > 0
	store.mu.unlock()
	if deleted {
		store.publish_system_event('world.squad_deleted', EventData{
			operation_id: norm
			status:       'deleted'
		})
	}
	return deleted
}

pub fn (mut store Store) create_world_quest(input WorldQuestInput) !WorldQuest {
	title := input.title.trim_space()
	if title.len == 0 {
		return error('quest title is required')
	}
	if input.xp_reward < 0 {
		return error('xp_reward must be non-negative')
	}
	status := normalize_world_quest_status(input.status)!
	id := if input.id.trim_space().len > 0 {
		input.id.trim_space()
	} else {
		uuid.new_v4().str()
	}
	project_id := input.project_id.trim_space()
	squad_id := input.squad_id.trim_space()
	mut assignee_preset_id := input.assignee_preset_id.trim_space()
	linked_issue_id := input.linked_issue_id.trim_space()
	linked_session_id := input.linked_session_id.trim_space()
	now := time.utc().format_rfc3339()

	mut emitted_events := []WorldSpatialEvent{}

	store.mu.lock()
	ensure_world_quests_tables_locked(mut store.db) or {
		store.mu.unlock()
		return err
	}
	existing := store.db.exec_param('SELECT 1 FROM world_quests WHERE id = ? LIMIT 1',
		id) or {
		store.mu.unlock()
		return err
	}
	if existing.len > 0 {
		store.mu.unlock()
		return error('world quest already exists')
	}

	mut fallback_district := 'town_square'
	mut routed_squad_name := ''
	mut routed_lead := ''
	if squad_id.len > 0 {
		squad := get_world_squad_locked(mut store.db, squad_id) or {
			store.mu.unlock()
			return err
		}
		fallback_district = squad.home_district
		routed_squad_name = squad.name
		routed_lead = squad.lead_preset_id
		if assignee_preset_id.len == 0 && squad.lead_preset_id.len > 0 {
			assignee_preset_id = squad.lead_preset_id
		}
	}
	district := normalize_world_district(input.district, fallback_district) or {
		store.mu.unlock()
		return err
	}

	_ = store.db.exec_param_many('INSERT INTO world_quests (id, project_id, title, district, squad_id, assignee_preset_id, status, xp_reward, linked_issue_id, linked_session_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[id, project_id, title, district, squad_id, assignee_preset_id, status, input.xp_reward.str(),
			linked_issue_id, linked_session_id, now, now]) or {
		store.mu.unlock()
		return err
	}

	if squad_id.len > 0 {
		summon_msg := if routed_lead.len > 0 {
			'Squad ${routed_squad_name} summoned for quest "${title}" (routed to ${routed_lead})'
		} else {
			'Squad ${routed_squad_name} summoned for quest "${title}"'
		}
		if ev := insert_world_spatial_event_locked(mut store.db, district, 'squad_summon',
			routed_lead, assignee_preset_id, summon_msg, now)
		{
			emitted_events << ev
		}
	}
	store.mu.unlock()

	quest := WorldQuest{
		id:                 id
		project_id:         project_id
		title:              title
		district:           district
		squad_id:           squad_id
		assignee_preset_id: assignee_preset_id
		status:             status
		xp_reward:          input.xp_reward
		linked_issue_id:    linked_issue_id
		linked_session_id:  linked_session_id
		created_at:         now
		updated_at:         now
	}
	store.publish_system_event('world.quest_created', EventData{
		operation_id:      quest.id
		project_id:        quest.project_id
		person_id:         quest.assignee_preset_id
		person_session_id: quest.linked_session_id
		status:            quest.status
		outcome:           quest.district
		delta:             quest.title
	})
	for ev in emitted_events {
		store.broadcast_world_spatial_event(ev)
	}
	return quest
}

pub fn (mut store Store) list_world_quests(filter WorldQuestFilter) ![]WorldQuest {
	mut clauses := []string{}
	mut params := []string{}
	if filter.project_id.trim_space().len > 0 {
		clauses << 'project_id = ?'
		params << filter.project_id.trim_space()
	}
	if filter.district.trim_space().len > 0 {
		d := normalize_world_district(filter.district, 'town_square')!
		clauses << 'district = ?'
		params << d
	}
	if filter.squad_id.trim_space().len > 0 {
		clauses << 'squad_id = ?'
		params << filter.squad_id.trim_space()
	}
	if filter.assignee_preset_id.trim_space().len > 0 {
		clauses << 'assignee_preset_id = ?'
		params << filter.assignee_preset_id.trim_space()
	}
	if filter.status.trim_space().len > 0 {
		st := normalize_world_quest_status(filter.status)!
		clauses << 'status = ?'
		params << st
	}
	where_sql := if clauses.len > 0 { ' WHERE ' + clauses.join(' AND ') } else { '' }
	query := 'SELECT id, project_id, title, district, squad_id, assignee_preset_id, status, xp_reward, linked_issue_id, linked_session_id, created_at, updated_at FROM world_quests${where_sql} ORDER BY updated_at DESC, id ASC'

	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_world_quests_tables_locked(mut store.db)!
	rows := if params.len > 0 {
		store.db.exec_param_many(query, params)!
	} else {
		store.db.exec(query)!
	}
	mut out := []WorldQuest{cap: rows.len}
	for row in rows {
		out << world_quest_from_row(row)
	}
	return out
}

pub fn (mut store Store) get_world_quest(id string) !WorldQuest {
	norm := id.trim_space()
	if norm.len == 0 {
		return error('quest id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_world_quests_tables_locked(mut store.db)!
	return get_world_quest_locked(mut store.db, norm)
}

pub fn (mut store Store) update_world_quest(id string, patch WorldQuestPatch) !WorldQuest {
	norm := id.trim_space()
	if norm.len == 0 {
		return error('quest id is required')
	}
	now := time.utc().format_rfc3339()
	mut emitted_events := []WorldSpatialEvent{}

	store.mu.lock()
	ensure_world_quests_tables_locked(mut store.db) or {
		store.mu.unlock()
		return err
	}
	current := get_world_quest_locked(mut store.db, norm) or {
		store.mu.unlock()
		return err
	}

	next_project_id := if patch.has_project_id {
		patch.project_id.trim_space()
	} else {
		current.project_id
	}
	next_title := if patch.has_title { patch.title.trim_space() } else { current.title }
	if next_title.len == 0 {
		store.mu.unlock()
		return error('quest title cannot be empty')
	}
	next_district := if patch.has_district {
		normalize_world_district(patch.district, current.district) or {
			store.mu.unlock()
			return err
		}
	} else {
		current.district
	}
	next_squad_id := if patch.has_squad_id {
		patch.squad_id.trim_space()
	} else {
		current.squad_id
	}
	mut next_assignee := if patch.has_assignee_preset_id {
		patch.assignee_preset_id.trim_space()
	} else {
		current.assignee_preset_id
	}
	if patch.has_squad_id && next_squad_id.len > 0 && next_squad_id != current.squad_id {
		squad := get_world_squad_locked(mut store.db, next_squad_id) or {
			store.mu.unlock()
			return err
		}
		if !patch.has_assignee_preset_id && squad.lead_preset_id.len > 0 {
			next_assignee = squad.lead_preset_id
		}
	}
	next_status := if patch.has_status {
		normalize_world_quest_status(patch.status) or {
			store.mu.unlock()
			return err
		}
	} else {
		current.status
	}
	next_xp_reward := if patch.has_xp_reward { patch.xp_reward } else { current.xp_reward }
	if next_xp_reward < 0 {
		store.mu.unlock()
		return error('xp_reward must be non-negative')
	}
	next_linked_issue_id := if patch.has_linked_issue_id {
		patch.linked_issue_id.trim_space()
	} else {
		current.linked_issue_id
	}
	next_linked_session_id := if patch.has_linked_session_id {
		patch.linked_session_id.trim_space()
	} else {
		current.linked_session_id
	}

	_ = store.db.exec_param_many('UPDATE world_quests SET project_id = ?, title = ?, district = ?, squad_id = ?, assignee_preset_id = ?, status = ?, xp_reward = ?, linked_issue_id = ?, linked_session_id = ?, updated_at = ? WHERE id = ?',
		[next_project_id, next_title, next_district, next_squad_id, next_assignee, next_status,
			next_xp_reward.str(), next_linked_issue_id, next_linked_session_id, now, norm]) or {
		store.mu.unlock()
		return err
	}

	// Emit courier envelope when quest handoff transfers between two assignees.
	if current.assignee_preset_id.len > 0 && next_assignee.len > 0
		&& current.assignee_preset_id != next_assignee {
		handoff_msg := 'Quest "${next_title}" handed off from ${current.assignee_preset_id} to ${next_assignee}'
		if ev := insert_world_spatial_event_locked(mut store.db, next_district, 'courier_envelope',
			current.assignee_preset_id, next_assignee, handoff_msg, now)
		{
			emitted_events << ev
		}
	}

	// Emit quest completion banner when transitioning to completed.
	if current.status != 'completed' && next_status == 'completed' {
		complete_msg := 'Quest "${next_title}" completed (+${next_xp_reward} XP)'
		if ev := insert_world_spatial_event_locked(mut store.db, next_district, 'quest_completed',
			next_assignee, '', complete_msg, now)
		{
			emitted_events << ev
		}
	}
	store.mu.unlock()

	updated := WorldQuest{
		id:                 norm
		project_id:         next_project_id
		title:              next_title
		district:           next_district
		squad_id:           next_squad_id
		assignee_preset_id: next_assignee
		status:             next_status
		xp_reward:          next_xp_reward
		linked_issue_id:    next_linked_issue_id
		linked_session_id:  next_linked_session_id
		created_at:         current.created_at
		updated_at:         now
	}
	store.publish_system_event('world.quest_updated', EventData{
		operation_id:      updated.id
		project_id:        updated.project_id
		person_id:         updated.assignee_preset_id
		person_session_id: updated.linked_session_id
		status:            updated.status
		outcome:           updated.district
		delta:             updated.title
	})
	for ev in emitted_events {
		store.broadcast_world_spatial_event(ev)
	}
	return updated
}

pub fn (mut store Store) delete_world_quest(id string) !bool {
	norm := id.trim_space()
	if norm.len == 0 {
		return error('quest id is required')
	}
	store.mu.lock()
	ensure_world_quests_tables_locked(mut store.db) or {
		store.mu.unlock()
		return err
	}
	_ = store.db.exec_param('DELETE FROM world_quests WHERE id = ?', norm) or {
		store.mu.unlock()
		return err
	}
	deleted := store.db.get_affected_rows_count() > 0
	store.mu.unlock()
	if deleted {
		store.publish_system_event('world.quest_deleted', EventData{
			operation_id: norm
			status:       'deleted'
		})
	}
	return deleted
}

pub fn (mut store Store) record_world_spatial_event(input WorldSpatialEventInput) !WorldSpatialEvent {
	district := normalize_world_district(input.district, 'town_square')!
	event_kind := normalize_world_spatial_event_kind(input.event_kind)!
	actor_preset_id := input.actor_preset_id.trim_space()
	target_preset_id := input.target_preset_id.trim_space()
	message := input.message.trim_space()
	id := if input.id.trim_space().len > 0 {
		input.id.trim_space()
	} else {
		uuid.new_v4().str()
	}
	now := time.utc().format_rfc3339()

	store.mu.lock()
	ensure_world_quests_tables_locked(mut store.db) or {
		store.mu.unlock()
		return err
	}
	_ = store.db.exec_param_many('INSERT INTO world_spatial_events (id, district, event_kind, actor_preset_id, target_preset_id, message, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
		[id, district, event_kind, actor_preset_id, target_preset_id, message, now]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()

	ev := WorldSpatialEvent{
		id:               id
		district:         district
		event_kind:       event_kind
		actor_preset_id:  actor_preset_id
		target_preset_id: target_preset_id
		message:          message
		created_at:       now
	}
	store.broadcast_world_spatial_event(ev)
	return ev
}

pub fn (mut store Store) list_world_spatial_events(filter WorldSpatialEventFilter) ![]WorldSpatialEvent {
	mut clauses := []string{}
	mut params := []string{}
	if filter.district.trim_space().len > 0 {
		d := normalize_world_district(filter.district, 'town_square')!
		clauses << 'district = ?'
		params << d
	}
	if filter.event_kind.trim_space().len > 0 {
		k := normalize_world_spatial_event_kind(filter.event_kind)!
		clauses << 'event_kind = ?'
		params << k
	}
	mut limit := if filter.limit > 0 { filter.limit } else { default_world_events_limit }
	if limit > max_world_events_limit {
		limit = max_world_events_limit
	}
	where_sql := if clauses.len > 0 { ' WHERE ' + clauses.join(' AND ') } else { '' }
	params << limit.str()
	query := 'SELECT id, district, event_kind, actor_preset_id, target_preset_id, message, created_at FROM world_spatial_events${where_sql} ORDER BY created_at DESC, rowid DESC LIMIT ?'

	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_world_quests_tables_locked(mut store.db)!
	rows := store.db.exec_param_many(query, params)!
	mut out := []WorldSpatialEvent{cap: rows.len}
	for row in rows {
		out << world_spatial_event_from_row(row)
	}
	return out
}

fn decode_world_quest_patch_json(raw string) !(string, WorldQuestPatch) {
	if raw.len > max_world_request_bytes {
		return error('World quest patch exceeds 64 KiB limit')
	}
	m := json2.decode[map[string]json2.Any](raw) or { return error('Expected JSON object') }
	mut id := ''
	if v := m['id'] {
		if v !is string {
			return error('id must be a string')
		}
		id = (v as string).trim_space()
	}
	mut has_project_id := false
	mut project_id := ''
	if v := m['project_id'] {
		if v !is string {
			return error('project_id must be a string')
		}
		has_project_id = true
		project_id = v as string
	}
	mut has_title := false
	mut title := ''
	if v := m['title'] {
		if v !is string {
			return error('title must be a string')
		}
		has_title = true
		title = v as string
	}
	mut has_district := false
	mut district := ''
	if v := m['district'] {
		if v !is string {
			return error('district must be a string')
		}
		has_district = true
		district = v as string
	}
	mut has_squad_id := false
	mut squad_id := ''
	if v := m['squad_id'] {
		if v !is string {
			return error('squad_id must be a string')
		}
		has_squad_id = true
		squad_id = v as string
	}
	mut has_assignee := false
	mut assignee := ''
	if v := m['assignee_preset_id'] {
		if v !is string {
			return error('assignee_preset_id must be a string')
		}
		has_assignee = true
		assignee = v as string
	}
	mut has_status := false
	mut status := ''
	if v := m['status'] {
		if v !is string {
			return error('status must be a string')
		}
		has_status = true
		status = v as string
	}
	mut has_xp_reward := false
	mut xp_reward := 0
	if v := m['xp_reward'] {
		if v is int {
			has_xp_reward = true
			xp_reward = v
		} else if v is i64 {
			has_xp_reward = true
			xp_reward = int(v)
		} else if v is f64 {
			has_xp_reward = true
			xp_reward = int(v)
		} else {
			return error('xp_reward must be an integer')
		}
	}
	mut has_linked_issue_id := false
	mut linked_issue_id := ''
	if v := m['linked_issue_id'] {
		if v !is string {
			return error('linked_issue_id must be a string')
		}
		has_linked_issue_id = true
		linked_issue_id = v as string
	}
	mut has_linked_session_id := false
	mut linked_session_id := ''
	if v := m['linked_session_id'] {
		if v !is string {
			return error('linked_session_id must be a string')
		}
		has_linked_session_id = true
		linked_session_id = v as string
	}
	return id, WorldQuestPatch{
		has_project_id:         has_project_id
		project_id:             project_id
		has_title:              has_title
		title:                  title
		has_district:           has_district
		district:               district
		has_squad_id:           has_squad_id
		squad_id:               squad_id
		has_assignee_preset_id: has_assignee
		assignee_preset_id:     assignee
		has_status:             has_status
		status:                 status
		has_xp_reward:          has_xp_reward
		xp_reward:              xp_reward
		has_linked_issue_id:    has_linked_issue_id
		linked_issue_id:        linked_issue_id
		has_linked_session_id:  has_linked_session_id
		linked_session_id:      linked_session_id
	}
}

fn extract_world_id_from_query_or_body(ctx &Context) string {
	q_id := ctx.query['id'] or { '' }.trim_space()
	if q_id.len > 0 {
		return q_id
	}
	if ctx.req.data.len > 0 && ctx.req.data.len <= 4_096 {
		if m := json2.decode[map[string]json2.Any](ctx.req.data) {
			if v := m['id'] {
				if v is string {
					return v.trim_space()
				}
			}
		}
	}
	return ''
}
