# Veasel Labs — 2026 Competitive Capability Matrix (4 Market Categories)

**Audit Date:** 2026-12-16  
**Baseline Audited:** `veasel-labs/veasel` (`feat/studios-core`, `0.140.0-studios`, V `0.5.3` pin `60dc7622e6bc`, MIT)  
**Companion Docs:** [COMPETITIVE_CAPABILITIES.md](COMPETITIVE_CAPABILITIES.md) · [ECOSYSTEM_BOUNDARIES.md](ECOSYSTEM_BOUNDARIES.md) · [COMPETITIVE_SOURCE_AUDIT_2026-10-25.md](COMPETITIVE_SOURCE_AUDIT_2026-10-25.md)  
**Evidence Policy:** Capabilities marked `Verified in Veasel` have named tests/code in this repository. External product rows reflect `Documented upstream` capabilities from official repositories and documentation; comparative task success, token efficiency, or quality is `Not measured` unless controlled benchmarks exist.

---

## 1. Category 1 — Agentic Development & Orchestration

Inspected directly against local checkouts (`anomalyco/opencode`, `openai/codex`, `badlogic/pi-mono`) and current upstream repositories/documentation.

| Product | Canonical URL / Repo | License | Surfaces & Runtime | Multi-Provider / Orchestration | OS Containment & Approvals | Key Differentiator / Reuse Boundary |
|---|---|---|---|---|---|---|
| **Veasel** | `https://github.com/veasel-labs/veasel` | `MIT` | V daemon + Vulpi native desktop + SolidJS/OpenTUI + CLI + ACP | Direct APIs (OpenAI, Anthropic, Gemini, Meta) + CLI harnesses (`claude`, `codex`, `opencode`, `muse`, `cursor`) + `goals.v` / `/teamwork` / `PersonSession` | Fail-closed Bubblewrap / Seatbelt / AppContainer+Job for shell & MCP stdio; explicit `ask` / `auto-edit` / `sandbox-auto` | Single V-native runtime unifying engineering, creative, and social workflows without Electron. |
| **OpenCode** | `https://github.com/anomalyco/opencode` | `MIT` | Bun/TS + Rust + Desktop + OpenTUI | 75–200+ providers via AI SDK & Models.dev; shared server + `codemode` + `plugin-browser` | Per-tool permissions; no default fail-closed OS sandbox on stdio MCP | Mature LSP + `codemode` batching + OpenTUI (`@opentui/solid` MIT). |
| **OpenAI Codex** | `https://github.com/openai/codex` | `Apache-2.0` (CLI) | Rust CLI + App-Server + Desktop/Cloud | OpenAI-first + app-server protocol + cloud & local worktrees | Seatbelt / Landlock / Win WFP+LPAC; explicit approvals | Reference-grade Rust sandboxing (including Windows WFP/LPAC) & typed app-server boundary. |
| **Claude Code** | `https://github.com/anthropics/claude-code` | Proprietary | CLI + Desktop + IDE extensions + Remote Control | Anthropic models + subagents + hooks + Agent Plugins | Seatbelt / Bubblewrap + Auto Mode classifier + hooks | Leading plugin/hook conventions (`SKILL.md` / `.claude-plugin`); zero source reuse (proprietary). |
| **T3 Code** | `https://github.com/pingdotgg/t3code` | `MIT` (code; trademarks reserved) | Desktop + Web + iOS/Android mobile | BYOS control plane wrapping Claude Code, Codex, etc.; model switching + worktrees | Delegates execution to wrapped CLI harnesses | Best-in-class mobile/remote thread control plane & multi-client UX. |
| **Cursor** | `https://cursor.com/` | Proprietary | Electron IDE + Cloud Agents + CLI | Multi-model routing + deep codebase index + LSP + background agents | Cloud isolation / local IDE permissions | Deep semantic indexing & inline composer UX; zero source reuse (proprietary). |
| **Zed** | `https://zed.dev/` | `GPL-3.0` (editor) / `AGPL-3.0` (collab) / `Apache-2.0` (GPUI) | Native Rust GPUI editor | Multi-provider + ACP client + inline assistant | Workspace trust & tool permissions | High-FPS native GPU UI; do **not** copy GPL/AGPL editor code into MIT Veasel. |
| **Google Antigravity** | `https://antigravity.google/` | Proprietary | Editor View + Manager Surface + Browser verify | Multi-agent Manager + Gemini-first routing + subagent artifacts | Sandboxed terminal & browser verification | Strong Manager vs Editor split & browser-grounded verification; proprietary. |
| **Hermes Agent** | `https://github.com/NousResearch/hermes-agent` | `MIT` | CLI/TUI + Desktop + Daemon + 15+ messaging gateways | Multi-provider (OpenAI-compat, Anthropic, Google, OpenRouter, local) + `MEMORY.md`/`USER.md` self-improving skill loop | Tool/gateway policies | Persistent cross-session memory + multi-channel gateway pattern; forks must supply own OAuth client. |
| **OpenClaw** | `https://github.com/openclaw/openclaw` | `MIT` | TypeScript gateway + OS automation + Web UI | Unified TypeScript gateway, terminal/file/browser computer use, modular plugins | Gateway & container templates | Autonomous OS-use gateway patterns; requires careful sandboxing for untrusted content. |
| **Pi (`pi-mono`)** | `https://github.com/badlogic/pi-mono` | `MIT` | Node/TS TUI + RPC + `codemode` + `mcp` packages | Multi-provider (`packages/ai`) + minimal 4-tool core + hot-reloadable `ExtensionAPI` | Minimal core; extensions own sandboxing (e.g. Gondolin example) | Clean modular monorepo (`packages/ai`, `codemode`, `tui`, `agent`) and hot-reloadable extensions. |
| **LangGraph** | `https://github.com/langchain-ai/langgraph` | `MIT` | Python/TS library + LangGraph Server/LangSmith | Explicit cyclic state-graph orchestration, pluggable checkpointers, HITL interrupts | Application-owned | Gold-standard durable state-graph checkpointing & HITL interrupt semantics. |
| **Microsoft Agent Framework** | `https://github.com/microsoft/agent-framework` | `MIT` | Python / .NET / Go SDK + Azure AI Foundry | Unifies AutoGen multi-agent conversations with Semantic Kernel typed workflows & telemetry | Enterprise middleware (Purview/Defender) | Unified conversation + deterministic workflow graph abstraction. |
| **OpenAI Agents SDK** | `https://github.com/openai/openai-agents-python` | `MIT` | Python SDK | Minimalist Agents, Handoffs ("agents as tools"), Guardrails, Sessions, Realtime voice | Guardrails + sandbox extensions | Lightweight handoff primitives and built-in trace exports. |
| **Google ADK** | `https://github.com/google/adk-python` | `Apache-2.0` | Python / TS / Go / Java / Kotlin SDK + `adk web` | Modular workflow runtime (sequential, parallel fan-out/fan-in, loops) + HITL tool confirmation + evals | HITL tool confirmation | Cross-language workflow primitives + `adk web` visual event/state debugger. |

