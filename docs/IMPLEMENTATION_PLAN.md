# Veasel Code implementation plan

## Architecture direction

Build the execution core as a V application with independently testable
domain, persistence, and transport modules. Keep Veb routes thin: validate the
request, call typed core operations, map domain errors, and publish events.
A versioned loopback HTTP API is the stable boundary for terminal, desktop,
web, IDE, and Agent Toolkit clients. SQLite is the initial durable store, with
schema versions and transactional writes. Session events are persisted in the
same transaction as their state change before being published, so reconnecting
clients can resume by event ID. Tool execution is isolated behind permission
checks and must not be replayed blindly after a crash.

The API/client split follows the current OpenCode server architecture, where
clients use an HTTP API and event stream. This is a direction reference rather
than a promise of full route compatibility. The pinned comparison and
route-by-route gaps live in [`compatibility/opencode.md`](compatibility/opencode.md).

The TUI is TypeScript with OpenTUI + SolidJS (`@opentui/solid` **0.6.8**), kept
as a separate API client; the agent runtime, tools and persistence remain in V.
**Solid is the default entry** (`bun run start` → `src/solid/main.tsx` /
`LiveApp`): loopback HTTP session home, SSE assistant deltas, and MODEL SETTINGS
via `api-client.ts`. Pure shared modules (`stream-events`, `chat-history`,
autocomplete matchers, review formatters, themes) stay framework-agnostic. The
retired imperative shell lives at `src/classic-main.ts` (`bun run start:classic`
/ `--classic` standalone) for emergency comparison only. Solid also ships shell
+ composer, session transcript on OpenTUI `scrollbox` (follow-tail), collapsible
tool/activity grouping (**Ctrl+G**), **Ctrl+P** command palette, pending
**reviews** (**Ctrl+R**), toast host, session list / rename, dialog primitives,
and product dialogs. Pins and adapted patterns are recorded in
[`compatibility/opentui-solid.md`](compatibility/opentui-solid.md). The default
journeys are wired to the loopback API where supported; remaining work is
tracked per journey and must be validated against the production backend. CI
builds and packages the backend and TUI bundle for x64 Linux, macOS,
and Windows and publishes verified main builds automatically. Standalone
interactive TUI PTY smoke runs on Linux and macOS in CI; a native Windows
ConPTY harness now runs in the same CI workflow, with the exact-head result
tracked in the compatibility ledger (see
[`compatibility/tui-interactive-smoke.md`](compatibility/tui-interactive-smoke.md)).
Linux TUI CLI + PTY-connected baselines are recorded there; timing baselines
remain open. See [`RESEARCH.md`](RESEARCH.md) and
[`VLIB_REUSE.md`](VLIB_REUSE.md).

## Milestones and backlog

### Unified Agentic Work Environment & Projects IA (`0.141.0-unified`)

- [x] **Universal Projects & Non-Git Goals (`projects.v`, `goals.v`):**
  Canonical `/v1/projects*` entity linking Git repositories, non-git creative folders, websites, social channels, and brand/intent scopes alongside workspace `projects.yaml` sync. `goals.v` executes both Git worktree goals and non-git project goals cleanly.
- [x] **Unified Attention Inbox, YouTube Tier-1 & Feedback-to-Engineering (`attention.v`, `youtube.v`, `feedback_ingest.v`):**
  `GET /v1/attention` unifies pending tool approvals, social review drafts, feedback escalations, lease alerts, and paused loops under one prioritized attention contract. YouTube Data API v3 (`youtube.v`) provides Tier-1 resumable uploads, metadata updates, and quota-honest status polling under explicit approval gates; `/v1/feedback/*` triages external community feedback directly into engineering goals/tasks.
- [x] **Adaptive Teamwork Topologies (`teamwork.v`):**
  Selects between `single_direct`, `single_agent_multi_role`, `subagent_team`, and `full_teamwork` according to task scope, avoiding unnecessary subagent fanout on direct edits while preserving isolated worktree verification for multi-file delivery.
- [x] **Unified Desktop IA & TUI Parity (`destinations.ts`, `ProjectWorkbenchView.tsx`, `tui/src/solid/*`):**
  Elevated `/projects` and the 8-tab `/projects/:id` workbench (Overview, Goals, Sessions, Code, Creative, Social, Feedback, People) as the project-centered home, moved `/creative` and `/social` into contextual workbench tabs while preserving direct deep-link routes, added the unified Attention tab in `/mission-control`, added the 4th `Creative Studio` room in `/world`, and shipped `/projects` and `/attention` commands in TUI v2.
- [x] **Competitive Intelligence, Ecosystem Boundaries & 20-Journey Documentation:**
  Published evidence-backed [`COMPETITOR_MATRIX.md`](COMPETITOR_MATRIX.md), [`COMPETITIVE_CAPABILITIES.md`](COMPETITIVE_CAPABILITIES.md), [`ECOSYSTEM_BOUNDARIES.md`](ECOSYSTEM_BOUNDARIES.md), and all 20 outcome-focused user journeys in [`guides/README.md`](guides/README.md).

### Studios, Durable People, Creative/Social Studios & Persistent Intents (`0.140.0-studios`)

- [x] **Configurable Studio Profiles & Zero-Restart Settings (`studio_profiles.v`, `studio_doctor.v`, `headless_studios.v`):**
  Built-in profiles (`engineering`, `creative-studio`, `social-studio`, `research`, `personal-ops`) plus `custom:<id>` under `<workspace>/studios/`. Live toggle via `PATCH /v1/studios/:id` (SQLite + workspace JSON + `EventBus` `studio.updated`), Doctor probe delegating OS/hardware/PipeWire checks to `horneroctl studio doctor --json` and detecting vendored `pxl.js`, trust-gated `POST /v1/studios/:id/setup` with `CREATIVE_PROJECT_ROOT` interpolation fix, and non-destructive `uninstall`. Lightweight coding invariant preserved (zero creative MCPs/indexers/social loops when disabled).
- [x] **Consolidated Durable People & Runtime Session Binding (`people.v`, `people_api.v`, `teamwork.v`):**
  Non-colliding `/v1/people*` and `/v1/people/sessions*` routes backed by atomic `<workspace>/people/<id>.json` + `people/bindings.yaml` and SQLite `person_sessions`. Consumes `preferred_provider`, `preferred_model`, `skills`, `mcp_servers`, and `budget`; resolves `/teamwork` slots via explicit choice -> `bindings.yaml` priority -> role/definition match -> `Ephemeral` specialist. `WorldView`, `MissionControlView`, and `FocusView` project active sessions strictly with zero fabricated presence.
- [x] **Creative Studio 11-Stage Lifecycle & Asset Intelligence (`creative.v`, `creative_assets.v`, `durable_jobs.v`):**
  11-stage `project.json` schema v2 (auto-migrating v1), SHA-256 immutable `sources/`, render jobs bound to `durable_jobs.v` with pre-render disk check and stale `.render.lock` cleanup, loopback range-capable `/v1/creative/projects/:id/media` proxy, `SEC-01`-hardened native app launch (`.px.js` routed to `/code`), and SQLite FTS5 `creative_assets` index in `store.v`.
- [x] **Social Studio, Persistent Intent Stack & Bounded Loops (`social_*.v`, `intents.v`, `loops_runtime.v`):**
  `SocialPlatformAdapter` (`x` via `xurl`/Draft-Only, `github-discussions`, Tier-2 adapter contract), X Pay-Per-Use cost estimator, fail-closed `public_source_allowlist`, `brands/*.yaml` deterministic em-dash & AI-hype linter, Review Inbox with `idempotency_key` + `uncertain` reconciliation, NL Intent Stack (`POST /v1/intents/parse-diff` -> `apply-diff`) with fail-closed safety guardrails, host-local SQLite + atomic workspace `lease.json` fencing, sleep/NTP skew detection, and `POST /v1/social/pause` kill-switch.
- [x] **Vulpi Desktop & TUI Surface Integration:**
  Aligned `desktop/scripts/gen-api.mjs` with `docs/openapi.yaml`, mounted `/studios`, `/people`, `/creative`, `/social`, updated `WorldView` with `creative-studio` diorama, consolidated `operations`/`workspace`/`onboarding` into `/mission-control`/`/studios`/`/code`, removed orphaned feature dirs (`office/`, `operations/`, `workspace/`, `onboarding/`) and `tui/src/classic-main.ts`, and added TUI `/studios`, `/doctor`, `/intents`, `/people` commands and dialogs.

### Historical installed daily-driver evidence (#550; repeat on current package)

- Linux preview `v0.103.2-next.0` reproduced a Desktop-first startup failure:
  the AppImage started its backend on an ephemeral port, and the released TUI
  launcher then tried to start another backend for the same locked data directory.
  The Desktop startup fix uses the same loopback port as the launcher. A local
  Desktop build attached to the released V backend and shared its PID with the
  released TUI in both startup orders, using isolated profiles.
- A temporary predecessor harness recorded the published Linux release
  `v0.103.3-next.0` passing with both packaged launchers in both orders
  (AppImage→TUI and TUI→AppImage). The artifacts matched `release.json`; both
  runs kept one authenticated backend PID and reached a TUI connected view plus
  the Desktop Focus route. A later corrected routeprobe independently passed
  both orders and confirmed the visible TUI, routed Focus page, artifact hashes,
  and shared backend PID/version; the sanitized result is preserved in the
  [`corrected routeprobe evidence`](desktop/evidence/shared-listener-v0.103.3-next.0.json)
  alongside the checked-in harness result.
  The checked-in harness itself still failed to observe AppImage-first
  readiness/Focus, then hit the host disk quota creating its second-order
  profile. These results establish packaged startup/reuse only, not the complete
  daily-driver journey. The Desktop renderer was inspected headlessly. The
  separate diagnostic attempt that exited 127 is intermittent; available logs
  do not establish its cause. The release predates exact-file approval PR #821.
  Reproduction and exact artifact
  hashes are in [`desktop/packaged-shared-listener-smoke.md`](desktop/packaged-shared-listener-smoke.md)
  and [`desktop/evidence/shared-listener-v0.103.3-next.0.json`](desktop/evidence/shared-listener-v0.103.3-next.0.json).
- On the same Linux host, the released AppImage completed a real Claude Code
  task with a file-edit approval in Focus. The released TUI completed a real
  Codex task in explicit accept-edits mode. Both sessions edited only
  `CONTRIBUTING.md` in separate disposable checkouts of the public Veasel Labs
  community repository. Both diffs passed `git diff --check`.
