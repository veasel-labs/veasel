# Veasel Design System — Obsidian / Precision Instrument

**Status:** Canonical specification  
**Last Updated:** 2026-12-14  
**Scope:** Desktop (Vulpi native shell), Code IDE, Focus, Mission Control, World, Library, TUI, and `veasel.dev` Website  
**Related:** [PRODUCT_VISION.md](PRODUCT_VISION.md) · [ADR-0001](adr/0001-one-product-one-runtime.md) · [ADR-0002](adr/ADR-0002-vulpi-native-hybrid-architecture.md)

---

## 1. Brand Thesis & Aesthetic Principles

Veasel is built as a **Precision Instrument** for engineers supervising parallel coding agents, reviewing multi-file diffs, and enforcing runtime verification gates. Every surface—from the native Vulpi desktop shell to the terminal cockpit and `veasel.dev`—reads like a calibrated studio monitor or oscilloscope: low-glare neutral surfaces, razor-thin structural hairlines, tabular telemetry, and high-signal semantic color reserved strictly for state and action.

### Core Principles

1. **Signal Over Ornament:** Neutral Obsidian surfaces carry 90%+ of every viewport. Color appears only to communicate focus, live execution, approval gates, diffs, or errors.
2. **Spatial Truthfulness:** Every badge, counter, cost figure, and agent status reflects verified runtime state from `veasel serve`. Never fabricate progress bars, optimistic cache savings, or decorative telemetry.
3. **One Grammar Across All Surfaces:** Desktop, Code, Focus, Mission Control, Library, TUI, and `veasel.dev` share the exact same semantic color roles, status glyphs, keyboard verbs, and copywriting voice. Switching from Desktop to SSH TUI never forces a mental context switch.
4. **High Information Density Without Clutter:** Hairline `1px` borders, `4px` base spacing, `tabular-nums` alignment, and disciplined typographic hierarchy pack worktrees, diffs, logs, and tool calls into one glance without heavy card chrome.
5. **Keyboard First, Pointer Fluent:** Every primary workflow is reachable without touching the mouse (`Cmd/Ctrl+K` command bar, `Alt+1..6` surface rail, `j/k` list navigation, `y/n` approval gates) while keeping click targets `>= 28px` (compact) or `>= 32px` (comfortable).

### Anti-Slop Rules (Hard Bans)

The following visual and interaction patterns are forbidden across all Veasel surfaces:

- **No generic AI gradients or purple/indigo glow:** Never use purple-to-pink hero gradients, neon drop shadows, or animated gradient borders to signal "AI".
- **No glassmorphism over dense data:** Never apply `backdrop-filter: blur()` behind code editors, diff panes, transcripts, or tables. Overlays use solid `--bg-elevated` / `--bg-overlay` with crisp `1px` borders and tight elevation shadows.
- **No card-in-card nesting:** Use hairline dividers (`--border-hairline`) and surface step changes (`--bg-canvas` → `--bg-surface` → `--bg-elevated`) instead of nested rounded cards with competing drop shadows.
- **No decorative pixel chrome in workbench UI:** Legacy `Silkscreen` pixel headers, wood-grain scrollbars, and hard `3px 3px 0` game-menu shadows belong strictly to the retired ADR-035 prototype and must not appear in workbench chrome.
- **No unrequested motion or pulsing dots on idle elements:** Reserve motion for live agent execution, state transitions, and focus confirmation.
- **No marketing fluff in product UI:** No "Supercharge", "Magic", "AI-powered", or exclamation-heavy empty states.

### Separation of World Spatial Canvas from Workbench Chrome

Veasel's **World** surface (`/world`, `Alt+W`) renders a 2D pixel-art spatial overview (Cozy Valley / Cyberpunk City) showing live sessions, active agents, and fleet attention beacons at 60 FPS inside `<canvas>`.

To prevent visual dissonance, **World** obeys a strict **Viewport Containment Boundary**:

| Layer | Visual Language | Rules |
|---|---|---|
| **Workbench Chrome** (44px Icon Rail, 36px Command Bar, 24px Status Bar, Inspector drawers, Popovers, Dialogs) | **Obsidian / Precision Instrument** (crisp vector icons, Inter + JetBrains Mono, `1px` hairlines) | Never switches to pixel fonts, wood borders, or game-menu shadows when `/world` is active. |
| **World Canvas** (`<canvas>` inside the main viewport) | **Crisp Pixel Art** (`image-rendering: pixelated`, integer zoom steps `1x/2x/3x/4x`, bespoke sprites in `desktop/public/world/`) | Contained cleanly inside the hairline viewport frame. Status beacons overlaid on agents map directly to Obsidian semantic colors (Signal Amber = waiting for approval, Steel Cyan = streaming/running, Emerald = verified/idle, Crimson = blocked/failed). |

