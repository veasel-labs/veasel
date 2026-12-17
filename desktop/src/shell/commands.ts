import { DESTINATIONS, type DestinationPath } from './destinations';

export type CommandGroup = 'Go' | 'Session' | 'Appearance' | 'Help';

export type PaletteAction =
  | { type: 'navigate'; path: DestinationPath }
  | { type: 'toggle-assistant' }
  | { type: 'toggle-world-focus' }
  | { type: 'focus-thread'; threadId: string }
  | {
      type: 'world-jump';
      target: 'world-memory' | 'world-projects' | 'world-terminal' | 'world-attention';
    }
  | { type: 'world-project'; projectName: string }
  | {
      type: 'session';
      intent: 'new-terminal' | 'start-teamwork' | 'find-in-thread' | 'restart-backend' | 'open-studio-wizard';
    }
  | { type: 'theme'; theme: 'meadow' | 'dusk' | 'system' }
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

export const PALETTE_COMMANDS: readonly PaletteCommand[] = [
  ...DESTINATIONS.map<PaletteCommand>((destination) => ({
    id: `go:${destination.path}`,
    group: 'Go' as const,
    title: destination.path === '/assistant' ? 'Go to Veasel Assistant' : `Go to ${destination.label}`,
    hint: destination.question,
    keywords:
      destination.path === '/assistant'
        ? [destination.label, destination.path.slice(1), 'veasel', 'manage', 'management']
        : [destination.label, destination.path.slice(1)],
    action: { type: 'navigate', path: destination.path },
  })),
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
    id: 'session:open-studio-wizard',
    group: 'Session',
    title: 'Open Studios & Guided Setup Wizard',
    hint: 'Enable studio profiles, run Doctor checks, and verify workspace setup',
    keywords: ['studios', 'doctor', 'setup', 'wizard', 'creative', 'social'],
    action: { type: 'session', intent: 'open-studio-wizard' },
  },
  {
    id: 'appearance:meadow',
    group: 'Appearance',
    title: 'Use Meadow theme',
    keywords: ['light', 'theme'],
    action: { type: 'theme', theme: 'meadow' },
  },
  {
    id: 'appearance:dusk',
    group: 'Appearance',
    title: 'Use Dusk theme',
    keywords: ['dark', 'theme'],
    action: { type: 'theme', theme: 'dusk' },
  },
  {
    id: 'appearance:system',
    group: 'Appearance',
    title: 'Use System theme',
    keywords: ['auto', 'theme'],
    action: { type: 'theme', theme: 'system' },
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
  { keys: ['Ctrl', 'Shift', 'A'], action: 'Toggle Veasel Management Assistant' },
  { keys: ['Alt', 'W'], action: 'Toggle between World and Focus' },
  { keys: ['Ctrl', 'Shift', 'T'], action: 'Toggle Chat / Editor and integrated PTY terminal' },
  { keys: ['Ctrl', 'P'], action: 'Go to file in Code Workbench' },
  { keys: ['Ctrl', 'S'], action: 'Save active file in Code Workbench' },
  { keys: ['Ctrl', '`'], action: 'Toggle Terminal / Diagnostics drawer in Code' },
  { keys: ['Ctrl', 'F'], action: 'Find inside active Focus thread' },
  { keys: ['j', 'k'], action: 'Navigate hunks in Hunk Staging panel' },
  { keys: ['Space'], action: 'Stage or unstage active hunk' },
  { keys: ['r'], action: 'Discard active hunk (with confirmation)' },
  { keys: ['Esc'], action: 'Close the innermost dialog' },
  { keys: ['?'], action: 'Show this shortcut map' },
];

export function filterCommands(commands: readonly PaletteCommand[], query: string): PaletteCommand[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...commands];
  return commands.filter((command) => {
    const haystack = [command.title, command.hint ?? '', command.group, ...(command.keywords ?? [])]
      .join(' ')
      .toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}