- Repeat on a published Desktop build containing the fix. Cancellation,
  installed cross-platform recovery and full daily-driver acceptance remain
  tracked in [#550](https://github.com/veasel-labs/veasel/issues/550).
  These runs used the `v0.103.2-next.0` preview and are historical evidence,
  not acceptance of the current `v0.103.3-next.0` package. Attach the exact
  installed/executed version, source and workspace SHAs, session, permissions,
  and receipts for any repeat.
- HorneroOS smoke on 2026-11-26 used installed `v0.107.0-next.0` Desktop and
  TUI builds with an isolated temporary backend profile. The AppImage and CLI
  archive SHA-256 values matched the published release manifest, and both
  installed version commands reported `0.107.0-next.0`. Desktop health was
  HTTP 200 and native discovery verified the installed Codex CLI. The Desktop
  Focus composer submitted a read-only `plan` task to Codex; it returned the first Markdown
  heading in `README.md` exactly (`## Start here`). The TUI connected to the
  same backend profile and observed that shared session. The repository
  worktree stayed clean. The stale Desktop launcher now points to the extracted
  `v0.107.0-next.0` AppDir and passes `desktop-file-validate`.
  Evidence and installed executable hashes are recorded in
  [`desktop/evidence/hornero-installed-smoke-2026-11-26.json`](desktop/evidence/hornero-installed-smoke-2026-11-26.json).
  This does not complete daily-driver acceptance: the project path was already
  remembered by the isolated profile so the native folder picker was not
  exercised, the installed build is still a prerelease, and the host's other
  native provider checks remain partly unknown.
- On 2026-11-27, the official `v0.114.0-next.0` AppImage hash matched its
  published release manifest and launched against a fresh isolated profile.
  Focus discovered the installed authenticated Codex CLI, presented a real
  Bash write for approval in `ask` mode, and completed the approved one-line
  README edit in a disposable Git repository. The packaged TUI then resumed
  that same Desktop-created session and completed a follow-up turn in it.
  The sanitized receipt is in
  [`desktop/evidence/hornero-packaged-desktop-tui-acceptance-2026-11-27.json`](desktop/evidence/hornero-packaged-desktop-tui-acceptance-2026-11-27.json);
  detailed local evidence and screenshots remain under
  `/home/ulisesjcf/.cache/veasel-validation/desktop-v0.114.0-next.0-2026-11-27/`.
  Temporary copied authentication and test processes were removed, and the
  existing user Desktop profile was untouched. This verifies real packaged
  Desktop-to-TUI session continuity and one approved fixture edit. It does not
  verify native folder selection, application-code tasks/tests, restart
  recovery, installer lifecycle, cross-platform acceptance, or complete the
  daily-driver goal.
- On 2026-11-28, the official `v0.116.0-next.0` Linux CLI, TUI runtime, and
  Desktop AppImage hashes matched the published release checksums. The
  side-by-side installed CLI and TUI reported that version, the Desktop opened
  with an isolated profile, and its packaged V backend listened on loopback.
  Native Codex authentication was verified and a read-only turn returned
  `CODEX_NATIVE_AUTH_OK`; the TUI also connected to the Desktop-owned backend
  and saw the same persisted sessions. A follow-up task explicitly requesting
  a one-line README edit produced a completion response without a tool call or
  approval, but no edit was applied and the disposable repository remained
  unchanged. Therefore this release does not
  add current packaged edit/approval evidence; repeat that path in an unlocked
  interactive Desktop/TUI session before claiming it. The sanitized receipt is
  in [`hornero-packaged-acceptance-2026-11-28.json`](desktop/evidence/hornero-packaged-acceptance-2026-11-28.json);
  detailed local artifacts remain in the isolated validation cache. The release
  manifest marks macOS unavailable, so website and Homebrew stay on the latest
  release with complete macOS assets until a new verified cross-platform
  release exists.

- Current distribution synchronization on 2026-11-27 is verified for the
  immutable `v0.114.1-next.0` release from source `f812b4e4`. Website PRs #251
  and #250 merged as `4d5621ec` and `b9cd79df`; production CI passed and the
  live downloads page serves the new version plus explicit macOS
  non-notarization/Gatekeeper and Windows SmartScreen warnings. Homebrew PR #91
  merged as `f68b5b82` with both casks at `0.114.1-next.0`. AUR PR #96 merged,
  then publisher workflow `46076130681` verified checksums, install-tested the
  exact approved packages, published them, and confirmed RPC reports
  `0.114.1.next.0-1` for CLI and Desktop. Desktop installers remain unsigned
  and macOS is not notarized. This distribution evidence does not replace
  installing and validating the current package on HorneroOS.

### Optional cozy World (#693)

- The packaged Linux preview `v0.105.0-next.0` was installed side-by-side on
  HorneroOS and launched through its extracted AppDir because this host denies
  AppImage FUSE mounting. Its top-down pixel-art World rendered nine real
  destinations; no session or productivity activity was fabricated. A
  separate isolated profile also opened the World with real temporary sessions.
  Screenshots are retained under `~/.cache/veasel-validation/`.
- On 2026-11-26, the published `v0.106.1-next.0` AppImage was downloaded and
  SHA-256 verified against its release manifest before extraction. Its packaged
  Desktop launched with a throwaway HOME, data directory and workspace. The
  Cozy Valley at 1440×900 and Cyberpunk City at 1024×640 were rendered and
  visually reviewed; the map composition and pixel scaling are coherent at
  both sizes. Screenshots are retained in
  `~/.cache/veasel-validation/v0.106.1-next.0/`. This isolated
  profile had no authenticated providers or active sessions, and its runtime
  detail queries were unavailable. It proves packaged launch and visual
  framing only, not the daily-driver journey or live-agent display.
- PR #836's authentic runtime-data projection and #837's authenticated health
  readiness fix are merged. PR #837 merged as `83434b48`; its full exact-branch
  CI passed on Linux, macOS, and Windows. The earlier Linux HTTP/persistence
  smoke failure on #836 is historical and was fixed by #837. The packaged
  `v0.106.3-next.0` source includes both changes. Exact-main CI on that release
  source commit `ceed8b1f` passed in run `45810498477`; scheduled main CI run
  `45838887847` also passed.
- On 2026-11-26, the packaged `v0.106.3-next.0` Desktop launched fullscreen on
  HorneroOS with fresh isolated backend data and an Electron profile. The real
  Codex CLI provider (`0.172.0`, `gpt-6.2-sol`) returned the requested `PASS`
  for a no-tools turn. Repository file-read attempts then failed with a
  provider storage-quota error, so no real repository edit was completed.
  The 1920×1080 World screenshot shows the Cozy Valley top-down pixel-art map
  with 15 real destinations and the honest banner that unavailable live
  runtime details are omitted; it is retained at
  `~/.cache/veasel-validation/v0.106.3-next.0/packaged-world-fullscreen.png`.
  This is visual and provider-response evidence, not clean live-session
  acceptance or a publishable unqualified Desktop screenshot.
- On 2026-11-27, packaged TUI `v0.111.0-next.0` reached a real Codex file-edit
  approval in `ask` mode, but the approval payload contained no patch. The
  request was explicitly denied; the fixture workspace remained unchanged.
  The sanitized receipt is retained outside the repository at
  `~/.cache/veasel-validation/acceptance-v0.111.0-next.0/tui-approval-denial.json`.
  A second run on 2026-11-27 used the official immutable `v0.114.0-next.0`
  standalone TUI and CLI/runtime release assets in a fresh temporary HOME,
  data directory, loopback port, and disposable Git repository. SHA-256 checks
  matched the release manifest. The packaged TUI discovered installed
  `codex-cli 0.172.0` authenticated with ChatGPT, used `gpt-6.2-sol` in `ask`
  mode, displayed a non-empty exact Bash proposal in its live review, and
  approving it completed a real repository edit. Independent filesystem and
  Git checks confirmed the exact added README line, one insertion, and a clean
  `git diff --check`. The subsequent rejection attempt cancelled its turn
  before a denial outcome could be observed; rejection semantics remain
  unverified in this packaged real-provider journey. Temporary copied native
  authentication and API-token files were removed during teardown. This proves
  one approved packaged TUI coding edit, not installed Desktop parity or full
  daily-driver acceptance.
  Merged PR #860 adds bounded correlation of Codex v2
  `item/fileChange/patchUpdated` snapshots to approval by exact thread, turn,
  and item IDs, and denies malformed, stale, missing, or oversized snapshots.
  That change is in main but is not yet included in the published `v0.114.1-next.0`
  package; a repeat packaged approval and rejection review against a release
  containing it remains required.
- On 2026-11-27, the locally built AUR `0.114.1.next.0-1` CLI and Desktop
  packages passed metadata/dependency inspection and their package-file hashes
  were recorded in
  `~/.cache/veasel-validation/acceptance-v0.114.1-next.0/aur-packages-local-probe.json`.
  System installation on HorneroOS is still blocked: the Codex execution
  environment sets `NoNewPrivs=1`, and `sudo pacman -U` is rejected before
  package installation. The Desktop package was extracted to a disposable
  cache directory and launched under a bounded user systemd scope with a fresh
  HOME, data directory, and loopback port. Its authenticated backend health
  reported `0.114.1-next.0`; `/v1/providers/cli` found Codex `0.172.0` signed in
  through ChatGPT and detected Claude Code, OpenCode, and Muse. The native
  Electron window was not available to this session's UI capture surface, so
  renderer inspection through a browser is not counted as Desktop UI
  acceptance. The extracted `0.114.1-next.0` TUI then selected that native
  Codex runner in `ask` mode and completed a real read-only turn against this
  repository; its operation completed, the recorded workspace-edit count was
  zero, no approvals remained pending, and the repository status matched its
  pre-turn state. This advances TUI/provider acceptance, but does not replace
  system installation or the full Desktop edit/review/approval/recovery
  journey.
- The World remains optional and is not evidence of daily-driver completion.
  Focus/TUI session parity, provider authentication recovery, cancellation,
  packaged-session recovery, and cross-platform acceptance remain open under
  [#550](https://github.com/veasel-labs/veasel/issues/550). On this host, the
  installed Codex authentication completed a real isolated read-only acceptance
  turn. Claude’s UI reported an authenticated MAX account but the provider
  rejected its revoked OAuth token; Cursor is detected but is not yet
  launchable through Veasel. No credentials were changed as part of acceptance.
- Keep the World off by default and as a projection of actual Veasel sessions,
  jobs, and destinations only. Before reusing any upstream sprite, record its
  exact source revision, license, and attribution; exclude assets that cannot
  be verified for compatible commercial/open-source use. Finish the #693 visual
  review at compact window sizes and high zoom, including reduced-motion
  behavior, after Focus/TUI state parity is proven.

### Durable goals and worker coordination

- [x] Admit and project the portable Goal v2 permission contract while
  preserving v1 behavior. Veasel validates each task's requested effects are
  within the Goal ceiling and persists/projects the declarations; source
  compatibility is recorded in
  [`compatibility/agent-toolkit-goals-v2.md`](compatibility/agent-toolkit-goals-v2.md).
- [ ] Intersect Goal v2 declarations with runtime policy and enforce the
  resulting effects during execution. V2 dispatch remains fail-closed before
  claims, worktrees, or sessions until this enforcement exists.
- [x] Add Veasel-specific, authenticated admission, listing and manifest replay for portable goals.
  Admission records preserve the declared scope and survive restart.
- [x] Implement authenticated read-only repository identity preflight for
  local roots and scoped paths (PR #830). The result remains point-in-time
  diagnostic evidence and must be revalidated by any future dispatcher.
- [x] Revalidate repository identity, exact base SHA, and scoped paths on each
  task dispatch before claiming an attempt or creating its worktree/session.
- [x] Resolve dispatch runner IDs through the local provider protocol and
  permission registry, and reject unknown verifier IDs before claiming work.
  The `review` and `independent-review` verifier IDs are declarative preflight
  identities only in this slice: no verifier is executed and no receipt is
  produced.
- [ ] Probe real runner readiness/authentication and persist exact runner and
  verifier identities/versions on attempts. Execute a separate verifier and
  enforce policy ceilings, provider-turn reservations, per-attempt deadlines,
  wall-clock budgets, and worker leases/fencing before promoting task state.
- [x] Persist per-task status and attempt history, initialize it idempotently,
  and atomically claim only dependency-ready tasks within the goal-wide attempt
  budget (all tasks and retries count). Classify claims with missing, exited,
  or unverifiable owner identity as uncertain and never replay them.
  This state-only groundwork landed in #835; it does not dispatch work. PR #840
  is merged into `main` at `495f57cb`; it links claimed attempts to the existing
  operation lifecycle with fencing tokens and goal-specific events. It still
  does not launch workers.
- [x] Link claimed attempts to the existing operation lifecycle (PR #840).
  Registered runner/verifier ID preflight now precedes claims and worktree
  creation; policy enforcement, verifier execution, receipt persistence and UI
  remain separate milestones.
- [x] Prepare an isolated, clean worktree for each claimed task at its exact
  admitted full base SHA (PR #841, merged at `22574497`). The implementation
  adds fail-closed checkout revalidation, repository-config refusal, collision
  and symlink checks, durable attempt/worktree identity, and uncertain recovery.
  It does not launch an agent or expose a public dispatch path; dispatch
  acceptance gates below remain incomplete.
- [ ] Surface goals, review requests and evidence in TUI and Desktop. Run
  progressive concurrency acceptance with live agents and independent review.
- [x] Integrate the authenticated deterministic task projection (PR #831). It
  returns dependency-ordered metadata with durable status and
  attempt history; it does not schedule or launch workers. Runner/verifier
  resolution, dispatch and UI remain separate milestones.

### Milestone 1 — functional foundation (complete locally)

- [x] Initialize the local product repository, license, agent contract, and
  architecture plan.
- [x] Inspect local VSL/VTL, V compiler/stdlib, LangChainV, agent-toolkit,
  agentic-harness, agentic-workstation, and requested agent references; record
  reusable practices in [`RESEARCH.md`](RESEARCH.md).
- [x] V HTTP server with health and capability endpoints.
- [x] SQLite migration ledger and transactional session create/list/get behavior.
- [x] Durable, replayable SSE event stream with cursor validation.
- [x] OpenTUI terminal client connected to the server; Solid is the default.
- [x] Solid P0 shell + composer (`tui/src/solid/`, `testRender`).
- [x] Solid default cutover: `bun run start` + standalone `build:standalone`
  use `solid/main.tsx` / `LiveApp` (loopback HTTP session loop + SSE); classic
  shell retired to `classic-main.ts` / `start:classic`.
- [x] Solid composer `/` `@` `$` autocomplete dropdown (classic matchers,
  Tab/Enter/Esc/arrows); live workspace Skills and path catalogs load from the
  loopback API/filesystem, with rendered tests for cursor movement and suffix
  preservation.
- [x] Solid session transcript on `scrollbox` with sticky follow-tail,
  `transcriptSegments` tone rendering, and `testRender` coverage (long scroll,
  streaming append, 80×30); LiveApp loads and refreshes transcript history via
  the loopback API.
- [x] Solid dialog host + Ctrl+P command palette (`solid/ui/dialog.tsx`,
  `solid/component/command-palette.tsx`) wired to slash/help/theme-cycle/
  session-list stubs; `testRender` for open/close, filter, keyboard select, Esc.
- [x] Solid tool/activity grouping on the transcript (`solid/activity-group.ts`):
  consecutive tool roles collapse into mint activity groups with
  running/done/error status, expand/collapse via **Ctrl+G** (or click / palette
  `veasel.activity.toggle`); pure helper tests + `testRender` at 80×30.
- [x] Solid reviews / diff / approvals overlay (`solid/reviews.ts`,
  `solid/component/review-panel.tsx`): pending file/shell/MCP queue with
  legacy `reviewHotkey` bindings (a/x/A/X/Space/]/[/n/p/{/}/v),
  `formatReviewDiff` / shell / MCP formatters, OpenTUI `<diff>` split when
  toggled; **Ctrl+R** + palette `veasel.reviews.open`; fixture demos +
  `testRender`; Solid is the default entry (`classic-main.ts` retired).
- [x] Shared dialog geometry and result budgets adapt selectors and the
  command palette to terminal size. Compact layouts retain search, selection,
  and match counts, and command rows support mouse activation. Rendered tests
  cover 32×12, 40×16, 80×24, 120×40, resizing, keyboard, and mouse input.
  This does not establish responsive coverage for every product dialog.
  toggled; **Ctrl+R** + palette `veasel.reviews.open`. LiveApp loads and
  decides reviews through the HTTP API. The panel waits for confirmation,
  retains failed items with inline errors, blocks duplicate submissions while
  waiting, and restores composer focus on close. Loopback HTTP and rendered
  keyboard tests cover failures, partial batches, and late completion after
  dismissal; these tests do not replace cross-platform interactive validation.
- [x] Reactive builtin theme ownership for Solid components and overlays.
  Theme changes recolor the transcript, composer, dialogs, notifications, and
  diff views without remounting local interaction state. Rendered-color tests
  verify draft retention and isolation between application roots.

- [x] Solid toast host (`solid/ui/toast.tsx`): non-modal mint notices with
  queue, hover-pause, click dismiss/activate; palette `veasel.toast.demo`;
  wired for theme/activity/review cues; `testRender` coverage.
- [x] LiveApp turn cancellation through Ctrl+X or the command palette uses
  the originating session and operation ID, waits for server confirmation, and
  reports cancellation errors without pretending the operation stopped.
  Cancelled, failed, and uncertain completions retain their distinct status.
  Loopback HTTP/SSE tests exercise keyboard cancellation across session tabs.
- [x] LiveApp isolates pending composer text and attachments by session during
  the current TUI process. Session switching updates project context for file
  completion and relative attachments; submitted text is cleared consistently.
  Real LiveApp keyboard/HTTP tests verify that session B does not submit A's
  pending attachment. Drafts now also persist across TUI restarts in
  `~/.local/state/veasel/session-drafts.json` (0600, workspace-scoped keys,
  50-session cap, debounced saves while typing), so reopening a session
  restores its pending text and attachments.
- [x] LiveApp history responses are scoped to the current session visit.
  Late success/error responses cannot replace a newer session view, including
  A → B → A navigation. Older-page responses are discarded after navigation or
  another history update. Loopback HTTP tests exercise actual LiveApp keyboard
  navigation with delayed responses; cross-platform manual checks remain open.
- [x] Solid session list + rename dialogs (`session-list-dialog.tsx`,
  `session-rename-dialog.tsx`): filter via `session-list.ts`, digit jump,
  `r` rename (dialog `push`/`pop`), `n` create stub when filter empty; palette
  `veasel.session.list`; fixture demos + `testRender`.
- [x] Solid dialog primitives (`dialog-select`, alert/confirm/prompt/help +
  `DialogLayout`) and product dialogs (theme list, model favorites/recents,
  stash, error details, shell output, MCP servers, skills) with palette
  commands + `testRender`.
- [x] Focused V test, TUI typecheck, interactive Linux smoke and reproducible API smoke.
- [x] Initial OpenAPI contract and documentation.

### Milestone 2 — first real coding agent

- [x] OpenAI-compatible, Anthropic, and Gemini provider adapters with bounded SSE streaming, incremental durable assistant events, TUI rendering, and complete response/tool-call aggregation.
- [x] SQLite-backed session chat history and a TUI conversation composer.
- [x] Persist user/assistant exchanges atomically and restore recent history when reopening a session.
- [x] Serialize turns per session and cap concurrent provider requests with a bounded semaphore.
- [x] Reject provider work immediately with `503` and `Retry-After` when all provider slots are occupied, keeping overload from accumulating unbounded waiting requests.
- [x] Add UUID operation IDs and explicit cancellation endpoints, make queued per-session turns cancellable, enforce a two-minute turn deadline, pass context deadlines into all provider transports, and expose Escape cancellation in the TUI. The provider slot remains reserved until the blocking transport finishes its bounded cleanup.
- [x] Restore queued/running/cancelling operations when reopening a Solid TUI session, retaining submission order even when creation timestamps tie. Events received during recovery supersede stale snapshots (including missing rows); older events do not override newer server states. Uncertain outcomes retain an inspect-before-retry warning, and the client never replays a provider operation.
- [x] Abort provider SSE body progress as soon as turn cancellation is visible,
  including non-2xx and status_code-0 progress callbacks, and re-check the turn
  context after `http.fetch` returns. True socket close before any progress
  callback remains limited by the pinned `net.http.fetch` API (no external
  cancel handle).
- [x] Retry transient provider failures inside the turn with bounded,
  deterministic backoff so a shared upstream hiccup no longer fails the whole
  operation: connection-level failures and HTTP 408/425/429/5xx get up to two
  identical retries (500ms, 2s) while the provider slot stays held. A retry
  never runs after a request delivered any text delta (no duplicated output),
  never crosses the request deadline, always yields to cancellation, and
  never replays `provider_busy`/`app_shutting_down` local slot errors or
  permanent client errors (401/403/404). Anything not classified transient
  keeps the exact fail-closed behavior and durable error reporting. Covered
  by local OpenAI-compatible fixtures (500→500→success, 429→success,
  401→single attempt, connection-refused dial with the pinned backend's
  socket-error wording), a classifier unit test with platform errno tables,
  and retry-loop unit tests proving text already delivered is never replayed.
- [x] Honor provider `Retry-After` delta-seconds and HTTP-date headers on the
  shared streaming path. Typed internal error metadata carries the delay
  without exposing the raw header in durable errors. Use the longer of the
  server delay and deterministic backoff, reject retry windows beyond the
  turn deadline immediately, and preserve cancellation, attempt limits,
  no-replay-after-text, and permanent-error exclusions. Invalid headers retain
  deterministic backoff; numeric overflow cannot shorten the wait.
- [x] Add provider-native tool calls for OpenAI-compatible, Anthropic, and Gemini with a bounded read-only tool loop.
- [x] Expose bounded read-only workspace list/read/search operations over the API, with canonical-root containment and symlink-safe traversal.
- [x] Connect read-only workspace tools to provider-native calls; treat file content as untrusted and enforce per-tool, round, call-count, and aggregate-result limits.
- [x] Size the per-turn budget for real multi-file tasks: 24 provider rounds / 48 tool calls (was 6/12, which failed an end-to-end fixture task with `agent tool call limit reached` before any edit was proposed). Exceeding either budget now ends the turn with the existing durable tool-budget summary instead of failing the operation; the identical-repeat tracker remains the runaway guard.
- [x] Execute contiguous workspace list/read/search calls in a provider round
  concurrently as ordered waves, with skill load/read, edits, shell, and MCP as
  sequential barriers. Preserve provider result order and suppress duplicate
  file reads across waves.
- [x] Let models request bounded, one-based line ranges from a workspace file, with line-numbered evidence, a 200-line/32 KB result cap, and range-aware duplicate-read suppression. Range and search scans avoid allocating every source line; mixed CR/LF endings and UTF-8 truncation remain covered. Only successful, permitted reads enter the duplicate cache, with collision-safe identities and invalidation at mutation barriers.
- [x] Generate bounded single-file diffs, persist proposals, require explicit durable approval, reject stale snapshots, and recover interrupted applications without replay.
- [x] Add permissioned shell execution with explicit, durable approval. The
  TUI requires opening the exact command, working directory, and timeout before
  approval; execution limits and recovery behavior are documented in
  [`SHELL_COMMANDS.md`](SHELL_COMMANDS.md).
- [x] Deliver bounded SSE text streaming for OpenAI-compatible, Anthropic, and Gemini providers through durable API events and the TUI; aggregate complete responses and provider tool calls.
- [x] Add opt-in `Prefer: respond-async` session turns so long model calls and human MCP approvals do not occupy an HTTP request worker; persist the operation as `queued` with request payload before accepting, claim to `running` in a worker, expose status/list/cancel for reconnect, and commit successful history, operation state, and terminal events atomically. Queued jobs resume after restart; claimed `running`/`cancelling` work is classified as `uncertain` and never replayed.
- [x] Add `veasel run` for non-interactive session turns using the shared server, provider, and agent runtime; persist and continue sessions, emit machine-readable JSON, and request cancellation on timeout. Default edit, shell, and MCP approvals remain intact.
- [x] Add an explicitly opt-in autonomous path for isolated benchmark tasks. The running server must opt in separately; ordinary CLI/TUI approval behavior remains unchanged. Autonomous file edits and shell commands retain durable proposal/result records, shell subprocesses receive an allowlisted environment, and MCP sessions are rejected. Autonomous shell is fail-closed OS-sandboxed: Linux Bubblewrap (read-only host, writable workspace, hidden home/removable/runtime, isolated network, allowlisted env), macOS Seatbelt when `/usr/bin/sandbox-exec` is present (allowlisted env, network denied), and Windows AppContainer + Job Object when available (network denied, allowlisted env). Platforms without that backend refuse to start a process. Stdio MCP remains outside this sandbox.
- [x] Add a graduated execution permission policy (`ask` | `auto-edit` | `sandbox-auto`) with allow/deny/ask decisions bound to those OS sandboxes. `autonomous: true` maps to `sandbox-auto`. Non-interactive turns map ask→deny. Auto-edit requires `VEASEL_ALLOW_AUTO_EDIT=1` (or autonomous allow); sandbox-auto still requires `VEASEL_ALLOW_AUTONOMOUS_EXECUTION=1`. MCP stays deny under sandbox-auto and ask/deny otherwise (never auto-apply). Capability `agent.execution_policy` (+ `.auto_edit` / `.sandbox_auto` when server-enabled).
- [x] Wrap manually approved shell commands in the platform OS sandbox by default (`VEASEL_SHELL_SANDBOX` unset/invalid = `require`; `auto`/`off` also refuse unless the explicit `VEASEL_SHELL_ALLOW_UNSANDBOXED` opt-in is set). Linux uses Bubblewrap, macOS Seatbelt, and Windows AppContainer + Job. Capabilities are true only when the wrap will run; `require` fails closed when the backend is missing. Network is denied by default for shell. Approval remains mandatory.
- [x] macOS Seatbelt parity for approved shell via `/usr/bin/sandbox-exec` only (`shell.sandbox.seatbelt` when wrap will run; shared `VEASEL_SHELL_SANDBOX` / `VEASEL_SHELL_SANDBOX_NETWORK` knobs; fail-closed `require`).
- [x] Windows Job Object wrap for approved shell (kill-on-close + active-process/memory caps; shared sandbox knobs; fail-closed `require`).
- [x] Windows AppContainer deepening for approved shell (`shell.sandbox.windows` only when AppContainer + Job Object wrap will run; workspace ACL grant; network deny by default via missing capability SIDs, `VEASEL_SHELL_SANDBOX_NETWORK=allow` adds well-known network SIDs; not Codex WFP helper-service / LPAC).
- [x] Complete an end-to-end coding task against a disposable fixture workspace for OpenAI-compatible, Anthropic, and Gemini providers: propose and inspect a greeting implementation, prove the workspace stays unchanged before approval, approve the diff, run its V test, and verify rejected or unreviewed edits and shell effects do not occur (`scripts/api-smoke.sh`).

### Milestone 3 — persistent execution

- [x] Persist async session turn status before accepting the request, expose a
  session-scoped status resource for reconnecting clients, atomically commit
  terminal success with chat history, and classify active work as `uncertain`
  after restart without replaying provider calls or tool effects.
- [x] Durable queued jobs and worker execution across server restarts, plus
  bounded terminal operation retention (200 per session) and bounded session
  event retention (5,000 per session, FIFO by event id) on the streaming
  assistant-delta path and after committed chat exchanges so reconnect
  replay stays finite. `Prefer: respond-async`
  persists `queued` + request JSON, workers claim to `running`,
  `GET /v1/sessions/{id}/operations` lists state, and startup resumes only
  `queued` rows after validating request JSON/content and that the session
  workspace directory still exists (missing workspaces fail closed as
  cancelled without claim). At most 32 `queued` rows are retained per session
  (`503` + `Retry-After` when full). Claimed `running`/`cancelling` work still
  becomes `uncertain` and is never replayed (provider/tool effects may already
  have started).
- [x] Capture provider-reported token usage from all four adapters in opt-in
  ATIF `final_metrics`. USD cost uses a pinned Models.dev-derived schedule for
  curated models (`sessions.usage.cost` when present); unmatched models stay
  `unavailable`.
- [x] Opt-in `veasel run --trace-file` export of successful turns as ATIF v1.8,
  including the current prompt, provider model responses, tool-call arguments,
  and tool observations. Collection is disabled unless a trace path is supplied.
- [x] Persist partial trajectories on failures/cancellation (partial
  steps are stored with a `failed`/`cancelled` outcome and returned by the
  operation result endpoint when trace collection was enabled); add provider
  usage/cost metadata only when adapters return authoritative values (usage
  done: all four adapters report token counts, aggregated into ATIF
  `final_metrics`; cost from pinned schedule when models match); redact
  credentials from trace content (done: at ATIF encode time, sensitive
  environment values, credential token shapes and credential-named fields in
  text and structured arguments are replaced with `[REDACTED]`, marked with
  `extra.redaction: "credentials"`; source content remains by design). Linux CI validates a deterministic live-provider
  fixture trace against Harbor 0.24.0 at pinned revision
  `dc933be707feafbb9efcdf092cb8a0e391332617`.
- [x] Implement a custom Harbor 0.24.0 `BaseInstalledAgent` for exact Linux
  x86_64 releases, checksum verification, supported provider mapping,
  bounded headless execution, and ATIF trajectory export. Unit tests run
  against Harbor's published 0.24.0 package and trajectory model.
- [x] Exercise the adapter end-to-end through `harbor run` in a disposable
  task environment using a deterministic local provider. The checked-in smoke
  fixture completed one trial with reward 1.0 and a Harbor-validated four-step
  ATIF v1.8 trajectory. This is adapter plumbing evidence, not a benchmark
  score. Do not start a paid benchmark until a budget is authorized.
- [x] Harbor adapter: accept `openai-responses` (and openai-family overrides),
  forward provider-reported usage/cache counters into agent metadata when
  `veasel run --json` reports them; cost stays unavailable. Pin:
  `docs/compatibility/harbor.md`.
- [ ] Prepare the Harbor upstream design discussion and contribution only after
  following its current policy, including the required human-authored first and
  final PR drafts.
- [x] Add bounded, cursor-paginated session chat history while retaining the
  latest-100 default response for existing clients.
- [x] Recovery classification; require human intervention for uncertain effects.
  Operations, shell commands and MCP calls interrupted mid-flight are marked
  `uncertain` (never replayed) and surfaces instruct the user to inspect
  workspace state before continuing; durable single-use approvals are recovered
  after restart (`main_test.v`: restart/uncertain cases for shell, MCP, edits
  and session operations).
- [x] Persist provider-reported token counts on completed session operations and
  expose them on operation status/result, `session.turn_completed` events,
  synchronous ChatExchange responses, the TUI status line, and `veasel run`
  JSON. Counts are omitted unless an adapter set `usage.reported`. Session cost
  is USD only when every reported turn matches the pinned schedule.
- [x] Delete a session with `DELETE /v1/sessions/{id}`: chat history, events,
  and cascade-dependent session state are removed; workspace files on disk
  are never touched. Missing sessions return 404.
- [x] Aggregate those reported totals per session on `GET /v1/sessions/{id}/usage`
  and surface them through the TUI `/usage` command without inventing rates.
  The same reported-only aggregation is available across all sessions on
  `GET /v1/usage` (`sessions`, turn counts, token/cache/reasoning totals and
  the pinned-schedule cost label); LiveApp Home Status exposes a compact
  aggregate of those counters even without an active session. The searchable
  TUI `/usage` dashboard groups durable counters by provider and model across
  sessions. The aggregate query prices each provider/model group once while
  retaining per-turn cache validation. Each model group also reports how many
  completed turns supplied cache and reasoning counters, so partial provider
  metadata is visible in the dashboard.
- [x] Fork a session with `POST /v1/sessions/{id}/fork`: the chat history is
  copied under a new id (title suffixed ` (fork)`) so an alternative direction
  can be explored without losing the original conversation. Operations, usage,
  workspace edits, and tool state stay with the source session.
- [x] Persist provider-reported prompt-cache counters (`cache_read_tokens`,
  `cache_creation_tokens`) when adapters see provider cache fields; expose them
  on operations, turn completion events, ChatExchange, session usage, TUI
  `/usage`, headless JSON/stderr, and opt-in ATIF `final_metrics`. Capability
  `sessions.usage.prompt_cache` advertises accounting only—no invented savings.
  Request-side Anthropic markers are a separate capability
  (`provider.anthropic.prompt_cache`). Field mapping pin:
  `docs/compatibility/prompt-cache-accounting.md`.
- [x] Theme the OpenTUI shell to the mint product look (charcoal panels, mint
  accents, LOCAL cue, session markers) and let operators switch among mint,
  ember, slate, mono, aurora, day, and contrast via `/theme`, with the choice
  persisted under `~/.config/veasel/tui-theme` (override with `VEASEL_TUI_THEME`).
  Custom themes load from `~/.config/veasel/themes/*.json` and
  `<workspace>/.veasel/themes/*.json` (optional `extends` builtin id);
  `/theme reload` rescans without restart and `/theme open` creates/shows
  those directories.
- [x] TUI `/map` shows the extractive workspace repository map with measured
  UTF-8 bytes, bytes/4 bound, ranked paths, and an optional ranking hint.
  Help documents Windows AppContainer alongside Bubblewrap/Seatbelt.
- [x] A durable usage/cost dashboard beyond per-session reported tokens and
  opt-in ATIF `final_metrics`. `/usage` now browses durable provider/model
  groups across sessions with reported counters and pinned-schedule cost labels;
  `/status` remains the session/model/connection snapshot.
- [x] Request-side Anthropic prompt-cache markers: default ephemeral
  `cache_control` (top-level automatic + system-block breakpoint), opt-out /
  `1h` TTL via `VEASEL_ANTHROPIC_PROMPT_CACHE`, capability
  `provider.anthropic.prompt_cache` distinct from accounting
  `sessions.usage.prompt_cache`. Fixture evidence: `provider_cache_test.v`;
  pin: `docs/compatibility/prompt-cache-accounting.md`. Does not invent hit
  rates or USD savings.
- [x] Request-side OpenAI `prompt_cache_key` (and optional
  `prompt_cache_retention` for `24h` / `in_memory`) on Chat Completions
  (`openai`) and Responses (`openai-responses`) via
  `VEASEL_OPENAI_PROMPT_CACHE` / `VEASEL_OPENAI_PROMPT_CACHE_KEY`, capability
  `provider.openai.prompt_cache` distinct from accounting. Not applied to Meta
  or generic openai-compatible gateways. Fixture evidence:
  `provider_cache_test.v`; pin: `docs/compatibility/prompt-cache-accounting.md`.
- [x] Request-side Gemini explicit cache: emit `cachedContent` on generateContent
  when `VEASEL_GEMINI_CACHED_CONTENT` names a resource (`VEASEL_GEMINI_PROMPT_CACHE=off`
  disables); capability `provider.gemini.prompt_cache` only when configured.
  Create/expire are explicit helpers (`create_gemini_cached_content` /
  `expire_gemini_cached_content`) and are never called on the turn path;
  fixture-tested over loopback HTTP plus create-body encoding.
  Pin: `docs/compatibility/prompt-cache-accounting.md`.
  Keys do not invent hit rates; hits remain provider-reported.

### Milestone 4 — extensibility

- [ ] Complete the typed tool and provider interfaces, safe Git/worktree APIs,
  and versioned agent definitions. **Deferred past Build Board READY (2026-10-15):**
  git/worktree APIs already shipped; a meaningful typed-tool/provider or
  versioned-agent-definition slice does not fit ≤2 PRs without a larger design
  spike, so keep this open rather than partial scaffolding. Workspace edit
  propose/apply already refuse when well-known git lock files are present under
  the checkout `.git` directory or a linked worktree `gitdir:` path
  (`workspace_edits.v`). Read-only worktree listing is available via
  `GET /v1/sessions/{id}/workspace/git/worktrees` (capability
  `workspace.git.worktrees`, filesystem-only). Create/remove use
  `POST`/`PATCH`/`DELETE` on the same path with argv-only `git worktree
  add|lock|unlock|remove` (bounded timeout; lock-aware; absolute paths).
  Headless `veasel worktrees list|add|remove|lock|unlock|prune` drives the same
  session API. Listing reports `missing` for stale linked checkouts; `POST`
  with `prune: true` runs argv-only `git worktree prune`.

- [x] Local Agent Plugins host READY (portable format + install UX). Directory
  loading, manifest and Skill validation, MCP stdio/Streamable HTTP,
  `PLUGIN_DATA`, placeholder expansion, failure isolation, and per-call MCP
  consent are CI-gated with the spec-derived fixture corpus. Operator-managed
  local package links use `/v1/plugins/links` and capability `plugins.links`.
  Solid TUI supports `/plugin add [--replace] <absolute-path>` with an
  interactive path prompt and explicit replacement confirmation, plus
  `/plugin remove <name>` with confirmation. Links ship with a durable
  `$VEASEL_DATA_DIR/plugin-links.json` sidecar (restore missing symlinks on
  list; optional `replace`) and validated
  package summary fields for install UX; they do not fetch remote packages.
  Remaining open:
  remote marketplace, upstream cross-implementation fixtures (none published at
  the pinned revision), OAuth DCR (deferred), legacy HTTP+SSE.
  Operator-configured MCP servers support user scope, project scope
  (`<workspace>/.veasel/mcp-servers.json`), and read-only project-import of
  portable `.mcp.json` / `.cursor/mcp.json` via `/v1/mcp-servers`, headless
  `veasel mcp add|remove|enable|disable` with optional `user|project`, and
  capability `mcp.servers.configured`; the default Solid TUI lists these
  servers with `/mcp` and sets session trust with `/mcp trust|untrust`, while
  every tool call still uses the per-call review panel. Trust reuses
  `configured/<name>`. Precedence: project > project-import > user. The
  client namespace `com.veasel.code` records an optional `display_name` and
  whether its directory stays inside the package; it does not read that
  directory.   Named Streamable HTTP credentials are available via `/v1/mcp-credentials`
  (`mcp.credentials`). Stdio emits `notifications/cancelled` when a turn is
  cancelled mid-call; Streamable HTTP cancels mid-body via progress callbacks,
  re-checks cancel after fetch returns, and aborts on first progress bytes after
  a slow TTFB. True socket abort before any progress callback is a pinned
  `net.http` hard limit (no external cancel handle); residual documented in
  [`compatibility/http-cancel-limits.md`](compatibility/http-cancel-limits.md).
  Streamable HTTP 401 responses parse WWW-Authenticate Bearer challenges
  including RFC 9728 `resource_metadata`, then best-effort fetch protected-
  resource metadata and the first authorization server's RFC 8414 metadata
  (issuer/authorize/token endpoints) without forwarding MCP headers; GET
  notification streams append SSE `message` events into a dedicated
  notifications queue (not RPC pending) with mid-stream cancel, and trusted
  HTTP connects best-effort listen after initialize.   Authorization-code + PKCE S256 authorize URL construction, loopback
  redirect_uri validation, callback parsing, token exchange, owner-only
  pending-session persistence, writing `Authorization: Bearer` into named
  `/v1/mcp-credentials` entries, and `POST /v1/mcp-oauth/authorize|complete`
  (capability `mcp.oauth`) are shipped.   A single-shot `127.0.0.1` loopback
  callback listener (`mcp_oauth_listener.v`) captures the browser redirect;
  headless `veasel mcp oauth authorize|complete` (optional `--listen`) is shipped.
  `POST /v1/mcp-oauth/refresh` and headless `veasel mcp oauth refresh` exchange
  stored refresh tokens (owner-only `mcp-oauth-refresh.json`) and rotate
  credential Bearer headers without returning secrets.
  Streamable HTTP transports that reference a named credential with refresh
  metadata auto-refresh once on HTTP 401 and retry that request (not a general
  retry policy; side-effecting retries remain disabled otherwise).
  `DELETE /v1/mcp-oauth/refresh` and `veasel mcp oauth clear-refresh` clear
  refresh metadata; deleting a credential also clears its refresh row.
  Credential views expose boolean `oauth_refresh` without secrets.
  **OAuth Dynamic Client Registration (RFC 7591) is deferred:** authorize already
  requires an explicit `client_id`; AS metadata may advertise
  `registration_endpoint` for operator discovery, but Veasel does not POST
  client registrations. Spike (2026-10-15): PKCE public-client + pre-registered
  `client_id` covers the configured MCP servers we target; DCR adds redirect_uri
  registration attack surface without unblocking a current product path. Revisit
  only if a required authorization server refuses pre-registered clients.
  Plugin skill/MCP component enable/disable is available via
  `/v1/plugins/components`.
- [x] Discover local Agent Plugin Skills, expose metadata through the API,
  persist per-session activation, include bounded instructions as untrusted
  model context, and let the model read bounded resources from active Skill
  directories on demand. This is a partial integration, not a conformance claim.
- [x] Discover standalone `SKILL.md` packages from project and user agent skill
  roots (`.agents`, `.claude`, `.codex`, `.cursor`, `.opencode`, `.gemini`,
  `.pi`, `.qwen`, `.github`, `.copilot`, XDG/CODEX_HOME, and `VEASEL_SKILLS_DIRS`)
  without `plugin.json`, expose `/v1/skills` plus synthetic `/v1/plugins`
  catalog entries, and keep `/skills` / `/skill` enablement on the same
  metadata-first, never-auto-execute path. Headless `veasel skills list`
  reads the discovery API without printing instruction bodies.
- [x] Let the model load a discovered skill body on demand via `agent_skill_load`
  without prior session enablement (OpenCode-style progressive disclosure),
  sample relative resource paths, and read bounded UTF-8 resources for the rest
  of the turn; content stays untrusted and files are never executed. Session
  `/skill on` remains the path for persistent prompt injection.
- [x] Disclose a bounded metadata-only `<available_skills>` catalog (plugin/source
  name, skill name, truncated description) inside the `agent_skill_load` tool
  description at turn start so the model can see discovered skills before load;
  omit the tool when the catalog is empty or every skill component is disabled;
  never embed instruction bodies in the catalog.
- [x] Harden the model skill catalog: closed `plugin_name`/`skill_name` enums,
  optional `<location>`, Codex-style description shrink before omit (~8k char
  budget / 64-entry cap), and omit skills with `disable-model-invocation` or
  OpenCode `metadata.opencode/autoinvoke=false` while keeping explicit load.
- [x] Bound project skill ancestor walks at the git worktree/repo root (`.git`
  directory or gitfile), matching OpenCode/Codex/Pi; non-git trees still use
  the existing ancestor cap.
- [x] Cover Windows `%APPDATA%/opencode/skills` discovery and standalone skill
  junction escape rejection in CI (`$if windows` tests).
- [x] Fail-closed project skill trust: `scope=project` skills stay out of the
  model `<available_skills>` catalog and `agent_skill_load` until the user
  enables them with session `/skill on` (existing POST `/v1/sessions/{id}/skills`);
  user/configured/plugin-package skills keep progressive disclosure. Capability
  `skills.project.trust`.
- [x] One-shot user skill invoke: `POST /v1/sessions/{id}/skills/invoke` queues
  a skill body for the next turn only (cap 8); TUI `/skill run <source>/<skill>`
  and `$source/skill`; capability `sessions.skills.invoke`.
- [x] When a standalone skill source key collides with an Agent Plugin package
  name, expose the standalone source as `standalone-<source>` (with a catalog
  diagnostic) instead of omitting the entire source; load resolves both the
  qualified catalog name and the original discovery source.
- [x] Fail-closed-by-default Linux Bubblewrap wrap for trusted MCP stdio
  (`VEASEL_MCP_STDIO_SANDBOX` unset/invalid = `require`; `auto`/`off` refuse unless the explicit `VEASEL_SHELL_ALLOW_UNSANDBOXED` opt-in is set);
  capability `mcp.stdio.sandbox.bubblewrap` only when wrap will run; network
  shared; PLUGIN_ROOT/PLUGIN_DATA writable; unsandboxed only with the explicit opt-in.
- [x] macOS Seatbelt wrap for trusted MCP stdio under the same
  `VEASEL_MCP_STDIO_SANDBOX` knobs; capability `mcp.stdio.sandbox.seatbelt` only
  when wrap will run; network shared; PLUGIN_ROOT/PLUGIN_DATA writable; unsandboxed only with the explicit opt-in; `require` fails closed without
  `/usr/bin/sandbox-exec`.
- [x] Windows AppContainer + Job wrap for trusted MCP stdio under the
  same `VEASEL_MCP_STDIO_SANDBOX` knobs; capability `mcp.stdio.sandbox.windows`
  only when wrap will run; PLUGIN_ROOT/PLUGIN_DATA ACL grants; network
  capability SIDs always enabled (parity with Linux/macOS MCP); unsandboxed only with the explicit opt-in; `require` fails closed without AppContainer.
  Not Codex WFP/LPAC.
- [x] Persist per-session MCP trust, launch trusted stdio servers or connect
  to trusted Streamable HTTP endpoints with redirects and retries disabled,
  discover bounded tools, route calls through provider adapters, and keep nested
  JSON Schemas intact. Full conformance suite remains open.
- [x] Let operators add standalone MCP servers (stdio or Streamable HTTP) without
  an Agent Plugin package: durable user and project files, read-only import of
  portable `.mcp.json` / `.cursor/mcp.json`, `GET/POST /v1/mcp-servers` and
  `PATCH/DELETE /v1/mcp-servers/{name}` with scope, TUI `/mcp` with
  `user|project`, capability `mcp.servers.configured`, synthetic catalog
  package `configured`, Solid TUI session trust as `configured/<name>`. Per-call approval is
  unchanged. Headless `veasel mcp list|add|enable|disable|remove` manages the
  same scopes via the local API, including `veasel mcp credentials
  list|set|remove` for named HTTP header sets. Named HTTP credentials via
  `/v1/mcp-credentials`. Stdio `notifications/cancelled` on turn cancel is
  implemented; HTTP mid-body cancel via progress callbacks is shipped, with
  post-fetch cancel refusal and first-progress abort after slow TTFB. True
  TTFB-before-any-progress socket abort under pinned `net.http` is a documented
  hard limit ([`compatibility/http-cancel-limits.md`](compatibility/http-cancel-limits.md)),
  not open product work pending a custom HTTP stack.
  WWW-Authenticate Bearer challenge discovery, RFC 9728 protected-resource
  metadata, RFC 8414 authorization-server metadata, OAuth authorize/complete,
  loopback listener, and headless `veasel mcp oauth` are shipped on 401/auth.
- [x] Require durable per-call MCP argument inspection and approval, pause and
  resume the active provider turn, persist rejection and execution outcomes,
  and recover interrupted calls without replay. API smoke proves no fixture
  effect occurs before approval and rejection causes no effect.
- [x] Add locally authored spec-derived fixtures, MCP fixture servers, and a
  public compatibility report. The full conformance gate remains open for the
  gaps recorded in [`compatibility/agent-plugins.md`](compatibility/agent-plugins.md).
- [x] Document the Agent Toolkit consumer contract and verify its catalog,
  session Skill, MCP trust, and per-call approval shapes in
  [`integrations/agent-toolkit.md`](integrations/agent-toolkit.md) and
  [`scripts/api-smoke.sh`](../scripts/api-smoke.sh).

### Milestone 5 — competitive experience

- [x] Make the SolidJS + `@opentui/solid` 0.6.8 LiveApp the standalone TUI
  default. The default migration is complete. Remaining Solid work is product
  behavior and validation, not a pending migration; audit each journey against
  the production HTTP backend and current OpenCode/OpenTUI sources. See
  [`compatibility/opentui-solid.md`](compatibility/opentui-solid.md).
- [x] Configure and persist multiple provider profiles from the TUI; keep API
  keys out of responses and mask them in the input flow.
- [x] OpenCode-style `/connect` credential UX: paste a key, save it locally,
  continue to model discovery; saved profile keys win over environment
  variables for the same provider; `/models` remains the full settings path.
- [x] Suggest slash commands while typing `/` in the session composer: prefix
  and substring filtering, descriptions and argument syntax, Tab to complete,
  arrows to choose, Enter to run commands without arguments, and Esc to dismiss.
  Unknown slash commands are still reported locally instead of being sent to
  the model.
- [x] Deliver a server-owned 210-preset provider catalog and keyboard-navigable TUI
  provider picker with protocol descriptions, environment-key hints, editable
  endpoints, live model discovery, and a local no-key Ollama profile. The picker
  can filter configured credentials, loopback-local endpoints, specialized API
  protocols, and OpenAI-compatible endpoints while preserving text search.
  OpenAI-compatible presets use
  the shared Chat Completions transport; provider-specific auth and SDK features
  remain out of scope until implemented and tested. One hundred seventy-eight
  compatible endpoints are generated from a pinned Models.dev snapshot; see
  [PROVIDERS.md](PROVIDERS.md) and `tools/provider-catalog/`.
- [x] Add Meta Model API and a separate OpenAI Responses preset alongside the
  existing OpenAI Chat Completions profile. Muse/GPT model discovery, streamed
  text and tools, and encrypted reasoning replay work for reasoning-capable
  models; OpenAI reasoning parameters are omitted for unsupported model
  families. `scripts/api-smoke.sh` exercises both OpenAI transports against
  local fixtures. Muse Wonder and Muse Spark advertise a 1,048,576-token
  context window ([Meta model docs](https://dev.meta.ai/docs/models)), while
  Veasel currently limits submitted input to 1 MiB (1,048,576 bytes). Model settings now
  expose a per-provider output budget (16–131,072 tokens); zero selects
  Veasel's 4,096-token default, except Meta, which omits `max_output_tokens`
  from the encoded Responses body so Meta applies its own limit (covered by
  provider encode fixtures). Headless `veasel config model get|set` updates the
  same `/v1/config/model` profiles (including `--max-output-tokens`) without
  printing API keys. Meta counts reasoning tokens in that budget
  ([Meta Responses API](https://dev.meta.ai/docs/protocols/responses)).
  Veasel still does not consume Muse's full advertised 1,048,576-token context
  window. Provider-reported token usage is aggregated into opt-in ATIF
  `final_metrics` (Milestone 3); cost uses the pinned curated schedule when every
  reported turn matches, otherwise `unavailable`.
- [x] Configurable submitted-input byte budget: `VEASEL_MAX_CHAT_INPUT_BYTES`
  raises the 1 MiB default (never lowers it) up to 64 MiB for long-context
  providers; invalid or out-of-range values fall back to the default. The
  resolved limit drives provider message validation, HTTP body bounds,
  headless prompt bounds, queued-operation and turn-record bounds, the agent
  context budget, and compaction pressure, so every layer agrees. This is a
  byte budget, not a token budget: it does not by itself consume a model's
  full advertised token window, and compaction still applies above the
  pressure threshold.
- [x] Model-aware compaction pressure: a curated context-window schedule
  (`tools/model-context/schedule.json`, `[limit] context` values from its own
  pinned Models.dev commit) resolves the active model's window when one is
  pinned. Coverage is every anthropic, openai, gemini and meta model whose
  provider or canonical `models/` TOML declares `tool_call`, text output and
  a `[limit] context` (134 rows including `openai-responses` mirrors; Muse
  Wonder 1.0 resolves to its real 1,048,576-token window). When the
  conservative bytes/4 token bound reaches three quarters of a known window,
  compaction fires with reason `token_pressure` even below the byte and
  message-count thresholds. Unknown models keep the existing thresholds;
  Veasel never invents a window. This is compaction pressure only, not a
  token budget: the submitted-input byte budget above still bounds requests.
- [x] Adaptive session compaction for in-flight provider requests when measured
  UTF-8 payload bytes (or conversation message count) cross a local pressure
  threshold: older turns are replaced with an untrusted extractive summary,
  recent turns stay verbatim, durable SQLite chat history is preserved, and a
  `session.compaction` event records measured bytes before/after plus a
  conservative bytes/4 token bound. This is not a claim of Muse's advertised
  token window.
- [x] Optional session compaction summarizer (`VEASEL_SESSION_COMPACTION_SUMMARIZER=
  extractive|native|llm`): structured native summary or one no-tools LLM
  completion over the bounded extractive digest, with automatic extractive
  fallback on error/empty/growth; capability `session.compaction.summarizer`
  when enabled; events record `compaction_summarizer_mode` and provider usage
  only when reported. Not provider-native compaction APIs; not invented cost or
  percent savings. Study pin:
  [`compatibility/session-compaction-summarizer.md`](compatibility/session-compaction-summarizer.md).
- [x] Aider-style extractive repository map for intelligent context selection:
  deterministic workspace walk, heuristic symbol extraction, mention-weighted
  ranking under a measured UTF-8 byte budget (plus bytes/4 bound), untrusted
  injection into the turn system prompt when useful, `GET
  /v1/sessions/{id}/workspace/map`, capabilities `workspace.repository_map` /
  `session.repository_map`, and `session.repository_map` events. This is not
  tree-sitter/PageRank parity with Aider and does not claim provider token or
  cost savings. Provider-reported prompt-cache accounting and request markers
  are shipped; invented cost/savings remain refused.
- [x] Start or reuse a healthy local backend when `veasel` or `veasel tui` is
  invoked, then open the TUI.
- [x] Cross-platform validation of provider settings and automatic backend
  startup probes in the pinned CI matrix: Linux/macOS/Windows run
  `model_settings_test` / `headless_config_test`; macOS also runs `main_test`
  (including `backend_is_healthy` / `ensure_backend` healthy-reuse); Windows
  keeps `main_test` plus repository-map coverage. Save/discovery also reject
  catalog endpoint placeholders such as `YOUR_ACCOUNT_ID` or `<ACCOUNT_ID>`.
  The packaged interactive smoke now passes on Linux, macOS, and Windows; the
  exact Windows ConPTY run is recorded in
  [`compatibility/tui-interactive-smoke.md`](compatibility/tui-interactive-smoke.md).
- [ ] Multi-agent isolation and orchestration. OpenCode's focused 2026-10-23
  recheck is in [`COMPETITIVE_SOURCE_STUDY.md`](COMPETITIVE_SOURCE_STUDY.md),
  with exact source and test links.
  Design this over Veasel's existing session/durable-operation store: persist
  parent-child ownership; authorize the selected non-primary agent; bound
  nesting, concurrent children, runtime, and result bytes; isolate each child
  workspace; support cancellation; and deliver terminal outcomes once across
  restart. Do not expose a model-callable subagent tool until those lifecycle
  guarantees have focused tests and task-level benchmark evidence.
  The first storage increment adds an idempotent parent-operation/request key,
  atomic child-session ownership, a two-level nesting ceiling, four concurrent
  runs and a 32-run persistence ceiling per parent, a 64 KiB terminal result
  cap, and durable terminal outcome delivery. Claiming an outcome and recording
  its parent-session event commit together; retrying after restart returns the
  same terminal result rather than losing it behind a one-shot claim. The
  startup recovery transaction also emits one parent-session event for each
  durable terminal outcome that remains unclaimed, including children
  classified as `uncertain`; event persistence and the recovered claim commit
  together. A partial covering SQLite index limits this recovery lookup to
  terminal runs whose outcomes remain unclaimed instead of scanning the full
  child-run history at every startup.
  The event contains only the child run ID and terminal status marked untrusted;
  the bounded durable run row remains the source of the result text.
  Replaying the parent turn from these events and fetching the result into model
  context remain separate work.
  An unmerged prototype on `feat/subagent-readonly-worker` adds a synchronous,
  model-callable `subagent_run` path for the two built-in read-only profiles,
  using the parent cancellation context and persisting child usage and outcome.
  After the terminal outcome is durably claimed, it removes the generated
  worktree only if its tracked snapshot, copied untracked files, permissions,
  and ignored-file set remain unchanged. Edited workspaces are preserved, while
  untouched investigations stop consuming the shared 64-worktree limit.
  Local fake-provider end-to-end tests now prove dispatch, child file inspection,
  usage persistence, safe failure delivery, and that the parent turn returns
  when cancelled while a child provider HTTP response remains pending. The
  cancelled child outcome is durable, but its blocking HTTP worker may remain
  until the transport returns: pinned V `net.http.fetch` exposes no public
  handle to close a socket immediately on cancellation. The pinned V
  [`Request.read_timeout`](https://github.com/vlang/v/blob/ffc38ada48df34cbf3aa818c3410ce7fcdef5c1f/vlib/net/http/request.v#L57-L60)
  field comment says SSL is unsupported, but the implementation propagates it
  to `SSLConn.set_read_timeout` in the
  [pinned HTTP backend](https://github.com/vlang/v/blob/ffc38ada48df34cbf3aa818c3410ce7fcdef5c1f/vlib/net/http/backend.c.v#L46-L50).
  Veasel sets the timeout to the smaller of the remaining turn deadline and
  60 seconds; provider progress callbacks also observe cancellation. This
  bounds an idle TLS read but does not close the active socket immediately or
  impose an absolute lifetime on the request. A cancelled worker can therefore
  retain its child provider slot until progress arrives or the idle timeout
  expires. Task-level comparative evidence remains outstanding; lifecycle
  coverage alone does not establish that delegation improves task success or
  efficiency.
  To keep such a worker from occupying every provider slot, delegated workers
  are limited to one active provider call within the existing shared
  four-call process-wide pool. A stalled child can therefore leave three slots
  for ordinary turns; when no child is active, all four slots remain available
  to ordinary turns. This bounds starvation impact; it does not make the
  delegated socket immediately cancellable.
  The storage boundary accepts only the built-in `reviewer` and `explorer` profile
  IDs; both grant read-only
  workspace list/read/search tools. Interrupted running children become
  `uncertain` on restart and are never replayed. This is persistence groundwork
  only. Parent stop now cancels queued children and persists a
  cancellation request for running children so a future worker can observe it;
  a late child result is discarded if that request was committed first. This
  storage-level signal does not itself terminate a provider request or process.
  `subagent_worktree.v` now prepares a separate branch/worktree from staged and
  unstaged tracked changes plus bounded, non-ignored untracked regular files;
  ignored files are excluded, untracked symlinks are rejected, and the parent
  checkout stays unchanged. Child-run creation now reserves an unready row,
  prepares the worktree without holding the SQLite mutex, and marks it ready
  only while its parent operation is still running. Workers cannot claim
  unready rows. A durable start marker lets startup remove cancelled/failed
  worktrees only when the child never began. After a terminal result and
  delivery claim are durable, an unchanged generated worktree is removed while
  the run row, transcript, usage, and outcome remain in SQLite; changed
  workspaces are preserved. The child session returns to its source project
  directory only after successful removal. Startup retries cleanup after
  interrupted delivery. OS-level preparation locks distinguish a crashed
  preparer from one still creating or cleaning the workspace, including across
  store instances.
  Authorizing callers beyond the built-in allowlist, enforceable child runtime
  deadlines, cancellation of the underlying in-flight HTTP request/process,
  parent turn replay, API/TUI integration, and task-level benchmark evidence
  remain required before a model-callable tool is enabled outside this draft.
  The `implementer` profile now has file-only tools; its trusted profile does
  not grant shell or MCP. Issue #642 keeps child commands disabled while the
  platform boundary is incomplete. A Linux-only Bubblewrap primitive can bind
  a canonical strict-descendant directory as writable while the rest of its
  workspace remains read-only, with symlink, parent-escape, and pre-existing
  hard-link rejection in the writable tree. This primitive is not exposed to
  agents: aggregate memory/disk/process limits,
  durable child command lifecycle and review, restart/cancellation acceptance,
  and equivalent macOS/Windows enforcement remain open. Unsupported platforms
  therefore continue to have no child command capability.
- [x] Keep the selected home-screen session inside the sidebar. A longer list
  shows a text position such as `8/20` and omits sessions outside that window.
  Titles and directories are clipped so a narrow sidebar cannot wrap the
  selection off screen.
- [x] A workspace diff review states how many lines were added and removed.
  A diff taller than the terminal pages through the selected hunk with PgDn/b,
  while {/} moves between hunks. The + and - markers stay on visible lines.
- [x] A shell-command review states the sandbox warning and the approve
  instruction before the command text. A command or captured output taller
  than the terminal keeps the first screen and says how many lines remain.
- [x] An MCP call review states that the call has not reached its server, and
  the approve instruction, before the arguments. An argument list taller than
  the terminal keeps the first screen and says how many lines remain.
- [ ] Richer context retrieval beyond the extractive repository map, rich diff
  review, accessibility, and UX refinement. Extractive map ranking now includes
  test/source pairing, CamelCase/snake symbol-part matches, same-directory
  neighbor boosts, cross-directory same-basename-stem sibling boosts, and
  file↔package stem pairing (`lib/session.v` ↔ `lib/session/`)
  (still not tree-sitter/PageRank). Symbol extraction recognizes Go functions
  and receiver methods, Kotlin `fun`/class forms, Swift protocols/extensions,
  and common visibility/behavior modifiers on supported declaration forms;
  this remains bounded line-based extraction, not parsing.
  Ranking also uses bounded lexical overlap against already-read source and
  compound path terms, normalizes common `-ing` query words, strengthens the
  high-confidence argument/args filename alias, and applies a test-file
  demotion only when the user asks about behavior rather than tests. Bounded
  source reads now prioritize path relevance and enforce the aggregate byte
  cap. The metadata-only walk now considers up to 20,000 paths before ranking
  the strongest 2,000 candidates; source extraction remains capped at 800 files
  and 8 MiB, and ranking uses V's O(n log n) `sort_with_compare`. Curated
  retrieval cases for Aider, mini-swe-agent, SWE-agent, OpenCode, and Pi are
  recorded with exact revisions and rankings in `benchmarks/README.md` and its
  linked reports (22/22 recall@3 and 22/22 recall@10 on this small sample after
  generic-basename demotion and ordered-compound ranking); semantic retrieval
  and broader task-success evidence remain open gaps.
  Built-in muted/meta text now has at least 4.5:1 contrast against shell,
  panel, header, and composer backgrounds. Warning-status text meets the same
  threshold on shell, panel, and composer backgrounds. The regression lives in
  `tui/src/themes.test.ts`; this is a targeted color check, not a complete
  accessibility review. Transcript role labels and body text now also have
  focused contrast coverage against their rendered surfaces; the Day theme's
  amber tool label was darkened to meet the same 4.5:1 threshold.
- [x] Automate x64 backend and TUI bundle packaging for Linux, macOS, and
  Windows in CI and attach verified artifacts to automated prereleases.
- [x] Validate the packaged interactive TUI smoke on Linux, macOS, and Windows.
  The exact-head Windows ConPTY result and journey are recorded in
  [`compatibility/tui-interactive-smoke.md`](compatibility/tui-interactive-smoke.md).
- [ ] Establish stable measured TUI performance baselines beyond the existing
  Linux workstation CLI/PTY baseline, and broaden interactive coverage to
  streaming, MCP OAuth browser open, and long diffs. The packaged PTY/ConPTY
  smoke now also seeds a real workspace edit, opens it through Ctrl+R, approves
  it, and verifies the backend's applied state and file contents. CI retains
  three launch-to-connected-home samples per Linux/macOS/Windows run; hosted-
  runner timing is not yet a stable hardware-controlled baseline or a
  performance gate. The Solid client coalesces rapid SSE assistant deltas
  into 16 ms batches before updating the reactive transcript; this reduces
  signal/render churn but is not a substitute for measured cross-platform FPS
  and latency baselines.

## Initial compatibility target

Milestone 1 is an original API, not an OpenCode clone. The current comparison
covers session lifecycle and events against the pinned OpenCode contract; Veasel
health and capability routes are product-specific. The historical
OpenCode/Codex/Pi samples in [`RESEARCH.md`](RESEARCH.md) are research pins only,
not claims of current heads. Refresh and pin exact upstream schemas before
adding a compatibility claim. Do not reuse source code without recording and
honoring its license and attribution.

## Risks and decisions

- The official V mascot artwork is CC BY-NC 4.0. The terminal client encodes
  Veasel Labs' original website pixel companion under MIT; do not add upstream
  mascot artwork unless rights for the intended use are established.
- Session creation records an existing, canonical workspace root. The initial
  list/read/search tools enforce root-bound access on every operation, reject
  symlink escapes, and treat file contents as untrusted. Loopback plus Origin
  validation is not a filesystem sandbox; repeat containment checks for every
  future filesystem tool.
- Agent Plugins v1.0.0 is a published normative format for Skills and MCP; it
  does not define permission UX, marketplace installation, sandboxing, or
  lifecycle policy. Implement those client responsibilities in Veasel. Track
  exact requirements and evidence in
  [`compatibility/agent-plugins.md`](compatibility/agent-plugins.md); do not
  claim conformance until its release gate passes.
- The initial tool loop caps in-flight provider calls and tool-loop steps, warns
  after three identical consecutive tool calls, and skips calls from number five
  before dispatch; focused coverage checks canonical JSON arguments and confirms
  a skipped edit has no workspace effect. Same-session turns are serialized so
  provider history cannot race. Opt-in
  async turns use a durable queued job row; concurrent agents and their
  resource limits remain open.
- The organization and repository publication are tracked separately from the
  code milestones; do not describe them as complete until GitHub confirms them.
- Milestone 1 is complete only for the local Linux x64 development environment;
  macOS, Windows, Linux musl, concurrent client and production reliability
  checks remain open.
- V's SQLite module can link system SQLite when `pkg-config` discovers it. The
  release build isolates that lookup and bundles SQLite on Linux and Windows;
  macOS uses its system SQLite. The Veasel binary still uses the platform C
  runtime, but it needs no separately installed V runtime or Linux SQLite
  shared library. CI checks these platform-specific linkage guarantees.
- SSE and SQLite behavior must be tested under concurrent clients before the
  server claims durable or restart-resilient background execution.
- Solid MCP/Skills dialogs and session export options/results (OpenCode parity
  rows 7–8, 11–12) still need journey-level comparison and validation; the live
  dialogs already load their catalogs through the loopback API. MCP server
  configuration now adds stdio/Streamable HTTP servers and enables, disables,
  or removes configured servers through the same API; removal is confirmed.
  Bare `/mcp add` opens a guided stdio/HTTP setup that records configuration but
  does not launch a server before the operator separately trusts it.
- Solid composer `/` `@` `$` autocomplete (`solid/composer-autocomplete.ts` +
  `composer.tsx`): reuses classic slash/path/skill matchers; Tab/Enter/Esc/arrows;
  live catalog wiring and cursor synchronization are implemented and covered by
  rendered tests. `/skill on|off|run <source>/<skill>` now loads the active
  project's catalog and offers real argument completions. `/mcp trust|untrust`
  loads configured servers plus session trust state and suggests enabled,
  available or trusted targets as appropriate. `/mcp remove|enable|disable`
  suggests configured server names from the live catalog, filtered by scope.
  Selecting a server in `/mcp` opens actions for session trust and configured
  enable/disable/removal; replacement and removal require confirmation.
  Pending edit, shell, and MCP
  review IDs come from the summary-only inventory; Enter opens the selected
  review and fetches details only for that item, without applying a decision.
  Plugin-link add and removal complete from the live registry, with explicit
  confirmation for replacement/removal. Cross-terminal validation remains open.

### Transcript keyboard ownership

- Solid transcript navigation respects the focused editor: plain Home/End and page keys remain available for text editing and autocomplete. Ctrl+Home/End and Ctrl+PageUp/PageDown navigate the transcript from the composer.
- Page navigation moves the viewport explicitly, with one line of overlap. Follow-tail cues advertise Ctrl+End.
- Rendered component regression tests exercise the real composer, cursor positions, scroll geometry, and ANSI page-key sequences. These tests do not establish cross-terminal compatibility or a completed UI redesign.
### Lazy review inspection

- Pending-review inventory only fetches summaries. Detail endpoints (which record backend inspection) are called for the currently opened review, not the entire queue.
- Production approval requires every target to have successfully loaded its details in this panel. Batch approval remains available after inspection; unseen targets block the batch. Rejection remains available without inspection.
- Detail failures remain visible with `r` retry; superseded or disposed detail responses cannot replace the current view.
- Loopback HTTP and rendered keyboard tests cover inventory requests, unseen-item gating, batch approval after navigation, and detail retry. This is a client workflow guarantee, not proof a human read every line or an OS sandbox guarantee.
### Cursor-aware composer completion

- Path and Skill menus now track native editor cursor changes, including movement back into a mention without editing the draft.
- Left/right navigation remains usable while a completion menu is open; Ctrl/Alt word movement and Shift selection use OpenTUI editor methods. Completing a mention preserves the text after it.
- Rendered keyboard regressions cover both path and Skill mentions, entering/leaving menus, and suffix preservation.
### First-run project picker

- The production Open dialog no longer falls back to demo projects when no session exists. It offers a real new-session action for the current project.
- A rendered LiveApp test exercises Ctrl+O, selection, and the resulting HTTP session creation request. No model call is needed.
### Conversation surfaces and wrapping

- User messages have a raised surface and a left rail; assistant text stays on the main conversation surface. Spoken role labels remain visible without color.
- Message lines wrap to the actual available width, including narrow terminals. Rendered snapshots at 32, 56, and 100 columns protect long-text visibility and role boundaries.
- Production streaming, thinking sections, and activity groups retain their existing data flow. The Solid transcript renders assistant history and live responses as rich Markdown, including syntax-highlighted code blocks. The classic transcript renders the followed live/latest assistant response as rich Markdown and uses styled Markdown segments when scrolled. The complete design-system audit and cross-terminal rendering review remain open.
### Real Skill completions

- Production composer defaults to an empty Skill catalog instead of demo entries. LiveApp discovers Skills through the versioned plugin API when a draft first contains a Skill token.
- Discovery uses the active session project, clears old entries on context changes, and discards superseded responses. Loading, empty, and failure states are visible; retry by re-entering the token or opening `/skills`.
- Loopback HTTP/component tests cover real catalog insertion, project query parameters, discovery failure, and retry. Live provider calls are not required.

## Fleet orchestration and portable workflow handoff (incomplete)

The existing session-turn queue, merged Goal v1 admission/preflight work, and
the merged #831 task projection are not an objective scheduler. `veasel-labs/veasel`
must own execution, persistence, scheduling, workers, GitHub reconciliation,
evidence, and the versioned API. `ulises-jeremias/agent-toolkit` owns portable
goal/task/evidence contracts, validators, playbooks, and workflow recipes;
`veasel-labs/agent-toolkit` is the reference-based plugin marketplace, with no
separate runtime. `~/.ai-workspace` remains the owner of its seven existing
loop definitions, histories, reports, packs, policies, and scheduler artifacts
until a per-loop handoff is reviewed and accepted. HorneroOS and
`agentic-workstation` retain privileged desktop and OS actions; Veasel must not
duplicate those capabilities.

### Marketplace catalog consumption

- [x] Merge `veasel-labs/agent-toolkit#20` (`22bbf47`), which preserves the
  YAML registry's review provenance in `generated/veasel-catalog.json` on
  marketplace `main`.
- [x] Merge `veasel-labs/veasel#869` (`64fa8fc9`), which confines local package and Git
  checkout paths before installation.
- [ ] Keep Veasel's catalog consumer fail-closed: only known trust tiers are
  installable, and approved external entries must carry reviewer, date,
  evidence URL, and a reviewed source SHA matching the catalog pin. The public
  API reports provenance validity without returning free-form reviewer text.
- [ ] Define how the official generated catalog is versioned and made
  available to Veasel clients. `VEASEL_CATALOG_PATH` and the offline bundled
  catalog remain the current mechanisms; do not duplicate external plugin
  source files or start a second runtime.

The local task-dispatch foundation is integrated in #845
(`6f8845b4`): an authenticated task start creates a fenced attempt, an
exact-base isolated worktree, and a durable session operation using the
canonical session worker. A successful worker transitions the linked task and
attempt to explicit `verifying`; it never implies `succeeded` or `draft_ready`.
PR #856 (`87103cf7`) adds fail-closed runner/verifier identifier preflight
through the local registry before claiming work or creating a worktree/session;
runner readiness/authentication and verifier execution remain open.
#850 (`be8313b2`) adds the durable `verifying` state and rejects generic
success transitions without an independent receipt. PR #861 merged as
`5ac3eb97` with durable candidate-bound reviewer receipts, the `verified`
state, and automatic dispatch of bound reviewer runs under the runtime's tool
and approval policies. It also adds an authenticated
`POST /v1/goals/:id/tasks/:task_id/accept` transition: a local operator must
explicitly accept the exact pass-receipt candidate; Veasel revalidates the
immutable commit SHA, base ancestry, and committed path/tree boundary in the
shared Git object store, then persists the acceptance receipt and task/attempt
`succeeded` states in one transaction. The mutable worktree's later HEAD does
not change which commit was accepted. The bearer token identifies only the
local API capability, not a named person. The bound reviewer can assess the
listed criteria through model judgment, but this slice does not execute
repository test commands or turn free-text criteria into executable checks.
The current task projection also does not surface persisted verification or
acceptance evidence. Canonical portable evidence serialization, an evidence
projection, and executable acceptance checks remain open.
Redacted Codex app-server effect receipts are integrated in #851
(`8a7900c7`); those receipts document tool effects and do not prove task
correctness. Recovery never replays `verifying`; `verified` remains distinct
from success and does not satisfy dependencies until the explicit acceptance
transition. Promotion to `succeeded` still requires the exact candidate-bound
pass receipt, repository-integrity rechecks, and local operator acceptance;
`draft_ready` and GitHub publication remain separate. The #849 candidate
observer is a read-only check and does not run tests. Recovery, live queued
cancellation/rejection, and concurrent attempt paths are covered fail-closed.

These slices do not yet provide the operational Veasel goal CLI commands
listed below, automatic retries, an objective scheduler, GitHub publication,
or fleet concurrency. PR #858 merged deadline-bound task lease persistence
and generation fencing; PR #859 merged lease heartbeat and expiry handling
for the on-host durable session worker. Scheduler-wide path coordination and
remote worker leases remain open. Keep those items below open until the missing
mechanisms and end-to-end acceptance exist.

The candidate-observation slice adds a pure, non-accepting check for a ready
attempt worktree: the requested full candidate SHA must resolve exactly, match
`HEAD`, descend from the admitted base, leave the worktree clean, and change
only the task's declared paths. PR #861 (`5ac3eb97`) adds trusted built-in
reviewer bindings, immutable candidate-bound receipts, strict result parsing,
durable pass/fail/uncertain settlement, and atomic operator acceptance after
revalidating the immutable candidate commit. The reviewer can assess listed
criteria through model judgment; it does not execute free-form task tests or
make those criteria executable.
Candidate observation is not itself a receipt: dispatch must hold the
verification fence, confirm no live operation can mutate the worktree,
re-observe immediately before persistence, and bind acceptance to the exact
candidate SHA. The observer itself provides no cross-process lock against a
later Git mutation.

The worker-side lease slice renews only an attempt linked to a canonical
durable session operation. It validates the exact fencing token and generation
before provider work, renews the lease every 20 seconds with a 90-second
duration, and stops and joins the heartbeat when the worker exits. Renewal or
expiry failures cancel the operation; expired work becomes `uncertain` and is
not replayed. Ordinary session operations do not start heartbeats. This does
not add an objective scheduler, a multi-worker fleet, remote runner
authentication, or independent verification receipts.

Schema 42 adds a separate deadline-bound verification lease for attempts in
`verifying`, with its own fencing token and generation. Its fixed hard deadline
is capped by the attempt deadline; expired, malformed, or missing verifier
leases fail closed to `uncertain` on recovery, including a crash before the
first verifier claim. PR #861 (`5ac3eb97`) builds on this infrastructure with
durable reviewer bindings, receipt persistence, schema 44's `verified` task
state, and transactional settlement for all receipt verdicts. Schema 45 adds
operator acceptance records and an atomic state transition to `succeeded`.
Portable evidence serialization, executable repository acceptance checks,
`draft_ready`, and publication remain open.

Schema 43 adds durable verifier-run bindings and immutable, candidate-bound
review receipts. The server binds the built-in read-only reviewer run to the
Goal attempt, verification fence, parent session/operation, admitted repository,
base SHA, candidate SHA, declared paths, and acceptance criteria; receipt
recording rechecks the active lease and candidate and parses a bounded strict
result envelope. A valid `pass` receipt moves the task atomically from
`verifying` to durable `verified`; the worker attempt remains `verifying` until
the later Goal acceptance transition. Schema 44 adds that task state and keeps
it through restart even after the verifier lease expires. The server now
dispatches bound reviewer runs and checks supported provider/model routes
before launch, but does not run executable acceptance checks. The route
binding checks that `independent-review` uses a
distinct configured provider or model string, not distinct underlying model
lineage. Fail receipts now fail the attempt and return the task to pending only
when Goal-wide attempt budget remains; otherwise they fail the task. Uncertain
receipts settle the attempt, task, and workspace as uncertain. Every terminal
receipt consumes its binding and removes its lease atomically, and replay reads
the immutable receipt without requiring that lease. Lease renewal advances the
binding fence with the lease; an expired bound reviewer run fails closed and
cannot be reclaimed under a new fence. Binding a run also requires the exact
fence captured by its dispatching worker, so a delayed worker cannot rebind
after a reserved binding was reclaimed. Verified task state and consumed
bindings both block lease reacquisition. The server now scans eligible tasks
after startup and after worker completion, prepares and durably binds a queued
reviewer before launch, renews its lease while it runs, and records its receipt
on completion. Native Veasel reviewers are restricted to read-only tools;
installed CLI reviewers are forced into `ask` mode and may pause for user
approval before they can inspect files. Dispatch goroutines participate in
shutdown draining. Startup preserves a
completed worker candidate for retry, accepts `completed_with_denials` for
independent review, resumes bound queued reviewers, and re-fences one only
after confirming its lease expired and it never started. Dispatch defers rather
than failing a Goal task when the per-session active subagent limit is reached.
An end-to-end test now completes a real parent session provider turn, observes
automatic reviewer dispatch and receipt-backed `verified`, and runs concurrent
recovery scans while the reviewer is active to prove they do not launch a
duplicate. The fixture uses only a local HTTP provider and isolated Git
checkouts. Still open:
executable acceptance policy/checks and the review/acceptance evidence
projection in TUI/Desktop. Provider/model lineage independence and actual CLI
sandbox behavior also need stronger evidence than route identity and local
mode selection.

- [x] Publish a versioned Toolkit Goal v1/task/evidence contract with an offline
  validator and planner for authorized repositories, acceptance criteria,
  deadline, budget, delivery mode, DAG, base SHA, paths, runner, verifier, and
  evidence. Toolkit main inspected at `f0290c17090ec4ee474bd9871aa4a2350c321ae1`
  provides Goal v1, Goal v2 permission ceilings and task permissions, offline
  validation/planning, five recipes, and the evidence schema. Veasel's
  compatibility check landed in #846 (`d817f06e`) and continues to admit Goal
  v1; Goal v2 runtime permission enforcement remains a separate open item above.
  The checked-in fixture is synthetic contract data, not execution evidence.
  This contract does not dispatch work. Preserve existing Swarm commands and
  states.
- [x] Add explicit permission declarations and policy-ceiling fields to the
  portable Goal contract. Toolkit main defines Goal v2's permission vocabulary,
  required task permissions, and policy ceiling while retaining Goal v1.
  Veasel admission and runtime intersection for v2 remain tracked separately.
- [ ] Add an optional pstack-inspired pack with provenance and compatibility
  metadata; do not copy external playbook sources into the marketplace.
- [ ] Keep the official `veasel-labs/agent-toolkit` marketplace reference-based:
  pin plugin versions, record provenance/compatibility/permissions, and retain
  trust review before installation. Keep `agent-toolkit.io` focused on the
  portable capabilities in `ulises-jeremias/agent-toolkit`, not its retired
  Desktop. If the optional pstack-inspired Toolkit pack is curated for the
  marketplace, publish an immutable version referencing its portable source,
  with source commit, license, provenance, compatibility, and permissions;
  require independent trust review before release or installation.
- [ ] Keep organization-wide reusable CI, release publication, and post-merge
  verification workflows in `veasel-labs/.github`. Install the GitHub App only
  on explicitly enabled repositories; reusable workflow availability does not
  grant repository credentials or permissions.
- [ ] Build an objective scheduler in V and SQLite, separate from session-turn
  operations. Persist tasks, attempts, leases/generations, evidence, decisions,
  and audit events transactionally. Validate DAGs, repository identity, base
  commits, runner/verifier capabilities, policy ceilings, and paths before
  dispatch. Writers acquire leases for overlapping paths; revalidate actual
  diffs before any external publication. Persist a claim and its generation
  atomically, use stable automation branch identities, record cancellation
  before confirming process termination, and pause by stopping new assignments
  while preserving visible in-flight work.
  PR #858 merged deadline-bound persistence and generation fencing. The
  on-host worker heartbeat is now implemented; scheduler-wide coordination,
  remote leases, and fleet concurrency remain outstanding.
- [x] Renew on-host goal-task leases for attempts linked to the canonical
  durable session worker. Validate the exact token and generation before
  provider work, renew every 20 seconds with a 90-second lease, and fail closed
  on expiry without replaying ambiguous work. Ordinary session operations do
  not start heartbeats.
- [ ] Define goal states separately from session operation states, including
  `queued`, `leased`, `building`, `verifying`, `draft_ready`, `accepted`,
  `blocked`, `uncertain`, `failed`, and `cancelled`. Remote leases heartbeat at
  20 seconds and expire at 90 seconds; an expired or ambiguous effect becomes
  `uncertain` and is never replayed without reconciliation. A stale attempt
  cannot publish after losing its generation.
- [ ] Export and validate internal verifier receipts as the portable evidence
  contract: versioned repository/base/candidate SHAs, task attempt,
  verifier/version, environment, modality, result, artifact digest, and source
  links. The merged implementation binds receipts to repository/base/candidate,
  attempt, verifier/version, provider/model/run, lease, verdict, evidence text,
  and changed paths, but does not yet provide the Toolkit evidence schema,
  digest/source-link fields, or fixture/simulated/real labels. Any push must
  invalidate evidence for the previous candidate SHA.
- [ ] Require an owner agent and a separate verifier for every PR. The owner
  cannot approve its own work. Run the verifier swarm against the code-ready
  SHA; a later rebase or narrow fix gets a fresh verifier, while new behavior
  or a substantially larger diff triggers full re-review. Only a clean verdict
  on the exact merge candidate may authorize automatic merge.
- [ ] Add versioned goals/tasks/attempts/evidence/decisions API and the CLI
  commands `veasel goals plan`, `veasel goals start`, `veasel goals list`,
  `veasel goals status --json`, `veasel goals watch`, `veasel goals pause`,
  `veasel goals resume`, `veasel goals cancel`, and `veasel goals report`.
  Add capability discovery for registered agents, models, runners, and
  verifiers. TUI and Focus consume the same API, show pending decisions with
  reasons and evidence, resume event streams by cursor, and fetch a snapshot
  when a cursor expires. Keep loopback binding as the default. World may
  visualize this real shared activity only after
  TUI and Focus parity is proven; it must never simulate productivity.
  Herdr remains a way to open supported runner terminals, not another runtime.
  Until goal dispatch and remote authentication ship, describe the integration
  as on-host session work only; do not claim remote execution is supported.
- [ ] Keep GitHub intake and publication separate. Begin with authenticated,
  cursor-based, deduplicated GitHub App reads that propose reviewable work.
  Intake signals are issues with an explicit intake label, failed checks on
  enabled branches, and release observations; install the GitHub App only on
  explicitly enabled repositories.
  A publisher with repository-scoped credentials creates or updates drafts,
  first recovering an existing PR idempotently. Workers never receive
  publication credentials. Support separate delivery modes: stack produces
  independently verified drafts for human merge; full may merge only after the
  exact-SHA verifier, required checks, branch/merge-queue eligibility, and
  post-merge `main` check pass. During pilots, all outcomes are drafts and all
  external writes remain explicitly gated.
- [ ] Preserve all seven current loops. Veasel's initial view is read/report
  only for the new Veasel-Labs integration scope for six, with OSS triage
  draft-only. Original loops retain their existing permissions for their
  existing scopes until separately migrated. Define a local `(repository,
  effect)` owner manifest covering issue/PR create and update, assignment,
  labels, comments, commit, push, close, merge, and release publication;
  enforce it in the executor and with scoped credentials.
  Before transferring any single `(repository,effect)` pair, run two matched
  read-only observation executions through both paths against the same event;
  the current owner remains the only path allowed to perform the external
  effect. Then enable only the new owner for that pair, verify the cutover
  caused no duplicate effect, and retain a documented one-loop rollback. Do
  not change loop YAML, histories, reports, or triggers until ownership is
  confirmed on other hosts/schedulers.
  Existing loop output stays local by default. The personal
  `oss-daily-briefing` may consume a read-only Veasel summary of ready goals,
  pending decisions, PRs, known remaining provider budget (preserving unknown
  as unknown), and evidence links. Include the summary timestamp; when Veasel
  is unavailable, the briefing continues with the last known summary and its
  age. Keep `oss-triage` at its current OSS L2 scope and require human review
  before any external comment or assignment; Veasel Labs intake remains a
  draft. Keep `oss-pr-monitor` at its existing OSS L3 behavior, but exclude
  Veasel-owned repository/effect pairs from its automated mutations using both
  executor enforcement and separately scoped credentials. Keep
  `cna-maintenance`, `cpa-maintenance`, and `cva-maintenance` on their existing
  L3 runbooks and budgets, with no auto-merge and outside the pilot. Keep
  `cra-maintenance` at L1 and disabled; do not promote or reactivate it as part
  of Veasel integration. Inspect any apparently orphaned service or link on
  every relevant host and confirm ownership and other schedulers before
  cleanup; preserve a documented reactivation path, and leave it untouched
  while ownership is unknown.
- [ ] Maintain two distinct local pilot goals: (1) the packaged Linux Claude
  Code and Codex daily-driver journey tracked by #550, and (2) verification of
  one already-published Veasel release across its checksums, website links,
  Homebrew, AUR, and installed `--version` in disposable environments. Keep the
  existing four-repository release-sync report as a separate reporting goal;
  add distinct manifests for the product pilot and distribution journey rather
  than broadening or overwriting the report manifest. Record the exact
  installed/executed binary versions, repository/workspace SHAs, session,
  permissions, cancellation/recovery outcome, verifier, and evidence. Keep
  checksums and per-channel distribution evidence separate.
  Limit the first local plan to two goals and eight tasks, at most four provider
  turns and two concurrent writers, while reserving capacity for independent
  verification and operator decisions. Before cutover, run both paths for two
  nights with at least ten real tasks, one induced restart, evidence on every
  draft, and proof that the same event caused no duplicate external effect.
- [ ] Drive website downloads, Homebrew and AUR from one verified Veasel
  release manifest with asset hashes and platform metadata. Publish real
  screenshots of the installed TUI and Desktop only after the corresponding
  packaged flows have been exercised; keep CLI/TUI and optional Desktop install
  paths clear on each platform.
  Complete packaged TUI/Desktop workdays on macOS and Windows before claiming
  cross-platform daily-driver parity.
- [ ] After local recovery and cancellation are proven, add a persistent Linux
  coordinator managed as a system service and a supervisor on each worker host.
  Use authenticated SSH tunnels to the loopback coordinator; run each attempt
  in a rootless container with a disposable checkout, CPU/RAM/disk limits, no
  container socket, and dedicated API credentials in the runner only. Keep
  publication credentials out of workers and test backup/restore. Reconcile
  refs, PRs, releases, and process state before
  retrying any uncertain effect.
  Before remote admission, reconcile live process identity and query the
  canonical ref, PR, or release; an ambiguous effect stays `uncertain` until
  that check resolves it. Integrate naturally with `agentic-workstation` and
  HorneroOS: preflight Veasel version, existing-agent authentication, coordinator
  connection, and typed-action permissions, and add an entry point to open an
  objective in Veasel. HorneroOS keeps its native companion, Hermes integration,
  and privileged typed actions; Veasel does not duplicate them.
- [ ] Test recovery and cancellation after coordinator, host, provider, and
  publisher failures; prove duplicate-event and expired-lease behavior. Stage
  concurrency at 8, 12, 16, then 24 active workers, preserving capacity for
  independent verification and operator decisions. A 24-worker claim requires
  a real run with live processes and valid leases, not a simulation. Run a
  documented 32-task failure simulation first.
  Certify OpenCode, Muse, Copilot, and Pi through the same provider/runner
  matrix before adding them to rotation. Display backlog, workers with live
  leases, and active provider turns separately. Unknown provider cost remains
  unknown and still obeys explicit turn/time limits.
- [ ] Evaluate 12–20 frozen historical cases with held-out final cases and the
  same model/version/budget as the manual baseline. Measure accepted goals per
  operator-attention hour, available cost per goal, p95 wait, reopens, and
  duplicate effects. The pilot target is a 25% reduction in attention time;
  review failures before raising concurrency.
- [ ] Enable merge only after draft delivery, human-reviewed merge, and a
  documentation-only canary pass in order. Verify the exact eligible SHA,
  required checks and merge-queue candidate where used, then verify `main`
  after merge. Keep immediate pause/drain, retained receipts, and per-repository
  rollback available. Releases, credentials, CI permissions, and destructive
  effects remain human-approved.
- [ ] Apply the operational lessons of the
  [pstack overnight guide](https://github.com/lgs/lauren-plugins/blob/main/pstack/docs/guide/07-overnight.md)
  without copying its implementation: earn autonomy through watched runs,
  checkable finish conditions, isolated worktrees, stop conditions, independent
  reviewers on a different model family, and a decision log with evidence.
  Each iteration makes one justified change, verifies the real artifact, and
  records one decision; pause/resume keeps a checkpoint and resume note. A
  standing coordinator delegates and verifies but does not write task code.
- [ ] Keep `docs/consolidation/RESOLUTION_LEDGER.md` synchronized with exact
  repository owners, issue/PR heads, releases, and acceptance evidence. Do not
  close #550, #673, or #689 or claim the 24-worker objective complete until the
  corresponding real acceptance evidence is attached and reviewed.