This separation treats World like a dedicated live radar display mounted inside an instrument panel: the map stays expressive and spatial while every surrounding control remains crisp, accessible, and consistent with Code, Focus, and Mission Control.

---

## 2. Color Token Specification

Veasel ships two synchronized first-class themes across Desktop, TUI, and Website:

- **Obsidian Dark (`obsidian`, default):** Deep neutral obsidian surfaces engineered for multi-hour coding sessions with low halation and crisp syntax contrast.
- **Daylight Light (`daylight`):** High-legibility architectural paper palette for bright rooms and external monitors, preserving exact semantic color meaning.

Feature code **never** references raw hex values or primitive tokens directly. All components consume semantic CSS custom properties (`var(--bg-surface)`, `var(--ink-primary)`, etc.) resolved via `[data-theme="obsidian"]` / `[data-theme="daylight"]` (with `system` tracking `prefers-color-scheme`).

### 2.1 Semantic Palette Matrix

| Role | CSS Token | Obsidian Dark (`obsidian`) | Daylight Light (`daylight`) | Usage |
|---|---|---|---|---|
| **Canvas** | `--bg-canvas` | `#090A0D` | `#F7F8FA` | App shell backdrop, icon rail, recessed gutters, code editor well |
| **Surface** | `--bg-surface` | `#101218` | `#FFFFFF` | Primary panels, transcript pane, diff viewer, tables, inspector |
| **Elevated** | `--bg-elevated` | `#171A22` | `#EFF1F5` | Command bar, active tabs, composer well, hover rows, side cards |
| **Overlay** | `--bg-overlay` | `#1E222D` | `#E4E7EE` | Popovers, menus, command palette (`Cmd/Ctrl+K`), tooltips, modals |
| **Hairline Border** | `--border-hairline` | `#222633` | `#E2E6EE` | `1px` pane splits, table row dividers, section rules |
| **Strong Border** | `--border-strong` | `#5F6A85` | `#8A94A8` | Interactive control outlines (inputs, checkboxes, segmented controls, active resize handles) — `>= 3.0:1` |
| **Primary Ink** | `--ink-primary` | `#F1F3F7` | `#0F1218` | Headings, code, primary labels, active nav icons |
| **Secondary Ink** | `--ink-secondary` | `#A5AEBF` | `#475063` | Supporting descriptions, table metadata, inactive tab labels |
| **Muted Ink** | `--ink-muted` | `#828B9E` | `#5E677A` | Timestamps, line numbers, keyboard shortcut hints, placeholders |
| **Disabled Ink** | `--ink-disabled` | `#505769` | `#949DAF` | Non-interactive labels and disabled controls only (never used for readable copy) |
| **Inverse Ink** | `--ink-inverse` | `#090A0D` | `#FFFFFF` | Text on solid high-emphasis fills |

### 2.2 Brand & Semantic Signal Tokens

| Signal | Token | Obsidian Dark | Daylight Light | Semantic Meaning |
|---|---|---|---|---|
| **Signal Amber (Accent / Primary)** | `--accent-amber` | `#F59E0B` | `#F59E0B` | Brand anchor, active selection rail, focus ring (dark), primary CTA fill, approval-required beacons |
| **Signal Amber Hover** | `--accent-amber-hover` | `#FBBF24` | `#D97706` | Primary CTA hover, active emphasis |
| **Signal Amber Ink** | `--ink-amber` | `#F59E0B` | `#9A4306` | Text & small icon labels for warnings, pending approvals, brand links (`>= 4.5:1` on all surfaces) |
| **Signal Amber Tint** | `--tint-amber` | `rgba(245, 158, 11, 0.14)` | `rgba(245, 158, 11, 0.14)` | Pending approval row highlight, warning callout surface |
| **Steel Cyan (Active / Info)** | `--accent-cyan` | `#38BDF8` | `#38BDF8` | Running agent indicator, streaming cursor, active LSP/MCP telemetry, links |
| **Steel Cyan Ink** | `--ink-cyan` | `#38BDF8` | `#0369A1` | Info text, active tool call names, diff hunk headers (`>= 4.5:1`) |
| **Steel Cyan Tint** | `--tint-cyan` | `rgba(56, 189, 248, 0.12)` | `rgba(56, 189, 248, 0.12)` | Active streaming banner, info callout, selected match highlight |
| **Emerald (Verified / Pass)** | `--accent-emerald` | `#10B981` | `#10B981` | Verified goal receipts, passing tests, sandboxed/local status, diff additions |
| **Emerald Ink** | `--ink-emerald` | `#10B981` | `#047857` | Success labels, verified badge text, `+N` line counts (`>= 4.5:1`) |
| **Emerald Tint** | `--tint-emerald` | `rgba(16, 185, 129, 0.14)` | `rgba(16, 185, 129, 0.12)` | Verified banner, success callout |
| **Crimson (Error / Destructive)** | `--accent-crimson` | `#F43F5E` | `#F43F5E` | Failed checks, sandbox denials, destructive borders, diff deletions |
| **Crimson Fill** | `--fill-crimson` | `#BE123C` | `#BE123C` | Solid destructive button background paired with `#FFFFFF` ink (`6.29:1`) |
| **Crimson Ink** | `--ink-crimson` | `#FB7185` | `#BE123C` | Error messages, `-N` line counts, failed gate text (`>= 4.5:1`) |
| **Crimson Tint** | `--tint-crimson` | `rgba(244, 63, 94, 0.14)` | `rgba(244, 63, 94, 0.11)` | Error banner, blocked gate callout |

