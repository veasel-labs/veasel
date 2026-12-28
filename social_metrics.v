module main

import json2
import time
import uuid
import veb

pub struct SocialMetricRecord {
pub:
	id           string
	campaign_id  string @[json: 'campaign_id'; omitempty]
	platform     string
	metric_name  string @[json: 'metric_name']
	metric_value f64    @[json: 'metric_value']
	source       string // direct_api | estimate
	reported     bool   // true iff source == 'direct_api'
	window_label string @[json: 'window_label']
	recorded_at  string @[json: 'recorded_at']
}

pub struct SocialExperimentRecord {
pub:
	id            string
	hypothesis    string
	variant_a     string @[json: 'variant_a']
	variant_b     string @[json: 'variant_b']
	metric_window string @[json: 'metric_window']
	sample_size   int    @[json: 'sample_size']
	outcome       string
	reported      bool
	created_at    string @[json: 'created_at']
	updated_at    string @[json: 'updated_at']
}

fn (mut store Store) record_social_metric(campaign_id string, platform string, metric_name string,
	metric_value f64, source string, window_label string) !SocialMetricRecord {
	if source !in ['direct_api', 'estimate'] {
		return error('metric source must be direct_api or estimate')
	}
	if metric_name.trim_space().len == 0 {
		return error('metric_name is required')
	}
	reported := source == 'direct_api'
	rep_int := if reported { '1' } else { '0' }
	now := time.utc().format_rfc3339()
	rec := SocialMetricRecord{
		id:           'met-${uuid.new_v4().str()[..12]}'
		campaign_id:  campaign_id
		platform:     platform.trim_space().to_lower()
		metric_name:  metric_name.trim_space()
		metric_value: metric_value
		source:       source
		reported:     reported
		window_label: window_label
		recorded_at:  now
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO social_metrics (id, campaign_id, platform, metric_name, metric_value, source, reported, window_label, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[rec.id, rec.campaign_id, rec.platform, rec.metric_name, '${rec.metric_value}', rec.source,
			rep_int, rec.window_label, rec.recorded_at])!
	return rec
}

fn (mut store Store) list_social_metrics(campaign_id string) ![]SocialMetricRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := if campaign_id.trim_space().len > 0 {
		store.db.exec_param('SELECT id, campaign_id, platform, metric_name, metric_value, source, reported, window_label, recorded_at FROM social_metrics WHERE campaign_id = ? ORDER BY recorded_at DESC LIMIT 200',
			campaign_id)!
	} else {
		store.db.exec('SELECT id, campaign_id, platform, metric_name, metric_value, source, reported, window_label, recorded_at FROM social_metrics ORDER BY recorded_at DESC LIMIT 200')!
	}
	return rows.map(SocialMetricRecord{
		id:           it.val(0)
		campaign_id:  it.val(1)
		platform:     it.val(2)
		metric_name:  it.val(3)
		metric_value: it.val(4).f64()
		source:       it.val(5)
		reported:     it.val(6).int() == 1
		window_label: it.val(7)
		recorded_at:  it.val(8)
	})
}

fn (mut store Store) create_social_experiment(hypothesis string, variant_a string, variant_b string,
	metric_window string, sample_size int, outcome string, reported bool) !SocialExperimentRecord {
	if hypothesis.trim_space().len == 0 || variant_a.trim_space().len == 0
		|| variant_b.trim_space().len == 0 {
		return error('hypothesis, variant_a, and variant_b are required')
	}
	now := time.utc().format_rfc3339()
	rec := SocialExperimentRecord{
		id:            'exp-${uuid.new_v4().str()[..12]}'
		hypothesis:    hypothesis.trim_space()
		variant_a:     variant_a.trim_space()
		variant_b:     variant_b.trim_space()
		metric_window: if metric_window.trim_space().len > 0 {
			metric_window.trim_space()
		} else {
			'7d'
		}
		sample_size:   sample_size
		outcome:       if outcome.trim_space().len > 0 { outcome.trim_space() } else { 'pending' }
		reported:      reported
		created_at:    now
		updated_at:    now
	}
	rep_int := if rec.reported { '1' } else { '0' }
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO social_experiments (id, hypothesis, variant_a, variant_b, metric_window, sample_size, outcome, reported, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[rec.id, rec.hypothesis, rec.variant_a, rec.variant_b, rec.metric_window,
			rec.sample_size.str(), rec.outcome, rep_int, rec.created_at, rec.updated_at])!
	return rec
}

fn (mut store Store) list_social_experiments() ![]SocialExperimentRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, hypothesis, variant_a, variant_b, metric_window, sample_size, outcome, reported, created_at, updated_at FROM social_experiments ORDER BY created_at DESC LIMIT 100')!
	return rows.map(SocialExperimentRecord{
		id:            it.val(0)
		hypothesis:    it.val(1)
		variant_a:     it.val(2)
		variant_b:     it.val(3)
		metric_window: it.val(4)
		sample_size:   it.val(5).int()
		outcome:       it.val(6)
		reported:      it.val(7).int() == 1
		created_at:    it.val(8)
		updated_at:    it.val(9)
	})
}

