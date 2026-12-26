# Witty VT (`libwitty-vt`) compatibility ledger

## Upstream reference

- Repository: `https://github.com/witty-terminal/witty`
- Inspected commit: `d0968310cc6380836a5775e0bfc87f865ef12935`
- License: MIT
- Public C headers inspected: `include/witty/vt.h`, `include/witty/vt/sgr.h`, `include/witty/vt/osc.h`, `include/witty/vt/key.h`, `include/witty/vt/key/event.h`, `include/witty/vt/key/encoder.h`, `include/witty/vt/color.h`, `include/witty/vt/paste.h`, `include/witty/vt/result.h`
- V export sources inspected: `lib_vt.v`, `lib_vt_c.v`, `terminal_c/terminal_c.v`, `terminal/sgr.v`, `osc/osc.v`, `input/key.v`

## Dynamic C ABI contract used by Veasel Desktop

Veasel Desktop loads `libwitty-vt` dynamically at runtime (`dlopen` with `RTLD_NOW | RTLD_LOCAL` on Linux and macOS; `LoadLibraryA` on Windows) via `desktop/src-vulpi/witty_vt_dl.h` and `desktop/src-vulpi/pty_vt_witty_dl.c.v`. No hard link-time dependency on `libwitty-vt` is added to the compiled `veasel-desktop` binary.

Required runtime symbols:

- SGR parser: `ghostty_sgr_new`, `ghostty_sgr_free`, `ghostty_sgr_reset`, `ghostty_sgr_set_params`, `ghostty_sgr_next`
- OSC parser: `ghostty_osc_new`, `ghostty_osc_free`, `ghostty_osc_reset`, `ghostty_osc_next`, `ghostty_osc_end`, `ghostty_osc_command_type`, `ghostty_osc_command_data`
- Key event and encoder: `ghostty_key_event_new`, `ghostty_key_event_free`, `ghostty_key_event_set_action`, `ghostty_key_event_set_key`, `ghostty_key_event_set_mods`, `ghostty_key_event_set_consumed_mods`, `ghostty_key_event_set_composing`, `ghostty_key_event_set_utf8`, `ghostty_key_event_set_unshifted_codepoint`, `ghostty_key_encoder_new`, `ghostty_key_encoder_free`, `ghostty_key_encoder_setopt`, `ghostty_key_encoder_encode`
- Paste safety: `ghostty_paste_is_safe`

## ABI self-probe and compatibility safeguards

1. **SGR attribute tag calibration:** At `dlopen` time, `veasel_witty_dl_open` probes `ghostty_sgr_set_params({31})` and checks the returned tag. Witty's compact V enum (`terminal/sgr.v`) reports `fg_8 == 24`, while Ghostty's C header (`sgr.h`) reports `fg_8 == 25` due to an explicit `reset_underline` tag slot. The loader calibrates its tag translation table automatically for both layouts and rejects any library that fails the probe.
2. **Strict symbol resolution (`RTLD_NOW | RTLD_LOCAL`):** If a host library has unresolved symbols or an incompatible ABI, `dlopen` fails cleanly without terminating the process, and Veasel falls back automatically to the legacy VT backend (`libghostty-vt` when compiled with `-d veasel_libghostty`, otherwise the pure-V `fallback` backend).
3. **Linux TLS shim:** On Linux, `witty_vt_dl.h` provides weak `v_sync_tls_create` and `v_sync_tls_set` helpers so V-built `libwitty-vt.so` artifacts that reference V's internal TLS symbols resolve cleanly under `RTLD_NOW`.
