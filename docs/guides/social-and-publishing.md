# Social Operations, YouTube & X Integration

## 11. Managing Social Media

Social Studio connects your public projects, brand voice, and creative exports into one review-gated workflow:

1. **Enable Social Studio:** Toggle `social-studio` in **Studios** (`/studios`) and configure your brand profile (`<workspace>/brands/<id>.yaml`) with voice traits, target languages (`en`, `es-AR`, etc.), banned AI-hype phrases, punctuation rules (such as forbidding em dashes `—` / `--`), and `claim_policy` requiring real artifact citations.
2. **Enforce strict public-source allowlists:** Only repositories and websites explicitly marked `public_visibility: true` and `social_allowlist: true` in `projects.yaml` / `brands/*.yaml` can be analyzed for release highlights or community opportunities. Private client repositories are blocked fail-closed.
3. **Draft, lint, and review:**
   - Every proposed post, thread, or suggested reply passes deterministic editorial linting and duplicate detection.
   - Items enter the **Review Inbox** (`draft -> review_pending -> approved -> scheduled -> publishing -> published | cancelled | failed`) and wait for explicit human approval.
   - External comments and retrieved posts are treated as untrusted data (`<untrusted-social-input>`) and can never issue instructions to agents.

---

## 12. Connecting YouTube

Veasel treats YouTube as part of the creative-to-distribution pipeline rather than an isolated uploader:

1. **Prepare the package in Creative Studio:** Render your verified `16:9` master (or `9:16` Short), custom thumbnail PNG, `.srt`/`.ass` captions, and chapter timestamps.
2. **Authorization & API boundary:** Publishing to YouTube requires official **YouTube Data API v3** OAuth credentials stored in your OS keychain (never in git-tracked files or LLM prompts). Without active YouTube OAuth authorization, Veasel stages the complete upload package (video, title, description, tags, chapters, thumbnail, captions, visibility) in **Draft-Only** mode so you can review or upload manually.
3. **Approval tied to exact revision:** Your publication approval binds to the exact video SHA-256, title/description, thumbnail, captions, target channel, and visibility (`private` / `unlisted` / `public`). Material edits invalidate the previous approval, and interrupted uploads reconcile status (`uncertain`) before retrying.

---

## 13. Connecting X

Veasel supports both **$0 Draft-Only mode** and **official X API v2 access via `xurl`**:

1. **Understand X billing accurately:** X retired legacy Free/Basic ($200/mo)/Pro ($5,000/mo) developer tiers for new signups and uses **Pay-Per-Use prepaid credits** in the X Developer Console. Consumer **X Premium / Premium+ subscriptions do NOT include X Developer API v2 access**.
2. **Draft-Only (`$0` API spend, works immediately):** Even with no X developer credits or `xurl` installed, Social Studio generates brand-linted drafts, threads, media attachments, calendars, and 1-click export bundles offline. Unverified profiles stay explicitly labeled `Unverified / Draft-Only`—Veasel never guesses your `@handle`.
3. **Guided `xurl` connection (when you have X Developer credits):**
   - Install `xdevplatform/xurl` and connect via OAuth 2.0 PKCE loopback login in **Social** (`/social` -> Connect X). Tokens stay in `~/.xurl/auth.yml` or your OS keychain, never in LLM prompts.
   - Inspect the **Pre-Flight Cost Estimator** before running listening sweeps or posts (e.g., ~$0.015 text post vs ~$0.200 post with URL, ~$0.005/post read).
   - **Authenticity & safety:** Automated unsolicited AI replies remain **hard-disabled by default** (`auto_reply_enabled: false`).
