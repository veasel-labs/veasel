# Veasel Engineering Status

**Snapshot Date:** 2026-12-19  
**Canonical Release Baseline (`main`):** `v0.150.0-next.0` (`c1b4e866`, V `0.5.3` pin `60dc7622e6bc`) + `feat/ecosystem-parity`  
**Repository Footprint:** 1,500+ tracked `.v` / `.ts` / `.tsx` / doc files · single compiled V core + SQLite WAL (`schema v69`) + resumable SSE (`EventBus`).

---

## 1. Core Repository Health (`veasel-labs/veasel`)

| Subsystem | Status | Verified Evidence |
|---|---|---|
| **V Backend (`main.v`, `api.v`, `store.v`, 413 routes)** | **Verified/Working** | Linux/macOS/Windows CI + 6-shard V tests + CodeQL **GREEN** on `origin/main` (`v0.150.0-next.0`); `docs/openapi.yaml` aligned with `/v1/autopilots*`, `/v1/auth/magic-code/*`, `/v1/auth/pkce/*`, `/v1/governance/*`, `/v1/board/*`, `/v1/orgs/*`, `/v1/nodes/*`, `/v1/projects/*`, `/v1/studios/*`, `/v1/people/*`, `/v1/intents/*`. |
| **Diagnostics & CLI Parity (`triage.v`, `main.v`, `packages/npm-cli`)** | **Verified/Working** | `veasel triage [--json]` checks OS-native sandbox (`bwrap`/`sandbox-exec`/`windows-job`), CLI harnesses, SQLite WAL health (`quick_check`, `journal_mode`, schema v69), and self-hosted readiness for Individuals, Teams, and Home Labs with `trace_redaction.v` secret redaction (`triage_test.v`). `packages/npm-cli` aligned to `0.150.0-next.0` (`12/12` passing). |
| **Focus Studio 3.0 & Native CoW Rope Code IDE** | **Verified/Working** | Auto working context, mid-thread provider/model switch, ArrowUp recall, `>=32 KiB` paste attachments, Shift-click multi-model worktree fan-out, Split/Unified word diffs, 5 curated themes (`meadow`/Daylight, `dusk`/Obsidian, `grove`, `ember`, `iris`), full-repo search, Explorer CRUD, multi-lane SVG commit DAG, Git Push + `gh` PR creation (`#976`, `#977`). |
| **Mission Control 2.0, Autopilots & Steer-First Governance** | **Verified/Working** | 4-layout Ops Kanban (`Board`/`List`/`Table`/`Timeline`), Saved Views, QA loop-backs, `@mention` Trigger Preview, 4-mode active-run steering, unified `/v1/autopilots` (cron/CI/HMAC webhooks, IANA TZ, 5-run preview, payload filters, replay, auto-pause), Usage/Error analytics, `LimitsChip`, and graduated steer-first circuit breakers (`healthy -> steering -> constrained -> paused`, `max_output_tokens_per_min` velocity, `no_progress_minutes` workspace mtime, auto de-escalation in `governance_breaker.v`). |
| **Enterprise Self-Hosted, Auth & Runner Nodes (`enterprise_api.v`, `runner_nodes_api.v`)** | **Verified/Working** | `veasel serve --self-hosted`, 5-tier RBAC, passwordless 6-digit email Magic-Code (`/v1/auth/magic-code/*`), PKCE `--remote` CLI pairing (`/v1/auth/pkce/*`), HS256/ES256 OIDC + trusted proxy, AES-256-GCM sealed secrets, Shared Fleets, Remote Runner Nodes (`veasel node register|run|autostart`). |
| **Studio Profiles, Universal Projects, Creative & Social Studios** | **Verified/Working** | `/v1/studios*` (`studio_doctor.v` optional `horneroctl` delegation), `/v1/projects*`, 11-stage Creative Studio (`project.json` v2, SQLite FTS5 asset index, loopback range media proxy), draft-first Social Studio + YouTube Data API v3 Tier-1 + `xurl`, NL Intent Stack (`intents.v`), Durable People (`people.v`), Cozy HD-2D World (4 districts + Creative Atelier). |
| **Desktop Vulpi Shell (`desktop/src-vulpi/`)** | **Verified/Working** (Linux) / **Partial** (macOS/Win) | Native V + WebKitGTK/WKWebView/WebView2 binary (`veasel-desktop 1.47.5` in `desktop/v.mod`), runtime-loaded Witty `0.0.17` `libwitty-vt` (C ABI `1.0.0`, zero link-time `DT_NEEDED`, bundled via SHA-256-verified `desktop/scripts/fetch-witty-vt.mjs`) with built-in pure-V `witty-vt-native` fallback (`Delta456/libghostty-v` retired), compiled in CI (`.github/workflows/ci.yml`) against pinned `vulpi-apps/vulpi` (`v0.25.0+`). macOS DMG & Windows EXE remain **unsigned**. |
| **TUI v2 (`tui/src/solid/*`, Bun + OpenTUI)** | **Verified/Working** | Standalone binary (`veasel-tui` + `libopentui.so` / `opentui.dll`) + `/projects`, `/attention`, `/studios`, `/doctor`, `/intents`, `/people` slash commands & dialogs. |
| **Direct APIs, CLI Harnesses & 3-OS Containment** | **Verified/Working** | Direct OpenAI/Anthropic/Gemini/Meta streaming + prompt caching + `provider_quota.v`; `provider_cli_registry.v` (7 verified including `agy` for Gemini ACP, 4 experimental, 9 fail-closed blocked); fail-closed Bubblewrap / Seatbelt / AppContainer+Job. |
| **ATIF-v1.8 Evals (`veasel eval`) & 6-Dimension Benchmarks** | **Verified/Working** | ATIF-v1.8 trajectories with `pass@k`/`pass^k`, Harbor `0.24.0` smoke, regenerated 6-dimension footprint/memory/workload reports in `benchmarks/reports/`. |

