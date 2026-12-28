# Social Operations, Buffer, LinkedIn, YouTube & X Integration

## 11. Managing Social Media

Social Studio connects your public projects, brand voice, and creative exports into one review-gated workflow:

1. **Enable Social Studio:** Toggle `social-studio` in **Studios** (`/studios`) and configure your brand profile (`<workspace>/brands/<id>.yaml`) with voice traits, target languages (`en`, `es-AR`, etc.), banned AI-hype phrases, punctuation rules (forbidding em dashes and double-hyphen substitutes), and `claim_policy` requiring real artifact citations. Both flat and nested `public_source_allowlist` YAML sections (`repositories:`, `websites:`) are supported.
2. **Enforce fail-closed public-source allowlists:** Only repositories and websites explicitly allowed in `brands/*.yaml`, `projects.yaml` (`public_visibility: public` + `social_enabled: true`), or SQLite `projects` can be analyzed for release highlights or growth opportunities. Unlisted or private repositories and `social_policy.blocked_patterns` are blocked fail-closed.
3. **Draft, lint, reconcile, and review:**
   - Every proposed post, thread, or suggested reply passes deterministic editorial linting, linked-intent constraint checks (`status == active`, `channel_exclusions`, `max_daily_posts`), and cross-provider duplicate detection (checking both local history and imported external schedules via `/v1/social/reconcile`).
   - Items follow the honest campaign state machine: `discovered -> proposed -> draft -> review_pending -> approved -> scheduled -> dispatching -> publishing -> published | exported | simulated | rejected | cancelled | failed | uncertain | missed_window`.
   - Dry-run dispatches transition to `simulated` and unverified or draft-only accounts transition to `exported` (never `published`). Live publishes record structured receipts in `delivery_receipt_json` and only mark `published` when the provider returns a verified external post ID or URN.
   - External comments and retrieved posts (including optional xAI `x_search` via `POST /v1/social/research/x-search`) are wrapped as untrusted data (`<untrusted-social-input>`) and can never issue instructions to agents.
4. **Autonomous scheduler & kill-switches:**
   - The background scheduler (`scheduler_tick_once`) and `POST /v1/social/scheduler/run-due` claim due `scheduled` campaigns atomically (`scheduled -> dispatching`), mark stale overdue items `missed_window` after the grace window (`VEASEL_SOCIAL_MISSED_WINDOW_SECS`, default 3600s) instead of burst-replaying after sleep, and apply bounded exponential backoff retries for transient network/429/5xx errors (never auto-retrying `uncertain`).
   - Unified pause checks `social_global_state.paused`, `social_policy.paused`, and per-account `paused`.
   - Operate headlessly via `veasel social <status|accounts|campaigns|queue|opportunities|pause|resume|account-pause|account-resume|doctor|run-due|metrics|reconcile>`.

---

## 12. Connecting Buffer & LinkedIn

1. **Buffer GraphQL (`buffer`):**
   - Configure a Buffer API token in OS keychain (`veasel_social_buffer_token`) or `VEASEL_BUFFER_API_KEY` / `BUFFER_API_KEY` (override endpoint with `VEASEL_BUFFER_API_URL` for local testing).
   - List connected channels via `GET /v1/social/buffer/channels`.
   - Dispatching via Buffer calls the `createPost` GraphQL mutation (`customScheduled`, `addToQueue`, or `shareNow`). Queued and scheduled posts remain `scheduled` with a `buffer_queued` receipt until published; only `shareNow` with a confirmed `post.id` marks `published`.
2. **LinkedIn Posts API (`linkedin`):**
   - Configure an OAuth 2.0 `w_member_social` token in OS keychain (`veasel_social_linkedin_token`) or `VEASEL_LINKEDIN_ACCESS_TOKEN` / `LINKEDIN_ACCESS_TOKEN` (override base URL with `VEASEL_LINKEDIN_API_BASE` and version with `LINKEDIN_API_VERSION`).
   - Verify account identity via `POST /v1/social/accounts/:id/verify` (`GET /v2/userinfo` -> `urn:li:person:<sub>`).
   - Live publish sends `POST /rest/posts` and verifies the returned `x-restli-id` / `x-linkedin-id` post URN (marking `uncertain` if missing on 2xx, or `exported` when no token is configured).