---

## 2. Category 2 — Unified AI Work Environments

| Product | Canonical URL | Model / Access | Core Workspace Abstraction | Local-First vs Cloud | MCP / Tool Extensibility | Contrast with Veasel's Unified Direction |
|---|---|---|---|---|---|---|
| **ChatGPT** | `https://chatgpt.com/` | Proprietary SaaS / Desktop | Conversations, Projects, Canvas, Deep Research, Codex cloud | Cloud-first | Custom GPTs + Connectors / MCP | Strong consumer/pro research UX; lacks local filesystem/native app control plane and OS sandboxed execution. |
| **Claude** | `https://claude.ai/` | Proprietary SaaS / Desktop | Conversations, Projects, Artifacts, Cowork / Code | Cloud + Desktop MCP host | Native MCP (stdio + remote) | Originated MCP; strong artifact preview & desktop MCP bridge, but lacks native git worktree/creative NLE/social loop runtime. |
| **Notion** | `https://www.notion.so/` | Proprietary SaaS / Desktop | Block documents, relational databases, Notion AI | Cloud-first (cached offline) | Official hosted MCP (`mcp.notion.com`) + REST API | Best-in-class knowledge & database workspace; not an agent execution, sandboxed dev, or media render runtime. |
| **Linear** | `https://linear.app/` | Proprietary SaaS / Desktop | Issues, Cycles, Projects, Roadmaps, Triage | Sync-engine local cache + Cloud | Official MCP + GraphQL API + Agent integrations | Benchmark for low-latency keyboard-first engineering triage & attention UX; single-domain (issue tracking). |
| **Microsoft (M365 Copilot / Loop)** | `https://www.microsoft.com/` | Proprietary Enterprise SaaS | Documents, Teams, Outlook, Loop workspaces, Copilot Studio | Cloud enterprise | Connectors + Graph API + Copilot Studio | Deep enterprise suite integration; closed ecosystem, heavy licensing, non-local-first. |
| **Raycast** | `https://www.raycast.com/` | Proprietary (macOS / Windows beta) | Command-palette launcher, quicklinks, scripts, Raycast AI | Local launcher + BYOK/Cloud AI | Native MCP Server Extension + community extensions | Benchmark for sub-second `Cmd+Space` command-palette ergonomics and BYOK model switching; not Linux-first or multi-agent runtime. |
| **Obsidian** | `https://obsidian.md/` | Proprietary (free personal; Sync paid) | Local-first Markdown vault + graph + community plugins | **Local-first** plain Markdown files | Community Local REST API / Filesystem MCP | Exemplary local-first file ownership & zero lock-in; knowledge vault only (no execution/orchestration). |
| **Pieces (`pieces.app`)** | `https://www.pieces.app/` | Proprietary (on-device ML + cloud optional) | Long-Term Memory (LTM) capture, code snippets, workflow context | Local-first on-device context | MCP server + IDE/browser plugins | Proves value of ambient local cross-app memory; single-focus context store rather than project execution environment. |

