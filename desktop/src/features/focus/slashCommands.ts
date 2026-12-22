import { parseTeamworkCommand, type TeamworkParsedCommand } from '../../data/teamwork';

export type FocusModalId = 'help' | 'export' | 'usage' | 'map' | 'runs' | 'status' | 'checkpoints' | 'skills' | 'mcp';

export type FocusSlashAction =
  | { kind: 'open-modal'; modal: FocusModalId; initialArg?: string }
  | { kind: 'navigate'; path: string; search?: Record<string, string> }
  | { kind: 'theme'; themeId?: string }
  | { kind: 'new-session' }
  | { kind: 'show-sessions' }
  | { kind: 'open-assistant' }
  | { kind: 'open-subagents'; delegateTask?: string }
  | { kind: 'open-approvals-or-changes'; focusPending?: 'patch' | 'command' | 'mcp' | 'attention' }
  | { kind: 'clear-draft' }
  | { kind: 'fork'; label?: string }
  | { kind: 'rewind' }
  | { kind: 'steer'; directive: string }
  | { kind: 'teamwork'; command: TeamworkParsedCommand }
  | { kind: 'compact'; reason?: string }
  | { kind: 'export'; format?: 'md' | 'json' }
  | { kind: 'rename'; title: string }
  | { kind: 'checkpoint-create'; label?: string }
  | { kind: 'review'; scope?: 'uncommitted' | 'base' | 'commit'; target?: string }
  | { kind: 'history-older' }
  | { kind: 'skill-action'; verb: 'on' | 'off' | 'run'; pluginName: string; skillName: string }
  | { kind: 'mcp-trust-action'; trusted: boolean; pluginName: string; serverName: string }
  | { kind: 'unknown'; command: string; rawText: string };

export interface FocusSlashCommandMeta {
  name: string;
  usage?: string;
  category: 'session' | 'navigation' | 'tools' | 'agents' | 'help';
  description: string;
  appendSpace?: boolean;
}

