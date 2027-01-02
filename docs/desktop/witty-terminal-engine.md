# Witty Native Terminal Engine for Veasel Desktop

## Overview

Veasel Desktop's Vulpi host (`desktop/src-vulpi/`) runs exclusively on the **Witty Native Terminal Engine** (`witty-vt` via the bundled or host `libwitty-vt` C ABI v1.0.0 library from Witty `0.0.17`, with the built-in pure-V `witty-vt-native` engine as a seamless fallback). `Delta456/libghostty-v` and Zig toolchain build dependencies have been completely retired so Desktop builds are 100% pure V across Linux, macOS, and Windows.

## Architecture

- **`desktop/src-vulpi/pty_vt.v`**: Defines the `PtyVtEngine` interface, runtime mode selector (`VEASEL_TERMINAL_ENGINE`), `PtyVtEmulator`, `PtyVtEngineStatus` (including `wittyVersion`, `wittyAbiVersion`, and `wittyTerminalAbi`), and incremental dirty-row snapshot support (`snapshot_diff`).
- **`desktop/src-vulpi/witty_vt_dl.h` and `desktop/src-vulpi/pty_vt_witty_dl.c.v`**: Cross-platform runtime loader (`dlopen(..., RTLD_NOW | RTLD_LOCAL)` on POSIX, `LoadLibraryA` on Windows) for `libwitty-vt` (`libwitty-vt.so`, `libwitty-vt.dylib`, `libwitty-vt.dll`, `witty-vt.dll`) with zero link-time shared library dependency. Resolves canonical `witty_*` symbols first with automatic fallback to `ghostty_*` aliases, probes `witty_vt_abi_version()` / `witty_vt_version_string()` / full terminal C ABI availability, and calibrates the SGR ABI tag layout automatically.
- **`desktop/scripts/fetch-witty-vt.mjs`**: SHA-256-verified fetcher that downloads the pinned Witty `0.0.17` release archive, extracts the real library binary (safely following symlinks), and stages it into `desktop/resources/lib/` for Desktop CI verification and packaging (`deb`, `AppImage`, `dmg`, `nsis`).
- **`desktop/src-vulpi/pty_vt_witty.v`**: High-throughput pure-V VT engine (`WittyVtBackend`) combining optional `libwitty-vt` C ABI parsing (SGR including colon subparameters, OSC, Kitty/legacy key encoding, paste safety) with:
  - Contiguous value-typed flat cell grids (`WittyCell` with packed RGB/palette colors and style bitflags, zero heap string allocations per ASCII byte)
  - Fast ASCII ground-state batch writer
  - Unicode display width handling (East Asian wide glyphs, emoji, combining mark attachment)
  - Bounded O(1) circular buffers for scrollback (`10,000` lines) and raw VT replay (`256 KiB`)
  - Soft-wrap line reflow on `resize`
  - Full CSI/DECSTBM scrolling region, alternate screen, and Kitty keyboard protocol flag stack (`CSI > u` / `CSI < u`)
  - Per-row dirty sequence tracking powering incremental `snapshot_diff(since_seq, include_cells)`

## Configuration and Fallback

Set `VEASEL_TERMINAL_ENGINE` to control backend selection:

| Value | Behavior |
|---|---|
| `auto` (default) | Uses `witty-vt` if `libwitty-vt` loads and passes ABI self-probe; otherwise falls back seamlessly to the built-in pure-V `witty-vt-native` engine. |
| `witty` | Prefers `witty-vt` with `libwitty-vt`; falls back safely to `witty-vt-native` if the shared library cannot be loaded, reporting the reason in `desktop.pty.engine_status`. |
| `native` (aliases: `legacy`, `fallback`) | Always selects the built-in pure-V `witty-vt-native` engine without probing `libwitty-vt`. |

Optional library override:

- `VEASEL_WITTY_VT_LIB=/path/to/libwitty-vt.so` loads an explicit library path only.
- `VEASEL_WITTY_VT_LIB=none` disables runtime loading of `libwitty-vt` (useful for testing fallback behavior on hosts with `libwitty-vt` installed).

IPC surface:

- `desktop.pty.engine_status`: Returns configured mode, active engine, legacy backend name, `libwitty-vt` availability, resolved library path, SGR ABI layout, `wittyVersion`, `wittyAbiVersion`, `wittyTerminalAbi`, and fallback reason.
- `desktop.pty.snapshot`: Accepts optional `sinceSeq` to return dirty-row incremental diffs (`diffOnly: true`, `dirtyRows: number[]`).
- `desktop.pty.create`: Accepts optional `engine` (`auto` | `witty` | `legacy`) per PTY session.

## Library Discovery Order

`witty_vt_default_candidates()` checks executable-adjacent and bundled paths before system library paths so packaged Desktop installers always prefer their bundled SHA-256-verified `libwitty-vt`:

- Linux: `<exe_dir>/libwitty-vt.so`, `<exe_dir>/lib/libwitty-vt.so`, `<exe_dir>/../lib/libwitty-vt.so`, `<exe_dir>/../share/veasel-desktop/dist/lib/libwitty-vt.so`, `/usr/share/veasel-desktop/dist/lib/libwitty-vt.so`, then `libwitty-vt.so`, `libwitty-vt.so.0`, `/usr/lib/libwitty-vt.so`, `/usr/local/lib/libwitty-vt.so`.
- macOS: `<exe_dir>/libwitty-vt.dylib`, `<exe_dir>/../Resources/dist/lib/libwitty-vt.dylib`, `<exe_dir>/../Resources/lib/libwitty-vt.dylib`, `<exe_dir>/../Frameworks/libwitty-vt.dylib`, `<exe_dir>/../lib/libwitty-vt.dylib`, then `libwitty-vt.dylib`, `libwitty-vt.0.dylib`, `/opt/homebrew/lib/libwitty-vt.dylib`, `/usr/local/lib/libwitty-vt.dylib`.
- Windows: `<exe_dir>\libwitty-vt.dll`, `<exe_dir>\witty-vt.dll`, `<exe_dir>\resources\dist\lib\libwitty-vt.dll`, `<exe_dir>\resources\lib\libwitty-vt.dll`, `<exe_dir>\lib\libwitty-vt.dll`, then `libwitty-vt.dll`, `witty-vt.dll`.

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

- These historical benchmark numbers compare `witty-vt` against Veasel Desktop's former pure-V `fallback` backend before `libghostty-vt` was retired. Modern Desktop builds run purely on Witty (`witty-vt` via `libwitty-vt` C ABI v1.0.0 when loaded, or `witty-vt-native` otherwise) with zero link-time `libwitty-vt` dependency.
- `witty-vt-native` is slightly faster than `witty-vt` on the pure SGR flood (`61.03` vs `48.34 MiB/s`) because `witty-vt` crosses the dynamic C ABI boundary on every SGR sequence to delegate full Ghostty/Witty SGR parsing to `libwitty-vt.so`.
