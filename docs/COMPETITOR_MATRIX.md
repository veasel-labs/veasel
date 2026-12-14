# Veasel Labs — 2026 Competitive Capability Matrix & Top 10 Gaps

**Audit Date:** 2026-12-14  
**Baseline Audited:** `veasel-labs/veasel` `main` at `a9047eab` (`v0.129.2-next.0`, MIT, 7★)  
**Companion Docs:** [COMPETITIVE_CAPABILITIES.md](COMPETITIVE_CAPABILITIES.md) · [COMPETITIVE_SOURCE_AUDIT_2026-10-25.md](COMPETITIVE_SOURCE_AUDIT_2026-10-25.md)  
**Status Legend:** `Verified/Working` · `Implemented-Unverified` · `Partial` · `Experimental` · `Deprecated` · `Missing`

---

## 1. Cross-Category Capability Matrix (December 2026)

All competitor metadata and capability statuses below were source-verified on **2026-12-14** via live GitHub API metadata, official repositories, and direct inspection of `veasel-labs/veasel` (`a9047eab`).

| Capability | **Veasel** (Dec 2026) | **OpenCode** (`233k★`) | **Claude Code** (`159k★`) | **OpenAI Codex** (`138k★`) | **Pi** (`127k★`) | **T3 Code** (`100k★`) | **Cursor / Grok Build** | **Google Antigravity** | **Factory Droid** |
|---|---|---|---|---|---|---|---|---|---|
| **License / OSS** | `MIT` (100% OSS) | `MIT` (100% OSS) | Proprietary | `Apache-2.0` (CLI) | `MIT` (100% OSS) | `MIT` (100% OSS) | Proprietary | Proprietary | Proprietary |
| **Runtime / Footprint** | Native V + Vulpi (4.4 MB binary) | Rust (`ai-rs`/`cli-rs`) + TS + Desktop | Node/TS (medium) | Native Rust (low) | Node/TS (low-med) | TS/Web/Electron | Electron (heavy) | Proprietary (heavy) | Native/TS |
| **Multi-Provider / BYOK** | `Verified/Working` (4 APIs + 4 CLIs) | `Verified/Working` (200+ providers) | `Missing` (Anthropic) | `Partial` (OpenAI-first) | `Verified/Working` (multi-provider) | `Verified/Working` (wraps CLIs) | `Verified/Working` (multi-model) | `Partial` (Gemini-first) | `Verified/Working` (model-agnostic) |
| **Fail-Closed OS Sandbox** | `Verified/Working` (Bwrap / Seatbelt / AppContainer) | `Partial` (opt-in/weak) | `Verified/Working` (Seatbelt/Bwrap + Auto classifier) | `Verified/Working` (incl. Win WFP/LPAC) | `Missing` (via ext) | `Missing` (delegates) | `Partial` | `Verified/Working` (cloud/local) | `Verified/Working` (script sandbox) |
| **Programmatic Script Tool Batching** | `Missing` | `Verified/Working` (`codemode`) | `Missing` | `Missing` | `Partial` (via ext) | `Missing` | `Missing` | `Missing` | `Verified/Working` (Droid 1.0 JS mode) |
| **Semantic Code Graph / LSP** | `Partial` (Repo-map + hashline; no LSP) | `Verified/Working` (built-in LSP) | `Partial` (LSP plugin) | `Partial` | `Partial` (via ext) | `Missing` | `Verified/Working` (deep index + LSP) | `Verified/Working` (IDE LSP) | `Verified/Working` |
| **Parallel Worktrees & Checkpoints** | `Implemented-Unverified` (CoW pool + shadow git) | `Partial` | `Verified/Working` (worktrees) | `Verified/Working` (cloud + local) | `Partial` (via ext) | `Verified/Working` | `Verified/Working` | `Verified/Working` (Manager) | `Verified/Working` |
| **ACP (Editor Interop)** | `Verified/Working` (client + server) | `Verified/Working` | `Partial` (adapters) | `Partial` (adapters) | `Partial` (RPC/ext) | `Partial` | `Missing` | `Partial` (extensions) | `Partial` |
| **MCP + OAuth + Sandbox** | `Verified/Working` (fail-closed stdio + OAuth) | `Verified/Working` (no fail-closed stdio) | `Verified/Working` | `Verified/Working` | `Missing` (by design) | `Missing` (delegates) | `Verified/Working` | `Verified/Working` | `Verified/Working` |
| **Remote / Mobile Control** | `Missing` (loopback only) | `Partial` (server mode) | `Partial` (remote control) | `Verified/Working` (cloud web/app) | `Missing` | `Verified/Working` (best-in-class) | `Verified/Working` (cloud/web) | `Verified/Working` | `Verified/Working` |
| **Plugin Marketplace & Ext API** | `Partial` (local plugins only) | `Verified/Working` (`plugin-browser`) | `Verified/Working` (hooks + plugins) | `Partial` | `Verified/Working` (`ExtensionAPI`) | `Partial` | `Verified/Working` (`cursor/plugins`) | `Verified/Working` | `Partial` |
| **Runtime-Enforced Verification Receipts** | `Implemented-Unverified` (`goals.v` leases/receipts) | `Missing` | `Partial` (hooks) | `Partial` | `Missing` | `Missing` | `Partial` (`pstack` advisory) | `Verified/Working` (browser verify) | `Partial` |
| **Community Traction** | **7★** (`Critical Gap`) | **233,018★** | **159,261★** | **138,454★** | **127,115★** | **100,253★** | Multi-million users | Enterprise/Google | Fast-growing |