---

## 2. Companion Ecosystem Health (`veasel-labs/*` & `ulises-jeremias/*`)

| Repository | Branch / State | Status | Notes |
|---|---|---|---|
| **`veasel-labs/veasel-self-hosted`** | `main` (`7cab82cb`) | **Verified/Working** | Single-binary Dockerfile + Runner Dockerfile, Compose + Caddy SSE (`flush_interval -1`), Helm chart (`replicas: 1`, `Recreate`), Terraform/AWS, GitOps (ArgoCD/Flux), Home Lab presets, OTel/Grafana observability (in `feat/cloud-homelab-gitops`). |
| **`veasel-labs/agent-toolkit`** | `main` (`c2c2c831`) | **Verified/Working** | Veasel Plugin & Preset Catalog (`registry.yaml`, `generated/veasel-catalog.json`, strict `skill-import-manifest.schema.json`, SHA-256 MCP `server.json` checks). |
| **`veasel-labs/website`** (`veasel.dev`) | `main` (`c227056c`) | **Live (`https://www.veasel.dev/`)** | Astro static site deployed via Vercel; actively undergoing Obsidian/Daylight visual storytelling redesign + 3-audience (`Individuals`, `Teams & Enterprises`, `Home Labs`) alignment. |
| **`veasel-labs/aur-package`** | `origin/main` (`1f965fcc`) | **Published** | Synced and published on AUR at `v0.150.0-next.0` (`veasel-code-bin`, `veasel-desktop-bin`). |
| **`veasel-labs/homebrew-tap`** | `origin/main` (`0883afe7`) | **PR `#108` Pending** | `v0.150.0-next.0` update PR open (`Veasel-desktop.app` remains unsigned/unnotarized). |
| **`veasel-labs/.github`** | `origin/main` (`2f32d44e`) | **Verified/Working** | Org profile, `RELEASE_GOVERNANCE.md`, reusable workflows. |

---

## 3. Known Remaining Gaps (Honest Roadmap)

- **Unsigned macOS/Windows Installers (`#550`):** Linux `.AppImage`/`.deb` and archives work out of the box; macOS `.dmg` and Windows `.exe` still require Apple Developer / Authenticode signing in CI.
- **Bidirectional Chat Ops Bridges (`#959`), P2P Runtime Pools (`#957`), Local-First `.veasel/team/` Sync (`#956`):** Tracked on roadmap (`veasel triage` diagnostic portion landed; full Slack Socket Mode / Discord Gateway daemons, P2P `runtime_selector` pools, and guest thread share links remain open).
- **Primary Competitive Gaps (`COMPETITOR_MATRIX.md`):** Cross-machine in-flight thread handoff bundles & SSH host bootstrap (vs T3 Code), Focus composer push-to-talk dictation (vs T3 Code / Munder Difflin), local semantic vector recall (vs Munder Difflin `MemPalace`), and live multiplayer Yjs docs (vs Multica).

---

## 4. Canonical Documentation & Architecture Governance

- **ADR-0001** ([0001-one-product-one-runtime.md](adr/0001-one-product-one-runtime.md)) & **ADR-0002** ([ADR-0002-vulpi-native-hybrid-architecture.md](adr/ADR-0002-vulpi-native-hybrid-architecture.md))
- **Competitive Intelligence & Ecosystem Boundaries:** [COMPETITOR_MATRIX.md](COMPETITOR_MATRIX.md) · [COMPETITIVE_CAPABILITIES.md](COMPETITIVE_CAPABILITIES.md) · [ECOSYSTEM_BOUNDARIES.md](ECOSYSTEM_BOUNDARIES.md)
- **OpenAPI Contract:** [openapi.yaml](openapi.yaml) (`0.150.0-next.0`, 242 paths)
- **Design System & Vision:** [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) · [PRODUCT_VISION.md](PRODUCT_VISION.md) · [STUDIOS.md](STUDIOS.md)