### 2.3 Diff & Code Review Tints

Diff surfaces must remain legible under syntax highlighting across both themes:

| Diff Token | Obsidian Dark (over `--bg-surface`) | Daylight Light (over `--bg-surface`) | Usage |
|---|---|---|---|
| `--diff-add-bg` | `rgba(16, 185, 129, 0.14)` (effective `#102927`) | `rgba(16, 185, 129, 0.12)` (effective `#E2F7F0`) | Added line background |
| `--diff-add-gutter` | `#10B981` | `#047857` | `2px` left gutter bar and `+` marker |
| `--diff-add-word` | `rgba(16, 185, 129, 0.30)` | `rgba(16, 185, 129, 0.26)` | Intra-line word addition highlight |
| `--diff-del-bg` | `rgba(244, 63, 94, 0.14)` (effective `#301822`) | `rgba(244, 63, 94, 0.11)` (effective `#FEEAED`) | Deleted line background |
| `--diff-del-gutter` | `#F43F5E` | `#BE123C` | `2px` left gutter bar and `-` marker |
| `--diff-del-word` | `rgba(244, 63, 94, 0.30)` | `rgba(244, 63, 94, 0.24)` | Intra-line word deletion highlight |
| `--diff-hunk-bg` | `rgba(56, 189, 248, 0.10)` (effective `#14232E`) | `rgba(56, 189, 248, 0.12)` (effective `#E7F7FE`) | `@@ -a,b +c,d @@` hunk header row |
| `--diff-hunk-ink` | `#38BDF8` | `#0369A1` | Hunk metadata and fold controls |

### 2.4 WCAG 2.2 AA Contrast Verification Table

Every foreground/background pair below is verified against WCAG 2.2 AA thresholds (`>= 4.5:1` for normal text, `>= 3.0:1` for non-text UI boundaries and focus indicators).

