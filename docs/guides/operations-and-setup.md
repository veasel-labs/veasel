# Approvals, Mission Control, World, Loops & Multi-Machine Setup

## 15. Managing Approvals

Every consequential action in Veasel passes through one consistent approval contract:

- **Code & Shell (`ask` default):** Review exact file diffs, shell commands (sandboxed by default under Bubblewrap / Seatbelt / AppContainer+Job), and MCP tool calls before execution.
- **Creative & Social Gates:** Review storyboards before editing, watch verified renders before export handoff, and approve exact post/video revisions in the Review Inbox before any external publish.
- **TUI & Desktop parity:** Approve or deny from Desktop notifications/Mission Control or via `Ctrl+R` / `/patches` / `/commands` in `veasel-tui`.

---

## 16. Understanding Mission Control

Open **Mission Control** (`/mission-control`) for one live operational view across your workspace:

- **Active & Queued Work:** Live sessions, durable async jobs, active `PersonSession`s, and `/teamwork` subagents.
- **Attention & Approvals:** Pending file patches, shell/MCP requests, blocked goals, and uncertain interrupted operations that need human inspection before continuing.
- **Worktrees, Goals & Loops:** Isolated Git worktree status, continuous loop heartbeats/leases, and global pause controls.

---

## 17. Using World

**World** (`/world`) is an optional HD-2D spatial projection of your real workspace across **Engineering Village**, **Guild Studio**, **Refinery Forge**, and **Creative & Social Studio** (`Director's Desk`, `Edit Suite`, `Motion & Sound Booth`, `Social Dispatch Desk`).

- **Truthful runtime binding:** Characters appear at workstations **only** when a real backend session, `PersonSession`, or `/teamwork` task is running. Idle People stay in the roster; nothing is simulated.
- **One-click drill-down:** Click any station or active character to inspect its live activity or jump straight to its Focus thread, Creative project, or Mission Control item. Everything in the workbench remains 100% usable even if you never open World.

---

## 18. Managing Recurring Workflows

Continuous workflows (social listening, release intelligence, maintenance loops) are bounded and crash-safe:

- **Host-local SQLite + atomic workspace leases:** Session databases stay host-local (`$XDG_DATA_HOME/veasel/`) while multi-machine ownership coordinates via `<workspace>/loops/<id>/lease.json` (`O_CREAT|O_EXCL` atomic lock + monotonic fencing token + PID start-time verification).
- **Sleep & offline safety:** If your laptop sleeps or clocks skew, stale leases fence cleanly and missed social slots become `missed_window` for manual reschedule rather than burst-posting.
- **Instant Pause Kill-Switch:** Toggle **Pause All** in Social Studio / Mission Control (or `POST /v1/social/pause`) to halt all external writes and loop ticks immediately.

---

## 19. Configuring Another Machine

Reproduce your setup across computers without duplicating runtime state or leaking credentials:

1. **Sync declarative config only (`~/.ai-workspace`):** Share `AGENTS.md`, `studios/*.json`, `people/*.json`, `people/bindings.yaml`, `brands/*.yaml`, `intents/*.json`, `projects.yaml`, and `knowledge/` via Git. **Never** commit API keys, OAuth tokens, or `$XDG_DATA_HOME/veasel/` SQLite databases.
2. **Apply machine provisioning (`dotfiles` on Arch/HorneroOS):** Run `chezmoi apply` followed by `dots-creative-setup --verify` to install/link native tools idempotently without touching existing user projects.
3. **Authenticate per host:** Connect AI providers, `xurl`, or YouTube OAuth locally on the new machine so credentials stay inside that host's OS keychain.

---

## 20. Troubleshooting Integrations

| Symptom | First Check | Resolution |
|---|---|---|
| Creative or Social tabs not active in Project Workbench | Open `/studios` or run `veasel studios list` | Enable `creative-studio` or `social-studio` live (no restart needed); Creative & Social live inside `/projects/:id` tabs, with `/creative` & `/social` preserved as project-scoped route aliases. |
| Missing creative tool (`kdenlive-mcp`, `blender`, `creative-transcribe`) | Run `veasel studios doctor creative-studio` and `dots-creative-doctor --verify` | Run `dots-creative-setup --repair` or `veasel studios setup creative-studio --apply`. |
| `faster-whisper` fails decoding MP3/MP4 on Python 3.14 | Check `creative-transcribe` / `creative_project.py` | Ensure `ffmpeg` is on `$PATH`; Veasel pre-decodes audio to 16 kHz mono PCM WAV before transcription. |
| `.px.js` file refuses "Open in Native App" | Intentional `SEC-01` security boundary | Edit `.px.js` in **Code** (`/code`) and preview rendered PNGs/sprite sheets in **Creative** (`/creative`). |
| Interrupted task or publish marked `uncertain` | Check Mission Control / Review Inbox | Inspect workspace diff or external platform state before approving a retry; Veasel never blind-replays `uncertain` external mutations. |
| Shell or MCP command blocked on Linux | Check `VEASEL_SHELL_SANDBOX` / `bwrap` | Ensure `bubblewrap` (`bwrap`) is installed; Veasel fails closed rather than silently running unsandboxed. |
