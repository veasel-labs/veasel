import { DESTINATIONS, type DestinationPath } from './destinations';

export type CommandGroup = 'Go' | 'Session' | 'Files' | 'Fleet' | 'Appearance' | 'Help';
export type CommandMode = 'all' | 'actions' | 'threads' | 'files' | 'fleets';

export type PaletteAction =
  | { type: 'navigate'; path: DestinationPath }
  | { type: 'reload-view' }
  | { type: 'toggle-live-activity' }
  | { type: 'toggle-assistant' }
  | { type: 'toggle-world-focus' }
  | { type: 'focus-thread'; threadId: string }
  | { type: 'open-file'; path: string }
  | { type: 'launch-fleet'; fleetId: string }
  | { type: 'inspect-node'; nodeId: string }
  | {
      type: 'world-jump';
      target: 'world-memory' | 'world-projects' | 'world-terminal' | 'world-attention';
    }
  | { type: 'world-project'; projectName: string }
  | {
      type: 'session';
      intent:
        | 'new-terminal'
        | 'start-teamwork'
        | 'find-in-thread'
        | 'restart-backend'
        | 'toggle-close-to-tray'
        | 'quit-app'
        | 'open-studio-wizard'
        | 'export-session'
        | 'compact-session'
        | 'session-status'
        | 'session-usage'
        | 'repo-map'
        | 'durable-runs'
        | 'shadow-checkpoints'
        | 'deterministic-review'
        | 'session-skills'
        | 'session-mcp'
        | 'rename-session'
        | 'system-triage';
    }
  | { type: 'code-quick-open' }
  | { type: 'toggle-focus-rail' }
  | { type: 'cycle-chat-width' }
  | { type: 'toggle-density' }
  | { type: 'toggle-visual-register' }
  | { type: 'toggle-diff-scheme' }
  | { type: 'toggle-contrast' }
  | { type: 'toggle-sound' }
  | {
      type: 'theme';
      theme: 'meadow' | 'dusk' | 'grove' | 'ember' | 'iris' | 'hornero-signal' | 'hornero-signal-day' | 'system';
    }
  | { type: 'help'; intent: 'shortcuts' };

export interface PaletteCommand {
  id: string;
  group: CommandGroup;
  title: string;
  hint?: string;
  keys?: readonly string[];
  keywords?: readonly string[];
  action: PaletteAction;
}

export interface ChordDestination {
  key: string;
  path: DestinationPath;
  label: string;
}