---

## 3. Category 3 — Creative Production & Collaboration

| Product | Canonical URL | License | Primary Domain | Automation / API / CLI / MCP | Veasel Integration Strategy |
|---|---|---|---|---|---|---|
| **Adobe Creative Cloud** | `https://www.adobe.com/products/creativecloud.html` | Proprietary (SaaS) | Premiere, After Effects, Photoshop, Illustrator | Firefly Services / Photoshop & Premiere REST APIs + connector layers | Cloud/proprietary reference only; Veasel targets open editable formats first. |
| **DaVinci Resolve** | `https://www.blackmagicdesign.com/products/davinciresolve` | Proprietary (Freemium / Studio) | NLE, color grading (Fusion, Fairlight) | Python/Lua Scripting API + headless render automation | Pro-grade scripting benchmark; `.drp` is proprietary (Kdenlive `.kdenlive` XML stays primary). |
| **CapCut** | `https://www.capcut.com/` | Proprietary (SaaS / Desktop) | Fast vertical/social video & auto-captions | Template/cloud rendering APIs | Benchmark for rapid vertical cut & caption velocity; cloud lock-in avoided. |
| **Canva** | `https://www.canva.com/` | Proprietary (SaaS) | Brand kits, social graphics, decks, video | Official Canva MCP server + REST API / autofill | Benchmark for brand-kit-driven asset templates; Veasel pairs `brands/*.yaml` with local SVG/GIMP/Krita/PXL. |
| **Figma** | `https://www.figma.com/` | Proprietary (SaaS) | Collaborative UI/UX design & tokens | Official remote MCP (`mcp.figma.com/mcp`) + REST/Plugin APIs | Benchmark for design-to-code context sharing; potential future read-only MCP source. |
| **Frame.io** | `https://frame.io/` | Proprietary (Adobe SaaS) | Timestamped video review, dailies, versioning | REST & GraphQL APIs + webhooks | **UX reference** for Veasel's timestamp-specific video review & revision loops. |
| **Runway** | `https://runwayml.com/` | Proprietary (SaaS) | Generative video & image synthesis | Commercial REST APIs + SDKs | Optional external API model category; never replaces editable native timelines. |
| **Descript** | `https://www.descript.com/` | Proprietary (SaaS) | Transcript-driven video/podcast editing | Cloud REST APIs | **UX reference** for transcript-aligned editing (`faster-whisper` word timestamps -> Kdenlive cuts). |
| **Kive** | `https://www.kive.ai/` | Proprietary (SaaS) | AI moodboards, brand asset library & generation | Official remote OAuth MCP (`mcp.kive.ai/mcp`) | **UX reference** for searchable visual moodboards & brand-consistent asset discovery. |
| **Kdenlive** | `https://kdenlive.org/` | `GPL-3.0` | Non-linear video editing (MLT + FFmpeg) | `melt` CLI + `mhbxyz/kdenlive-mcp` (`MIT`, 37 tools, `KDENLIVE_MCP_ALLOWED_ROOTS`) | **Core Tier-1 verified** in Veasel Creative Studio (`kdenlive-mcp`, `.kdenlive` preserved). |
| **Blender** | `https://www.blender.org/` | `GPL-3.0` | 3D, motion graphics, title sequences, compositing | `bpy` Python API + `blender -b --python` CLI + Blender Lab MCP (`experimental`) | **Core Tier-1 verified** (headless `blender -b --python`); Lab MCP explicit-approval gated. |
| **OBS Studio** | `https://obsproject.com/` | `GPL-2.0+` | Screen/window capture, streaming, virtual audio | `obs-websocket` v5 + CLI + `obs-studio-mcp` (`dry_run=true`) | **Opt-in capture** (paired with HorneroOS `gpu-screen-recorder` / `horneroctl capture`). |
| **REAPER** | `https://www.reaper.fm/` | Proprietary (Commercial/Eval) | Multi-track DAW, audio restoration, mastering | ReaScript (Python/Lua/EEL) + OSC/MIDI + `danishaft-reaper-mcp` | **Opt-in DAW** (`.rpp` editable projects; `ffmpeg` loudnorm handles baseline `-14 LUFS`). |
| **ComfyUI** | `https://github.com/Comfy-Org/ComfyUI` | `GPL-3.0` | Local node-graph image/video diffusion pipelines | Structured JSON API + `comfy-cli` + `Comfy-Org/comfy-mcp` | **Deferred/Optional** (`mcp/registry/comfyui.yaml`); zero automatic model downloads. |