| Pair (Foreground on Background) | Obsidian Dark Ratio | Daylight Light Ratio | Requirement | Status |
|---|---|---|---|---|
| `--ink-primary` on `--bg-canvas` | `17.82:1` | `17.64:1` | `>= 4.5:1` | Pass (AAA) |
| `--ink-primary` on `--bg-surface` | `16.85:1` | `18.75:1` | `>= 4.5:1` | Pass (AAA) |
| `--ink-primary` on `--bg-elevated` | `15.66:1` | `16.58:1` | `>= 4.5:1` | Pass (AAA) |
| `--ink-secondary` on `--bg-surface` | `8.39:1` | `8.09:1` | `>= 4.5:1` | Pass (AAA) |
| `--ink-secondary` on `--bg-elevated` | `7.79:1` | `7.15:1` | `>= 4.5:1` | Pass (AAA) |
| `--ink-muted` on `--bg-surface` | `5.47:1` | `5.68:1` | `>= 4.5:1` | Pass (AA) |
| `--ink-muted` on `--bg-elevated` | `5.08:1` | `5.02:1` | `>= 4.5:1` | Pass (AA) |
| `--ink-amber` on `--bg-surface` | `8.72:1` (`#F59E0B`) | `6.60:1` (`#9A4306`) | `>= 4.5:1` | Pass (AA) |
| `--ink-amber` on `--bg-elevated` | `8.10:1` (`#F59E0B`) | `5.84:1` (`#9A4306`) | `>= 4.5:1` | Pass (AA) |
| `--ink-cyan` on `--bg-surface` | `8.74:1` (`#38BDF8`) | `5.93:1` (`#0369A1`) | `>= 4.5:1` | Pass (AA) |
| `--ink-emerald` on `--bg-surface` | `7.38:1` (`#10B981`) | `5.48:1` (`#047857`) | `>= 4.5:1` | Pass (AA) |
| `--ink-crimson` on `--bg-surface` | `6.96:1` (`#FB7185`) | `6.29:1` (`#BE123C`) | `>= 4.5:1` | Pass (AA) |
| Primary CTA text (`#090A0D` / `#0F1218`) on `--accent-amber` (`#F59E0B`) | `9.22:1` | `8.73:1` | `>= 4.5:1` | Pass (AAA) |
| Destructive CTA text (`#FFFFFF`) on `--fill-crimson` (`#BE123C`) | `6.29:1` | `6.29:1` | `>= 4.5:1` | Pass (AA) |
| `--ink-primary` on `--diff-add-bg` | `13.81:1` | `16.78:1` | `>= 4.5:1` | Pass (AAA) |
| `--ink-primary` on `--diff-del-bg` | `14.77:1` | `16.26:1` | `>= 4.5:1` | Pass (AAA) |
| `--diff-add-gutter` on `--diff-add-bg` | `6.05:1` | `4.91:1` | `>= 4.5:1` | Pass (AA) |
| `--ink-crimson` on `--diff-del-bg` | `6.10:1` | `5.45:1` | `>= 4.5:1` | Pass (AA) |
| `--diff-hunk-ink` on `--diff-hunk-bg` | `7.49:1` | `5.41:1` | `>= 4.5:1` | Pass (AA) |
| `--border-strong` on `--bg-surface` | `3.47:1` (`#5F6A85`) | `3.05:1` (`#8A94A8`) | `>= 3.0:1` (SC 1.4.11) | Pass (AA) |
| Focus ring (`#F59E0B` dark / `#B45309` light) on `--bg-surface` | `8.72:1` | `5.02:1` | `>= 3.0:1` (SC 2.4.11) | Pass (AA) |

> **Rule:** Never place `#FFFFFF` text on `#F59E0B` Signal Amber (`2.15:1` — fails AA). Solid Signal Amber buttons and badges **always** use dark ink (`#090A0D` in Obsidian, `#0F1218` in Daylight).

---

## 3. Typography Scale

Veasel pairs **Inter** for UI chrome and prose with **JetBrains Mono** for code, diffs, terminal output, file paths, commit hashes, and telemetry counters.

### 3.1 Font Stacks

```css
:root {
  --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --font-mono: 'JetBrains Mono', ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace;
}
```

- **OpenType defaults:** Enable `font-feature-settings: "cv02", "cv03", "cv04", "cv11"` on Inter for disambiguated glyphs (`1`, `I`, `l`, `0`).
- **Tabular numerals (`font-variant-numeric: tabular-nums`):** Mandatory on all live counters, token counts, costs, timestamps, latency readings, line numbers, and status bar metrics so streaming numbers never cause horizontal jitter.
- **Ligatures:** Enabled in Code IDE buffers when user-configured; **disabled** (`font-variant-ligatures: none`) in diff viewers, shell approval prompts, and security/path inspectors so `!=`, `===`, and `->` remain visually literal.

### 3.2 Type Scale

| Token | Size | Line Height | Weight | Tracking | Usage |
|---|---|---|---|---|---|
| `--text-2xs` | `11px` (`0.6875rem`) | `16px` (`1.45`) | `500`–`600` | `+0.04em` (caps) / `0` | Status bar items, section eyebrows, keyboard keycaps, table column headers |
| `--text-xs` | `12px` (`0.75rem`) | `16px` (`1.33`) | `400`–`500` | `0` | Dense metadata, file paths in tool rows, badges, timestamps |
| `--text-sm` | `13px` (`0.8125rem`) | `20px` (`1.54`) | `400`–`500` | `0` | Default workbench UI copy, sidebar rows, code/diff lines, terminal default |
| `--text-md` | `14px` (`0.875rem`) | `21px` (`1.50`) | `400`–`500` | `-0.005em` | Primary chat transcript prose, form inputs, modal body copy |
| `--text-lg` | `16px` (`1rem`) | `24px` (`1.50`) | `600` | `-0.01em` | Panel titles, dialog headers, inspector headings |
| `--text-xl` | `20px` (`1.25rem`) | `28px` (`1.40`) | `600` | `-0.015em` | Surface titles (Mission Control, Library, Settings) |
| `--text-2xl` | `28px` (`1.75rem`) | `34px` (`1.21`) | `600` | `-0.02em` | Onboarding headings, website section headers |
| `--text-hero` | `44px`–`56px` | `1.08` | `600`–`700` | `-0.03em` | `veasel.dev` hero headlines only (never used inside Desktop chrome) |

