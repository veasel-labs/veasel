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

- **Honest Campaign States & Verified Receipts:** Campaigns follow a strict state machine (`discovered`, `proposed`, `draft`, `review_pending`, `approved`, `scheduled`, `dispatching`, `publishing`, `published`, `exported`, `simulated`, `rejected`, `cancelled`, `failed`, `uncertain`, `missed_window`). Dry-runs transition to `simulated` and unverified or draft-only accounts transition to `exported` (never `published`). Live publishes persist `published` only after receiving a verified provider post ID or URN, and persist `delivery_receipt_json` on every dispatch.
- **Native Adapters (Buffer, LinkedIn, X, YouTube, xAI Research):**
  - **Buffer GraphQL (`buffer`):** Free-tier friendly (3 channels, 10 queued posts per channel) with `GET /v1/social/buffer/channels` and `createPost` mutation (`customScheduled`, `addToQueue`, `shareNow`). Queued/scheduled posts stay `scheduled` with a `buffer_queued` receipt; only `shareNow` with a verified `post.id` becomes `published`.
  - **LinkedIn Posts API (`linkedin`):** Tier 1 self-serve `w_member_social` adapter verifying identity via `GET /v2/userinfo` (`urn:li:person:<sub>`) and publishing via `POST /rest/posts`, extracting verified post URNs from `x-restli-id` / `x-linkedin-id`.
  - **X (`xurl`):** X Developer API v2 uses prepaid Pay-Per-Use credits (consumer X Premium does not include Developer API access). Drafts, brand linting, allowlist filtering, Review Inbox, and export work offline at `$0`. Account identity comes strictly from `/2/users/me`, and `auto_reply_enabled` stays `false` by default.
  - **Optional xAI `x_search` & Opportunities Inbox:** `POST /v1/social/research/x-search` wraps live xAI output in `<untrusted-social-input source="xai-x-search">` and returns an honest `$0` `unconfigured` response when `XAI_API_KEY` is unset. `POST/GET /v1/social/opportunities` tracks allowlisted public opportunities, and `POST /v1/social/reconcile/import` + `GET /v1/social/reconcile` track external schedules for cross-provider duplicate prevention.
- **Brand Linter & Fail-Closed Public Allowlist:** `social_brand.v` enforces zero em dashes, zero generic AI hype, artifact-grounded claims, nested or flat YAML `public_source_allowlist` parsing, and strictly fail-closed public-source filtering against brand allowlists, `projects.yaml`, SQLite `projects`, and `social_policy.blocked_patterns`.
- **Persistent Intent Stack (`/v1/intents`):** Modify priorities via UI or natural-language diffs (`/intents` in TUI, `POST /v1/intents/parse-diff` -> preview -> `apply-diff`). Linked `intent_id` constraints (`status == active`, allowlists, `channel_exclusions`, `max_daily_posts`) are enforced on campaign creation, scheduling, and publishing.
- **Autonomous Scheduler, Bounded Loops & Unified Kill-Switch:** `scheduler_tick_once` (and `POST /v1/social/scheduler/run-due`) dispatches due scheduled campaigns with atomic `scheduled -> dispatching` claims, sleep/clock-skew `missed_window` protection (default 1h grace window, configurable via `VEASEL_SOCIAL_MISSED_WINDOW_SECS`), bounded exponential backoff retries (never auto-retrying `uncertain`), and active continuous-loop ticking. Unified pause checks `social_global_state.paused`, `social_policy.paused`, and per-account `paused`.
- **Headless CLI (`veasel social`):**
  ```bash
  veasel social status
  veasel social doctor
  veasel social accounts
  veasel social campaigns --status scheduled
  veasel social queue
  veasel social opportunities
  veasel social pause --reason "maintenance"
  veasel social resume
  veasel social account-pause <account-id>
  veasel social account-resume <account-id>
  veasel social run-due --dry-run
  veasel social metrics
  veasel social reconcile
  ```
