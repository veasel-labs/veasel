# Veasel Product Vision — The Development Environment for the Agentic Era

**Last Updated:** 2026-12-14  
**Canonical Baseline:** `veasel-labs/veasel` `main` (`a9047eab`, `v0.129.2-next.0`)  
**Architecture Reference:** [ADR-0001](adr/0001-one-product-one-runtime.md) · [ADR-0002](adr/ADR-0002-vulpi-native-hybrid-architecture.md)

---

## 1. Thesis

Software engineering in 2026 has outgrown single-buffer autocomplete sidebars bolted onto 2 GiB Electron editors. Engineers now supervise fleets of parallel coding agents across worktrees, switch between direct API providers and vendor CLI harnesses (`claude`, `codex`, `opencode`, `muse`), review multi-file diffs, and require hard OS-level sandboxing and verifiable build/test receipts before anything lands on `main`.

**Veasel is the development environment for the agentic era**:
- **100% MIT open-source and local-first:** Zero forced cloud proxy, zero vendor lock-in, zero telemetry markup, and **0 bytes** of source code sent to any Veasel-operated server.
- **One V-native runtime (`veasel serve`):** A single lightweight V binary (`2.94 ms` cold CLI start, `14.3 MB` RSS) owns sessions, durable SQLite state, fail-closed OS sandboxes (Bubblewrap / Seatbelt / AppContainer), OS keychain credentials, CoW worktree pools, shadow git checkpoints, goals/verification receipts, MCP/ACP transports, and `/teamwork` orchestration.
- **Every surface is a projection of that one runtime:** Whether you work in Desktop (Vulpi native shell), Terminal (TUI), Headless CLI, or connect from Zed/Neovim/VS Code via ACP, every surface shares the same session history, approval policy, token accounting, and sandbox guarantees.

---

## 2. The Seven Product Surfaces

| Surface | Role in the Agentic Lifecycle | Current Status (2026-12-14) | Target Architecture |
|---|---|---|---|
| **Code** | Native code editing, multi-file `AgentDiff` review, LSP/DAP diagnostics, and integrated terminal | **Partial / Planned** (Focus diff review + `xterm.js` Terminal shipped; native V Editor Engine planned) | V-native Rope/`SumTree` + `MultiBuffer` + `libtree-sitter` + TextMate (`v-onig`) + native LSP/DAP + Bun VS Code Extension Host sidecar + `libghostty-vt` terminal |
| **Focus** | High-velocity human-in-the-loop coding: chat, branching threads, prompt stash, `/teamwork`, inline diff/shell/MCP approvals, Fleet Attention Triage | **Verified/Working** (mounted at `/focus` in Vulpi Desktop, E2E passing) | Sub-10ms EventBus streaming, programmatic script-mode tool batching, inline LSP diagnostics, turnkey verification playbooks (`/feature`, `/bugfix`, `/refactor`, `/audit`) |
| **Mission Control** | Fleet-level multi-agent supervision: parallel CoW worktrees, shadow git checkpoints, goals with verification leases/receipts, swarms, loops, and system doctor | **Partial** (`goals.v`, `worktree_pooling.v`, `shadow_checkpoint.v`, `teamwork.v` in V; `desktop/src/features/operations/` currently unmounted) | Re-mount unified Mission Control surface in `Shell.tsx`, attention-ranked review queue (only surface verified or gate-blocked worktrees), optional remote/mobile PWA approval companion |
| **World** | 2D pixel-art spatial overview (Cozy Valley / Cyberpunk City) visualizing live sessions, active agents, and fleet attention state (`Alt+W`) | **Verified/Working** (mounted at `/world` in Vulpi Desktop, 60 FPS `<canvas>` + DOM layers) | Upgradeable to WebGL2 inside Vulpi WebView; optional Stage 3 native GPU surface only if telemetry demands it |
| **Library** | Integrated discovery, installation, permission review, and lifecycle management for Agent Plugins, `SKILL.md` skills, MCP servers, and People/Personas | **Verified/Working** (local/bundled offline catalog mounted at `/library`; remote signed marketplace planned) | Signed remote registry (`veasel-labs/agent-toolkit`), lazy MCP tool-schema indexing (≥ 80% token reduction), hot-reloadable lifecycle hooks (`on_turn_start`, `before_tool`, `after_edit`, `on_goal_verify`) |
| **TUI** | Keyboard-first terminal cockpit for local and SSH workflows (`/runs`, `/usage`, diffs, providers, MCP, inline `--no-alt-screen` mode) | **Verified/Working** (`tui/src/solid/*` on Bun + OpenTUI `0.9.17`; standalone binary CI-tested) | Remove 4,750-line dead `classic-main.ts`; pin/mirror OpenTUI with `pyte` latency gates (`p99 ≤ 16 ms`); evaluate pure-V + `libghostty-vt` single-binary TUI |
| **CLI** | Scriptable automation, daemon hosting, CI grading, and editor interoperability (`serve`, `run`, `goals`, `eval`, `acp`, `checkpoint`, `worktrees`, `mcp`, `plugins`, `review`, `stats`) | **Verified/Working** (`main.v` + `headless_*.v`; Harbor 0.24.0 ATIF-v1.8 validated in CI) | First-class ACP v2 server tested in CI against Zed/Neovim/VS Code; declarative CLI harness manifests (Gemini CLI, Copilot CLI, Goose, Pi, etc.); OTLP collector E2E |