### 3.3 Density Modes

Users can switch density globally (`[data-density="compact" | "comfortable"]`, defaulting to `comfortable` in Focus/Library and `compact` in Code/Mission Control):

| Metric | `compact` (IDE / Fleet) | `comfortable` (Default Workbench) |
|---|---|---|
| Base UI font | `12px`–`13px` | `13px`–`14px` |
| List / table row height | `28px` | `32px` |
| Button / input height | `28px` | `32px` |
| Panel padding | `12px` | `16px` |
| Pane gap / divider | `1px` hairline | `1px` hairline |
| Border radius (controls / panels) | `4px` / `6px` | `6px` / `8px` |

---

## 4. Layout Architecture

Desktop surfaces share a single, rigid instrument shell (`desktop/src/shell/Shell.tsx`) built around three fixed perimeter bars and hairline-divided split panes.

```text
┌────┬───────────────────────────────────────────────────────────────────────┐
│ 44 │  36px Unified Command Bar + Live Agent Ribbon                         │
│ px ├───────────────────┬───────────────────────────────────────────────────┤
│    │                   │                                                   │
│ I  │  Primary Sidebar  │  Main Viewport                                    │
│ c  │  (220–320px,      │  (Code MultiBuffer / Focus Transcript /           │
│ o  │   collapsible)    │   Mission Control Grid / World Canvas / Library)  │
│ n  │                   │                                                   │
│    │                   ├───────────────────────────────────────────────────┤
│ R  │                   │  Optional Bottom Drawer (Terminal / Diff / Logs)  │
│ a  │                   │                                                   │
│ i  ├───────────────────┴───────────────────────────────────────────────────┤
│ l  │  24px Engineering Status Bar                                          │
└────┴───────────────────────────────────────────────────────────────────────┘
```

### 4.1 Perimeter Chrome

1. **44px Slim Icon Rail (`--bg-canvas`, `1px` right `--border-hairline`):**
   - Top-to-bottom surface navigation: **Code** (`Alt+1`), **Focus** (`Alt+2`), **Mission Control** (`Alt+3`), **World** (`Alt+4` / `Alt+W`), **Library** (`Alt+5`), and bottom-pinned **Settings / Doctor** (`Alt+,`).
   - Active surface indicator: `2px` vertical Signal Amber (`--accent-amber`) bar flush on the left edge + `--ink-primary` icon.
   - Unread approval gates display a `6px` Signal Amber dot (or numeric count badge when `> 1`) on the relevant surface icon; failed verification gates display a Crimson dot.
2. **36px Unified Command Bar + Live Agent Ribbon (`--bg-surface`, `1px` bottom `--border-hairline`):**
   - **Left:** Active workspace / worktree breadcrumb (`repo · branch`) with one-click worktree switcher.
   - **Center:** `Cmd/Ctrl+K` command trigger (`Search files, sessions, goals, commands…`) with `tabular-nums` keycap hint.
   - **Right (Live Agent Ribbon):** Compact status pills for active agents across worktrees (e.g., `2 running` in Steel Cyan, `1 approval` in Signal Amber, `1 failed` in Crimson). Clicking any pill jumps directly to that agent's session or approval gate.
3. **24px Engineering Status Bar (`--bg-canvas`, `1px` top `--border-hairline`, `11px` JetBrains Mono `tabular-nums`):**
   - **Left:** Runtime connection (`LOCAL · 14.3 MB` in Emerald, or `DISCONNECTED` in Crimson), active OS sandbox profile (`bwrap` / `seatbelt` / `appcontainer`), git branch + dirty state.
   - **Right:** Active model & provider, provider-reported session tokens & cost (omitted or marked `unreported` when `reported=false`), LSP/diagnostics count, active density/theme toggle.

### 4.2 Hairline Split Panes

- Panes are separated by `1px` `--border-hairline` lines with an invisible `6px` hit target for dragging.
- On hover or keyboard resize (`Ctrl+Shift+Arrow`), the hairline highlights to `2px` `--accent-amber` (no thick gray sash chrome).
- Double-clicking a split handle resets to the default ratio; `Cmd/Ctrl+B` toggles the primary sidebar; `Cmd/Ctrl+J` toggles the bottom drawer.

