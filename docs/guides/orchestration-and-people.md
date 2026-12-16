# Orchestration, People, Goals & Adaptive Teamwork

## 5. Using the General-Purpose Orchestrator

You do not need to learn internal agent names or switch applications before asking for help.

1. Open **Focus** (Desktop) or start a session in `veasel-tui` and describe the outcome in plain language:
   - *"Audit this repository for race conditions and write regression tests."*
   - *"Turn these screen recordings and voiceover into a 90-second launch video."*
   - *"Review recent public release notes and draft three technical X posts."*
2. Let Veasel inspect the workspace, pick the right tools/skills, and propose a step-by-step plan.
3. Stay in control: every file mutation, shell execution, or external publication waits for your approval unless you explicitly choose a broader policy (`auto-edit` or `sandbox-auto`) for a task.

---

## 6. Working with People

**People** (`<workspace>/people/<id>.json`) are optional, durable collaborators with stable roles, goals, preferred providers/models, skills, and budget limits.

1. **When to use a Person vs the default orchestrator:**
   - Use the default orchestrator for one-off or quick tasks.
   - Use a persistent **Person** (such as `creative-director`, `community-manager`, or a project-specific architect) when you want continuity, consistent editorial preferences, or fixed model/skill bindings across weeks.
2. **Start a real session:** Open **People** (`/people`) and click **Start**. Veasel creates a canonical `PersonSession` bound to that collaborator's preferences and workspace.
3. **Never fake activity:** If you stop a session, that collaborator's active presence disappears immediately from Mission Control and World.

---

## 7. Managing Goals and Intents

Veasel distinguishes **finite goals** (complete when verified) from **persistent intents** (ongoing priorities that guide recurring work).

1. **Finite Goals (`veasel goals` / Mission Control):** Break a concrete deliverable into dependency-ordered tasks with explicit acceptance criteria (tests/diffs for code; FFprobe/LUFS/reopen checks for media; citations for research).
2. **Persistent Intent Stack (`intents/*.json`, `/intents` in TUI, or Social/Mission UI):**
   - Create or update standing intents in natural language (e.g., *"Share verified release highlights twice a week; never auto-reply; keep HorneroOS public allowlist only"*).
   - Review the structured diff preview before applying changes. Safety guardrails reject any natural-language diff that tries to weaken `public_source_allowlist`, disable `review_required`, enable `auto_reply_enabled`, or exceed budget caps.

---

## 8. Using Adaptive Teamwork

When a task benefits from multiple specialists, Veasel's **Teamwork** orchestrator chooses the smallest effective topology:

- **Single agent + extra skills** for focused conversions, audio cleanup, or single-module fixes.
- **Parallel read/research workers** for multi-repo audits or asset discovery.
- **Sequential pipeline + independent reviewer** for complex engineering or creative productions (e.g., planner -> editor -> audio -> QA reviewer).

Role slots resolve automatically in order: explicit Person choice -> `people/bindings.yaml` priority list -> matching active Person -> clearly badged **Ephemeral** specialist. You never have to pre-configure a full team just to run a task.