export const CHORD_DESTINATIONS: readonly ChordDestination[] = [
  { key: 'f', path: '/focus', label: 'Focus' },
  { key: 'p', path: '/projects', label: 'Projects' },
  { key: 'a', path: '/assistant', label: 'Assistant' },
  { key: 'c', path: '/code', label: 'Code' },
  { key: 'm', path: '/mission-control', label: 'Mission Control' },
  { key: 'w', path: '/world', label: 'World' },
  { key: 's', path: '/studios', label: 'Studios' },
  { key: 'e', path: '/people', label: 'People' },
  { key: 'r', path: '/providers', label: 'Providers' },
  { key: 'l', path: '/library', label: 'Library' },
  { key: 't', path: '/terminal', label: 'Terminal' },
];

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  ...DESTINATIONS.map<PaletteCommand>((destination) => {
    const chord = CHORD_DESTINATIONS.find((item) => item.path === destination.path);
    return {
      id: `go:${destination.path}`,
      group: 'Go' as const,
      title: destination.path === '/assistant' ? 'Go to Veasel Assistant' : `Go to ${destination.label}`,
      hint: destination.question,
      keys: chord ? ['g', chord.key] : undefined,
      keywords:
        destination.path === '/assistant'
          ? [destination.label, destination.path.slice(1), 'veasel', 'manage', 'management']
          : [destination.label, destination.path.slice(1)],
      action: { type: 'navigate', path: destination.path },
    };
  }),
  {
    id: 'code:quick-open',
    group: 'Go',
    title: 'Go to file in Code Quick-Open',
    hint: 'Open Code Workbench and jump directly to a workspace file',
    keys: ['Ctrl', 'P'],
    keywords: ['code', 'file', 'quick', 'open', 'fuzzy', 'search'],
    action: { type: 'code-quick-open' },
  },
  {
    id: 'view:reload',
    group: 'Session',
    title: 'Reload current view',
    hint: 'Refresh active queries and live workspace data in place',
    keys: ['Alt', 'R'],
    keywords: ['reload', 'refresh', 'sync', 'live', 'update', 'view'],
    action: { type: 'reload-view' },
  },
  {
    id: 'live-activity:toggle',
    group: 'Session',
    title: 'Open Live Activity Observatory',
    hint: 'Stream live tools, agent turns, autopilots, approvals, and board events in real time',
    keys: ['Alt', 'L'],
    keywords: ['live', 'activity', 'observatory', 'sse', 'events', 'stream', 'tools', 'telemetry'],
    action: { type: 'toggle-live-activity' },
  },
  {
    id: 'assistant:toggle',
    group: 'Session',
    title: 'Open Veasel Assistant',
    hint: 'Toggle the global Veasel Management Assistant drawer',
    keys: ['Ctrl', 'Shift', 'A'],
    keywords: ['assistant', 'veasel', 'manage', 'drawer', 'chat'],
    action: { type: 'toggle-assistant' },
  },
  {
    id: 'go:toggle-world-focus',
    group: 'Go',
    title: 'Toggle World / Focus',
    hint: 'Switch smoothly between Cozy Pixel World and active Focus thread',
    keys: ['Alt', 'W'],
    keywords: ['world', 'focus', 'toggle', 'switch'],
    action: { type: 'toggle-world-focus' },
  },
  {
    id: 'focus:toggle-rail',
    group: 'Session',
    title: 'Toggle Focus thread rail',
    hint: 'Show or collapse the Focus sessions sidebar',
    keys: ['Ctrl', 'B'],
    keywords: ['focus', 'sidebar', 'rail', 'threads', 'collapse'],
    action: { type: 'toggle-focus-rail' },
  },
  {
    id: 'go:world-memory',
    group: 'Go',
    title: 'Open memory archive',
    hint: 'Semantic place · card index on the world grounds',
    keywords: ['world', 'memory', 'archive', 'records'],
    action: { type: 'world-jump', target: 'world-memory' },
  },
  {
    id: 'go:world-projects',
    group: 'Go',
    title: 'Open project houses',
    hint: 'Semantic district · real project cottages on /world',
    keywords: ['world', 'project', 'house', 'grounds'],
    action: { type: 'world-jump', target: 'world-projects' },
  },
  {
    id: 'go:world-terminal',
    group: 'Go',
    title: 'Open terminal workstation',
    hint: 'Semantic object · focus Terminal on the world',
    keywords: ['world', 'terminal', 'pty'],
    action: { type: 'world-jump', target: 'world-terminal' },
  },
  {
    id: 'go:world-attention',
    group: 'Go',
    title: 'Open attention (Needs you)',
    hint: 'Attention board · open Needs you and current recovery items',
    keywords: ['world', 'office', 'attention', 'needs'],
    action: { type: 'world-jump', target: 'world-attention' },
  },
  {
    id: 'session:start-teamwork',
    group: 'Session',
    title: 'Start Teamwork (/teamwork)',
    hint: 'Coordinate a multi-agent team with optional scoping interview',
    keywords: ['teamwork', 'team', 'agents', 'interview', 'multi-agent'],
    action: { type: 'session', intent: 'start-teamwork' },
  },
  {
    id: 'session:find-in-thread',
    group: 'Session',
    title: 'Find in conversation',
    hint: 'Search messages and tool output in the active Focus session',
    keys: ['Ctrl', 'F'],
    keywords: ['find', 'search', 'focus', 'thread'],
    action: { type: 'session', intent: 'find-in-thread' },
  },
  {
    id: 'session:new-terminal',
    group: 'Session',
    title: 'New terminal session',
    hint: 'Open a PTY at this workstation',
    keywords: ['pty', 'shell', 'dock', 'workstation'],
    action: { type: 'session', intent: 'new-terminal' },
  },
  {
    id: 'session:restart-backend',
    group: 'Session',
    title: 'Restart backend',
    hint: 'Relaunch the supervised serve process',
    keywords: ['serve', 'crash'],
    action: { type: 'session', intent: 'restart-backend' },
  },
  {
    id: 'session:toggle-close-to-tray',
    group: 'Session',
    title: 'Toggle close to system tray',
    hint: 'Keep Veasel Desktop running in the background tray when closing the window',
    keywords: ['tray', 'background', 'minimize', 'close'],
    action: { type: 'session', intent: 'toggle-close-to-tray' },
  },
  {
    id: 'session:quit-app',
    group: 'Session',
    title: 'Quit Veasel Desktop',
    hint: 'Exit the desktop app completely (including the system tray)',
    keywords: ['quit', 'exit', 'close', 'tray', 'shutdown'],
    action: { type: 'session', intent: 'quit-app' },
  },
  {
    id: 'session:open-studio-wizard',
    group: 'Session',
    title: 'Open Studios & Guided Setup Wizard',
    hint: 'Enable studio profiles, run Doctor checks, and verify workspace setup',
    keywords: ['studios', 'doctor', 'setup', 'wizard', 'creative', 'social'],
    action: { type: 'session', intent: 'open-studio-wizard' },
  },
  {
    id: 'session:export',
    group: 'Session',
    title: 'Export Focus session (/export)',
    hint: 'Download or copy active session as Markdown (.md) or JSON (.json)',
    keys: ['Ctrl', 'E'],
    keywords: ['export', 'markdown', 'json', 'download', 'transcript'],
    action: { type: 'session', intent: 'export-session' },
  },
  {
    id: 'session:compact',
    group: 'Session',
    title: 'Compact session context (/compact)',
    hint: 'Summarize older conversation turns into a persistent compaction anchor',
    keywords: ['compact', 'summarize', 'context', 'memory'],
    action: { type: 'session', intent: 'compact-session' },
  },
  {
    id: 'session:status',
    group: 'Session',
    title: 'Session Status & Context Handoffs (/status)',
    hint: 'Inspect session runtime info and create portable context handoffs',
    keywords: ['status', 'handoff', 'session', 'context'],
    action: { type: 'session', intent: 'session-status' },
  },
  {
    id: 'session:usage',
    group: 'Session',
    title: 'Session Usage, Cost & Limits (/usage, /limits)',
    hint: 'Inspect token counts, budgets, and 7-day analytics summary',
    keywords: ['usage', 'limits', 'tokens', 'cost', 'budget', 'analytics'],
    action: { type: 'session', intent: 'session-usage' },
  },
  {
    id: 'session:map',
    group: 'Session',
    title: 'Repository Map (/map)',
    hint: 'Browse ranked workspace files and symbols for the active session',
    keywords: ['map', 'repo', 'symbols', 'files', 'index'],
    action: { type: 'session', intent: 'repo-map' },
  },
  {
    id: 'session:runs',
    group: 'Session',
    title: 'Durable Runs & Operation Results (/runs)',
    hint: 'Inspect durable turn operations, cancel active runs, and view results',
    keywords: ['runs', 'operations', 'history', 'durable', 'result'],
    action: { type: 'session', intent: 'durable-runs' },
  },
  {
    id: 'session:checkpoints',
    group: 'Session',
    title: 'Shadow Checkpoints (/checkpoints)',
    hint: 'Create, restore, and prune isolated workspace shadow checkpoints',
    keywords: ['checkpoint', 'checkpoints', 'snapshot', 'restore', 'prune'],
    action: { type: 'session', intent: 'shadow-checkpoints' },
  },
  {
    id: 'session:review',
    group: 'Session',
    title: 'Run Deterministic Diff Review (/review)',
    hint: 'Run deterministic static git diff review and inspect findings',
    keywords: ['review', 'findings', 'lint', 'diff', 'git'],
    action: { type: 'session', intent: 'deterministic-review' },
  },
  {
    id: 'session:skills',
    group: 'Session',
    title: 'Session Skills (/skills, /skill)',
    hint: 'Enable, disable, or one-shot invoke plugin skills for this session',
    keywords: ['skills', 'skill', 'plugin'],
    action: { type: 'session', intent: 'session-skills' },
  },
  {
    id: 'session:mcp',
    group: 'Session',
    title: 'Session MCP Trust (/mcp trust|untrust)',
    hint: 'Manage trusted MCP servers for the active Focus session',
    keywords: ['mcp', 'trust', 'untrust', 'servers'],
    action: { type: 'session', intent: 'session-mcp' },
  },
  {
    id: 'session:rename',
    group: 'Session',
    title: 'Rename active session (/rename)',
    hint: 'Edit the title of the active Focus thread',
    keywords: ['rename', 'title', 'session'],
    action: { type: 'session', intent: 'rename-session' },
  },
  {
    id: 'session:triage',
    group: 'Session',
    title: 'System Triage & Diagnostics (/triage, /doctor)',
    hint: 'Run system self-diagnostics and sandbox/provider health checks',
    keywords: ['triage', 'doctor', 'diagnostics', 'health', 'sandbox'],
    action: { type: 'session', intent: 'system-triage' },
  },
  {
    id: 'appearance:meadow',
    group: 'Appearance',
    title: 'Use Meadow (Daylight) theme',
    keywords: ['light', 'theme', 'daylight', 'meadow'],
    action: { type: 'theme', theme: 'meadow' },
  },
  {
    id: 'appearance:dusk',
    group: 'Appearance',
    title: 'Use Dusk (Obsidian) theme',
    keywords: ['dark', 'theme', 'obsidian', 'dusk'],
    action: { type: 'theme', theme: 'dusk' },
  },
  {
    id: 'appearance:grove',
    group: 'Appearance',
    title: 'Use Grove theme',
    keywords: ['dark', 'theme', 'forest', 'grove'],
    action: { type: 'theme', theme: 'grove' },
  },
  {
    id: 'appearance:ember',
    group: 'Appearance',
    title: 'Use Ember theme',
    keywords: ['dark', 'theme', 'terracotta', 'ember'],
    action: { type: 'theme', theme: 'ember' },
  },
  {
    id: 'appearance:iris',
    group: 'Appearance',
    title: 'Use Iris theme',
    keywords: ['light', 'theme', 'violet', 'iris'],
    action: { type: 'theme', theme: 'iris' },
  },
  {
    id: 'appearance:hornero-signal',
    group: 'Appearance',
    title: 'Use Hornero Signal theme',
    keywords: ['dark', 'theme', 'hornero', 'signal', 'amber', 'cyan'],
    action: { type: 'theme', theme: 'hornero-signal' },
  },
  {
    id: 'appearance:hornero-signal-day',
    group: 'Appearance',
    title: 'Use Hornero Signal Day theme',
    keywords: ['light', 'theme', 'hornero', 'signal', 'day', 'amber', 'teal'],
    action: { type: 'theme', theme: 'hornero-signal-day' },
  },
  {
    id: 'appearance:system',
    group: 'Appearance',
    title: 'Use System theme',
    keywords: ['auto', 'theme'],
    action: { type: 'theme', theme: 'system' },
  },
  {
    id: 'appearance:chat-width-cycle',
    group: 'Appearance',
    title: 'Cycle Focus reading width',
    hint: 'Rotate between Standard (50rem), Wide (72rem), and Full width',
    keys: ['Alt', 'Shift', 'W'],
    keywords: ['width', 'reading', 'wide', 'full', 'standard', 'focus'],
    action: { type: 'cycle-chat-width' },
  },
  {
    id: 'appearance:density-toggle',
    group: 'Appearance',
    title: 'Toggle interface density (Comfortable / Compact)',
    hint: 'Scale row height (32px vs 28px) and panel spacing',
    keys: ['Alt', 'Shift', 'D'],
    keywords: ['density', 'compact', 'comfortable', 'spacing', 'rows'],
    action: { type: 'toggle-density' },
  },
  {
    id: 'appearance:visual-register-toggle',
    group: 'Appearance',
    title: 'Toggle visual register (Workshop / Executive)',
    hint: 'Switch between Atelier portraits + World rail and minimal geometric Executive mode',
    keywords: ['visual', 'register', 'executive', 'workshop', 'enterprise', 'minimal', 'portraits'],
    action: { type: 'toggle-visual-register' },
  },
  {
    id: 'appearance:diff-blue-orange',
    group: 'Appearance',
    title: 'Toggle colorblind diff palette (Blue / Orange)',
    hint: 'Switch added/removed diff colors for deuteranopia/protanopia accessibility',
    keywords: ['diff', 'colorblind', 'blue', 'orange', 'accessibility'],
    action: { type: 'toggle-diff-scheme' },
  },
  {
    id: 'appearance:contrast-high',
    group: 'Appearance',
    title: 'Toggle high contrast mode',
    hint: 'Boost text and hairline border contrast across Obsidian and Daylight',
    keywords: ['contrast', 'accessibility', 'borders'],
    action: { type: 'toggle-contrast' },
  },
  {
    id: 'appearance:sound-toggle',
    group: 'Appearance',
    title: 'Toggle attention notification chime',
    hint: 'Opt in or out of subtle audio chime when background Focus threads need you',
    keywords: ['sound', 'audio', 'notification', 'chime'],
    action: { type: 'toggle-sound' },
  },
  {
    id: 'help:shortcuts',
    group: 'Help',
    title: 'Keyboard shortcuts',
    keys: ['?'],
    keywords: ['bindings', 'hotkeys'],
    action: { type: 'help', intent: 'shortcuts' },
  },
];