### 4.3 Responsive Breakpoints (`1280px` → `4K / Ultrawide`)

| Breakpoint | Shell Behavior |
|---|---|
| **`< 1024px`** (narrow split window) | Primary sidebar overlays as a slide-over drawer; Live Agent Ribbon collapses to a single aggregate attention pill; inspector docks below main content. |
| **`1024px – 1279px`** (compact laptop) | 44px Icon Rail + collapsible 220px sidebar + single main pane; right inspector toggles mutually exclusively with sidebar. |
| **`1280px – 1679px`** (standard laptop / desktop baseline) | 44px Icon Rail + 260px sidebar + main pane + optional 340px right inspector (Focus diff/approval drawer or Code outline). |
| **`1680px – 2559px`** (QHD / desktop monitor) | Supports 3-column workbench simultaneously (Sidebar + Editor/Transcript + Side-by-Side Diff/Inspector) without horizontal scroll. |
| **`>= 2560px`** (4K / ultrawide) | Transcript prose caps reading measure at `76ch` (`~680px`–`740px`) centered or left-aligned inside its pane so lines remain scannable, while Code MultiBuffers, side-by-side diffs, and Mission Control grids expand smoothly to fill available width. |

---

## 5. TUI Design Grammar

The terminal cockpit (`tui/src/solid/*` on OpenTUI) is a first-class precision instrument, not a degraded fallback. It synchronizes directly with the Obsidian / Daylight token system in `tui/src/themes.ts`.

### 5.1 Synchronized TUI Themes

Add `obsidian` (new default) and `daylight` as first-class built-in themes in `tui/src/themes.ts` alongside existing custom JSON themes under `~/.config/veasel/themes/`:

| `Theme` Field (`tui/src/themes.ts`) | `obsidian` | `daylight` |
|---|---|---|
| `shellBg` | `#090A0D` | `#F7F8FA` |
| `panelBg` | `#101218` | `#FFFFFF` |
| `panelBorder` | `#222633` | `#E2E6EE` |
| `headerBg` | `#101218` | `#FFFFFF` |
| `headerBorder` | `#222633` | `#E2E6EE` |
| `headerTitle` | `#F1F3F7` | `#0F1218` |
| `headerMeta` | `#828B9E` | `#5E677A` |
| `brand` | `#F59E0B` | `#9A4306` |
| `body` | `#F1F3F7` | `#0F1218` |
| `muted` | `#828B9E` | `#5E677A` |
| `localStatus` / `statusOk` | `#10B981` | `#047857` |
| `statusWarn` | `#F59E0B` | `#9A4306` |
| `statusError` | `#FB7185` | `#BE123C` |
| `inputBg` | `#171A22` | `#EFF1F5` |
| `inputFocusBg` | `#1E222D` | `#E4E7EE` |
| `inputText` | `#F1F3F7` | `#0F1218` |
| `cursor` | `#F59E0B` | `#9A4306` |
| `diffAdd` | `#10B981` | `#047857` |
| `diffRemove` | `#FB7185` | `#BE123C` |
| `diffMeta` | `#38BDF8` | `#0369A1` |
| `userLabel` | `#F59E0B` | `#9A4306` |
| `assistantLabel` | `#38BDF8` | `#0369A1` |
| `toolLabel` | `#A5AEBF` | `#475063` |

When running in 16-color or `NO_COLOR=1` terminals, the TUI degrades cleanly to bold/dim/reverse attributes and explicit ASCII/Unicode status prefixes (`[OK]`, `[WAIT]`, `[ERR]`, `[RUN]`) so color is never the sole carrier of meaning.

### 5.2 1-Line Header

The TUI top chrome is strictly **one line** (`height: 1`) to maximize transcript and diff vertical real estate:

```text
 VEASEL · repo/branch · claude-sonnet-4 · LOCAL [bwrap]          12.4k tok · $0.04 · 14:22
```

- Left-aligned: Brand wordmark (`brand`), repo/worktree (`headerTitle`), active model (`headerMeta`), runtime + sandbox status (`localStatus`).
- Right-aligned: Verified token/cost telemetry (`headerMeta`, omitted when unreported) and optional attention pill (`[1 APPROVAL]` in `statusWarn`) when an out-of-focus session requires action.
- Inline mode (`--no-alt-screen`) omits persistent chrome and prints only compact turn headers so native terminal scrollback stays clean.