---

## 13. Connecting YouTube

Veasel treats YouTube as part of the creative-to-distribution pipeline rather than an isolated uploader:

1. **Prepare the package in Creative Studio:** Render your verified `16:9` master (or `9:16` Short), custom thumbnail PNG, `.srt`/`.ass` captions, and chapter timestamps.
2. **Authorization & API boundary:** Publishing to YouTube requires official **YouTube Data API v3** OAuth credentials stored in your OS keychain (never in git-tracked files or LLM prompts). Dry-runs transition to `simulated` and missing tokens transition to `exported` (`$0` Draft-Only checkpoint plan, never `published`).
3. **Approval tied to exact revision:** Your publication approval binds to the exact video SHA-256, title/description, thumbnail, captions, target channel, and visibility (`private` / `unlisted` / `public`). Material edits invalidate the previous approval, and interrupted uploads reconcile status (`uncertain`) before retrying.

---

## 14. Connecting X & Optional xAI Research

Veasel supports both **$0 Draft-Only mode** and **official X API v2 access via `xurl`**:

1. **Understand X billing accurately:** X retired legacy Free/Basic ($200/mo)/Pro ($5,000/mo) developer tiers for new signups and uses **Pay-Per-Use prepaid credits** in the X Developer Console. Consumer **X Premium / Premium+ subscriptions do NOT include X Developer API v2 access**, and consumer Grok plans do not include xAI API credits.
2. **Draft-Only (`$0` API spend, works immediately):** Even with no X developer credits or `xurl` installed, Social Studio generates brand-linted drafts, threads, media attachments, calendars, and export packages offline. Unverified profiles stay explicitly labeled `Unverified / Draft-Only`, and Veasel never guesses your `@handle`.
3. **Guided `xurl` connection (when you have X Developer credits):**
   - Install `xdevplatform/xurl` and connect via OAuth 2.0 PKCE loopback login in **Social** (`/social` -> Connect X). Tokens stay in `~/.xurl/auth.yml` or your OS keychain, never in LLM prompts.
   - Live X dispatch requires a verified non-empty `data.id` from `xurl` JSON; an exit-0 response without `data.id` is marked `uncertain` for reconciliation instead of fabricating a synthetic post ID.
   - **Authenticity & safety:** Automated unsolicited AI replies remain **hard-disabled by default** (`auto_reply_enabled: false`).
4. **Optional xAI `x_search` (`POST /v1/social/research/x-search`):**
   - When `XAI_API_KEY` is configured, queries xAI Responses API (`grok-4.7` default) with the `x_search` tool and wraps returned content in `<untrusted-social-input source="xai-x-search">`. When unset, returns a `$0` `unconfigured` response cleanly.

---

## 15. Discord Receipts, Queue Reconciliation & Single-Publisher Topology

1. **Discord webhook publishing (`discord`):**
   - Configure `VEASEL_DISCORD_WEBHOOK_URL` (or OS keychain) and send with `?wait=true` so Veasel verifies the returned Discord message `id` before transitioning a campaign to `published`.
   - Webhook URLs and tokens are scrubbed from `delivery_receipt_json` and failure diagnostics before persistence.
2. **Migrating existing external queues safely:**
   - Before activating live publishing, import already-scheduled posts from Buffer or other external schedulers via `POST /v1/social/reconcile` (or `veasel social reconcile`).
   - Duplicate content or overlapping schedule windows fail closed (`HTTP 409`) so shadow-mode migrations never cancel existing posts or publish duplicates.
3. **Multi-host single-publisher rule:**
   - Keep **one** authoritative host running scheduled social dispatches (`social_policy.paused: false`).
   - Secondary workstations or GPU Creative Studio spokes should keep their local offline fallback paused (`social_policy.paused: true`) and background autopilots disabled, while connecting to the hub over private networking (such as Tailscale) for interactive review.
   - Isolated work or client environments should keep `social-studio` disabled and exclude personal brand profiles and allowlists.