export const SHORTCUTS: ReadonlyArray<{ keys: readonly string[]; action: string }> = [
  { keys: ['Ctrl', 'K'], action: 'Open the command palette' },
  { keys: ['Alt', 'L'], action: 'Toggle Live Activity Observatory' },
  { keys: ['Alt', 'R'], action: 'Reload current view' },
  { keys: ['Ctrl', 'Shift', 'A'], action: 'Toggle Veasel Management Assistant' },
  { keys: ['Alt', 'W'], action: 'Toggle between World and Focus' },
  { keys: ['Alt', 'Shift', 'W'], action: 'Cycle Focus reading width (Standard / Wide / Full)' },
  { keys: ['Alt', 'Shift', 'D'], action: 'Toggle interface density (Comfortable / Compact)' },
  { keys: ['Ctrl', 'B'], action: 'Toggle Focus thread rail' },
  { keys: ['Alt', '1..9'], action: 'Jump to active Focus thread 1–9' },
  { keys: ['Ctrl', 'Shift', 'T'], action: 'Toggle Chat / Editor and integrated PTY terminal' },
  { keys: ['Ctrl', 'P'], action: 'Go to file in Code Workbench' },
  { keys: ['Ctrl', 'S'], action: 'Save active file in Code Workbench' },
  { keys: ['Ctrl', '`'], action: 'Toggle Terminal / Diagnostics drawer in Code' },
  { keys: ['Ctrl', 'F'], action: 'Find inside active Focus thread' },
  { keys: ['Ctrl', 'E'], action: 'Export active Focus session (Markdown / JSON)' },
  { keys: ['Ctrl', 'R'], action: 'Jump to pending approval or Working tree review' },
  { keys: ['j', 'k'], action: 'Navigate hunks in Hunk Staging panel' },
  { keys: ['Space'], action: 'Stage or unstage active hunk' },
  { keys: ['r'], action: 'Discard active hunk (with confirmation)' },
  { keys: ['Esc'], action: 'Cancel running turn or close the innermost dialog' },
  { keys: ['?'], action: 'Show this shortcut map' },
];

