import { beforeEach, describe, expect, it } from 'vitest';
import { DESTINATIONS } from './destinations';
import {
  CHORD_DESTINATIONS,
  clearCommandFrecency,
  filterCommands,
  PALETTE_COMMANDS,
  parsePaletteQuery,
  readCommandFrecency,
  recordCommandUsage,
  SHORTCUTS,
  splitMatchSegments,
  type PaletteCommand,
} from './commands';

describe('command palette routes', () => {
  it('offers only registered destinations and valid world jumps', () => {
    const paths = new Set(DESTINATIONS.map((destination) => destination.path));
    expect(paths.size).toBe(13);
    expect(paths).toEqual(
      new Set([
        '/focus',
        '/projects',
        '/assistant',
        '/code',
        '/mission-control',
        '/world',
        '/studios',
        '/people',
        '/creative',
        '/social',
        '/providers',
        '/library',
        '/terminal',
      ]),
    );

    for (const command of PALETTE_COMMANDS) {
      switch (command.action.type) {
        case 'navigate':
          expect(paths.has(command.action.path), command.id).toBe(true);
          break;
        case 'reload-view':
        case 'toggle-assistant':
        case 'toggle-world-focus':
          break;
        case 'world-jump':
          expect(['world-memory', 'world-projects', 'world-terminal', 'world-attention']).toContain(
            command.action.target,
          );
          break;
        case 'world-project':
          break;
        case 'session':
          if (command.action.intent === 'new-terminal') expect(paths.has('/terminal'), command.id).toBe(true);
          break;
        case 'theme':
        case 'help':
        case 'code-quick-open':
        case 'toggle-focus-rail':
        case 'cycle-chat-width':
        case 'toggle-density':
        case 'toggle-visual-register':
        case 'toggle-diff-scheme':
        case 'toggle-contrast':
        case 'toggle-sound':
        case 'open-file':
        case 'launch-fleet':
        case 'inspect-node':
          break;
      }
    }
  });

  it('keeps all mounted primary and contextual routes searchable in the palette', () => {
    for (const path of [
      '/focus',
      '/projects',
      '/assistant',
      '/code',
      '/mission-control',
      '/world',
      '/studios',
      '/people',
      '/creative',
      '/social',
      '/providers',
      '/library',
      '/terminal',
    ]) {
      expect(
        PALETTE_COMMANDS.some((command) => command.action.type === 'navigate' && command.action.path === path),
      ).toBe(true);
    }
  });

  it('registers Global Veasel Assistant commands and Ctrl+Shift+A shortcut', () => {
    const openAssistant = PALETTE_COMMANDS.find((command) => command.id === 'assistant:toggle');
    expect(openAssistant).toMatchObject({
      title: 'Open Veasel Assistant',
      keys: ['Ctrl', 'Shift', 'A'],
      action: { type: 'toggle-assistant' },
    });

    const goAssistant = PALETTE_COMMANDS.find((command) => command.id === 'go:/assistant');
    expect(goAssistant).toMatchObject({
      title: 'Go to Veasel Assistant',
      action: { type: 'navigate', path: '/assistant' },
    });

    expect(SHORTCUTS).toContainEqual({
      keys: ['Ctrl', 'Shift', 'A'],
      action: 'Toggle Veasel Management Assistant',
    });

    expect(PALETTE_COMMANDS.find((command) => command.id === 'view:reload')).toMatchObject({
      title: 'Reload current view',
      keys: ['Alt', 'R'],
      action: { type: 'reload-view' },
    });
    expect(SHORTCUTS).toContainEqual({
      keys: ['Alt', 'R'],
      action: 'Reload current view',
    });

    const veaselMatches = filterCommands(PALETTE_COMMANDS, 'veasel').map((command) => command.id);
    expect(veaselMatches).toEqual(expect.arrayContaining(['assistant:toggle', 'go:/assistant']));
  });

  it('keeps semantic world places and terminal actions', () => {
    const ids = PALETTE_COMMANDS.map((command) => command.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        'go:world-memory',
        'go:world-projects',
        'go:world-terminal',
        'go:world-attention',
        'session:new-terminal',
      ]),
    );
    expect(filterCommands(PALETTE_COMMANDS, 'pty').map((command) => command.id)).toContain('session:new-terminal');
  });

  it('removes palette rows that target unregistered product views', () => {
    const ids = PALETTE_COMMANDS.map((command) => command.id);
    expect(ids).not.toEqual(
      expect.arrayContaining([
        'go:world-knowledge',
        'people:create',
        'people:import-munder',
        'library:review-installation',
        'go:switch-workspace',
        'session:start-job',
        'session:run-loop',
        'session:start-swarm',
        'session:next-needs-me',
      ]),
    );
  });

  it('filters commands by title and keywords', () => {
    expect(filterCommands(PALETTE_COMMANDS, 'providers').map((command) => command.id)).toContain('go:/providers');
    expect(filterCommands(PALETTE_COMMANDS, 'workstation').map((command) => command.id)).toContain(
      'session:new-terminal',
    );
  });
});