@['/v1/social/metrics'; get]
pub fn (app &App) list_social_metrics_route(mut ctx Context) veb.Result {
	cid := ctx.query['campaign_id'] or { '' }
	mut store := app.store
	metrics := store.list_social_metrics(cid) or {
		return json_server_error(mut ctx, 'Unable to list social metrics')
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'metrics': json2.decode[json2.Any](json2.encode(metrics)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/metrics'; post]
pub fn (app &App) record_social_metric_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected metric JSON')
	}
	cid := json_string_field(fields, 'campaign_id')
	platform := json_string_field(fields, 'platform')
	name := json_string_field(fields, 'metric_name')
	source := json_string_field(fields, 'source')
	win := json_string_field(fields, 'window_label')
	val := (fields['metric_value'] or { json2.Any(0.0) }).f64()
	mut store := app.store
	rec := store.record_social_metric(cid, platform, name, val, source, win) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':     json2.Any(true)
		'metric': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/social/experiments'; get]
pub fn (app &App) list_social_experiments_route(mut ctx Context) veb.Result {
	mut store := app.store
	exps := store.list_social_experiments() or {
		return json_server_error(mut ctx, 'Unable to list social experiments')
	}
	return ctx.json({
		'ok':          json2.Any(true)
		'experiments': json2.decode[json2.Any](json2.encode(exps)) or { json2.Any([]json2.Any{}) }
	})
}

fn (mut store Store) get_social_experiment(id string) !SocialExperimentRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, hypothesis, variant_a, variant_b, metric_window, sample_size, outcome, reported, created_at, updated_at FROM social_experiments WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('social experiment not found')
	}
	it := rows[0]
	return SocialExperimentRecord{
		id:            it.val(0)
		hypothesis:    it.val(1)
		variant_a:     it.val(2)
		variant_b:     it.val(3)
		metric_window: it.val(4)
		sample_size:   it.val(5).int()
		outcome:       it.val(6)
		reported:      it.val(7).int() == 1
		created_at:    it.val(8)
		updated_at:    it.val(9)
	}
}

fn (mut store Store) update_social_experiment(id string, sample_size ?int, outcome ?string, reported ?bool, metric_window ?string) !SocialExperimentRecord {
	cur := store.get_social_experiment(id)!
	next_sz := sample_size or { cur.sample_size }
	if next_sz < 0 {
		return error('sample_size must be non-negative')
	}
	next_out := if o := outcome {
		if o.trim_space().len > 0 { o.trim_space() } else { cur.outcome }
	} else {
		cur.outcome
	}
	next_rep := reported or { cur.reported }
	next_win := if w := metric_window {
		if w.trim_space().len > 0 { w.trim_space() } else { cur.metric_window }
	} else {
		cur.metric_window
	}
	now := time.utc().format_rfc3339()
	rep_int := if next_rep { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_experiments SET sample_size = ?, outcome = ?, reported = ?, metric_window = ?, updated_at = ? WHERE id = ?',
		[next_sz.str(), next_out, rep_int, next_win, now, id]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	return store.get_social_experiment(id)
}

@['/v1/social/experiments'; post]
pub fn (app &App) create_social_experiment_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected experiment JSON')
	}
	hyp := json_string_field(fields, 'hypothesis')
	va := json_string_field(fields, 'variant_a')
	vb := json_string_field(fields, 'variant_b')
	win := json_string_field(fields, 'metric_window')
	out := json_string_field(fields, 'outcome')
	sz := (fields['sample_size'] or { json2.Any(0) }).int()
	rep := if r := fields['reported'] {
		if r is bool { r as bool } else { false }
	} else {
		false
	}
	mut store := app.store
	rec := store.create_social_experiment(hyp, va, vb, win, sz, out, rep) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':         json2.Any(true)
		'experiment': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/social/experiments/:id'; patch]
pub fn (app &App) update_social_experiment_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected experiment patch JSON')
	}
	sample_size := if s := fields['sample_size'] { ?int(s.int()) } else { none }
	outcome := if o := fields['outcome'] {
		if o is string { ?string(o as string) } else { none }
	} else {
		none
	}
	reported := if r := fields['reported'] {
		if r is bool { ?bool(r as bool) } else { none }
	} else {
		none
	}
	metric_window := if w := fields['metric_window'] {
		if w is string { ?string(w as string) } else { none }
	} else {
		none
	}
	mut store := app.store
	rec := store.update_social_experiment(id, sample_size, outcome, reported, metric_window) or {
		if err.msg() == 'social experiment not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':         json2.Any(true)
		'experiment': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}
