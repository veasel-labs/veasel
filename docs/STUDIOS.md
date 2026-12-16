# Veasel Studios User Guide (Creative Studio, Social Studio, People & Loops)

Veasel keeps its default **Engineering** experience lightweight: when `creative-studio` and `social-studio` are disabled, zero media indexers, zero creative MCP servers, and zero social polling loops run. Enable Studios live whenever you need end-to-end media production or brand-safe community operations.

---

## 1. Live Studio Profiles & Doctor

Toggle studio profiles live with zero environment variables or restarts:

- **Desktop (Vulpi):** Open **Studios** (`/studios` or `Ctrl+K` -> `Studios`). Enabling `creative-studio` or `social-studio` activates studio capability checks and unlocks Creative Production & Distribution/Social tabs inside each `/projects/:id` Project Workbench (while `/creative` and `/social` remain accessible as project-scoped route aliases rather than permanent top-level navigation tabs).
- **TUI (`veasel-tui`):** Run `/studios`, `/doctor`, `/intents`, or `/people` (also via `Ctrl+P`).
- **CLI:**
  ```bash
  veasel studios list
  veasel studios enable creative-studio
  veasel studios doctor creative-studio
  veasel studios setup creative-studio --creative-root ~/Videos --allow-community --apply
  veasel studios uninstall creative-studio   # preserves all user projects, brands, intents, and people
  ```

`GET /v1/studios/:id/doctor` delegates OS, hardware, and PipeWire checks to `horneroctl studio doctor --json` when running on HorneroOS and probes `kdenlive`, `melt`, `ffmpeg`, `ffprobe`, `blender`, `inkscape`, `gimp`, `krita`, `obs`, `reaper`, `audacity`, `kdenlive-mcp`, `blender-mcp`, `xurl`, `creative-transcribe`, and vendored `skills/design/pxl-pixel-art/bin/pxl.js` (Node `>= 22.18`).

---

## 2. Durable People & World Studio

Durable collaborators live in `<workspace>/people/<id>.json` (`agent-toolkit/person@1`) with role priorities in `<workspace>/people/bindings.yaml`.

- **Desktop `/people`:** Create, edit, archive/restore, import via reviewed Munder preview, or click **Start** to launch a canonical `PersonSession` (`POST /v1/people/:id/start` -> `/v1/people/sessions*`), binding `preferred_provider`, `preferred_model`, `skills`, `mcp_servers`, and `budget`.
- **World `/world`:** Switch to **Creative & Social Studio** (`4`) to view `Director's Desk`, `Edit Suite`, `Motion & Sound Booth`, and `Social Dispatch Desk`. Presence reflects real active `PersonSession` and `/teamwork` runs only; idle or archived People never appear at active workstations.

---

## 3. Creative Production (`/projects/:id` Creative Tab & `/creative` Alias)

- **11-Stage Lifecycle (`project.json` schema v2):** `brief -> research -> brand -> script -> capture -> edit -> revision -> render -> qa -> delivery -> archive`.
- **Native Formats & Immutability:** Prioritize editable `.kdenlive`, `.blend`, `.svg`, `.xcf`, `.kra`, `.rpp`, and `.aup3` files in `edit/`. Source media in `sources/` is SHA-256 verified and never modified in place.
- **In-App Preview & Native Launch:** Stream video, audio, images, and `.srt`/`.ass` subtitles through loopback-contained `GET /v1/creative/projects/:id/media`. Click **Open in Native App** to open allowlisted project files via hardened `desktop.open_path` (`SEC-01`). Edit `.px.js` pixel-art files in `/code` and inspect rendered PNG/sprite sheets inside the `/projects/:id` Creative Production tab (or `/creative` alias).
- **Asset Discovery:** `/creative` indexes explicitly enabled `discovery_roots` into `store.v` SQLite FTS5 (`creative_assets`) with SHA-256 deduplication and explicit rights classifications (`first-party-oss`, `authorized-capture`, `cc-licensed`, `unverified-hold`).

---

## 4. Social Distribution (`/projects/:id` Social Tab & `/social` Alias), Intent Stack & Bounded Loops

- **Draft-Only vs X (`xurl`):** X Developer API v2 uses prepaid Pay-Per-Use credits (consumer X Premium does not include Developer API access). Drafts, brand linting, allowlist filtering, Review Inbox, and export work offline at `$0`. When connecting X via `xurl` OAuth 2.0 PKCE, tokens remain in `~/.xurl/auth.yml` or OS keychain (`secret_store.v`), pre-flight credit estimates run before dispatch, account identity comes strictly from `/2/users/me`, and `auto_reply_enabled` stays `false` by default.
- **Brand Linter & Public Allowlist:** `social_brand.v` enforces zero em dashes (`—` / `--`), zero generic AI hype, artifact-grounded claims, and fail-closed `public_source_allowlist` filtering so private/client repositories never reach Social Studio.
- **Persistent Intent Stack (`/v1/intents`):** Modify priorities via UI or natural-language diffs (`/intents` in TUI, `POST /v1/intents/parse-diff` -> preview -> `apply-diff`). Guardrails fail closed on any attempt to weaken allowlists, disable `review_required`, enable `auto_reply_enabled`, or exceed budget caps.
- **Bounded Loops & Kill-Switch:** Host-local SQLite (`XDG_DATA_HOME/veasel/`) pairs with atomic workspace `<workspace>/loops/<id>/lease.json` fencing, sleep/NTP skew detection (marking missed slots `missed_window` instead of burst-replaying), `idempotency_key` deduplication, `uncertain` reconciliation on mid-flight cancel, and synchronous `POST /v1/social/pause` kill-switches.