### 5.3 Scannable Tool Rows

Every tool execution renders as a compact, single-line summary row that expands on demand (`Enter` / `e`):

```text
  ✓ read_file      desktop/src/shell/Shell.tsx (142 lines)                       12ms
  ● shell          v test workspace_git_test.v                                  1.4s
  ! approve_shell  git push origin HEAD:refs/heads/docs/design-system-obsidian  [y/n/d]
  ✕ edit_file      docs/README.md — target text not found                        4ms
```

- Column 1 (`2ch`): Status glyph (`✓` Emerald, `●` Steel Cyan running, `!` Signal Amber approval, `✕` Crimson error).
- Column 2 (`14ch` fixed): Tool name in `toolLabel`.
- Column 3 (`flex`): Primary argument (path, command, query) truncated cleanly from the middle on long paths.
- Column 4 (`right`, `tabular-nums`): Duration or inline action keycaps (`[y/n/d]`).

### 5.4 Composer & Picker Conventions

- **Composer:** Anchored to the bottom with a `1px` top border that shifts from `panelBorder` to `brand` (`#F59E0B`) when focused. Supports multiline input (`Shift+Enter` / `Ctrl+J`), readline editing, prompt stash, and `@file` / `/command` autocomplete.
- **Slash & Fuzzy Pickers (`/model`, `/theme`, `/runs`, `/sessions`, `@file`):**
  - Open as compact bordered overlays with instant prefix/fuzzy filtering.
  - Selected row uses `inputFocusBg` + `brand` left marker (`▎`), never inverted neon blocks that break contrast.
  - Footer line always shows exact keybindings (`↑↓ move · Enter select · Esc cancel`).

---

## 6. Accessibility & Motion

Accessibility is a build-time and runtime contract, not a post-hoc audit.

### 6.1 WCAG 2.2 AA Baseline

- **Text contrast:** `>= 4.5:1` for all body, label, caption, badge, and muted text (`>= 3.0:1` only for `>= 24px` or bold `>= 18.66px` headings).
- **Non-text contrast (SC 1.4.11):** `>= 3.0:1` for input borders (`--border-strong`), checkboxes, toggle tracks, chart series, and active state indicators.
- **No color-only state (SC 1.4.1):** Every status color pairs with a distinct glyph and text label (`✓ Verified`, `! Approval`, `● Running`, `✕ Failed`).
- **Target size (SC 2.5.8):** Interactive controls are `>= 28px × 28px` in compact mode and `>= 32px × 32px` in comfortable mode (minimum `24px × 24px` absolute floor for inline icon triggers with spacing).
- **Zoom & reflow:** All Desktop and Website layouts remain functional at `200%` browser zoom without clipped text or overlapping controls.

### 6.2 Keyboard-Only Operation & Focus Visibility

- **100% keyboard operable:** Every button, tab, split handle, approval gate, modal, and list item is reachable via `Tab` / `Shift+Tab`, arrow keys (roving `tabindex` inside toolbars, rails, and lists), and documented shortcuts.
- **Focus rings (SC 2.4.11 & 2.4.13):** Use `:focus-visible` with a high-contrast Signal Amber ring:
  ```css
  :focus-visible {
    outline: 2px solid var(--focus-ring); /* #F59E0B dark / #B45309 light */
    outline-offset: 2px;
  }
  ```
- **Never suppress focus outlines** (`outline: none` without a replacement is forbidden).
- **Focus trapping & restoration:** Dialogs and command palettes (`Cmd/Ctrl+K`) trap focus while open, close on `Escape`, and restore focus to the exact triggering element on dismiss.
- **Live regions:** Streaming turn completions, approval requests, and toast errors announce via `aria-live="polite"` (or `"assertive"` for blocking security/approval gates) without stealing keyboard focus from the composer.

### 6.3 Motion & `prefers-reduced-motion`

Motion communicates spatial continuity and live execution—never decoration.

| Token | Duration | Easing | Usage |
|---|---|---|---|
| `--duration-instant` | `80ms` | `cubic-bezier(0.2, 0, 0, 1)` | Hover fills, focus ring, keycap press |
| `--duration-fast` | `140ms` | `cubic-bezier(0.2, 0, 0, 1)` | Popover/menu entrance, tab indicator slide, row expand |
| `--duration-base` | `200ms` | `cubic-bezier(0.2, 0, 0, 1)` | Drawer slide, modal fade |

