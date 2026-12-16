# Veasel Engineering Status

**Snapshot Date:** 2026-12-16  
**Active Branch (`feat/studios-core`):** `0.141.0-unified` (V `0.5.3` pin `60dc7622e6bc`, branched from `origin/main` `7313c5eb`)  
**Repository Footprint (`feat/studios-core`):** 1,500+ tracked `.v` / `.ts` / `.tsx` / doc files · zero orphaned desktop feature directories · unified HTTP API + SSE (`EventBus`).

---

## 1. Core Repository Health (`veasel-labs/veasel`)

| Subsystem | Status | Verified Evidence |
|---|---|---|
| **V Backend (`main.v`, `api.v`, `store.v`, 302 routes)** | **Verified/Working** | Linux/macOS/Windows CI + 6-shard V tests + CodeQL **GREEN** on `origin/main`; studio, people, intent, creative, social, and loop V test suites passing locally. |
| **Studio Profiles & Doctor (`studio_profiles.v`, `studio_doctor.v`, `headless_studios.v`)** | **Verified/Working** | Live `/v1/studios*` toggles without env vars/restart; `GET /v1/studios/:id/doctor` delegates OS/hardware/PipeWire checks to `horneroctl studio doctor --json` and probes native apps, `kdenlive-mcp`, `blender-mcp`, `xurl`, `creative-transcribe`, and vendored `pxl.js`. |
| **Universal Projects & Non-Git Goals (`projects.v`, `goals.v`)** | **Verified/Working** | Unified `/v1/projects*` registry uniting Git repositories, non-git creative folders, websites, and social channels alongside `projects.yaml` sync, project-scoped `goals.v` execution (git worktree or isolated workspace attempt), and SSE updates. |
| **Unified Attention Inbox & Feedback-to-Engineering (`attention.v`, `feedback_triage.v`)** | **Verified/Working** | `GET /v1/attention` aggregates tool approvals, social review drafts, feedback escalations, active leases, and paused loops under one prioritized inbox; `/v1/feedback/*` routes triage GitHub Discussions / YouTube / X items into verified engineering tasks. |
| **Adaptive Teamwork & Durable People (`people.v`, `people_api.v`, `teamwork.v`)** | **Verified/Working** | Canonical `/v1/people*` and non-colliding `/v1/people/sessions*` endpoints; topology selection (`single_direct`, `single_agent_multi_role`, `subagent_team`, `full_teamwork`) backed by `bindings.yaml` priority and `Ephemeral` specialist fallback; zero fabricated World presence. |
| **Creative Studio (`creative.v`, `creative_assets.v`, `durable_jobs.v`)** | **Verified/Working** | 11-stage lifecycle (`project.json` schema v2 with v1 migration), SQLite FTS5 asset index, loopback range media proxy, `SEC-01`-hardened native app launch, `CREATIVE_PROJECT_ROOT` interpolation fix. |
| **Social Studio, YouTube Tier-1, Intent Stack & Loops (`social_*.v`, `youtube.v`, `intents.v`, `loops_runtime.v`)** | **Verified/Working** | YouTube Data API v3 Tier-1 adapter (resumable upload, status polling, OAuth secret refs), `xurl` + Draft-Only offline mode, X Pay-Per-Use cost estimator, `brands/ulises.yaml` em-dash/AI-hype linter, fail-closed public-source allowlist, NL Intent Stack diff guardrails, host-local SQLite + workspace `lease.json` fencing, `POST /v1/social/pause` kill-switch. |
| **Desktop Vulpi Shell (`desktop/src-vulpi/`)** | **Verified/Working** (Linux) / **Partial** (macOS/Win) | Electron removed in PRs `#905`–`#907`; `veasel-desktop` native binary; `openapi.yaml` -> `pnpm gen:api` aligned; macOS DMG & Windows NSIS built **unsigned**. |
| **Desktop Unified IA (`destinations.ts`)** | **Verified/Working** | Primary `/projects` Hub + 8-tab `/projects/:id` Workbench (embedding Creative, Social, Feedback, People), `/focus`, `/code`, `/mission-control` (Attention, Sessions, Goals, Worktrees, Loops), `/world` (including 4th `Creative Studio` room), `/studios`, `/people`, `/providers`, `/library`, `/terminal`. |
| **TUI v2 (`tui/src/solid/*`, Bun + OpenTUI)** | **Verified/Working** | Standalone binary + `/projects`, `/attention`, `/studios`, `/doctor`, `/intents`, `/people` slash commands & dialogs; dead `tui/src/classic-main.ts` removed. |
| **Direct API Providers & External CLI Harnesses** | **Verified/Working** | OpenAI, Anthropic, Gemini streaming + prompt caching + OS keychain secrets; Claude Code, Codex, OpenCode, Muse, Cursor CLI inspection. |
| **ATIF-v1.8 Evals (`veasel eval`)** | **Verified/Working** | Validated against Harbor `0.24.0` in CI. |

