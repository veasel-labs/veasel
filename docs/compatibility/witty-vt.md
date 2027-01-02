# Witty VT (`libwitty-vt`) compatibility ledger

## Upstream reference

- Repository: `https://github.com/witty-terminal/witty`
- Release tag: `0.0.17` (C ABI `1.0.0`, library `vt_version_str`: `0.1.0`)
- License: MIT
- Public C headers inspected: `include/witty/vt/version.h`, `include/witty/vt/sgr.h`, `include/witty/vt/osc.h`, `include/witty/vt/paste.h`, `include/witty/vt/terminal.h`, `include/witty/vt/render.h`, `include/witty/vt/formatter.h`
- V export sources inspected: `cmd/libwitty_vt/lib_vt_c.v`, `modules/terminal_c/terminal_c.v`, `modules/terminal_c/terminal_engine.v`

## Dynamic C ABI contract used by Veasel Desktop

Veasel Desktop loads `libwitty-vt` dynamically at runtime (`dlopen` with `RTLD_NOW | RTLD_LOCAL` on Linux and macOS; `LoadLibraryA` on Windows) via `desktop/src-vulpi/witty_vt_dl.h` and `desktop/src-vulpi/pty_vt_witty_dl.c.v`. No hard link-time dependency (`DT_NEEDED` / `otool -L`) on `libwitty-vt` is added to the compiled `veasel-desktop` binary.

Required runtime symbols (resolved using canonical `witty_*` names first, with automatic fallback to `ghostty_*` compatibility aliases for older builds):

- SGR parser: `witty_sgr_new`, `witty_sgr_free`, `witty_sgr_reset`, `witty_sgr_set_params`, `witty_sgr_next`
- OSC parser: `witty_osc_new`, `witty_osc_free`, `witty_osc_reset`, `witty_osc_next`, `witty_osc_end`, `witty_osc_command_type`, `witty_osc_command_data`
- Key event and encoder: `witty_key_event_new`, `witty_key_event_free`, `witty_key_event_set_action`, `witty_key_event_set_key`, `witty_key_event_set_mods`, `witty_key_event_set_consumed_mods`, `witty_key_event_set_composing`, `witty_key_event_set_utf8`, `witty_key_event_set_unshifted_codepoint`, `witty_key_encoder_new`, `witty_key_encoder_free`, `witty_key_encoder_setopt`, `witty_key_encoder_encode`
- Paste safety: `witty_paste_is_safe`

Optional C ABI v1.0.0 introspection and full terminal symbols probed at load time:

- `witty_vt_abi_version()` (fallback: `ghostty_vt_abi_version()`), formatted as `major.minor.patch` (for example `1.0.0`)
- `witty_vt_version_string()` (for example `0.1.0` in Witty `0.0.17`)
- Full VT terminal/render/formatter availability probe: `witty_vt_terminal_new`, `witty_vt_render_state_new`, `witty_vt_formatter_new`

Note on OSC data extraction: in Witty `0.0.17`, `witty_osc_command_type` returns all command types (including OSC 7 `REPORT_PWD` and OSC 133 `SEMANTIC_PROMPT`), while `witty_osc_command_data` exposes `CHANGE_WINDOW_TITLE_STR` (`1`).

## Bundled runtime discovery

`desktop/scripts/fetch-witty-vt.mjs` downloads the pinned Witty release archive, verifies its SHA-256 digest against `SHA256SUMS` (fail-closed), extracts the real library binary (resolving symlinks safely inside the temporary extraction directory), and places it in `desktop/resources/lib/libwitty-vt.{so,dylib,dll}`.

At startup, `witty_vt_default_candidates()` probes executable-adjacent and bundled paths before system library paths:

- Linux: `<exe_dir>/libwitty-vt.so`, `<exe_dir>/lib/libwitty-vt.so`, `<exe_dir>/../lib/libwitty-vt.so`, `<exe_dir>/../share/veasel-desktop/dist/lib/libwitty-vt.so`, `/usr/share/veasel-desktop/dist/lib/libwitty-vt.so`, then `libwitty-vt.so`, `libwitty-vt.so.0`, `/usr/lib/libwitty-vt.so`, `/usr/local/lib/libwitty-vt.so`
- macOS: `<exe_dir>/libwitty-vt.dylib`, `<exe_dir>/../Resources/dist/lib/libwitty-vt.dylib`, `<exe_dir>/../Resources/lib/libwitty-vt.dylib`, `<exe_dir>/../Frameworks/libwitty-vt.dylib`, `<exe_dir>/../lib/libwitty-vt.dylib`, then `libwitty-vt.dylib`, `libwitty-vt.0.dylib`, `/opt/homebrew/lib/libwitty-vt.dylib`, `/usr/local/lib/libwitty-vt.dylib`
- Windows: `<exe_dir>\libwitty-vt.dll`, `<exe_dir>\witty-vt.dll`, `<exe_dir>\resources\dist\lib\libwitty-vt.dll`, `<exe_dir>\resources\lib\libwitty-vt.dll`, `<exe_dir>\lib\libwitty-vt.dll`, then `libwitty-vt.dll`, `witty-vt.dll`

## ABI self-probe and compatibility safeguards

1. **SGR attribute tag calibration:** At `dlopen` time, `veasel_witty_dl_open` probes `sgr_set_params({31})` and checks the returned tag. Witty's compact V enum reports `fg_8 == 24`, while the C ABI v1.0.0 / Ghostty header enum (`sgr.h`) reports `fg_8 == 25` due to an explicit `reset_underline` tag slot at `8`. The loader calibrates its tag translation table automatically for both layouts and rejects any library that fails the probe.
2. **Strict symbol resolution (`RTLD_NOW | RTLD_LOCAL`):** If a library has unresolved symbols or an incompatible ABI, `dlopen` fails cleanly without terminating the process, and Veasel falls back automatically to its built-in pure-V `witty-vt-native` engine (`Delta456/libghostty-v` and Zig toolchain builds have been retired).
3. **Linux TLS shim:** On Linux, `witty_vt_dl.h` provides weak `v_sync_tls_create` and `v_sync_tls_set` helpers so V-built `libwitty-vt.so` artifacts that reference V's internal TLS symbols resolve cleanly under `RTLD_NOW`.
