# Competitive capability comparison (engineering, workspace, creative & social)

**Research snapshot:** 2026-12-16  
**Purpose:** Separate verified runtime behavior in Veasel from upstream-documented capabilities across the four competitive categories in `COMPETITOR_MATRIX.md`, and keep every comparative claim strictly evidence-based. A documented feature is not evidence of task completion rate, quality, or cost efficiency.

---

## Evidence rules

- **Verified in Veasel:** Implemented in `veasel-labs/veasel` with named unit, integration, or E2E tests in the current repository.
- **Documented upstream:** Described in an official repository, license file, or vendor documentation as of 2026-12-16; not every platform mode was independently executed.
- **Not measured:** No controlled, pinned-model, same-task comparative experiment currently exists to support a performance or quality superiority claim.

---

## Capability matrix across the unified work environment

| Area | Veasel evidence (`feat/studios-core`, `0.140.0-studios`) | Competitive designs documented upstream | Next engineering / empirical question |
|---|---|---|---|
| **Universal Project & Runtime Core** | Single V HTTP/SSE server (`api.v`), SQLite (`store.v`), `goals.v`, `durable_jobs.v`, `studio_profiles.v`, `intents.v`, `creative.v`, `creative_assets.v`, `social_*.v`, `loops_runtime.v`, Vulpi Desktop + OpenTUI client, and `veasel run`. Lightweight default invariant: when Creative/Social Studios are off, zero media indexers, creative MCPs, or social loops start. | **OpenCode** (`MIT`), **Pi** (`MIT`), and **Codex** (`Apache-2.0`) share single-domain coding server/client boundaries; **Notion**/**Linear**/**Obsidian** own knowledge or issue tracking without local sandboxed tool execution. | Measure cold-start RSS and task-switch latency across coding, creative, and social projects under one shared project view. |
| **Providers & CLI Harnesses** | Direct streaming adapters (`openai`, `openai-responses`, `meta-responses`, `anthropic`, `gemini`) with prompt-cache accounting (`sessions.usage.prompt_cache`) and request markers, plus CLI harness detection/integration (`claude`, `codex`, `opencode`, `muse`, `cursor`). | **OpenCode** documents 75–200+ providers via AI SDK/Models.dev; **T3 Code** wraps authenticated coding CLIs with BYOS mobile control; **Hermes Agent** routes across 15+ messaging gateways. | Add declarative CLI adapter manifests and automatic 429 quota failover without losing turn state. |
| **Adaptive Orchestration & Durable People** | `people.v` + `people_api.v` (`agent-toolkit/person@1`, `people/bindings.yaml`, non-colliding `/v1/people/sessions*`), `teamwork.v` (explicit Person -> bindings priority -> role match -> `Ephemeral` specialist), `goals.v` dependency DAG + leases + independent verification receipts. | **LangGraph** (`MIT`) leads in cyclic graph checkpointing & HITL interrupts; **Microsoft Agent Framework** (`MIT`) unifies AutoGen + Semantic Kernel; **OpenAI Agents SDK** (`MIT`) uses lightweight handoffs; **Google ADK** (`Apache-2.0`) adds `adk web` + multi-language workflows. | Benchmark single-agent vs static-team vs adaptive-team cost, turn count, and verification pass rate on multidisciplinary Scenarios A–J. |
| **OS Containment & Approvals** | Graduated `execution_policy` (`ask` / `auto-edit` / `sandbox-auto`). Fail-closed Bubblewrap (Linux), Seatbelt (macOS), and AppContainer+Job (Windows) on approved shell and trusted MCP stdio (`VEASEL_MCP_STDIO_SANDBOX=require`). Exact-artifact approval gates (`ask` default). | **Codex** implements Seatbelt, Landlock, and Windows WFP/LPAC egress rules; **Claude Code** pairs Seatbelt/Bwrap with Auto Mode; **OpenCode** and **Pi** keep OS sandboxing opt-in or extension-owned. | Achieve Windows WFP network-egress parity alongside AppContainer+Job and audit prompt-injection containment on live social/MCP inputs. |
| **Context, Caching & Asset Intelligence** | Bounded 1 MiB / 64-message request window with extractive/native/LLM compaction, extractive `/map`, SQLite FTS5 `creative_assets` index (`sha256` dedup, rights tags, provenance), and `<workspace>/brands/*.yaml` public-source allowlists blocking private client repos fail-closed. | **Cursor** and **OpenCode** ship built-in LSP + deep semantic indexing; **Pieces** provides ambient on-device LTM capture; **Kive** offers visual brand search via remote MCP (`mcp.kive.ai/mcp`). | Integrate `vls` / `libtree-sitter` post-edit diagnostics into tool responses and measure first-pass compile lift. |
| **Creative Production & Native Apps** | 11-stage `project.json` schema v2 (v1 auto-migration), immutable SHA-256 `sources/`, `kdenlive-mcp` (`KDENLIVE_MCP_ALLOWED_ROOTS` + `${CREATIVE_PROJECT_ROOT}` fix), `blender -b --python`, `ffmpeg` 16 kHz WAV pre-decode before `faster-whisper`, vendored `pxl.js`, range-capable `/v1/creative/projects/:id/media`, and `SEC-01` native app launch. | **Descript** leads transcript-driven editing; **Frame.io** leads timestamped review & version stacks; **ComfyUI** (`GPL-3.0`) leads local node-graph AI generation with `comfy-mcp`; **DaVinci Resolve** leads pro Python/Lua post-production scripting. | Validate timestamp-specific video revision UX and live Kdenlive/FFmpeg QA gates across real HorneroOS and user-media productions. |
| **Social Intelligence, Publishing & Bounded Loops** | `SocialPlatformAdapter` (`x` via `xurl`/Draft-Only, `github-discussions`, Tier-2 adapter contract), X Pay-Per-Use cost estimator, deterministic `brands/*.yaml` em-dash (`—`/`--`) & AI-hype linter, Review Inbox with `idempotency_key` + `uncertain` reconciliation, NL Intent Stack (`intents.v`), host-local SQLite + workspace `lease.json` fencing, sleep/NTP skew checks, and `POST /v1/social/pause` kill-switch. | **Postiz** (`AGPL-3.0`) provides self-hosted 28-network scheduling + MCP; **Typefully** sets the bar for calm thread drafting; **xurl** (`Apache-2.0`) & **xmcp** provide official X API v2 OAuth/MCP access; **YouTube Studio** exposes Data API v3 uploads/metadata/captions/analytics. | Complete official YouTube Data API v3 resumable upload & feedback-to-engineering loop verification under Scenarios B and D. |
| **Evals & Empirical Verification** | Opt-in ATIF-v1.8 export (`veasel run --trace-file`) with credential redaction, Harbor `0.24.0` `BaseInstalledAgent` smoke (`benchmarks/harbor/veasel_agent.py`), and `veasel eval` CLI. Harbor Index / SWE-bench / multidisciplinary A–J comparative runs are **Not measured**. | **Harbor** standardizes multi-harness ATIF trajectories (`claude`, `codex`, `opencode`, `pi`, `gemini-cli`, `goose`); **Google ADK** ships built-in trajectory evaluation. | Run controlled same-model, same-budget comparisons across coding and multidisciplinary tasks before publishing any comparative score. |