export const FOCUS_SLASH_COMMANDS: readonly FocusSlashCommandMeta[] = [
  { name: '/help', category: 'help', description: 'Show Focus keyboard shortcuts and slash commands' },
  { name: '/new', category: 'session', description: 'Start a new Focus session' },
  {
    name: '/teamwork',
    usage: '/teamwork [--skip-interview] [prompt]',
    category: 'agents',
    description: 'Launch or manage multi-agent Teamwork',
    appendSpace: true,
  },
  {
    name: '/teamwork --skip-interview',
    usage: '/teamwork --skip-interview <prompt>',
    category: 'agents',
    description: 'Launch Teamwork immediately without interview',
    appendSpace: true,
  },
  {
    name: '/steer',
    usage: '/steer <directive>',
    category: 'session',
    description: 'Enqueue a live mid-run steering directive',
    appendSpace: true,
  },
  {
    name: '/fork',
    usage: '/fork [label]',
    category: 'session',
    description: 'Fork a new branch session from the latest turn',
    appendSpace: true,
  },
  { name: '/rewind', category: 'session', description: 'Rewind conversation and optional shadow checkpoint' },
  { name: '/side', category: 'agents', description: 'Open the Subagents and side tasks panel' },
  {
    name: '/compact',
    usage: '/compact [reason]',
    category: 'session',
    description: 'Compact session context into a summary anchor',
    appendSpace: true,
  },
  { name: '/clear', category: 'session', description: 'Clear the current composer draft' },
  { name: '/?', category: 'help', description: 'Alias for /help' },
  { name: '/sessions', category: 'session', description: 'Show and focus the Sessions rail' },
  {
    name: '/rename',
    usage: '/rename <title>',
    category: 'session',
    description: 'Rename the current session',
    appendSpace: true,
  },
  {
    name: '/export',
    usage: '/export [md|json]',
    category: 'session',
    description: 'Export current session as Markdown or JSON',
    appendSpace: true,
  },
  { name: '/status', category: 'session', description: 'Inspect session status and context handoffs' },
  { name: '/usage', category: 'session', description: 'Inspect token usage, cost, and analytics summary' },
  { name: '/limits', category: 'session', description: 'Inspect provider quotas, token budgets, and usage limits' },
  {
    name: '/map',
    usage: '/map [hint]',
    category: 'session',
    description: 'Inspect extractive repository map',
    appendSpace: true,
  },
  { name: '/runs', category: 'session', description: 'Inspect durable runs and operation results' },
  { name: '/history older', category: 'session', description: 'Load earlier messages in this session' },
  { name: '/history runs', category: 'session', description: 'Browse durable execution runs for this session' },
  {
    name: '/checkpoint create',
    usage: '/checkpoint create [label]',
    category: 'session',
    description: 'Create a workspace shadow checkpoint',
    appendSpace: true,
  },
  { name: '/checkpoints', category: 'session', description: 'List, restore, and prune workspace shadow checkpoints' },
  {
    name: '/review',
    usage: '/review [uncommitted|base <ref>|commit <sha>]',
    category: 'session',
    description: 'Run deterministic git diff review',
    appendSpace: true,
  },
  {
    name: '/delegate',
    usage: '/delegate [task]',
    category: 'agents',
    description: 'Delegate a task to an isolated subagent',
    appendSpace: true,
  },
  { name: '/agents', category: 'agents', description: 'Inspect or delegate subagents' },
  { name: '/skills', category: 'tools', description: 'Manage session skills and one-shot invocations' },
  {
    name: '/skill',
    usage: '/skill on|off|run <plugin>/<skill>',
    category: 'tools',
    description: 'Enable, disable, or invoke a plugin skill',
    appendSpace: true,
  },
  { name: '/mcp', category: 'tools', description: 'Manage session MCP trust or open MCP settings' },
  {
    name: '/mcp trust',
    usage: '/mcp trust <plugin>/<server>',
    category: 'tools',
    description: 'Trust an MCP server for this session',
    appendSpace: true,
  },
  {
    name: '/mcp untrust',
    usage: '/mcp untrust <plugin>/<server>',
    category: 'tools',
    description: 'Untrust an MCP server for this session',
    appendSpace: true,
  },
  { name: '/mcp calls', category: 'tools', description: 'Review pending MCP or tool approvals' },
  { name: '/patches', category: 'tools', description: 'Review pending file edits and working tree changes' },
  { name: '/commands', category: 'tools', description: 'Review pending command approvals and changes' },
  { name: '/attention', category: 'tools', description: 'Jump to pending approvals or attention items' },
  { name: '/plugins', category: 'tools', description: 'Open Plugin Library and extensions' },
  { name: '/library', category: 'tools', description: 'Open Plugin Library' },
  {
    name: '/theme',
    usage: '/theme [id]',
    category: 'navigation',
    description: 'Open Theme Studio or switch theme',
    appendSpace: true,
  },
  { name: '/connect', category: 'navigation', description: 'Open Providers and API key setup' },
  { name: '/models', category: 'navigation', description: 'Open Model catalog and defaults' },
  { name: '/settings', category: 'navigation', description: 'Open runtime and execution policy settings' },
  {
    name: '/doctor',
    category: 'navigation',
    description: 'Open System Triage and Diagnostics (/providers?panel=triage)',
  },
  {
    name: '/triage',
    category: 'navigation',
    description: 'Open System Triage and Diagnostics (/providers?panel=triage)',
  },
  { name: '/board', category: 'navigation', description: 'Open Ops Board in Mission Control' },
  { name: '/org', category: 'navigation', description: 'Open Organizations and RBAC in Mission Control' },
  { name: '/fleet', category: 'navigation', description: 'Open Shared Fleets in Mission Control' },
  { name: '/node', category: 'navigation', description: 'Open Runner Nodes in Mission Control' },
  { name: '/projects', category: 'navigation', description: 'Open Projects directory' },
  { name: '/project', category: 'navigation', description: 'Open Projects directory' },
  { name: '/creative', category: 'navigation', description: 'Open Creative Studio' },
  { name: '/social', category: 'navigation', description: 'Open Social Studio' },
  { name: '/intents', category: 'navigation', description: 'Open Intents and Social workbench' },
  { name: '/world', category: 'navigation', description: 'Switch to Cozy Pixel World' },
  { name: '/studios', category: 'navigation', description: 'Open Studios and Guided Setup' },
  { name: '/people', category: 'navigation', description: 'Open People collaborators' },
  { name: '/code', category: 'navigation', description: 'Open Code Workbench' },
  { name: '/terminal', category: 'navigation', description: 'Open Terminal destination' },
  { name: '/assistant', category: 'navigation', description: 'Open Veasel Management Assistant' },
  { name: '/veasel', category: 'navigation', description: 'Open Veasel Management Assistant' },
];

