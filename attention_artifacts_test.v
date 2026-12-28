module main

import os
import uuid

fn att_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn test_unified_attention_and_toctou_revision_invalidation() {
	ws := att_test_temp_dir('veasel-att-ws')
	db_dir := att_test_temp_dir('veasel-att-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	_ = save_social_brand(ws, SocialBrandProfile{
		id:                      'founder'
		owner:                   'founder'
		voice_traits:            ['technical', 'direct']
		languages:               ['en']
		banned_phrases:          default_banned_hype_phrases.clone()
		ban_em_dashes:           true
		require_claim_links:     true
		public_source_allowlist: ['veasel-labs/veasel']
	}) or { panic(err) }

	// Seed a creative media file & social campaign pointing to it.
	media_path := os.join_path(ws, 'trailer.mp4')
	os.write_file(media_path, 'ORIGINAL_RENDER_BYTES_V1') or { panic(err) }

	camp := store.create_social_campaign(ws, 'x', '', 'founder', '', '', 'Hornero Launch',
		'HorneroOS trailer ready: https://github.com/veasel-labs/veasel', [media_path],
		'veasel-labs/veasel', '') or {
		assert false, err.msg()
		panic(err)
	}
	pending := store.transition_social_campaign(camp.id, ['draft'], 'review_pending', '', '') or {
		assert false, err.msg()
		panic(err)
	}

	// Attention feed exposes the pending item with computed revision_hash (no duplicate table).
	items := store.list_attention_items('', 'social_publish', 'pending') or {
		assert false, err.msg()
		panic(err)
	}
	assert items.len == 1
	assert items[0].id == 'social_publish:default:${pending.id}'
	assert items[0].revision_hash.len == 64

	// Stale expected_revision_hash MUST fail closed with revision conflict.
	if _ := store.approve_social_campaign_with_revision(ws, pending.id, '0'.repeat(64)) {
		assert false, 'stale expected_revision_hash must be rejected'
	}

	// Matching revision_hash succeeds and pins approval_revision_hash.
	approved := store.approve_social_campaign_with_revision(ws, pending.id, items[0].revision_hash) or {
		assert false, err.msg()
		panic(err)
	}
	assert approved.status == 'approved'
	assert approved.approval_revision_hash == items[0].revision_hash

	// Simulate silent file tampering on disk after approval (TOCTOU!).
	os.write_file(media_path, 'MODIFIED_BYTES_AFTER_APPROVAL') or { panic(err) }

	// Publish MUST fail closed and revert campaign back to review_pending with artifact_modified_on_disk!
	if _ := store.publish_social_campaign(ws, pending.id, true) {
		assert false, 'modified media on disk must invalidate approval before dispatch'
	}
	invalidated := store.get_social_campaign(pending.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert invalidated.status == 'review_pending'
	assert invalidated.approval_invalidated_reason == 'artifact_modified_on_disk'
	assert invalidated.approval_revision_hash.len == 64
	assert invalidated.approval_revision_hash != items[0].revision_hash

	// GET /v1/attention must expose the recomputed updated revision_hash after invalidation.
	items_after := store.list_attention_items('', 'social_publish', 'pending') or {
		assert false, err.msg()
		panic(err)
	}
	assert items_after.len == 1
	assert items_after[0].revision_hash == invalidated.approval_revision_hash

	// Submitting old pre-tamper hash must fail conflict check; submitting new hash succeeds.
	if _ := store.approve_social_campaign_with_revision(ws, pending.id, items[0].revision_hash) {
		assert false, 'stale pre-tamper revision_hash must return revision conflict'
	}
	reapproved := store.approve_social_campaign_with_revision(ws, pending.id, items_after[0].revision_hash) or {
		assert false, err.msg()
		panic(err)
	}
	assert reapproved.status == 'approved'
	assert reapproved.approval_revision_hash == items_after[0].revision_hash
}

fn test_unified_artifacts_fts5_registration_and_search() {
	ws := att_test_temp_dir('veasel-art-ws')
	db_dir := att_test_temp_dir('veasel-art-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	_ = store.upsert_universal_project(UniversalProject{
		id:          'hornero-trailer'
		name:        'Hornero Trailer'
		kind:        'creative'
		workspace:   ws
		directories: [ws]
	}) or { panic(err) }

	export_file := os.join_path(ws, 'hornero_master.mp4')
	os.write_file(export_file, 'VIDEO_STREAM_DATA') or { panic(err) }

	art := store.upsert_artifact(ArtifactRecord{
		project_id: 'hornero-trailer'
		kind:       'video'
		title:      'HorneroOS Flagship Master'
		rel_path:   'hornero_master.mp4'
		abs_path:   export_file
		source_ref: 'HorneroOS/hornero'
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert art.sha256.len == 64
	assert art.mime == 'video/mp4'

	hits := store.list_project_artifacts('hornero-trailer', 'video', 'Flagship') or {
		assert false, err.msg()
		panic(err)
	}
	assert hits.len == 1
	assert hits[0].id == art.id
}

fn test_creative_qa_attention_items_resolve_on_approve_and_reject() {
	ws := att_test_temp_dir('veasel-cqa-ws')
	db_dir := att_test_temp_dir('veasel-cqa-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	cp := store.create_creative_project_on_disk('hornero-qa', 'Hornero QA', ws, '', '',
		'founder', '16:9') or {
		assert false, err.msg()
		panic(err)
	}
	timeline_path := os.join_path(cp.root_path, 'edit', 'cut.kdenlive')
	os.write_file(timeline_path, '<mlt/>') or { panic(err) }

	job1 := store.start_creative_render_job(cp.id, 'ffmpeg', 'edit/cut.kdenlive', 'export/master.mp4',
		1, true) or {
		assert false, err.msg()
		panic(err)
	}
	job2 := store.start_creative_render_job(cp.id, 'ffmpeg', 'edit/cut.kdenlive', 'export/short.mp4',
		1, true) or {
		assert false, err.msg()
		panic(err)
	}

	pending1 := store.list_attention_items(cp.id, 'creative_qa', 'pending') or { panic(err) }
	assert pending1.len == 2

	approved_job := store.decide_creative_qa_render_job(cp.id, job1.id, true, 'LUFS verified') or {
		assert false, err.msg()
		panic(err)
	}
	assert approved_job.qa_status == 'approved'
	manifest_after := store.get_creative_project(cp.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert manifest_after.stage == 'delivery'

	rejected_job := store.decide_creative_qa_render_job(cp.id, job2.id, false, 'Black frame at 00:05') or {
		assert false, err.msg()
		panic(err)
	}
	assert rejected_job.qa_status == 'rejected'

	pending_after := store.list_attention_items(cp.id, 'creative_qa', 'pending') or { panic(err) }
	assert pending_after.len == 0

	resolved_after := store.list_attention_items(cp.id, 'creative_qa', 'resolved') or { panic(err) }
	assert resolved_after.len == 2
	assert resolved_after.any(it.item_id == job1.id && it.status == 'approved')
	assert resolved_after.any(it.item_id == job2.id && it.status == 'rejected')

	// Duplicate QA decision fails closed.
	if _ := store.decide_creative_qa_render_job(cp.id, job1.id, false, 'Cannot re-decide') {
		assert false, 'already decided creative QA item must reject duplicate decision'
	}
}