---

## 2. Six Competitive Categories — Landscape & Legal Reuse Boundaries

### 2.1 Native Editors & IDEs
- **Leaders:** VS Code (`195.6k★`, MIT core), Neovim (`104.4k★`, Apache-2.0), Zed (`96.8k★`, GPL-3.0 editor / AGPL-3.0 server / Apache-2.0 GPUI), Helix (`47.3k★`, MPL-2.0), Lapce (`39.2k★`, Apache-2.0), CodeEdit (`23.1k★`, MIT, macOS-only), Eclipse Theia (`21.8k★`, EPL-2.0), **RSCode** (`rokartur/rscode`, `7.4k★`, Apache-2.0 — native Rust GPUI rebuild of VS Code 1.150.0 running unmodified VS Code extensions on a Bun sidecar).
- **Legal Reuse:** Study/adopt patterns from Apache-2.0/MIT projects (`rscode`, `gpui` crate, `lapce`, `CodeEdit`, `neovim`). **Do not** copy GPL-3.0 (Zed editor) or EPL-2.0 code into MIT Veasel.
- **Veasel Advantage:** Universal ACP-connected agent runtime + Vulpi/TUI review cockpit (`≤ 150 MiB` target idle RSS vs `600 MiB–2 GiB` Electron IDEs) + V-native Editor Engine (see [ADR-0002](adr/ADR-0002-vulpi-native-hybrid-architecture.md)).

### 2.2 AI-Native IDEs
- **Leaders:** Cursor → Grok Build (SpaceX/Anysphere, proprietary), Windsurf → Devin Desktop (Cognition, proprietary), Google Antigravity (Editor View + Manager Surface), AWS Kiro (spec-driven), ByteDance Trae, Devin, Replit.
- **Market Pain Points:** Corporate churn and vendor lock-in, opaque credit burn, forced cloud indexing/proxies, and Electron RAM bloat.
- **Legal Reuse:** Zero code reuse (all proprietary). Note: `cursor/plugins` (`pstack`) had `license: null` on 2026-12-14 — do **not** copy verbatim; build clean-room MIT runtime-enforced verification playbooks.

### 2.3 Coding Harnesses & Agents
- **Leaders:** OpenCode (`233k★`, MIT, `codemode`, `plugin-browser`), Claude Code (`159k★`, proprietary, hooks + Auto Mode), OpenAI Codex (`138k★`, Apache-2.0, Rust CLI + Win WFP/LPAC), Pi (`127k★`, MIT, 4-tool core + hot-reloadable `ExtensionAPI`), Gemini CLI (`110k★`, Apache-2.0), OpenHands (`95.5k★`, MIT), Cline (`72.2k★`, Apache-2.0), Goose (`57.7k★`, Apache-2.0), Aider (`50.5k★`, stalled May 2026), Roo Code (archived May 2026), Muse Code (Meta), Amp, Factory Droid (JS script-mode tool batching).
- **Veasel Advantage:** Fail-closed OS sandboxing by default (unlike OpenCode/Pi/Cline) + unified meta-harness wrapping direct APIs and external CLIs under one policy, budget cap, and audit trail.

### 2.4 Agent Orchestration & Unified Clients
- **Leaders:** T3 Code (`100.3k★`, MIT, breakout remote/mobile control plane), Vibe Kanban (`29k★`, Apache-2.0, parent shut down Apr 2026), Paradev / ex-Superset (`17.4k★`, MIT), Aperant / ex-Auto-Claude (`14.6k★`, AGPL-3.0 — **avoid**), Emdash (`6.4k★`, Apache-2.0, 25+ CLIs), ACP (`4.9k★`, Apache-2.0), Conductor (Meta, macOS), Codex Desktop.
- **Veasel Advantage:** Owns the hard backend primitives thin UI wrappers lack (V runtime, Vulpi non-Electron shell, CoW worktree pooling + shadow git checkpoints, verification leases/receipts).

### 2.5 Terminals & TUIs
- **Leaders:** LazyGit (`84.5k★`, MIT), Alacritty (`66.5k★`, Apache-2.0), Warp (`66.3k★`, AGPL-3.0 client / MIT `warpui`), Ghostty (`65.2k★`, MIT, `libghostty-vt` 1.0 C ABI), tmux (`51k★`, ISC), Bubble Tea (`46.2k★`, MIT), Ink (`40.4k★`, MIT), Zellij (`36.7k★`, MIT), Kitty (`36.2k★`, GPL-3.0), WezTerm (`29.9k★`, MIT), Ratatui (`23.6k★`, MIT), OpenTUI (`14.1k★`, MIT, powers OpenCode & Veasel TUI).
- **Strategic Risk:** Veasel's TUI currently depends on Bun + OpenTUI (`anomalyco/opentui`, maintained by OpenCode). Pin/mirror OpenTUI short-term and evaluate `libghostty-vt` + pure-V TUI medium-term.

