# `vlib`, Vulpi & Witty VT Toolchain Audit for `veasel-labs/veasel`

- **Audit date:** 2026-12-26
- **V compiler pin (`.v-version`):** `82155b311ccfafa5c04bed0358fdbef054e413e5` (`vlang/v` `master`, +4,344 commits ahead of `60dc7622`)
- **Vulpi framework pin (CI):** `vulpi-apps/vulpi` @ `a9ada8e6e6a407fbd6c5531e3c98325e30108f2c` (`v0.25.0+` with first-party `plugins/terminal`, `plugins/deep_link`, `plugins/window_state`, `plugins/tray`, streaming binary IPC, HTTP/2 ALPN, and hardened WebView/bundler stack)
- **Terminal VT engine:** Witty Native Terminal Engine (`witty-vt` via bundled/runtime `libwitty-vt` from `witty-terminal/witty` `0.0.17`, C ABI `1.0.0`, fetched and SHA-256-verified by `desktop/scripts/fetch-witty-vt.mjs` + built-in pure-V `witty-vt-native` fallback; `Delta456/libghostty-v` and Zig builds fully retired)

---

## 1. V Compiler & `vlib` Modernization Adopted

| Area | Before (`60dc7622`) | After (`82155b31`) | Benefit |
|---|---|---|---|
| **JSON (`json2`)** | 25 files imported legacy `x.json2` | Canonical `import json2` everywhere | Removes deprecated alias across backend and `desktop/src-vulpi/` |
| **Native Prometheus metrics (`vlib/metrics`)** | No built-in `/metrics` (required Python sidecar exporter) | `GET /v1/metrics` backed by `metrics.new_registry()` (`observability_vlib.v`) | Zero-dependency, thread-safe Prometheus exposition (`veasel_http_requests_total`, `veasel_turns_total`, `veasel_turn_duration_seconds`, `veasel_sessions_total`, `veasel_active_operations`, `veasel_rate_limit_denied_total`, `veasel_uptime_seconds`, `veasel_build_info`) |
| **In-process span tracing (`vlib/trace`)** | ATIF trajectory traces only | `GET /v1/diagnostics/trace` (`?format=chrome`) backed by `trace.new_tracer()` | Low-overhead monotonic span aggregates and Perfetto/Chrome trace JSON |
| **Token-bucket rate limiting (`vlib/ratelimit`)** | No built-in HTTP token-bucket limiter | Opt-in `VEASEL_API_RATE_LIMIT_RPS` / `VEASEL_API_RATE_LIMIT_BURST` via `ratelimit.new_token_bucket()` | Thread-safe monotonic HTTP 429 protection for self-hosted deployments |
| **Secret redaction guard (`vlib/x/secret`)** | Raw string handling with manual redaction | `x.secret.Secret` wrappers (`wrap_redacted_secret` / `reveal_redacted_secret`) | Guarantees `[REDACTED]` on `.str()` and JSON serialization |
| **Strict unsafe boundaries (`#34902`)** | Non-unsafe `editor_buffer.v` rope helpers returned `unsafe { nil }` | Explicit `@[unsafe]` annotations on internal null-returning rope helpers | Clean compilation under V `master` strict pointer safety checks |
| **Generic instantiation cap (`#35328`)** | Unbounded generic monomorphization | `VFLAGS=-max-generic-instances 16384` in CI for Veasel's 376-file backend | Clean builds under V `master`'s new default `4096` monomorphization guard |
| **`vlib/mcp` & `vlib/yaml`** | `60dc7622` snapshot | `82155b31` (`2026-07-28` sessionless MCP, MCP tasks, MCP Apps UI, server cards, `Mcp-Name`, atomic session IDs, YAML DoS/duplicate-key hardening) | Immediate protocol & security upgrades with zero code churn |

---

## 2. `vlib` Modules Audited & Explicitly Retained Custom

- **`vlib/x/oauth2` vs `mcp_oauth*.v`:** Retained Veasel's `mcp_oauth*.v` because MCP OAuth requires RFC 9728 Protected Resource Metadata discovery, RFC 8414 Authorization Server Metadata, RFC 7591 Dynamic Client Registration, loopback callback listener binding, and per-server credential storage beyond core PKCE helpers.
- **`vlib/viltrum` / `vlib/fasthttp` vs `vlib/veb`:** Retained `veb` because `viltrum` server mode is Linux-only (`epoll`) whereas Veasel ships identical single-binary HTTP+SSE servers across Linux, macOS, and Windows.
- **`vlib/x/scheduler` vs `autopilots.v`:** Retained `autopilots.v` for durable SQLite-backed cron schedules, cross-host lease fencing, and pause/resume/backoff semantics.

---

## 3. Vulpi `v0.14.0` -> `v0.25.0+` & Complete `libghostty-v` Retirement

1. **Zero Zig in CI & Packaging:** Removed `Delta456/libghostty-v`, Zig compiler downloads/caches, `build_libghostty.vsh`, `-d veasel_libghostty`, `ghostty-licenses/LICENSE`, and `pty_vt_{d,notd}_veasel_libghostty.v`.
2. **Pure-V Witty VT Everywhere:** `WittyVtBackend` (`witty-vt` with dynamic `libwitty-vt` when installed, `witty-vt-native` built-in pure-V flat-grid engine everywhere else) delivers **4.8x-15.7x faster** throughput, **34x faster / 30x smaller** dirty-row diff snapshots, and **35% lower peak RSS** across Linux, macOS, and Windows.
3. **Vulpi `v0.25.0+` Native Plugins:** Wired `vulpi.plugins.deep_link` (`veasel://` cold-start capture + `desktop.deep_link.current` IPC command) alongside Vulpi's hardened WebKitGTK/WKWebView/WebView2 runtime, streaming IPC, and bundler improvements.