---

## 3. Core Engineering Principles

1. **Truthfulness Over Hype:** Every capability is classified honestly (`Verified/Working`, `Implemented-Unverified`, `Partial`, `Missing`). Token usage and prompt-cache savings are reported **only** when provider-reported (`reported=true`), never estimated or fabricated.
2. **Fail-Closed Security by Default:** Shell commands and stdio MCP servers run inside OS sandboxes (Linux Bubblewrap, macOS Seatbelt, Windows AppContainer + Job Object — targeting WFP/LPAC parity). Secrets live in native OS keychains, never in renderer JS or plaintext defaults.
3. **Runtime-Enforced Engineering Discipline:** Advisory markdown rules (`AGENTS.md`, `SKILL.md`) are necessary but insufficient; Veasel turns verification into **hard runtime gates** (`goals.v` leases, test/lint/diff receipts, shadow git checkpoints) so agents cannot declare victory without proof.
4. **Universal Meta-Harness, Zero Vendor Lock-In:** Direct APIs (OpenAI, Anthropic, Gemini, local `llama.v` GGUF) and installed CLI harnesses (`claude`, `codex`, `opencode`, `muse`, plus declarative manifests) operate under one unified policy, budget cap, sandbox, and audit trail.
5. **Radical Performance Discipline:** Target `≤ 5 ms` CLI cold start, `≤ 32 MB` idle backend RSS, `≤ 10 ms p95` event fanout, `≤ 8 MB` Vulpi desktop binary, and `< 500 ms` CoW worktree spin-up.

---

## 4. Phased Delivery Horizon

- **Phase 1 — Foundation & Stabilization (Current, Q4 2026):**
  - Consolidate the merged Vulpi desktop shell (`v0.129.2-next.0+`), fix downstream AUR/Homebrew packaging regressions, close High-severity security register items (`SEC-01`–`SEC-03`), delete ~13.5k lines of dead TS, and replace 250 ms SSE SQLite polling with the in-process `EventBus`.
- **Phase 2 — Native Code & Orchestration Core (Q1 2027):**
  - Ship the headless V Editor Engine (`SumTree`/Rope, `Transaction`, `MultiBuffer`, `libtree-sitter` + `v-onig`, native LSP/DAP), re-mount Mission Control, ship programmatic script-mode tool batching (`codemode` parity), lazy MCP tool discovery, and lifecycle hooks.
- **Phase 3 — Ecosystem & Category Leadership (Q2 2027):**
  - Ship the Bun VS Code Extension Host sidecar (Open VSX compatibility), `libghostty-vt` native terminal core, `llama.v` local GGUF inference, secure remote/mobile PWA approval companion, signed macOS/Windows installers, and continuous public head-to-head benchmarks on `veasel.dev`.