describe('command palette 2.0 mode filtering, frecency, highlighting, and chords', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearCommandFrecency();
  });

  const sampleCommands: PaletteCommand[] = [
    ...PALETTE_COMMANDS,
    {
      id: 'session:focus:t1',
      group: 'Session',
      title: 'Working: Fix auth token refresh',
      hint: 'veasel · Working',
      action: { type: 'focus-thread', threadId: 't1' },
    },
    {
      id: 'session:focus:t2',
      group: 'Session',
      title: 'Needs you: Approve deploy',
      hint: 'api · Approval required',
      action: { type: 'focus-thread', threadId: 't2' },
    },
  ];

  it('parses > actions, # threads, / files, and @ fleets prefixes and scopes filterCommands accordingly', () => {
    expect(parsePaletteQuery('> theme')).toEqual({ mode: 'actions', text: 'theme', terms: ['theme'] });
    expect(parsePaletteQuery('# deploy')).toEqual({ mode: 'threads', text: 'deploy', terms: ['deploy'] });
    expect(parsePaletteQuery('/ shell')).toEqual({ mode: 'files', text: 'shell', terms: ['shell'] });
    expect(parsePaletteQuery('@ ops')).toEqual({ mode: 'fleets', text: 'ops', terms: ['ops'] });
    expect(parsePaletteQuery('focus', 'all')).toEqual({ mode: 'all', text: 'focus', terms: ['focus'] });

    const threadOnly = filterCommands(sampleCommands, '#');
    expect(threadOnly.map((c) => c.id)).toEqual(['session:focus:t1', 'session:focus:t2']);

    const actionOnly = filterCommands(sampleCommands, '> approve');
    expect(actionOnly).toHaveLength(0);

    const explicitThreads = filterCommands(sampleCommands, 'auth', { mode: 'threads' });
    expect(explicitThreads.map((c) => c.id)).toEqual(['session:focus:t1']);
  });

  it('boosts frecency-recorded commands above unused peers', () => {
    const now = 1_700_000_000_000;
    recordCommandUsage('go:/terminal', now);
    recordCommandUsage('go:/terminal', now + 1000);
    const frecency = readCommandFrecency();
    expect(frecency['go:/terminal']?.count).toBe(2);

    const ranked = filterCommands(PALETTE_COMMANDS, 't', { frecency, now: now + 2000 });
    expect(ranked[0]?.id).toBe('go:/terminal');
  });

  it('splits match segments safely for <mark> highlighting', () => {
    expect(splitMatchSegments('Go to Terminal', ['term'])).toEqual([
      { text: 'Go to ', match: false },
      { text: 'Term', match: true },
      { text: 'inal', match: false },
    ]);
    expect(splitMatchSegments('Assistant [Ctrl+Shift+A]', ['ctrl+'])).toEqual([
      { text: 'Assistant [', match: false },
      { text: 'Ctrl+', match: true },
      { text: 'Shift+A]', match: false },
    ]);
  });

  it('defines all 11 g <key> navigation chords', () => {
    expect(CHORD_DESTINATIONS.map((d) => [d.key, d.path])).toEqual([
      ['f', '/focus'],
      ['p', '/projects'],
      ['a', '/assistant'],
      ['c', '/code'],
      ['m', '/mission-control'],
      ['w', '/world'],
      ['s', '/studios'],
      ['e', '/people'],
      ['r', '/providers'],
      ['l', '/library'],
      ['t', '/terminal'],
    ]);
  });
});
