# Veasel Security Threat Model, Risk Register & Performance Baselines

**Audit Date:** 2026-12-14  
**Audited Revision:** `veasel-labs/veasel` `main` at `a9047eab` (`v0.129.2-next.0`)  
**Companion Docs:** [security/threat-model.md](security/threat-model.md) (initial Oct 2026 model) · [security/backend-caller-auth.md](security/backend-caller-auth.md) · [security/workspace-confinement.md](security/workspace-confinement.md)

---

## 1. Architecture & Trust Boundaries

Veasel operates as a local-first V daemon (`veasel serve`, bound to `127.0.0.1:4097`) accessed by three first-party clients (Vulpi Desktop, OpenTUI TUI, headless CLI) and external editors via `veasel acp`.

- **Assets:** Provider API keys, MCP credentials and OAuth refresh tokens (OS keychain by default), 256-bit backend bearer token (`0600`), SQLite session/event history, workspace source files, tool arguments/outputs, ATIF traces, and host OS execution privileges.
- **Trust Boundaries:**
  1. **Renderer JS (Vulpi WebView) ↔ Vulpi Native Host (`desktop/src-vulpi/`)** via 26 capability-gated IPC commands (`desktop/capabilities/default.json`) and same-origin loopback proxy (`proxy_server.v`).
  2. **Local Clients ↔ V Backend HTTP/SSE API (`127.0.0.1:4097`)** via constant-time SHA-256 bearer token auth (`api_auth.v`) and `Host`/`Origin` DNS-rebinding validation (`api.v:268-291`).
  3. **V Backend ↔ OS Subprocesses (Shell & Stdio MCP)** via fail-closed OS sandboxes (`shell_commands.v`, `plugin_mcp_transport.v`: Linux Bubblewrap, macOS Seatbelt, Windows AppContainer + Job Object).
  4. **V Backend ↔ Workspace Filesystem** via canonical root confinement and `O_NOFOLLOW` descriptor-based reads (`workspace_tools.v:710-726`).
  5. **V Backend ↔ External Providers & Plugins** via endpoint-bound credentials (`model_settings.v`), HTTPS-only (except loopback), redirect refusal, and local catalog provenance checks (`plugins_library.v`).
  6. **CI/CD & Release Pipeline (`.github/workflows/`)** via 61/61 SHA-pinned external Actions and least-privilege `permissions:`.

### Verified Controls Upgraded Since October 2026
- **OS Keychain Coverage Complete for MCP & OAuth:** `mcp_credentials.v` and `mcp_oauth_refresh.v` now store secrets in the OS keychain by default (superseding the outdated follow-up note in `docs/security/threat-model.md:37`).
- **Electron Surface Removed:** PRs `#905`–`#907` removed Electron (`desktop/electron/`) and replaced it with the native Vulpi shell (`allow_remote: false`, `frame-ancestors 'none'`, `object-src 'none'`, `script-src 'self'`, server-side bearer token injection in `proxy_server.v`).
- **Trace Redaction:** `trace_redaction.v` strips known secret prefixes (`sk-`, `ghp_`, `xox*`, `AIza`, `AKIA`, `eyJ`), sensitive field names, and matching env var values (`≥ 8` bytes) before ATIF export.

---

## 2. Prioritized Risk Register (9 Findings)

