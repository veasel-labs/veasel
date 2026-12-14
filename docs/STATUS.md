# Veasel Engineering Status

**Snapshot Date:** 2026-12-14  
**Canonical `origin/main`:** `a9047eab1a4423accabab16fada34aa14af9beb1` (`v0.129.2-next.0`, V `0.5.3` pin `60dc7622e6bc`)  
**Repository Footprint (`a9047eab`):** 1,426 tracked files — 97,837 lines of V (261 `.v` files) · 102,690 lines of TS/TSX (529 files, including ~13,550 lines of dead/unmounted TS) · 103 HTTP routes + SSE.

---

## 1. Core Repository Health (`veasel-labs/veasel`)

| Subsystem | Status | Verified Evidence |
|---|---|---|
| **V Backend (`main.v`, `api.v`, `store.v`, 103 routes)** | **Verified/Working** | Linux/macOS/Windows CI + 6-shard V tests + CodeQL **GREEN** on `a9047eab`. |
| **Desktop Vulpi Shell (`desktop/src-vulpi/`, Vulpi `v0.14.0`)** | **Verified/Working** (Linux) / **Partial** (macOS/Win) | Electron removed in PRs `#905`–`#907`; `4.4 MB` native binary; Linux AppImage/DEB + Xvfb Playwright E2E **GREEN**; macOS DMG & Windows NSIS built **unsigned**. |
| **Desktop Mounted Views (`/focus`, `/world`, `/providers`, `/library`, `/terminal`)** | **Verified/Working** | Mounted in `Shell.tsx`; Vitest + Playwright + Xvfb journeys pass. |
| **Desktop Unmounted Features (`operations`, `people`, `workspace`, `office`, `settings`, `insights`)** | **Deprecated / Orphaned** | 8,802 lines across 6 dirs with 0 runtime importers from `Shell.tsx`. |
| **TUI v2 (`tui/src/solid/*`, Bun + OpenTUI `0.9.17`)** | **Verified/Working** | Standalone binary + Unix/ConPTY smoke pass in CI. `tui/src/classic-main.ts` (4,750 lines) is dead code. |
| **Direct API Providers (OpenAI, Anthropic, Gemini)** | **Verified/Working** | Streaming, prompt caching, truthful usage accounting, OS keychain secrets. *Gap:* `github-copilot` catalog entry still uses `GITHUB_TOKEN` PAT (violates ADR-0001 Decision 2). |
| **External CLI Harnesses** | **Verified/Working** (`claude`, `codex`, `opencode`) / **Partial** (`muse`, `cursor-agent` blocked) | `gemini-cli` and `copilot --acp` missing from `provider_cli_registry.v`. |
| **CoW Worktrees & Shadow Checkpoints (`.veasel.json`)** | **Implemented-Unverified** | Shipped in PR `#893`; V unit tests pass, packaged E2E pending. |
| **ACP v2 Server (`veasel acp`) & OTLP Export** | **Implemented-Unverified** | Unit-tested; live external ACP client / OTLP collector E2E pending. |
| **ATIF-v1.8 Evals (`veasel eval`)** | **Verified/Working** | Validated against Harbor `0.24.0` in CI. |
| **PR Policy Workflow (`.github/workflows/danger.yml`)** | **Fix In Progress** (this branch) | GitHub's 2026-12-02 default `pull_request_target` block caused `startup_failure`; migrated to `pull_request` with fork-safe gating. |

---

## 2. Companion Ecosystem Health (`veasel-labs/*`)

| Repository | Remote `main` | CI / Automation | Highest-Impact Blocker |
|---|---|---|---|
| **`veasel-labs/website`** (`veasel.dev`) | `291e42b` (2026-12-11) | Live HTTP `200 OK`; `refresh-release.yml` PRs `#269`/`#270` `BLOCKED` | Bot draft PR check deadlock (`website#267`); stale benchmarks (`v0.58`/`v0.59`), ATIF sample (`v0.64.7`), screenshots (`v0.118`), and demo (`v0.69.6`) tracked in `#266`. |
| **`veasel-labs/aur-package`** | `8a615d5` (`v0.121.0-next.0`) | **Broken** for `v0.129.2+` (3 consecutive failures) | `v0.129.2-next.0` renamed Linux `.deb` from `linux-amd64.deb` → `linux-x86_64.deb`, breaking `update-packages.py:164` & `veasel-desktop-bin/PKGBUILD`. |
| **`veasel-labs/homebrew-tap`** | `e102c42` (`v0.121.0-next.0`) | **Broken** for `v0.129.2+` (4 consecutive failures) | `veasel-desktop-0.129.2-next.0-mac-arm64.dmg` missing `Veasel.app` at expected Caskroom path (`veasel-code` CLI cask still passes). |
| **`veasel-labs/.github`** | `b93ef9e` (2026-11-28) | **Verified/Working** | Clean governance baseline; consumer bot-PR deadlock violates `RELEASE_GOVERNANCE.md:89-92`. |
| **`veasel-labs/agent-toolkit`** | `22bbf47` (2026-11-28) | **Verified/Working** (`validate.yml` + `drift.yml`) | Only `veasel-essentials` is `installable: true`; `agent-toolkit-core` & `agent-toolkit-creative-studio` await independent review; issue `#21` tracks Wave 1/2 sync + `server.json`. |

---

## 3. Canonical Documentation & Architecture Governance

- **ADR-0001** ([0001-one-product-one-runtime.md](adr/0001-one-product-one-runtime.md)): Accepted; Decision 10 superseded by ADR-0002.
- **ADR-0002** ([ADR-0002-vulpi-native-hybrid-architecture.md](adr/ADR-0002-vulpi-native-hybrid-architecture.md)): Accepted (2026-12-14) — Vulpi Native-Hybrid Architecture (Stages 1–3), V Editor Engine, Bun Extension Host Sidecar, `libghostty-vt`, and in-process `EventBus`.
- **Product Vision:** [PRODUCT_VISION.md](PRODUCT_VISION.md)
- **Competitive Intelligence:** [COMPETITOR_MATRIX.md](COMPETITOR_MATRIX.md)
- **VPM Ecosystem Research:** [VPM_RESEARCH.md](VPM_RESEARCH.md)
- **Security Threat Model & Perf Baselines:** [SECURITY_THREAT_MODEL.md](SECURITY_THREAT_MODEL.md)
- **Session Continuity Handoff:** [RESUME.md](RESUME.md)