const THEME_ALIASES: Record<string, string> = {
  meadow: 'meadow',
  day: 'meadow',
  daylight: 'meadow',
  light: 'meadow',
  dusk: 'dusk',
  obsidian: 'dusk',
  dark: 'dusk',
  mint: 'dusk',
  slate: 'dusk',
  contrast: 'dusk',
  grove: 'grove',
  aurora: 'grove',
  ember: 'ember',
  iris: 'iris',
  'hornero-signal': 'hornero-signal',
  'hornero-signal-day': 'hornero-signal-day',
  system: 'system',
};

function splitPair(raw: string): { left: string; right: string } | null {
  const cleaned = raw.trim();
  const slashIdx = cleaned.indexOf('/');
  if (slashIdx <= 0 || slashIdx === cleaned.length - 1) return null;
  return {
    left: cleaned.slice(0, slashIdx).trim(),
    right: cleaned.slice(slashIdx + 1).trim(),
  };
}

export function dispatchFocusSlashCommand(rawInput: string): FocusSlashAction | null {
  const trimmed = rawInput.trim();
  if (!trimmed.startsWith('/')) return null;

  const teamworkParsed = parseTeamworkCommand(trimmed);
  if (teamworkParsed) {
    return { kind: 'teamwork', command: teamworkParsed };
  }

  const firstSpace = trimmed.search(/\s/);
  const head = (firstSpace === -1 ? trimmed : trimmed.slice(0, firstSpace)).toLowerCase();
  const rest = firstSpace === -1 ? '' : trimmed.slice(firstSpace + 1).trim();
  const restLower = rest.toLowerCase();

  switch (head) {
    case '/help':
    case '/?':
      return { kind: 'open-modal', modal: 'help', ...(rest ? { initialArg: rest } : {}) };
    case '/new':
      return { kind: 'new-session' };
    case '/sessions':
      return { kind: 'show-sessions' };
    case '/theme': {
      if (!rest) return { kind: 'theme' };
      const mapped = THEME_ALIASES[restLower];
      if (mapped) return { kind: 'theme', themeId: mapped };
      return { kind: 'theme' };
    }
    case '/connect':
      return { kind: 'navigate', path: '/providers', search: { panel: 'connect' } };
    case '/models':
      return { kind: 'navigate', path: '/providers', search: { panel: 'models' } };
    case '/settings':
      return { kind: 'navigate', path: '/providers', search: { panel: 'settings' } };
    case '/doctor':
    case '/triage':
      return { kind: 'navigate', path: '/providers', search: { panel: 'triage' } };
    case '/mcp': {
      if (!rest) return { kind: 'open-modal', modal: 'mcp' };
      if (restLower === 'calls' || restLower.startsWith('call ')) {
        return { kind: 'open-approvals-or-changes', focusPending: 'mcp' };
      }
      if (restLower === 'trust' || restLower.startsWith('trust ')) {
        const target = rest.slice('trust'.length).trim();
        const pair = splitPair(target);
        if (pair) {
          return { kind: 'mcp-trust-action', trusted: true, pluginName: pair.left, serverName: pair.right };
        }
        return { kind: 'open-modal', modal: 'mcp' };
      }
      if (restLower === 'untrust' || restLower.startsWith('untrust ')) {
        const target = rest.slice('untrust'.length).trim();
        const pair = splitPair(target);
        if (pair) {
          return { kind: 'mcp-trust-action', trusted: false, pluginName: pair.left, serverName: pair.right };
        }
        return { kind: 'open-modal', modal: 'mcp' };
      }
      if (
        restLower === 'add' ||
        restLower.startsWith('add ') ||
        restLower === 'remove' ||
        restLower.startsWith('remove ') ||
        restLower === 'credentials' ||
        restLower.startsWith('credential') ||
        restLower.startsWith('oauth') ||
        restLower.startsWith('enable') ||
        restLower.startsWith('disable')
      ) {
        return { kind: 'navigate', path: '/providers', search: { panel: 'mcp' } };
      }
      return { kind: 'open-modal', modal: 'mcp', initialArg: rest };
    }
    case '/skills':
      return { kind: 'open-modal', modal: 'skills', ...(rest ? { initialArg: rest } : {}) };
    case '/skill': {
      const parts = rest.split(/\s+/).filter(Boolean);
      const verb = (parts[0] ?? '').toLowerCase();
      const target = parts.slice(1).join(' ');
      if ((verb === 'on' || verb === 'off' || verb === 'run') && target) {
        const pair = splitPair(target);
        if (pair) {
          return { kind: 'skill-action', verb, pluginName: pair.left, skillName: pair.right };
        }
      }
      return { kind: 'open-modal', modal: 'skills', ...(rest ? { initialArg: rest } : {}) };
    }
    case '/plugins':
    case '/plugin':
    case '/library':
      return { kind: 'navigate', path: '/library' };
    case '/board':
      return { kind: 'navigate', path: '/mission-control', search: { tab: 'board' } };
    case '/org':
    case '/fleet':
    case '/node':
      return { kind: 'navigate', path: '/mission-control', search: { tab: 'sharing' } };
    case '/project':
    case '/projects':
      return { kind: 'navigate', path: '/projects' };
    case '/creative':
      return { kind: 'navigate', path: '/creative' };
    case '/social':
      return { kind: 'navigate', path: '/social' };
    case '/intents':
      return { kind: 'navigate', path: '/social', search: { panel: 'intents' } };
    case '/world':
      return { kind: 'navigate', path: '/world' };
    case '/studios':
      return { kind: 'navigate', path: '/studios' };
    case '/people':
      return { kind: 'navigate', path: '/people' };
    case '/code':
      return { kind: 'navigate', path: '/code' };
    case '/terminal':
      return { kind: 'navigate', path: '/terminal' };
    case '/assistant':
    case '/veasel':
      return { kind: 'open-assistant' };
    case '/agents':
    case '/side':
      return { kind: 'open-subagents' };
    case '/delegate':
      return { kind: 'open-subagents', ...(rest ? { delegateTask: rest } : {}) };
    case '/limits':
      return { kind: 'open-modal', modal: 'usage', initialArg: 'limits' };
    case '/usage':
      return { kind: 'open-modal', modal: 'usage' };
    case '/history': {
      if (restLower === 'runs') return { kind: 'open-modal', modal: 'runs' };
      if (restLower === 'older' || restLower === '') return { kind: 'history-older' };
      return { kind: 'unknown', command: `${head} ${rest}`, rawText: trimmed };
    }
    case '/runs':
      return { kind: 'open-modal', modal: 'runs' };
    case '/patches':
    case '/patch':
      return { kind: 'open-approvals-or-changes', focusPending: 'patch' };
    case '/commands':
    case '/command':
      return { kind: 'open-approvals-or-changes', focusPending: 'command' };
    case '/attention':
      return { kind: 'open-approvals-or-changes', focusPending: 'attention' };
    case '/clear':
      return { kind: 'clear-draft' };
    case '/fork':
      return { kind: 'fork', ...(rest ? { label: rest } : {}) };
    case '/rewind':
      return { kind: 'rewind' };
    case '/steer':
      return { kind: 'steer', directive: rest };
    case '/compact':
      return { kind: 'compact', ...(rest ? { reason: rest } : {}) };
    case '/export': {
      if (restLower === 'md' || restLower === 'markdown') return { kind: 'export', format: 'md' };
      if (restLower === 'json') return { kind: 'export', format: 'json' };
      return { kind: 'export' };
    }
    case '/status':
      return { kind: 'open-modal', modal: 'status' };
    case '/map':
      return { kind: 'open-modal', modal: 'map', ...(rest ? { initialArg: rest } : {}) };
    case '/rename':
      return { kind: 'rename', title: rest };
    case '/checkpoints':
      return { kind: 'open-modal', modal: 'checkpoints' };
    case '/checkpoint': {
      if (!rest || restLower === 'list') {
        return { kind: 'open-modal', modal: 'checkpoints' };
      }
      if (restLower === 'create' || restLower.startsWith('create ')) {
        const label = rest.slice('create'.length).trim();
        return { kind: 'checkpoint-create', ...(label ? { label } : {}) };
      }
      return { kind: 'open-modal', modal: 'checkpoints', initialArg: rest };
    }
    case '/review': {
      if (!rest || restLower === 'uncommitted') {
        return { kind: 'review', scope: 'uncommitted' };
      }
      if (restLower.startsWith('base ')) {
        return { kind: 'review', scope: 'base', target: rest.slice('base '.length).trim() };
      }
      if (restLower.startsWith('commit ')) {
        return { kind: 'review', scope: 'commit', target: rest.slice('commit '.length).trim() };
      }
      return { kind: 'review', scope: 'uncommitted' };
    }
    default:
      return { kind: 'unknown', command: head, rawText: trimmed };
  }
}
