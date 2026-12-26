# Witty Native Terminal Engine for Veasel Desktop

## Overview

Veasel Desktop's Vulpi host (`desktop/src-vulpi/`) supports a toggleable **Witty Native Terminal Engine** (`witty-vt`) alongside the existing `libghostty-vt` and pure-V `fallback` backends. The existing backends remain intact as a safe fallback whenever `libwitty-vt` is unavailable or explicitly disabled.

## Architecture

- **`desktop/src-vulpi/pty_vt.v`**: Defines the `PtyVtEngine` interface, runtime mode selector (`VEASEL_TERMINAL_ENGINE`), `PtyVtEmulator`, `PtyVtEngineStatus`, and incremental dirty-row snapshot support (`snapshot_diff`).
- **`desktop/src-vulpi/witty_vt_dl.h` and `desktop/src-vulpi/pty_vt_witty_dl.c.v`**: Cross-platform runtime loader (`dlopen(..., RTLD_NOW | RTLD_LOCAL)` on POSIX, `LoadLibraryA` on Windows) for `libwitty-vt` (`libwitty-vt.so`, `libwitty-vt.dylib`, `witty-vt.dll`) with zero link-time shared library dependency and automatic SGR ABI tag calibration.
- **`desktop/src-vulpi/pty_vt_witty.v`**: High-throughput VT engine (`WittyVtBackend`) combining `libwitty-vt` C ABI parsing (SGR including colon subparameters, OSC, Kitty/legacy key encoding, paste safety) with:
  - Contiguous value-typed flat cell grids (`WittyCell` with packed RGB/palette colors and style bitflags, zero heap string allocations per ASCII byte)
  - Fast ASCII ground-state batch writer
  - Unicode display width handling (East Asian wide glyphs, emoji, combining mark attachment)
  - Bounded O(1) circular buffers for scrollback (`10,000` lines) and raw VT replay (`256 KiB`)
  - Soft-wrap line reflow on `resize`
  - Full CSI/DECSTBM scrolling region, alternate screen, and Kitty keyboard protocol flag stack (`CSI > u` / `CSI < u`)
  - Per-row dirty sequence tracking powering incremental `snapshot_diff(since_seq, include_cells)`
- **`desktop/src-vulpi/pty_vt_d_veasel_libghostty.v` and `desktop/src-vulpi/pty_vt_notd_veasel_libghostty.v`**: Preserved as `LegacyPtyVtBackend` implementing `PtyVtEngine`.

## Configuration and Fallback

Set `VEASEL_TERMINAL_ENGINE` to control backend selection:

| Value | Behavior |
|---|---|
| `auto` (default) | Uses `witty-vt` if `libwitty-vt` loads and passes ABI self-probe; otherwise falls back to `libghostty-vt` (if compiled with `-d veasel_libghostty`) or `fallback`. |
| `witty` | Prefers `witty-vt` with `libwitty-vt`; falls back safely to the legacy backend if the shared library cannot be loaded, reporting the reason in `desktop.pty.engine_status`. |
| `legacy` | Always selects the existing backend (`libghostty-vt` or `fallback`), even when `libwitty-vt` is installed. |

Optional library override:

- `VEASEL_WITTY_VT_LIB=/path/to/libwitty-vt.so` loads an explicit library path only.
- `VEASEL_WITTY_VT_LIB=none` disables runtime loading of `libwitty-vt` (useful for testing fallback behavior on hosts with `libwitty-vt` installed).

IPC surface:

- `desktop.pty.engine_status`: Returns configured mode, active engine, legacy backend name, `libwitty-vt` availability, resolved library path, SGR ABI layout, and fallback reason.
- `desktop.pty.snapshot`: Accepts optional `sinceSeq` to return dirty-row incremental diffs (`diffOnly: true`, `dirtyRows: number[]`).
- `desktop.pty.create`: Accepts optional `engine` (`auto` | `witty` | `legacy`) per PTY session.

## Head-to-Head Benchmark

Reproducible harness: [`benchmarks/terminal-engine/run.sh`](../../benchmarks/terminal-engine/run.sh) (`benchmarks/terminal-engine/vt_benchmark.v`).

### Environment and Resource Bounds

- Host: Linux `7.3.9-arch1-1` `x86_64`, AMD Ryzen 9 5900X (12-Core / 24-Thread)
- Compiler: V `0.5.3 b4ad92c`, GCC `16.2.1 20260810` (`v -no-parallel -prod -cc gcc`)
- Runtime library: `/usr/lib/libwitty-vt.so` (`witty-compact` SGR ABI layout)
- Resource scope: `systemd-run --user --scope --quiet -p MemoryMax=4G -p MemorySwapMax=1G -p CPUQuota=200% -p IOWeight=25 -p TasksMax=256` with `VJOBS=1`, each engine measured in an isolated process

### Measured Results

| Workload | `witty-vt` (`libwitty-vt.so`) | `witty-vt-native` (no DSO) | `fallback` (legacy pure-V) | `witty-vt` vs `fallback` |
|---|---:|---:|---:|---:|
| Dense ASCII (`4 MiB`, 4 KiB chunks) | 49.61 MiB/s (80.62 ms) | 50.35 MiB/s (79.45 ms) | 10.35 MiB/s (386.35 ms) | **4.79x faster** |
| SGR color flood (`2 MiB`, 16/256/RGB) | 48.34 MiB/s (41.38 ms) | 61.03 MiB/s (32.77 ms) | 13.56 MiB/s (147.46 ms) | **3.56x faster** |
| Unicode / CJK / Emoji (`1 MiB`) | 17.87 MiB/s (55.95 ms) | 18.05 MiB/s (55.39 ms) | 11.51 MiB/s (86.89 ms) | **1.55x faster** |
| Alt-screen TUI (`1,000` frames, DECSTBM) | 72.99 MiB/s (2.72 ms, 2.7 us/op) | 83.89 MiB/s (2.36 ms, 2.4 us/op) | 5.33 MiB/s (37.20 ms, 37.2 us/op) | **13.69x faster** |
| Full snapshot JSON (`200x`, 120x30) | 988.0 us/op (592,414 B) | 979.8 us/op (592,421 B) | 1,133.8 us/op (592,414 B) | **1.15x faster** |
| Diff snapshot JSON (`200x`, 1-row delta) | 33.4 us/op (19,288 B) | 31.3 us/op (19,295 B) | 1,084.6 us/op (592,524 B) | **32.47x faster, 30.7x smaller** |
| Peak process RSS (`VmHWM`) | 30,376 KiB (29.7 MiB) | 30,396 KiB (29.7 MiB) | 46,832 KiB (45.7 MiB) | **35.1% lower peak RSS** |

Notes on honesty:

- These numbers compare `witty-vt` against Veasel Desktop's existing pure-V `fallback` backend (`pty_vt_notd_veasel_libghostty.v`). Builds compiled with `-d veasel_libghostty` continue to preserve static `libghostty-vt` as the legacy backend when `VEASEL_TERMINAL_ENGINE=legacy` or when `libwitty-vt` is not installed.
- `witty-vt-native` is slightly faster than `witty-vt` on the pure SGR flood (`61.03` vs `48.34 MiB/s`) because `witty-vt` crosses the dynamic C ABI boundary on every SGR sequence to delegate full Ghostty/Witty SGR parsing to `libwitty-vt.so`.