export interface FrecencyEntry {
  count: number;
  lastUsed: number;
}

export type FrecencyMap = Record<string, FrecencyEntry>;

const FRECENCY_STORAGE_KEY = 'atk.palette.frecency';
const MAX_FRECENCY_ENTRIES = 100;
const FRECENCY_HALF_LIFE_MS = 7 * 24 * 60 * 60 * 1000;

export function readCommandFrecency(): FrecencyMap {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(FRECENCY_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: FrecencyMap = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (
        value &&
        typeof value === 'object' &&
        typeof (value as FrecencyEntry).count === 'number' &&
        typeof (value as FrecencyEntry).lastUsed === 'number'
      ) {
        clean[key] = { count: (value as FrecencyEntry).count, lastUsed: (value as FrecencyEntry).lastUsed };
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function recordCommandUsage(id: string, now = Date.now()): void {
  try {
    if (typeof window === 'undefined') return;
    const current = readCommandFrecency();
    const prev = current[id];
    current[id] = {
      count: (prev?.count ?? 0) + 1,
      lastUsed: now,
    };
    const entries = Object.entries(current);
    if (entries.length > MAX_FRECENCY_ENTRIES) {
      entries.sort((a, b) => computeFrecencyScore(b[1], now) - computeFrecencyScore(a[1], now));
      const trimmed: FrecencyMap = {};
      for (const [key, entry] of entries.slice(0, MAX_FRECENCY_ENTRIES)) {
        trimmed[key] = entry;
      }
      window.localStorage.setItem(FRECENCY_STORAGE_KEY, JSON.stringify(trimmed));
      return;
    }
    window.localStorage.setItem(FRECENCY_STORAGE_KEY, JSON.stringify(current));
  } catch {
    // localStorage unavailable
  }
}

export function clearCommandFrecency(): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(FRECENCY_STORAGE_KEY);
  } catch {
    // localStorage unavailable
  }
}

export function computeFrecencyScore(entry: FrecencyEntry | undefined, now = Date.now()): number {
  if (!entry || entry.count <= 0) return 0;
  const ageMs = Math.max(0, now - entry.lastUsed);
  const recency = Math.exp(-ageMs / FRECENCY_HALF_LIFE_MS);
  return Math.log2(entry.count + 1) * (0.5 + recency);
}

export function parsePaletteQuery(
  rawQuery: string,
  explicitMode: CommandMode = 'all',
): { mode: CommandMode; text: string; terms: string[] } {
  const trimmedStart = rawQuery.trimStart();
  let mode: CommandMode = explicitMode;
  let body = rawQuery;
  if (trimmedStart.startsWith('>')) {
    mode = 'actions';
    body = trimmedStart.slice(1);
  } else if (trimmedStart.startsWith('#')) {
    mode = 'threads';
    body = trimmedStart.slice(1);
  } else if (trimmedStart.startsWith('/')) {
    mode = 'files';
    body = trimmedStart.slice(1);
  } else if (trimmedStart.startsWith('@')) {
    mode = 'fleets';
    body = trimmedStart.slice(1);
  }
  const text = body.trim();
  const terms = text ? text.toLowerCase().split(/\s+/).filter(Boolean) : [];
  return { mode, text, terms };
}

function matchesMode(command: PaletteCommand, mode: CommandMode): boolean {
  if (mode === 'threads') return command.action.type === 'focus-thread';
  if (mode === 'files') return command.action.type === 'open-file' || command.action.type === 'code-quick-open';
  if (mode === 'fleets') {
    return (
      command.action.type === 'launch-fleet' ||
      command.action.type === 'inspect-node' ||
      command.id === 'go:/mission-control'
    );
  }
  if (mode === 'actions') return command.action.type !== 'focus-thread' && command.action.type !== 'open-file';
  return true;
}

export function filterCommands(
  commands: readonly PaletteCommand[],
  query: string,
  options?: {
    mode?: CommandMode;
    frecency?: FrecencyMap;
    now?: number;
  },
): PaletteCommand[] {
  const { mode, terms } = parsePaletteQuery(query, options?.mode ?? 'all');
  const frecency = options?.frecency;
  const now = options?.now ?? Date.now();

  const scoped = commands.filter((command) => matchesMode(command, mode));
  const matched =
    terms.length === 0
      ? scoped
      : scoped.filter((command) => {
          const haystack = [command.title, command.hint ?? '', command.group, ...(command.keywords ?? [])]
            .join(' ')
            .toLowerCase();
          return terms.every((term) => haystack.includes(term));
        });

  if (terms.length === 0 && !frecency) {
    return [...matched];
  }

  return matched
    .map((command, index) => {
      const titleLower = command.title.toLowerCase();
      let score = 0;
      if (terms.length > 0) {
        const fullTerm = terms.join(' ');
        if (titleLower.startsWith(fullTerm)) score += 40;
        else if (terms.every((t) => titleLower.includes(t))) score += 20;
        else score += 5;
      }
      if (frecency) {
        score += computeFrecencyScore(frecency[command.id], now) * 15;
      }
      return { command, index, score };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((item) => item.command);
}

export interface TextSegment {
  text: string;
  match: boolean;
}

export function splitMatchSegments(text: string, terms: readonly string[]): TextSegment[] {
  const cleanTerms = terms.map((t) => t.toLowerCase()).filter(Boolean);
  if (!text || cleanTerms.length === 0) {
    return text ? [{ text, match: false }] : [];
  }
  const lower = text.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const term of cleanTerms) {
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(term, from);
      if (idx === -1) break;
      ranges.push([idx, idx + term.length]);
      from = idx + term.length;
    }
  }
  if (ranges.length === 0) return [{ text, match: false }];

  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged: Array<[number, number]> = [];
  for (const [start, end] of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && start <= prev[1]) {
      prev[1] = Math.max(prev[1], end);
    } else {
      merged.push([start, end]);
    }
  }

  const segments: TextSegment[] = [];
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) segments.push({ text: text.slice(cursor, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < text.length) segments.push({ text: text.slice(cursor), match: false });
  return segments;
}