---

## 4. Category 4 — Social Media & Content Operations

| Product | Canonical URL / Repo | License | Platforms & Model | API / CLI / MCP | Veasel Integration Strategy |
|---|---|---|---|---|---|
| **Postiz** | `https://github.com/gitroomhq/postiz-app` | `AGPL-3.0` | Self-hosted/cloud scheduler across 28+ social networks | Public REST API + official MCP server | Strong optional external multi-channel adapter for teams running Docker self-hosting; AGPL-3.0 not embedded into MIT Veasel core. |
| **Typefully** | `https://typefully.com/` | Proprietary (SaaS) | X, LinkedIn, Threads, Bluesky, Mastodon drafting & scheduling | Public API + MCP server | **UX reference** for calm thread composition & draft queues; optional external adapter. |
| **Buffer** | `https://buffer.com/` | Proprietary (SaaS) | Multi-network publishing queue & basic analytics | Public API + AI assistant | Classic lightweight queue model; SaaS-locked. |
| **Hypefury** | `https://hypefury.com/` | Proprietary (SaaS) | X/LinkedIn growth automation, auto-plugs, evergreen queues | SaaS automation | Illustrates growth loops; Veasel rejects manipulative engagement automation and enforces X authenticity rules (`auto_reply_enabled: false`). |
| **Sprout Social** | `https://sproutsocial.com/` | Proprietary (Enterprise SaaS) | Enterprise social inbox, approvals, listening, analytics | Enterprise APIs | Reference for multi-stage approval workflows & listening triage, without enterprise pricing. |
| **YouTube Studio** | `https://studio.youtube.com/` | Proprietary (Google) | Video uploads, thumbnails, captions, chapters, playlists, analytics | **YouTube Data API v3** + YouTube Analytics API | Target Tier-1 publishing integration: resumable uploads, metadata/thumbnail/caption attach, visibility & schedule gates, `uncertain` reconciliation. |
| **`xurl`** | `https://github.com/xdevplatform/xurl` | `Apache-2.0` / Official X | Official X API v2 CLI & OAuth 2.0 PKCE / 1.0a bridge | CLI + **`xurl mcp`** stdio JSON-RPC proxy | **Primary X connector** (`mcp/registry/x.yaml`, pinned SHA `fd307f8e...`), paired with Pay-Per-Use cost estimator & `$0` Draft-Only fallback. |
| **`xmcp`** | `https://github.com/xdevplatform/xmcp` | Official X | Official hosted Streamable HTTP MCP (`https://api.x.com/mcp`) | Hosted MCP server | Evaluated: lacks standalone dynamic OAuth registration for raw MCP clients, so Veasel pairs `api.x.com/mcp` with `xurl` OAuth PKCE. |

---

## 5. Summary: Where Veasel Differs & Where Gaps Remain

1. **Structural Difference (No Separate Silos):** Most competitors excel inside one category (IDE/CLI coding, cloud knowledge, video editing, or SaaS social scheduling). Veasel's thesis is **one local-first V runtime + native Vulpi desktop** coordinating repositories, non-code creative projects, native toolchains (`kdenlive`, `blender`, `ffmpeg`), People, Intent Stacks, and authorized publishing without forcing users to stitch 5 separate SaaS tools.
2. **Honest Remaining Gaps (Do Not Overclaim):**
   - **LSP & Script-Mode Tool Batching:** OpenCode (`codemode` + built-in LSP) and Cursor/Zed lead in deep multi-language LSP diagnostics and single-turn script batching; Veasel currently uses `vls` / repo-map + ordered parallel read waves.
   - **Mobile & Cloud Control Plane:** T3 Code (`MIT`) and Codex Cloud lead in remote/mobile approval clients; Veasel remains loopback-first (`veasel serve --pair-qr` exists for local LAN pairing, not a public cloud relay).
   - **Community Traction & Empirical Benchmarks:** Controlled cross-harness empirical evaluations (Scenarios A–J, token/cost/latency/task-success across identical tasks) remain required before making comparative performance claims.
