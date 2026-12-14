# ADR-0002: Vulpi Native-Hybrid Architecture, V Editor Engine, Extension Host Sidecar, and EventBus

**Status:** Accepted (2026-12-14)  
**Supersedes:** [ADR-0001](0001-one-product-one-runtime.md) Decision 10 (Desktop host = Electron)  
**Preserves:** ADR-0001 Decisions 1–9 and 11–12 (single V-native runtime, dual provider plane, usage truthfulness, OS keychain secrets, fail-closed execution policy, plugin governance)

---

## Context

[ADR-0001](0001-one-product-one-runtime.md) (Accepted 2026-11-16) established Veasel's V-native backend as the single product runtime and temporarily selected Electron for Veasel Desktop (Decision 10) to accelerate initial GUI parity. By December 2026, empirical measurement and product evolution exposed four forces requiring an architectural update:

1. **Electron distribution and memory overhead:** Electron bundles Chromium and Node.js (~187 MiB stripped binary, ~274 MiB shippable dist, 6+ OS processes, 564+ MiB RSS) and duplicates native host primitives (PTYs, OS keychain, process supervision) behind Node native addons (`node-pty`).
2. **Completed Electron → Vulpi migration on `main`:** PRs `#905`–`#907` (`v0.129.0-next.0` → `v0.129.2-next.0`, `a9047eab`) replaced `desktop/electron/` (`-12,020` lines) with a native V **Vulpi** shell (`desktop/src-vulpi/`, `+6,916` lines, **4.4 MiB** release binary), keeping the React 19 + Vite 8 + xterm.js 6 frontend behind a capability-gated loopback proxy. Zero Electron runtime dependencies remain in `desktop/package.json`.
3. **Next-generation Code / IDE and multi-agent demands:** Veasel is evolving from a chat/TUI coding agent into a full agentic development environment (Code, Focus, Mission Control, World, Library, TUI, CLI). Running 5–10 parallel agent sessions alongside a code editor, terminal emulator, and VS Code extensions requires native V compute for buffers, syntax, search, git, and event fanout — without paying Electron's footprint or rewriting working accessible web UI from scratch.
4. **V native UI ecosystem maturity (verified 2026-12-14):**
   - `vulpi-apps/vulpi` (`v0.16.9` / `v0.16.10`) delivers native OS WebViews (WebKitGTK 4.1, WKWebView, WebView2), sub-100 µs local E2E IPC RTT, `~4 GiB/s` `BinaryStore`, `1.37 GiB/s` `206 Range` disk streaming, multi-window with per-window capability ACLs, and native packaging — while explicitly marking GPU surface compositing `out_of_scope` (Maturity Level 1).
   - `vlang/gui` is single-window with incomplete Windows parity and macOS-only accessibility (no Windows UIA).
   - `vlang/ui` (`ui2 → ui` rewrite landed 2026-12-10) has macOS-only `ui.webview` and high API churn.
   - `vlang/vglyph` brings Pango/HarfBuzz/FreeType C-dependency friction on Windows; `harfara/harfara` (`v0.2.0`) stops at positioned glyphs with no GPU atlas or widget layer.

---

## Options Considered

### Option A: Native V GUI/Sokol (`vlang/gui` or `vlang/ui`) Hosting Embedded Vulpi WebViews
- **Pros:** Native GPU rendering for chrome and viewports.
- **Cons:** Severe event-loop conflict on Linux (Sokol runs raw X11/Wayland without GTK while WebKitGTK requires GTK 3 `gtk_main()` on the main thread); Vulpi has no foreign parent-handle attach API; `vlang/gui` is single-window and `vlang/ui`'s webview is macOS-only.
- **Verdict:** Rejected (high FFI fragility, poor ROI).

