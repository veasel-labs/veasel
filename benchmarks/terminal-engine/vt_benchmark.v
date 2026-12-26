module main

import os
import strings
import time

struct BenchResult {
	workload     string
	engine       string
	bytes        i64
	iterations   int
	elapsed_ms   f64
	mib_per_sec  f64
	us_per_op    f64
	payload_len  int
	rss_delta_kb i64
}

fn read_hwm_kb() i64 {
	$if linux {
		raw := os.read_file('/proc/self/status') or { return 0 }
		for line in raw.split_into_lines() {
			if line.starts_with('VmHWM:') {
				parts := line.fields()
				if parts.len >= 2 {
					return parts[1].i64()
				}
			}
		}
	}
	return 0
}

fn make_chunks(payload []u8, chunk_size int) [][]u8 {
	mut chunks := [][]u8{cap: (payload.len / chunk_size) + 1}
	mut offset := 0
	for offset < payload.len {
		end := if offset + chunk_size < payload.len { offset + chunk_size } else { payload.len }
		chunks << payload[offset..end]
		offset = end
	}
	return chunks
}

fn build_ascii_payload(target_bytes int) []u8 {
	mut sb := strings.new_builder(target_bytes + 128)
	mut line_idx := 0
	for sb.len < target_bytes {
		sb.write_string('[agent-build] step=${line_idx:06d} compiling desktop/src-vulpi/pty_vt_witty.v ok (12ms)\r\n')
		line_idx++
	}
	return sb.str().bytes()
}

fn build_sgr_payload(target_bytes int) []u8 {
	mut sb := strings.new_builder(target_bytes + 256)
	mut line_idx := 0
	for sb.len < target_bytes {
		sb.write_string('\x1b[1;32m+PASS\x1b[0m \x1b[38;5;39mmod_${line_idx:05d}\x1b[0m \x1b[38;2;230;192;112;48;2;22;21;16m diff +42 -7 \x1b[0m \x1b[3;90m14.2ms\x1b[0m\r\n')
		line_idx++
	}
	return sb.str().bytes()
}

fn build_unicode_payload(target_bytes int) []u8 {
	mut sb := strings.new_builder(target_bytes + 256)
	mut line_idx := 0
	for sb.len < target_bytes {
		sb.write_string('タスク ${line_idx:05d}: 日本語テキスト解析 ✅ cafe\xcc\x81 🚀 status=ok\r\n')
		line_idx++
	}
	return sb.str().bytes()
}

fn build_tui_frames(frame_count int) [][]u8 {
	mut frames := [][]u8{cap: frame_count}
	for f in 0 .. frame_count {
		mut sb := strings.new_builder(512)
		if f == 0 {
			sb.write_string('\x1b[?1049h\x1b[1;1H\x1b[7m Veasel Agent Session Monitor \x1b[0m\x1b[2;29r')
		}
		sb.write_string('\x1b[2;1H\x1b[K\x1b[36mFrame #${f:05d}\x1b[0m | CPU 14% | Tokens 12,480 | Latency 18ms')
		sb.write_string('\x1b[29;1H\r\n\x1b[32m[event ${f:05d}]\x1b[0m tool=read_file path=desktop/src-vulpi/pty_vt_witty.v')
		sb.write_string('\x1b[30;1H\x1b[K\x1b[1;33m[status]\x1b[0m active=witty-vt seq=${f}')
		frames << sb.str().bytes()
	}
	return frames
}

fn new_bench_emu(engine_label string) &PtyVtEmulator {
	if engine_label == 'witty-vt' {
		return new_pty_vt_emulator_with_options(120, 30, unsafe { nil }, PtyVtOptions{
			engine:              .witty
			allow_builtin_witty: false
		})
	}
	if engine_label == 'witty-vt-native' {
		return new_pty_vt_emulator_with_options(120, 30, unsafe { nil }, PtyVtOptions{
			engine:              .witty
			witty_lib_path:      'none'
			allow_builtin_witty: true
		})
	}
	return new_pty_vt_emulator_with_options(120, 30, unsafe { nil }, PtyVtOptions{
		engine: .legacy
	})
}

fn bench_stream(workload string, engine_label string, chunks [][]u8, total_bytes i64) BenchResult {
	mut emu := new_bench_emu(engine_label)
	actual_backend := emu.backend_name()
	sw := time.new_stopwatch()
	for chunk in chunks {
		emu.write_bytes(chunk)
	}
	elapsed_ns := sw.elapsed().nanoseconds()
	snap := emu.snapshot(false)
	hwm := read_hwm_kb()
	emu.close()

	elapsed_ms := f64(elapsed_ns) / 1_000_000.0
	mib := f64(total_bytes) / (1024.0 * 1024.0)
	mib_s := if elapsed_ms > 0 { mib / (elapsed_ms / 1000.0) } else { 0.0 }
	return BenchResult{
		workload:     workload
		engine:       actual_backend
		bytes:        total_bytes
		iterations:   chunks.len
		elapsed_ms:   elapsed_ms
		mib_per_sec:  mib_s
		payload_len:  snap.plain_text.len
		rss_delta_kb: hwm
	}
}