---

## Source & License Reference Index

All external sources below were checked for canonical repository paths, URLs, and licensing boundaries as of **2026-12-16**:

| Category | Reference | Canonical URL | License / Status |
|---|---|---|---|
| **Agentic Dev** | OpenCode | `https://github.com/anomalyco/opencode` | `MIT` (local clone inspected) |
| **Agentic Dev** | OpenAI Codex | `https://github.com/openai/codex` | `Apache-2.0` CLI (local clone inspected) |
| **Agentic Dev** | Claude Code | `https://github.com/anthropics/claude-code` | Proprietary |
| **Agentic Dev** | T3 Code | `https://github.com/pingdotgg/t3code` | `MIT` (code; brand trademarks reserved) |
| **Agentic Dev** | Cursor / Zed / Antigravity | `https://cursor.com/` · `https://zed.dev/` · `https://antigravity.google/` | Proprietary (`Cursor`, `Antigravity`); `GPL-3.0`/`AGPL-3.0`/`Apache-2.0` (`Zed`) |
| **Agentic Dev** | Hermes Agent / OpenClaw / Pi | `https://github.com/NousResearch/hermes-agent` · `https://github.com/openclaw/openclaw` · `https://github.com/badlogic/pi-mono` | `MIT` (all three; `pi-mono` local clone inspected) |
| **Agentic Frameworks** | LangGraph / MS Agent Framework / OpenAI Agents / Google ADK | `https://github.com/langchain-ai/langgraph` · `https://github.com/microsoft/agent-framework` · `https://github.com/openai/openai-agents-python` · `https://github.com/google/adk-python` | `MIT` (first 3), `Apache-2.0` (ADK) |
| **Work Environments** | ChatGPT / Claude / Notion / Linear / Microsoft / Raycast / Obsidian / Pieces | `chatgpt.com`, `claude.ai`, `notion.so`, `linear.app`, `microsoft.com`, `raycast.com`, `obsidian.md`, `pieces.app` | Proprietary SaaS / Desktop (`Obsidian` local Markdown files) |
| **Creative Tools** | Kdenlive / Blender / OBS / ComfyUI | `kdenlive.org`, `blender.org`, `obsproject.com`, `github.com/Comfy-Org/ComfyUI` | `GPL-3.0` (`Kdenlive`, `Blender`, `ComfyUI`), `GPL-2.0+` (`OBS`) |
| **Creative Commercial** | Adobe CC / DaVinci Resolve / CapCut / Canva / Figma / Frame.io / Runway / Descript / Kive / REAPER | Official vendor URLs in `COMPETITOR_MATRIX.md` | Proprietary (`Figma`/`Canva`/`Kive` expose MCP servers) |
| **Social & Content** | Postiz / `xurl` / `xmcp` / Typefully / Buffer / Hypefury / Sprout Social / YouTube Studio | `github.com/gitroomhq/postiz-app`, `github.com/xdevplatform/xurl`, `github.com/xdevplatform/xmcp`, `studio.youtube.com` | `AGPL-3.0` (`Postiz`), `Apache-2.0` (`xurl`), Proprietary SaaS/Platform (`Typefully`, `Buffer`, `Hypefury`, `Sprout Social`, `YouTube Studio`) |
