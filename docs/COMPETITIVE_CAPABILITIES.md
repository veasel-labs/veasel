# Competitive capability comparison (engineering, workspace, creative & social)

**Research snapshot:** 2026-12-19  
**Purpose:** Separate verified runtime behavior in Veasel (`v0.150.0-next.0` / `c1b4e866` + `feat/ecosystem-parity`) from verified upstream capabilities across primary competitors (**T3 Code**, **Munder Difflin**, **Multica**) and secondary peers, keeping every comparative claim strictly evidence-based.

---

## Evidence rules

- **Verified in Veasel:** Implemented in `veasel-labs/veasel` with named unit, integration, or E2E tests in the current repository.
- **Verified upstream:** Confirmed directly in cloned/inspected upstream repositories, release assets, or official license files on **2026-12-19**.
- **Not measured:** No controlled, pinned-model, same-task comparative pass-rate experiment is claimed unless backed by a published artifact in `benchmarks/reports/`.

---

## Capability matrix across the unified work environment

| Area | Veasel evidence (`v0.150.0-next.0+`) | Verified competitor designs (`2026-12-19`) | Next engineering / empirical priority |
|---|---|---|---|
| **Runtime, Footprint & Self-Hosting** | Single compiled **V 0.5.3** binary (`veasel`) + SQLite WAL (`store.v`, schema v69) + in-process `EventBus` SSE + native Vulpi Desktop (`veasel-desktop`, CI pinned to `vulpi-apps/vulpi` `c14c6624` / `v0.14.0`, system WebKitGTK) + OpenTUI (`veasel-tui`) + `veasel serve --self-hosted` (RBAC, Magic-Code, PKCE, OIDC, AES-256-GCM secrets, Shared Fleets, Runner Nodes) + `veasel triage`. **100% MIT, zero telemetry.** | **Multica** (`v0.17.0`) requires Postgres 17 + Redis + Go + Next.js + Hocuspocus under Multica License (proprietary `ee/` + daily telemetry); **Munder Difflin** (`0.6.0`) runs Electron/Node (`node-pty`) with source-only Classic & closed-source Pro; **T3 Code** (`v0.1.17`) ships Electron/Desktop/Web/iOS/Android + `libghostty-vt` + default opt-out telemetry. | Provision Apple/Windows code signing (`#550`) and align CI `vulpi` pin with current upstream releases after full regression verification. |
| **Providers & CLI Harnesses** | Direct streaming HTTP adapters (`openai`, `openai-responses`, `meta-responses`, `anthropic`, `gemini`) with prompt caching + `provider_quota.v` (`LimitsChip`); `provider_cli_registry.v` tracks 20 CLIs: 7 `verified` (`claude-code`, `codex`, `opencode`, `muse`, `cursor-agent`, `agy`, `copilot-cli`), 4 `experimental` (`pi`, `goose`, `aider`, `qwen-code`), 9 `blocked` fail-closed. Legacy `gemini-cli` (`exec: 'gemini'`) retired in `#947` in favor of `agy` + direct Gemini HTTP adapter. | **Multica** supports 31 CLI drivers; **Munder Difflin** supports 12 named CLIs with in-app installer/login-watcher cards; **T3 Code** wraps 10+ CLIs + ACP Registry (`kiro`, `fx`, `grok`) without direct HTTP adapters. | Add in-app safe CLI install hints + ACP Registry probing (preserving fail-closed `blocked` default until protocol/approvals are verified). |
| **Ops Board, Autopilots & Governance** | 4-layout Ops Kanban (`Board`/`List`/`Table`/`Timeline`), Saved Views, QA loop-backs, `@mention` Trigger Preview, 4-mode active-run steering, unified `/v1/autopilots` (cron/CI/HMAC webhooks, IANA TZ, 5-run preview, filters, replay, auto-pause), and graduated steer-first circuit breakers (`governance_breaker.v`: `healthy -> steering -> constrained -> paused`, `max_output_tokens_per_min` velocity, `no_progress_minutes` workspace mtime, auto de-escalation). | **Munder Difflin** ships local Kanban, schedule/webhook Triggers, Tunnelmole/Slack Socket, and 4-level graduated breaker (`breaker.ts`); **Multica** ships Kanban/List/Table/Gantt, Squads, Autopilots, and live Yjs Docs; **T3 Code** ships 8 VCS forges, PR Watch, Review Guides, and Linear/Jira. | Add `pr_watch` Autopilot trigger + GitLab/Forgejo adapters (vs T3 Code) and dependency-linked Gantt / collaborative specs (vs Multica). |
| **Remote Control, Thread Handoff & Chat Ops** | Zero-app E2E encrypted mobile triage PWA (`mobile_pairing.v`, P-256 ECDH + AES-256-GCM), `ntfy`/webhook push, PKCE `--remote` CLI login, and Remote Runner Nodes (`veasel node register|run|autostart`). | **T3 Code** leads with T3 Connect relay, Desktop-managed SSH, Tailscale HTTPS, cross-machine thread handoff (50 MiB bundle), and native iOS/Android apps; **Multica** & **Munder Difflin** ship bidirectional Slack/Telegram/Discord/Feishu chat bots. | Ship `POST /v1/sessions/:id/handoff-bundle` + `veasel node ssh <host>` (`P0`) and outbound Slack Socket Mode / Telegram (`P0`). |
| **OS Containment & Diagnostics** | Fail-closed Bubblewrap (Linux), Seatbelt (macOS), and AppContainer+Job (Windows) on approved shell and trusted MCP stdio (`VEASEL_SHELL_SANDBOX=require`, `VEASEL_MCP_STDIO_SANDBOX=require`); `veasel triage [--json]` verifies sandbox, harnesses, SQLite WAL, and self-hosted readiness for Individuals, Teams, and Home Labs with `trace_redaction.v`. | **OpenAI Codex** implements Seatbelt, Landlock, and Windows WFP+LPAC network-egress parity; **Claude Code** uses Seatbelt/Bwrap + Auto Mode; **T3 Code**, **Munder Difflin**, and **OpenCode** do not wrap MCP stdio in a fail-closed 3-OS kernel sandbox by default. | Achieve Windows WFP/LPAC network-egress parity alongside AppContainer+Job. |
| **Memory, Context, Creative/Social & World** | Bounded context + compaction, PageRank `RepoMap` (`repository_map.v`), SQLite FTS5 `creative_assets` & project memories, 11-stage Creative Studio (`kdenlive-mcp`, `blender`, `ffmpeg` + `faster-whisper`, `pxl.js`), draft-first Social Studio (`xurl`, YouTube Data API v3), and 100% original HD-2D Archipelago World (`DioramaStage.tsx`). | **Munder Difflin** ships `MemPalace` semantic vector memory and 2D PixiJS office world (LimeZu tilesets); **T3 Code** ships AppleSpeech composer dictation, OS SnapShots, and headless Chromium `preview_*`; **OpenCode** ships `codemode` read+write batching. | Add opt-in local semantic vector memory recall (`P1`) and Focus composer push-to-talk dictation via `faster-whisper` (`P0`). |
| **Evals & Empirical Verification** | Opt-in ATIF-v1.8 export (`veasel run --trace-file`) with `trace_redaction.v`, `veasel eval` (`pass@k`, `pass^k`), Harbor `0.24.0` integration, and 6-dimension footprint/memory/workload reports in `benchmarks/reports/`. | **Harbor** standardizes multi-harness ATIF trajectories (`claude`, `codex`, `opencode`, `pi`, `gemini-cli`, `goose`); **vulpi-apps/benchmarks** defines 6-dimension native vs Electron/Tauri methodology. | Run controlled same-model, same-budget multidisciplinary comparisons (`#901`) before publishing cross-agent task scores. |

