import { describe, expect, it } from 'vitest';
import { filterComposerSuggestions, SLASH_COMMAND_SUGGESTIONS } from './composerMentions';
import { dispatchFocusSlashCommand } from './slashCommands';

describe('dispatchFocusSlashCommand', () => {
  it('returns null for normal prompts', () => {
    expect(dispatchFocusSlashCommand('')).toBeNull();
    expect(dispatchFocusSlashCommand('fix the failing test')).toBeNull();
    expect(dispatchFocusSlashCommand('check src/api/v1/routes')).toBeNull();
  });

  it('routes all session parity modals, actions, and navigation targets', () => {
    expect(dispatchFocusSlashCommand('/help')).toEqual({ kind: 'open-modal', modal: 'help' });
    expect(dispatchFocusSlashCommand('/?')).toEqual({ kind: 'open-modal', modal: 'help' });
    expect(dispatchFocusSlashCommand('/new')).toEqual({ kind: 'new-session' });
    expect(dispatchFocusSlashCommand('/sessions')).toEqual({ kind: 'show-sessions' });
    expect(dispatchFocusSlashCommand('/theme dusk')).toEqual({ kind: 'theme', themeId: 'dusk' });
    expect(dispatchFocusSlashCommand('/theme')).toEqual({ kind: 'theme' });
    expect(dispatchFocusSlashCommand('/connect')).toEqual({
      kind: 'navigate',
      path: '/providers',
      search: { panel: 'connect' },
    });
    expect(dispatchFocusSlashCommand('/models')).toEqual({
      kind: 'navigate',
      path: '/providers',
      search: { panel: 'models' },
    });
    expect(dispatchFocusSlashCommand('/settings')).toEqual({
      kind: 'navigate',
      path: '/providers',
      search: { panel: 'settings' },
    });
    expect(dispatchFocusSlashCommand('/triage')).toEqual({
      kind: 'navigate',
      path: '/providers',
      search: { panel: 'triage' },
    });
    expect(dispatchFocusSlashCommand('/doctor')).toEqual({
      kind: 'navigate',
      path: '/providers',
      search: { panel: 'triage' },
    });
    expect(dispatchFocusSlashCommand('/mcp')).toEqual({ kind: 'open-modal', modal: 'mcp' });
    expect(dispatchFocusSlashCommand('/mcp trust core/fs')).toEqual({
      kind: 'mcp-trust-action',
      trusted: true,
      pluginName: 'core',
      serverName: 'fs',
    });
    expect(dispatchFocusSlashCommand('/mcp untrust core/fs')).toEqual({
      kind: 'mcp-trust-action',
      trusted: false,
      pluginName: 'core',
      serverName: 'fs',
    });
    expect(dispatchFocusSlashCommand('/mcp calls')).toEqual({
      kind: 'open-approvals-or-changes',
      focusPending: 'mcp',
    });
    expect(dispatchFocusSlashCommand('/skills')).toEqual({ kind: 'open-modal', modal: 'skills' });
    expect(dispatchFocusSlashCommand('/skill run core/lint')).toEqual({
      kind: 'skill-action',
      verb: 'run',
      pluginName: 'core',
      skillName: 'lint',
    });
    expect(dispatchFocusSlashCommand('/plugins')).toEqual({ kind: 'navigate', path: '/library' });
    expect(dispatchFocusSlashCommand('/library')).toEqual({ kind: 'navigate', path: '/library' });
    expect(dispatchFocusSlashCommand('/board')).toEqual({
      kind: 'navigate',
      path: '/mission-control',
      search: { tab: 'board' },
    });
    expect(dispatchFocusSlashCommand('/org')).toEqual({
      kind: 'navigate',
      path: '/mission-control',
      search: { tab: 'sharing' },
    });
    expect(dispatchFocusSlashCommand('/fleet')).toEqual({
      kind: 'navigate',
      path: '/mission-control',
      search: { tab: 'sharing' },
    });
    expect(dispatchFocusSlashCommand('/node')).toEqual({
      kind: 'navigate',
      path: '/mission-control',
      search: { tab: 'sharing' },
    });
    expect(dispatchFocusSlashCommand('/project')).toEqual({ kind: 'navigate', path: '/projects' });
    expect(dispatchFocusSlashCommand('/projects')).toEqual({ kind: 'navigate', path: '/projects' });
    expect(dispatchFocusSlashCommand('/creative')).toEqual({ kind: 'navigate', path: '/creative' });
    expect(dispatchFocusSlashCommand('/social')).toEqual({ kind: 'navigate', path: '/social' });
    expect(dispatchFocusSlashCommand('/intents')).toEqual({
      kind: 'navigate',
      path: '/social',
      search: { panel: 'intents' },
    });
    expect(dispatchFocusSlashCommand('/world')).toEqual({ kind: 'navigate', path: '/world' });
    expect(dispatchFocusSlashCommand('/studios')).toEqual({ kind: 'navigate', path: '/studios' });
    expect(dispatchFocusSlashCommand('/people')).toEqual({ kind: 'navigate', path: '/people' });
    expect(dispatchFocusSlashCommand('/assistant')).toEqual({ kind: 'open-assistant' });
    expect(dispatchFocusSlashCommand('/veasel')).toEqual({ kind: 'open-assistant' });
    expect(dispatchFocusSlashCommand('/agents')).toEqual({ kind: 'open-subagents' });
    expect(dispatchFocusSlashCommand('/side')).toEqual({ kind: 'open-subagents' });
    expect(dispatchFocusSlashCommand('/delegate inspect auth flow')).toEqual({
      kind: 'open-subagents',
      delegateTask: 'inspect auth flow',
    });
    expect(dispatchFocusSlashCommand('/limits')).toEqual({
      kind: 'open-modal',
      modal: 'usage',
      initialArg: 'limits',
    });
    expect(dispatchFocusSlashCommand('/usage')).toEqual({ kind: 'open-modal', modal: 'usage' });
    expect(dispatchFocusSlashCommand('/history older')).toEqual({ kind: 'history-older' });
    expect(dispatchFocusSlashCommand('/history runs')).toEqual({ kind: 'open-modal', modal: 'runs' });
    expect(dispatchFocusSlashCommand('/runs')).toEqual({ kind: 'open-modal', modal: 'runs' });
    expect(dispatchFocusSlashCommand('/patches')).toEqual({
      kind: 'open-approvals-or-changes',
      focusPending: 'patch',
    });
    expect(dispatchFocusSlashCommand('/commands')).toEqual({
      kind: 'open-approvals-or-changes',
      focusPending: 'command',
    });
    expect(dispatchFocusSlashCommand('/clear')).toEqual({ kind: 'clear-draft' });
    expect(dispatchFocusSlashCommand('/fork feat-x')).toEqual({ kind: 'fork', label: 'feat-x' });
    expect(dispatchFocusSlashCommand('/rewind')).toEqual({ kind: 'rewind' });
    expect(dispatchFocusSlashCommand('/steer check edge cases')).toEqual({
      kind: 'steer',
      directive: 'check edge cases',
    });
    expect(dispatchFocusSlashCommand('/teamwork --skip-interview build api')).toEqual({
      kind: 'teamwork',
      command: { kind: 'launch', prompt: 'build api', skipInterview: true },
    });
    expect(dispatchFocusSlashCommand('/compact manual')).toEqual({ kind: 'compact', reason: 'manual' });
    expect(dispatchFocusSlashCommand('/export json')).toEqual({ kind: 'export', format: 'json' });
    expect(dispatchFocusSlashCommand('/status')).toEqual({ kind: 'open-modal', modal: 'status' });
    expect(dispatchFocusSlashCommand('/map auth')).toEqual({
      kind: 'open-modal',
      modal: 'map',
      initialArg: 'auth',
    });
    expect(dispatchFocusSlashCommand('/rename Auth parity')).toEqual({
      kind: 'rename',
      title: 'Auth parity',
    });
    expect(dispatchFocusSlashCommand('/checkpoint create pre-merge')).toEqual({
      kind: 'checkpoint-create',
      label: 'pre-merge',
    });
    expect(dispatchFocusSlashCommand('/checkpoints')).toEqual({ kind: 'open-modal', modal: 'checkpoints' });
    expect(dispatchFocusSlashCommand('/review base main')).toEqual({
      kind: 'review',
      scope: 'base',
      target: 'main',
    });
  });

  it('returns unknown for unrecognized slash commands instead of passing silently to LLM', () => {
    expect(dispatchFocusSlashCommand('/foo bar')).toEqual({
      kind: 'unknown',
      command: '/foo',
      rawText: '/foo bar',
    });
  });

  it('keeps /teamwork in the top 10 empty-query slash suggestions for composer autocomplete', () => {
    const top10 = filterComposerSuggestions(SLASH_COMMAND_SUGGESTIONS, '/', '', 10).map((item) => item.label);
    expect(top10).toContain('/teamwork');
  });
});