### 2.6 Standards & Ecosystems
- **Converged 2026 Stack:** `AGENTS.md` (`26k★`, MIT) + `SKILL.md` (`28.1k★`, Apache-2.0) + MCP (`9.9k★`, MIT) + ACP (`4.9k★`, Apache-2.0) + Agent Plugins + `ulises-jeremias/agent-toolkit` (MIT).
- **Veasel Advantage:** Runtime-enforced verification gates (`goals.v`), fail-closed stdio MCP sandboxing, and signed plugin provenance via `veasel-labs/agent-toolkit`.

---

## 3. Top 10 Concrete Competitive Gaps & Measurable Superiority Criteria

| Rank | Gap | Concrete Action | Measurable Superiority Criterion |
|---:|---|---|---|
| **1** | **Programmatic Script-Mode Tool Batching** (`codemode` / Droid 1.0 parity) | Add a sandboxed batch-execution tool inside Veasel's OS sandbox so models batch reads, ripgrep searches, and AST/hashline queries in a single turn. | `≥ 50%` fewer LLM turns and `≥ 35%` token reduction on multi-file exploration benchmarks with zero sandbox escapes. |
| **2** | **Built-In LSP & Tree-Sitter Semantic Code Intelligence** | Integrate a lightweight V-native LSP client daemon (`vls`, `rust-analyzer`, `tsserver`, `pyright`, `gopls`) + `libtree-sitter` feeding live compiler diagnostics into tool outputs and goal receipts. | Automatic post-edit diagnostic feedback in **`< 250 ms`**, lifting first-pass compile rate by `≥ 25%`. |
| **3** | **Secure Remote & Mobile Control Plane** (T3 Code `100k★` moat) | Ship a responsive PWA behind opt-in Tailscale/WireGuard/E2EE relay with QR/WebAuthn pairing to Veasel's bearer-token API + SSE stream for mobile approvals. | QR pairing in **`< 15 s`**; mobile approval round-trip **`< 300 ms`**; zero plaintext exposure on public internet. |
| **4** | **Safe, Hot-Reloadable Extension & Lifecycle Hook API** (Pi / Claude Code moat) | Expose declarative + sandboxed WASM/stdio hooks (`on_turn_start`, `before_tool`, `after_edit`, `on_goal_verify`) and custom slash commands with `/reload`. | Author a custom verification hook or tool wrapper in **`< 30 lines`** without recompiling Veasel. |
| **5** | **Lazy MCP Tool Discovery & Signed Remote Plugin Registry** | Index MCP tool summaries at ~40 tokens each and hydrate full JSON schemas on demand; add `veasel plugin search/install` backed by `veasel-labs/agent-toolkit`. | **`≥ 80%`** prompt-token reduction with 10+ MCP servers; `100%` SHA-256 + signature verification on remote installs. |
| **6** | **Expanded CLI Harness Matrix & Auto-Routing Across Subscriptions** | Add declarative YAML/JSON CLI adapter manifests (Gemini CLI, Copilot CLI, Goose, Pi, Qwen Code, Aider, Amp, Droid) + quota-aware tier routing with automatic 429 failover. | Onboard any ACP/JSONL CLI via a 20-line manifest; automatic 429 failover with **0 lost turn state**. |
| **7** | **Windows Sandbox Parity (WFP/LPAC) & Vulpi Desktop Stability** | Harden Windows sandbox with LPAC + WFP egress rules (referencing Apache-2.0 `openai/codex`); run 24h Vulpi E2E soak tests across Linux/macOS/Windows. | Windows sandbox blocks unauthorized egress & sibling reads in CI; 24h Vulpi soak **`≤ 200 MiB RSS`**, 0 crashes. |
| **8** | **Runtime-Enforced Verification Playbooks** (`pstack` + Kiro + Antigravity) | Ship clean-room MIT playbooks (`/bugfix`, `/feature`, `/refactor`, `/audit`) backed by `goals.v` hard gates + optional Playwright browser verification receipts. | `≥ 90%` of playbook-generated PRs pass CI on first push in dogfooding benchmarks. |
| **9** | **Reduce Competitor-Owned OpenTUI Dependency** | Short-term: pin/mirror `@opentui/*` (MIT) with `pyte` latency gates (`p99 ≤ 16 ms`). Medium-term: evaluate pure-V TUI / `libghostty-vt` single-binary distribution. | Release archive **`< 25 MiB`** with zero Bun/Node runtime dependency for end users. |
| **10** | **Distribution, Public Benchmarks & Adoption Engine** (`7★` → contender) | Publish CI-regenerated head-to-head benchmarks on `veasel.dev` (cold start, RAM under 5 parallel agents, sandbox escape resistance, token efficiency) + frictionless 1-line installs (`brew`, `yay`, `winget`, `curl`). | Live benchmark scoreboard updated every release winning on `≥ 4 / 5` axes. |