### Option B: Vulpi Shell + Native GPU Surfaces Immediately
- **Pros:** Keeps Vulpi's cross-platform event loop, IPC, capability ACLs, and web IME/a11y while embedding a native Sokol/WGPU child surface (`GtkGLArea` / `MTKView` / child `HWND`) for high-FPS viewports.
- **Cons:** Requires upstream Vulpi primitives currently marked `out_of_scope` (raw OS window handles, frameless/transparent WebView config, CSS-synced child-surface clipping, Wayland subsurface verification). Unnecessary today because World (`TerrainRenderer.tsx`) runs at 60 FPS on HTML5 `<canvas>` / WebGL2 and CodeMirror 6 / Monaco covers near-term editor rendering.
- **Verdict:** Deferred as **Stage 3 Escape Hatch** (triggered only by telemetry).

### Option C: Fully Native V UI Rewrite (`vlang/gui` + `vglyph`/`harfara`, or `vlang/ui`)
- **Pros:** Eliminates the ~280–395 MiB WebKitGTK/WebView2 process-tree floor (native V apps run in ~25–70 MiB RSS, ~30–80 ms cold start).
- **Cons:** Full rewrite of Veasel Desktop's React 19 UI and Vitest/Playwright/axe-core suite; blocks Windows UIA accessibility, multi-window support, CJK IME parity, and terminal/diff/markdown ergonomics for multiple quarters.
- **Verdict:** Rejected for Veasel Desktop core (may be tracked via quarterly R&D spikes only).

### Option D: Vulpi Native-Hybrid Architecture (Adopted)
Progressive native V architecture in three stages: keep Vulpi as the native OS shell and WebView renderer for UI chrome/IME/a11y; push all heavy IDE, terminal, extension-protocol, and event-fanout compute into native V; and reserve Option B native GPU surfaces as an evidence-triggered Stage 3 escape hatch.

### Comparative Matrix (Verified Benchmarks, 2026-12-14)

| Criterion | Option A: Sokol + Vulpi | Option B: Vulpi + GPU Surfaces | Option C: Pure V UI (`gui`/`ui`) | Option D: Vulpi Native-Hybrid (Adopted) |
|---|---|---|---|---|
| **Cold Startup** | ~150–300 ms | ~200–750 ms (Dez measured `743 ms`) | **~30–80 ms** | ~200–750 ms (already shipped) |
| **Idle Memory (PSS)** | ~300–400 MiB | ~310–420 MiB | **~25–70 MiB** | ~285–395 MiB (zero Electron/Node) |
| **Dist Size** | Complex (GTK+Sokol+WebView) | Small (~3–8 MiB) | Small (~2–5 MiB + Win C DLLs) | **4.4 MiB native binary** (vs 187 MiB Electron) |
| **IME & WCAG A11y** | Split/broken | Strong web; custom GPU pane | Weak (no Win UIA in `gui`/`vglyph`) | **Strong** (native OS WebView IME + ARIA + `axe-core`) |
| **Multi-Window** | Blocked (`vlang/gui`) | Supported (`WindowManager` ACLs) | Weak (`vlang/gui` single-window) | **Supported** (Vulpi `WindowManager` + per-window ACLs) |
| **Delivery Velocity** | Very Low | Medium (upstream Vulpi PRs) | Low (multi-quarter rewrite) | **Very High** (Stage 1 merged on `main`) |

*Reference Vulpi benchmarks (`vulpi-apps/benchmarks`, `AMD EPYC 7763`, Ubuntu 24.04 Xvfb, Vulpi `v0.16.9` vs Tauri `2.13.1` vs Electron `35.7.5`): Vulpi minimal stripped binary `0.81 MiB` vs Tauri `3.43 MiB` vs Electron `187.16 MiB`; clean build `16.61 s` vs Tauri `144.74 s`; local E2E IPC `95.86 µs` p50; `BinaryStore` `1 MiB` in `246.7 µs` (`4,053 MiB/s`, 15.97x faster than JSON+Base64).*

---

## Decision

Adopt **Option D (Vulpi Native-Hybrid Architecture)** across three explicit stages, superseding ADR-0001 Decision 10:

### 1. Stage 1 — Vulpi Native Desktop Shell (Verified/Working on `main`, PRs #905–#907)
- **Native Host (`desktop/src-vulpi/`):** Single-instance guard (`webview.claim_instance`), window bounds persistence, native menus, capability manifest (`desktop/capabilities/default.json` & `desktop/vulpi.config.json`, `allow_remote: false`), `BackendSupervisor`, native OS credential vault (`mcp_secrets.v`), and native OS PTYs (`pty_service.v`, `pty_native.c.v` with POSIX/Windows C headers — eliminating `node-pty`).
- **Loopback Auth Proxy (`proxy_server.v`):** Serves embedded/disk Vite `dist/` assets on `127.0.0.1` and proxies `/v1/*` to `veasel serve`, injecting the backend bearer token server-side so renderer JS never handles the raw backend secret.
- **Hardening Required (see [SECURITY_THREAT_MODEL.md](../SECURITY_THREAT_MODEL.md)):** Enforce a binary allowlist / sandboxed profile on `desktop.pty.create`, restrict `desktop.open_path` to non-executable workspace/data paths, pin CSP `connect-src` to the exact bound proxy port, fail closed if `crypto.rand` fails in `generate_proxy_token()`, and upgrade `desktop/v.mod` to Vulpi `v0.16.10+`.

### 2. Stage 2 — Native V Editor Engine, Extension Host Sidecar, Terminal Core & EventBus (Next-Gen Core)
All heavy workbench computation runs in native V (headless-capable, testable without UI, reusable across Desktop, TUI, CLI, and remote SSH), while the Vulpi WebView renders UI chrome, IME, and accessible views over Vulpi `BinaryStore` (`~4 GiB/s`) and ordered streaming `Channel`s:

1. **Native V Editor Engine (Headless Pure-V Core):**
   - **Text Buffer:** Copy-on-write **Rope / `SumTree`** in V (Zed pattern — explicitly rejecting RSCode's `Vec<String>` shortcut) caching `(bytes, chars, utf16_units, lines)` monoid summaries for $O(\log n)$ coordinate conversion (including UTF-16 offsets required by LSP and VS Code extensions) and zero-copy snapshots for background parsing, search, and AI agents.
   - **Transactional Edits:** Immutable `Transaction` (`ChangeSet` + `Selection` mapping, Helix pattern) driving a unified text + file-operation undo/redo stack.
   - **MultiBuffer:** Virtual composition of excerpts across multiple files powering split views, search-and-replace, and inline AI `AgentDiff` review.
   - **Syntax & Code Intelligence:** Native **`libtree-sitter`** C FFI as primary incremental highlighter and AST engine (forking/upgrading `v-analyzer/v-tree-sitter` to Tree-sitter `0.24+`), paired with a V-ported **TextMate grammar fallback** over `prantlf/v-onig` (Oniguruma) for VS Code grammar extensions, plus a native V JSON-RPC **LSP client** and **DAP session manager** (invoking GPL-2.0 `vlang/vls` strictly out-of-process over stdio).
   - **Search & Diff:** Bundled `ripgrep` (`rg`) sidecar for workspace search; pure-V LCS/Myers + moved-line diff engine.

2. **VS Code Extension Host Sidecar (RSCode-Proven Pattern):**
   - Do **not** reimplement the VS Code JS API or embed V8/JSC inside V.
   - Run lightly patched upstream VS Code `out-exthost/` in a per-workspace **Bun** child process (with `--node` fallback for debugging), speaking VS Code's exact 3-layer binary wire stack ported to V: Unix socket / Windows named pipe + 13-byte `PersistentProtocol` framing + `rpcProtocol.ts` message dispatch with strict single-queue `HostSync` ordering and UTF-16 boundary conversion.
   - Scan extension `package.json` manifests statically in V at startup so themes, keybindings, menus, commands (`when`-clause context keys), and grammars load instantaneously before Bun boots. Enforce workspace trust and proposed-API allowlists; source extensions from Open VSX.
   - Defer native OS WebView panels for third-party VS Code extensions to Phase 2 due to Linux Wayland fragility.

3. **Terminal Emulation Core (`libghostty-vt`):**
   - Adopt **`libghostty-vt` 1.0.2** (MIT, stable C ABI 1.0) via V C FFI (`Delta456/libghostty-v` + upstream macOS/Windows CI contributions) paired with a native V PTY/ConPTY module (`veasel-pty`), replacing reliance on DOM-bound xterm.js parsing for high-throughput terminal workloads.

4. **In-Process EventBus & SQLite Concurrency Upgrade:**
   - Replace `api.v`'s per-client 250 ms SQLite polling loop (`store.events_after(cursor)`) with an **in-process pub-sub `EventBus`** that broadcasts committed events directly to active SSE subscribers (`≤ 10 ms p95` delivery, 0 idle SQLite polls) while preserving `Last-Event-ID` SQLite replay for reconnects.
   - Upgrade `store.v` from a single global `sync.Mutex` to WAL mode with `PRAGMA synchronous=NORMAL`, `temp_store=MEMORY`, and reader/writer separation (`≤ 2 ms p95` commit, `0 SQLITE_BUSY` under 8 concurrent readers + 1 writer).

### 3. Stage 3 — Native GPU Surface Escape Hatch (Conditional, Evidence-Triggered)
- Only if production telemetry proves WebView rendering (Canvas2D/WebGL2 World or WebView editor frame time) or WebView memory (~285–395 MiB PSS) is a hard blocker:
  1. Contribute 4 scoped upstream primitives to `vulpi-apps/vulpi`: read-only `native_window_handle()` / `native_content_handle()`, `frameless`/`transparent` in `webview.Config`, child-surface rect sync hook, and Wayland subsurface CI verification.
  2. Composite a native Sokol/WGPU viewport inside the Vulpi window (Option B) or spawn a detached native `gg`/`sokol` companion window speaking to `veasel serve`.
- Re-evaluate `vlang/ui`, `vlang/gui`, and `harfara/harfara` quarterly without blocking Desktop delivery.

---

## Consequences

### Positive
- **Immediate shipping advantage:** Electron is already gone on `main` (`4.4 MiB` native host vs `187+ MiB` Electron), cutting CI build times, binary sizes, and process counts while preserving React 19 UI, WCAG 2.2 AA accessibility, and OS IME.
- **True single-runtime V ownership:** Backend, Desktop host, Editor Engine, LSP/DAP, EventBus, and Extension Host wire bridge all live in V, enabling headless testing, CLI/TUI reuse, and future Remote-SSH deployment.
- **Unmodified VS Code extension compatibility:** Adopting RSCode's proven Bun sidecar pattern unlocks Open VSX extensions (LSPs, debuggers, themes, SCM) without maintaining a JS runtime in V.
- **Clear escape hatch:** Stage 3 prevents architectural lock-in if native GPU compositing is ever required.

### Negative & Risks
- **WebView memory floor remains in Stage 1–2:** OS WebViews (`WebKitGTK` / `WKWebView` / `WebView2`) still consume ~285–395 MiB PSS across their 3-process tree.
- **Platform packaging parity:** Linux Wayland live smoke, macOS `.dmg` Cask bundle layout (`Veasel.app`), Linux `.deb` architecture token alignment (`amd64` vs `x86_64`), and macOS/Windows code-signing/notarization require active follow-through.
- **Sidecar operational surface:** Bundling Bun for the optional VS Code Extension Host adds a managed child process (mitigated by lazy activation only when extensions are enabled).

---

## References

- [ADR-0001: One product, one runtime](0001-one-product-one-runtime.md)
- Veasel Vulpi migration PRs: `#905` (`236faf66`), `#906` (`f61e8930`), `#907` (`a9047eab`)
- [docs/PRODUCT_VISION.md](../PRODUCT_VISION.md)
- [docs/VPM_RESEARCH.md](../VPM_RESEARCH.md)
- [docs/SECURITY_THREAT_MODEL.md](../SECURITY_THREAT_MODEL.md)
- External architectural references: `vulpi-apps/vulpi` (`v0.16.9`), `vulpi-apps/benchmarks`, `rokartur/rscode` (`Apache-2.0`), `zed-industries/zed` (`SumTree`/`MultiBuffer`), `helix-editor/helix` (`Transaction`/`ChangeSet`), `ghostty-org/ghostty` (`libghostty-vt` 1.0.2, `MIT`).