fn bench_tui(engine_label string, frames [][]u8) BenchResult {
	mut total_bytes := i64(0)
	for f in frames {
		total_bytes += f.len
	}
	mut emu := new_bench_emu(engine_label)
	actual_backend := emu.backend_name()
	sw := time.new_stopwatch()
	for f in frames {
		emu.write_bytes(f)
	}
	elapsed_ns := sw.elapsed().nanoseconds()
	hwm := read_hwm_kb()
	emu.close()

	elapsed_ms := f64(elapsed_ns) / 1_000_000.0
	mib := f64(total_bytes) / (1024.0 * 1024.0)
	mib_s := if elapsed_ms > 0 { mib / (elapsed_ms / 1000.0) } else { 0.0 }
	return BenchResult{
		workload:     'tui-alt-1000-frames'
		engine:       actual_backend
		bytes:        total_bytes
		iterations:   frames.len
		elapsed_ms:   elapsed_ms
		mib_per_sec:  mib_s
		us_per_op:    (elapsed_ms * 1000.0) / f64(frames.len)
		rss_delta_kb: hwm
	}
}

fn bench_snapshot(engine_label string, diff_mode bool, iters int) BenchResult {
	mut emu := new_bench_emu(engine_label)
	actual_backend := emu.backend_name()
	// Populate a realistic 120x30 styled screen.
	for r in 0 .. 30 {
		emu.write('\x1b[${r + 1};1H\x1b[36m[${r:02d}]\x1b[0m status=running worker=track-e2 path=desktop/src-vulpi/pty_vt_witty.v\x1b[32m OK\x1b[0m')
	}
	mut last_len := 0
	sw := time.new_stopwatch()
	for i in 0 .. iters {
		prev_seq := emu.current_seq()
		emu.write('\x1b[30;1H\x1b[K\x1b[33mframe=${i:04d} updated single status line\x1b[0m')
		snap := if diff_mode {
			emu.snapshot_diff(prev_seq, true)
		} else {
			emu.snapshot(true)
		}
		last_len = snap.to_json().len
	}
	elapsed_ns := sw.elapsed().nanoseconds()
	emu.close()

	elapsed_ms := f64(elapsed_ns) / 1_000_000.0
	return BenchResult{
		workload:    if diff_mode { 'snapshot-diff-json-200x' } else { 'snapshot-full-json-200x' }
		engine:      actual_backend
		iterations:  iters
		elapsed_ms:  elapsed_ms
		us_per_op:   (elapsed_ms * 1000.0) / f64(iters)
		payload_len: last_len
	}
}

fn main() {
	mut only_engine := ''
	for arg in os.args[1..] {
		if arg.starts_with('--engine=') {
			only_engine = arg.all_after('--engine=')
		}
	}

	info := witty_vt_runtime_info('')
	if only_engine == '' {
		println('witty_dso_available=${info.available} lib=${info.library_path} sgr_layout=${info.sgr_tag_layout}')
	}

	mut engines := []string{}
	if only_engine != '' {
		if only_engine == 'witty-vt' && !info.available {
			return
		}
		engines << only_engine
	} else {
		if info.available {
			engines << 'witty-vt'
		}
		engines << 'witty-vt-native'
		engines << 'legacy'
	}

	ascii_raw := build_ascii_payload(4 * 1024 * 1024)
	ascii_chunks := make_chunks(ascii_raw, 4096)

	sgr_raw := build_sgr_payload(2 * 1024 * 1024)
	sgr_chunks := make_chunks(sgr_raw, 4096)

	uni_raw := build_unicode_payload(1 * 1024 * 1024)
	uni_chunks := make_chunks(uni_raw, 4096)

	tui_frames := build_tui_frames(1000)

	mut results := []BenchResult{}
	for eng in engines {
		results << bench_stream('ascii-4MiB', eng, ascii_chunks, i64(ascii_raw.len))
		results << bench_stream('sgr-flood-2MiB', eng, sgr_chunks, i64(sgr_raw.len))
		results << bench_stream('unicode-1MiB', eng, uni_chunks, i64(uni_raw.len))
		results << bench_tui(eng, tui_frames)
		results << bench_snapshot(eng, false, 200)
		results << bench_snapshot(eng, true, 200)
	}

	if only_engine == '' {
		println('\n| Workload | Engine | Elapsed (ms) | Throughput (MiB/s) | us/op | Payload (B) | Peak RSS (KiB) |')
		println('|---|---|---:|---:|---:|---:|---:|')
	}
	for r in results {
		println('| ${r.workload} | ${r.engine} | ${r.elapsed_ms:.2f} | ${r.mib_per_sec:.2f} | ${r.us_per_op:.1f} | ${r.payload_len} | ${r.rss_delta_kb} |')
	}
}