- **Reduced motion (`@media (prefers-reduced-motion: reduce)` and `[data-motion="reduced"]`):**
  - Collapse `--duration-instant`, `--duration-fast`, and `--duration-base` to `0ms`.
  - Disable streaming shimmer, spinner rotation (replace with static `●` / `…` state label), and World canvas ambient animations (keep static crisp sprites and instant state updates).

---

## 7. Component & Copywriting Standards

### 7.1 Component Conventions

| Component | Rules |
|---|---|
| **Buttons** | Four variants only: **Primary** (`--accent-amber` fill + dark ink), **Secondary** (`--bg-elevated` + `--border-strong`), **Ghost** (transparent + `--ink-secondary`, hover `--bg-elevated`), **Destructive** (`--fill-crimson` + `#FFFFFF` ink). Never place two Primary buttons side by side in the same action bar. |
| **Inputs & Composers** | `--bg-elevated` fill, `1px` `--border-strong` border, `--focus-ring` on focus. Always pair with a visible label or `aria-label`; never rely on placeholder text as the sole label. |
| **Badges & Pills** | `20px` height, `11px` medium text, `4px` radius, semantic tint background + matching semantic ink (`>= 4.5:1`). Keep badge copy to 1–2 words (`Verified`, `Approval`, `Sandboxed`). |
| **Toasts** | Non-blocking notifications docked bottom-right above the 24px Status Bar (`max-width: 380px`). Auto-dismiss informational toasts after `4s`; **never** auto-dismiss errors or approval prompts. |
| **Dialogs** | Native `<dialog>` top layer, `1px` `--border-strong`, `max-width: 520px` (standard) or `760px` (diff/approval), explicit verb on primary button (`Delete worktree`, `Approve shell command`, never `OK` or `Yes`). |

### 7.2 Copywriting Standards

Veasel writes like a concise systems engineer: **active voice, concrete nouns, zero filler.**

- **Lead with the action or state:**
  - Good: `Approve shell command` · `Checkpoint saved (a9047ea)` · `Sandbox blocked network access`
  - Bad: `Are you sure you want to proceed?` · `Awesome! Your checkpoint is all set!` · `Oops! Something went wrong.`
- **Actionable empty states:** Every empty state answers two questions in `<= 2` lines: *why is this empty* and *what action populates it*.
  - Example (Mission Control): `No active worktrees. Create a worktree or run /teamwork to supervise parallel agents.` + `[New worktree]` button.
  - Example (Library): `No MCP servers configured. Add a server in .veasel/mcp.json or install one from the bundled catalog.` + `[Browse catalog]` button.
- **Actionable error states:** Include the exact failing subsystem, cause, and recovery action—never blame the user or hide the exit code.
  - Example: `veasel serve disconnected (ECONNREFUSED 127.0.0.1:4190). Start the local runtime or retry connection.` + `[Retry]` `[View logs]`.
- **Honest telemetry copy:** If a provider does not report token or cache metrics, display `—` or `Unreported` with a tooltip explaining why; never display `0` or an estimate as if it were measured.

---

## 8. Implementation Mapping & Migration Notes

To roll out **Obsidian / Precision Instrument** cleanly across the repository:

1. **Desktop tokens (`desktop/src/design/tokens.css` & `desktop/src/design/theme.ts`):**
   - Replace legacy `--cw-*` Cozy Pixel World primitives, `Silkscreen` display font, and `meadow`/`dusk` theme IDs with the semantic tokens in Section 2 (`obsidian` default, `daylight` light, `system` auto-resolve).
   - Keep World pixel-art sprite manifests and canvas helpers scoped strictly under `desktop/src/features/world/`.
2. **Desktop shell (`desktop/src/shell/Shell.tsx` & `shell.module.css`):**
   - Enforce the `44px` Icon Rail, `36px` Unified Command Bar + Live Agent Ribbon, and `24px` Engineering Status Bar geometry from Section 4.
3. **TUI themes (`tui/src/themes.ts` & `tui/src/solid/theme.ts`):**
   - Register `obsidian` (default) and `daylight` using the exact hex mapping in Section 5.1, keeping existing built-in themes (`mint`, `ember`, `slate`, `mono`, `aurora`, `day`, `contrast`) available for user preference compatibility.
4. **Website (`veasel.dev`):**
   - Consume the same `--bg-canvas`, `--bg-surface`, `--ink-*`, and `--accent-amber` / `--accent-cyan` / `--accent-emerald` / `--accent-crimson` tokens, adding `--text-hero` (`44px–56px`) for landing headlines while preserving all anti-slop rules and WCAG 2.2 AA ratios.