---

## 2. Companion Ecosystem Health (`veasel-labs/*` & `ulises-jeremias/*`)

| Repository | Branch / State | Status | Notes |
|---|---|---|---|
| **`ulises-jeremias/agent-toolkit`** | `feat/creative-social-studio` (`d3a72c7e`) | **Verified/Working** | `creative_project.py` v2 (`ffmpeg` 16 kHz WAV pre-decode), `social_studio.py`, 5 studio schemas, `xurl` SHA-pinned MCP registry/template, `creative-social-team` templates. |
| **`veasel-labs/agent-toolkit`** | `feat/marketplace-studios-sync` (`9b7e66c`) | **Verified/Working** | Registered `agent-toolkit-social-studio`, documented `xurl` & `CREATIVE_PROJECT_ROOT` audit, `unittest` suite green. |
| **`ulises-jeremias/my-ai-workspace`** | `feat/ws-studios-setup` (`c9ce3753+`) | **Verified/Working** | Provisioned `studios/`, `brands/ulises.yaml`, `intents/`, `people/` creative-social team, `validate-studios.py`, and `docs/ULISES_STUDIOS_10_POINT_GUIDE.md`. |
| **`ulises-jeremias/dotfiles`** | `feat/colibri-studios-provisioning` (`3cb39d67`) | **Verified/Working** | Idempotent `dots-creative-setup` (`--verify`, `--repair`, `--uninstall`), `dots-creative-doctor`, `creative-transcribe` wrapper. |
| **`veasel-labs/website`** (`veasel.dev`) | `feat/website-studios-refresh` (`bc974515`) | **Refreshed Locally** | Updated with live `0.141.0-unified` Desktop/TUI captures (`screenshots-manifest.json`), 4-room World showcase, and Projects/Creative/Social documentation; `npm test` (68/68), `check`, and `build` green. |
| **`veasel-labs/aur-package`** | `main` (`8510dfc`) | **Validated** | `PKGBUILD` and `update-packages.py` validated against `linux-x86_64.deb` naming. |
| **`veasel-labs/homebrew-tap`** | `main` (`0883afe`) | **Validated (Unsigned Caveat)** | `Casks/veasel-desktop.rb` validated; macOS remains unnotarized / Windows unsigned until code signing is provisioned. |
| **`veasel-labs/.github`** | `main` (`2f32d44`) | **Verified/Working** | Reusable workflows and governance baseline. |

---

## 3. Canonical Documentation & Architecture Governance

- **ADR-0001** ([0001-one-product-one-runtime.md](adr/0001-one-product-one-runtime.md)): Accepted; Decision 10 superseded by ADR-0002.
- **ADR-0002** ([ADR-0002-vulpi-native-hybrid-architecture.md](adr/ADR-0002-vulpi-native-hybrid-architecture.md)): Accepted — Vulpi Native-Hybrid Architecture, V Editor Engine, Bun Extension Host Sidecar, `libghostty-vt`, and in-process `EventBus`.
- **Studios User Guide:** [STUDIOS.md](STUDIOS.md)
- **Product Vision:** [PRODUCT_VISION.md](PRODUCT_VISION.md)
- **Competitive Intelligence & Ecosystem Boundaries:** [COMPETITOR_MATRIX.md](COMPETITOR_MATRIX.md) · [COMPETITIVE_CAPABILITIES.md](COMPETITIVE_CAPABILITIES.md) · [ECOSYSTEM_BOUNDARIES.md](ECOSYSTEM_BOUNDARIES.md)
- **Outcome-Oriented User Journeys (20 Guides):** [guides/README.md](guides/README.md)
- **VPM Ecosystem Research:** [VPM_RESEARCH.md](VPM_RESEARCH.md)
- **Security Threat Model & Perf Baselines:** [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md)
- **Session Continuity Handoff:** [RESUME.md](RESUME.md)