---

## Source & License Reference Index (Verified 2026-12-19)

| Category | Reference | Canonical URL | Verified Release / SHA | License |
|---|---|---|---|---|
| **Primary Peer** | T3 Code | `https://github.com/pingdotgg/t3code` | `v0.1.17` / `33349020` | `MIT` (brand reserved) |
| **Primary Peer** | Munder Difflin | `https://github.com/HarnessMD/munder-difflin` | `v0.5.5` / `0.6.0` (`a18d5047`) | `MIT` Classic (Pro closed) |
| **Primary Peer** | Multica | `https://github.com/multica-ai/multica` | `v0.17.0` / `9a9818ff` | `Multica License` (`ee/` proprietary) |
| **Agentic Dev** | OpenCode | `https://github.com/anomalyco/opencode` | `v2.6.4` / `20461dfe` | `MIT` |
| **Agentic Dev** | OpenAI Codex | `https://github.com/openai/codex` | `rust-v0.179.0` / `8aedba0c` | `Apache-2.0` |
| **Agentic Dev** | Claude Code | `https://github.com/anthropics/claude-code` | `v2.1.353` / `a24ca3c7` | Proprietary |
| **Agentic Dev** | Gemini CLI | `https://github.com/google-gemini/gemini-cli` | `v0.74.1` / `84cf74b1` | `Apache-2.0` |
| **Agentic Dev** | Goose | `https://github.com/aaif-goose/goose` | `v1.64.0` / `d7dcf763` | `Apache-2.0` |
| **Agentic Dev** | Cline / Roo Code / Aider | `cline/cline`, `RooCodeInc/Roo-Code`, `Aider-AI/aider` | `v4.1.30`, `v3.54.0`, `v0.86.0` | `Apache-2.0` |
| **Agentic Dev** | Zed / OpenHands | `zed-industries/zed`, `OpenHands/OpenHands` | `v1.33.0`, `v1.57.0` | `GPL-3.0`/`AGPL-3.0`/`Apache-2.0` (Zed), `MIT` (OpenHands) |
| **Agentic Dev** | Agent Office / `poteto` / Continue | `AgentSystemLabs/agent-office`, `pstack-claude`, `continuedev/continue` | `v0.1.211`, `v2.0.0` (retired) | `MIT`, `Apache-2.0` |