| ID | Severity | Area | Threat & Verified Code Evidence | Required Mitigation |
|---|---|---|---|---|
| **SEC-01** | **High** | Desktop IPC | **WebView XSS → Unsandboxed OS RCE via `desktop.pty.create` & `desktop.open_path`** (`desktop/src-vulpi/pty_service.v:234-246`, `ipc_handlers.v:135-145`). Arbitrary `cmd`/`args` spawn native PTYs without an allowlist or sandbox; `open_path` passes any existing absolute file path to `open`/`xdg-open`/`explorer.exe` (`.desktop`/`.command`/`.bat` launch risk). | Enforce an explicit binary allowlist (or route PTY launches through backend sandboxed profiles), restrict `open_path` to non-executable workspace/data paths, and pin CSP `connect-src` to the exact bound proxy port (replacing `127.0.0.1:*`). |
| **SEC-02** | **High** | Shell Execution | **Host Environment Secret Leakage into Approved Shell Sandboxes** (`shell_commands.v:569,577,764-768`). Approved shell commands on Linux/macOS pass `filter_environment: false`, copying full `os.environ()` (including `VEASEL_API_TOKEN` and provider API keys) into the child shell even inside Bubblewrap/Seatbelt. | Default `filter_environment: true` (allowlist-based) for approved shell on Linux/macOS (matching Windows AppContainer and autonomous mode), with explicit per-command/operator opt-in for named env vars; apply `trace_redaction` to shell stdout before returning to models. |
| **SEC-03** | **High** | Backend Auth | **Same-UID Process Compromise via TCP Loopback + Token File** (`api_auth.v`, `main.v:60`). Any same-UID process can read `0600` `api-token` (or query the unlocked OS keychain) and invoke all `/v1` routes including approvals and MCP registration. `POST /v1/auth/rotate` does not close already-open SSE streams. | Migrate local IPC to a `0700`-directory Unix domain socket with `SO_PEERCRED`/`LOCAL_PEERPID` (or Windows Named Pipe with `0600` DACL), keeping TCP loopback opt-in only. Terminate active SSE streams on token rotation. |
| **SEC-04** | **Medium** | CI Supply Chain | **Unverified `appimagetool` Download Executed in Release Pipeline** (`.github/workflows/ci.yml:871-873`). Linux `desktop-package` curls and installs `appimagetool-x86_64.AppImage` with `sudo` without SHA-256 verification (unlike Windows WebView2 nupkg at `ci.yml:1032-1033`). | Pin `appimagetool-x86_64.AppImage` to an immutable release URL with explicit `sha256sum -c` verification before execution. |
| **SEC-05** | **Medium** | Windows Auth | **Unqualified `whoami` / `icacls` Execution** (`api_auth_windows.c.v:22,49,90,105`). Relative executable lookup is susceptible to CWD/PATH hijacking on Windows. | Resolve `%SystemRoot%\System32\whoami.exe` and `%SystemRoot%\System32\icacls.exe` explicitly, or call Win32 `GetTokenInformation` / `GetNamedSecurityInfoW` directly. |
| **SEC-06** | **Medium** | Plugin Supply Chain | **Unsigned Remote Plugin Installs** (`plugins_library.v:395-425`). Non-bundled git plugins check catalog provenance metadata but lack commit-hash/signature verification at install time. | Require pinned 40-char commit SHAs + manifest SHA-256 hashes (or Sigstore/cosign signatures) for all non-bundled library installs. |
| **SEC-07** | **Medium** | CI Security Gates | **Trivy Scan Missing on Pull Requests** (`.github/workflows/security.yml:3-6,40-45`). Weekly cron only, despite dead `pull_request` conditionals at lines 40 and 45. | Add `pull_request` trigger to `security.yml` so secret, vulnerability, and misconfig regressions block merge. |
| **SEC-08** | **Low** | Desktop Proxy | **Weak Fallback Entropy in `generate_proxy_token()`** (`desktop/src-vulpi/proxy_server.v:39-45`). Falls back to `time.now().unix_nano()` XOR if `rand.bytes(32)` fails instead of failing closed. | Return `!string` and abort Desktop startup if OS CSPRNG (`rand.bytes(32)`) fails. |
| **SEC-09** | **Low** | OAuth Storage | **Plaintext Pending PKCE Verifiers on Disk** (`mcp_oauth_tokens.v:97-106`). `mcp-oauth-pending.json` stores `code_verifier` in a `0600` file rather than memory/keychain. | Keep pending OAuth PKCE state in memory with a short TTL (e.g., 10 minutes) or store in the OS keychain. |

---

## 3. Performance Baselines & Next-Gen Budgets

### 3.1 Key Bottlenecks Identified in Static Audit
1. **Single-Mutex SQLite Serialization (`store.v:274`):** One `sync.Mutex` serializes all reads and writes across HTTP workers, SSE pollers, and subagents; lacks `PRAGMA synchronous=NORMAL`, `temp_store=MEMORY`, `cache_size`, and reader/writer separation.
2. **O(N) 250 ms SQLite Polling per SSE Client (`api.v:2879-2906`):** Each `/v1/events` stream polls `store.events_after(cursor)` every 250 ms, adding up to 250 ms jitter and `4N` lock acquisitions/sec. Fix: in-process pub-sub `EventBus` (see [ADR-0002](adr/ADR-0002-vulpi-native-hybrid-architecture.md)).
3. **Desktop Web Bundle Font Bloat (`desktop/dist/`):** `1.6 MB` total, dominated by redundant `.woff` + multi-script `.woff2` fonts (`@fontsource/ibm-plex-*`); stripping legacy `.woff` and unused scripts cuts `dist/` by ~60%.
4. **Observe-Only CI Benchmarks (`store_benchmark_test.v`):** Tests `:memory:` SQLite only (omitting WAL fsync and lock contention) with no pass/fail regression gates.

### 3.2 Target Performance Budgets

| Domain | Metric | Measured Baseline (`a9047eab` / reports) | Next-Gen Target Budget | CI Gate Policy |
|---|---|---|---|---|
| **V Backend CLI** | `--version` / `--help` wall p50 | `2.94 ms` / `3.10 ms` | **`≤ 5 ms p50`** (`≤ 8 ms p95`) | Fail CI if `> +25%` regression |
| **V Backend Memory** | Idle daemon RSS (Linux x64) | `14.3 MB` (CLI) | **`≤ 32 MB` idle** / `≤ 128 MB` under 4 turns | Nightly + release gate |
| **Event Delivery** | Commit → SSE frame p95 | `~125–250 ms` (250 ms poll) | **`≤ 10 ms p95`** (in-process EventBus, 0 idle polls) | Integration latency test |
| **SQLite Store** | On-disk WAL write + 8 concurrent readers | Unmeasured (`:memory:` only) | **`≤ 2 ms p95`** commit; **0 `SQLITE_BUSY`** | WAL temp-file contention suite |
| **TUI Client** | Cold start to PTY first frame p50 / RSS | `92.6 ms` / `34.3 MB` (Bun) | **`≤ 50 ms p50`** / **`≤ 25 MB` RSS** | Fail CI if `> 110 ms` on Linux |
| **Desktop (Vulpi)** | Native binary / `dist/` / Cold window | `4.4 MB` / `1.6 MB` / Unmeasured | **`≤ 8 MB`** binary, **`≤ 600 KB`** `dist/`, **`≤ 350 ms`** launch | Bundle-size + Playwright gate |
| **Repo Map Ranking** | 256 files (1 MiB) cross-ref p90 | `2.20 ms` | **`≤ 3.0 ms p90`** | Fail CI if `> 5 ms` |
