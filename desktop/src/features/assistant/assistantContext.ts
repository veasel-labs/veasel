import { useMemo } from 'react';
import { useLocation, useSearchParams } from 'react-router';
import { useBackend } from '../../data/backend';
import { resolveScopedProject } from '../../data/projectScope';
import { useUniversalProjects } from '../../data/unified';
import type { AssistantUIContext } from '../../lib/api';
import { useSessionContext } from '../../shell/useSessionContext';

export interface QuickActionItem {
  id: string;
  label: string;
  prompt: string;
  contextual?: boolean;
}

export const UNIVERSAL_QUICK_ACTIONS: readonly QuickActionItem[] = [
  { id: 'overview', label: 'Overview', prompt: '/overview' },
  { id: 'projects', label: 'List Projects', prompt: '/projects' },
  { id: 'sessions', label: 'Sessions', prompt: '/sessions' },
  {
    id: 'discover',
    label: 'Discover Unlinked Repos',
    prompt: 'Discover unlinked local git repositories and summarize how they map to Veasel projects.',
  },
  { id: 'sync-manifest', label: 'Sync Manifest', prompt: '/sync-manifest' },
  { id: 'config', label: 'Show Config', prompt: '/config' },
  { id: 'help', label: 'Help', prompt: '/help' },
];

const ROUTE_TITLES: Record<string, string> = {
  '/focus': 'Focus',
  '/projects': 'Projects',
  '/assistant': 'Assistant',
  '/code': 'Code Workbench',
  '/mission-control': 'Mission Control',
  '/world': 'Veasel World',
  '/studios': 'Studios',
  '/people': 'People',
  '/creative': 'Creative Studio',
  '/social': 'Social Studio',
  '/providers': 'Settings & Providers',
  '/library': 'Plugin Library',
  '/terminal': 'Terminal',
};

const TAB_LABELS: Record<string, string> = {
  overview: 'Overview',
  board: 'Ops Board',
  autopilots: 'Autopilots',
  governance: 'Governance',
  sharing: 'Sharing & Nodes',
  attention: 'Attention',
  teamwork: 'Teamwork',
  loops: 'Loops',
  inbox: 'Review Inbox',
  accounts: 'Accounts',
  campaigns: 'Campaigns',
  brand: 'Brand Voice',
  analytics: 'Analytics',
  engineering: 'Engineering',
  access: 'Sharing & Access',
};

const PANEL_LABELS: Record<string, string> = {
  connect: 'Connect Provider',
  mcp: 'MCP Manager',
  runtime: 'Runtime & Safety',
  triage: 'Diagnostics',
  skills: 'Skills',
  cli: 'Coding CLIs',
  manifest: 'Manifest',
};

function workspaceLabelFromPath(path: string | undefined): string {
  if (!path) return 'Veasel';
  const trimmed = path.replace(/[\\/]+$/, '');
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] || trimmed || 'Veasel';
}

function humanizeToken(raw: string | null | undefined, map: Record<string, string>): string | undefined {
  if (!raw) return undefined;
  const key = raw.trim().toLowerCase();
  if (!key) return undefined;
  if (map[key]) return map[key];
  return raw
    .trim()
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function routeQuickActions(pathname: string, projectName?: string): QuickActionItem[] {
  if (pathname === '/providers') {
    return [
      {
        id: 'ctx-connect-provider',
        label: 'Help me connect a provider',
        prompt: 'Guide me step by step to connect and verify an AI provider or coding CLI in Veasel.',
        contextual: true,
      },
      {
        id: 'ctx-setup-mcp',
        label: 'Set up an MCP server',
        prompt: 'Help me configure, trust, and verify an MCP server in Veasel.',
        contextual: true,
      },
      {
        id: 'ctx-diagnostics',
        label: 'Run diagnostics',
        prompt: 'Check my Veasel provider health, sandbox readiness, and workspace configuration for issues.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/mission-control') {
    return [
      {
        id: 'ctx-create-autopilot',
        label: 'Create an autonomous autopilot',
        prompt: 'Help me design and configure an autonomous autopilot with safe schedules and guardrails.',
        contextual: true,
      },
      {
        id: 'ctx-explain-approvals',
        label: 'Explain pending approvals',
        prompt: 'Summarize pending attention items, approvals, and governance alerts across my sessions.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/social') {
    return [
      {
        id: 'ctx-social-setup',
        label: 'Guide me through X / Buffer setup',
        prompt: 'Walk me through setting up X API v2 / xurl or Buffer in Social Studio, including Draft-Only mode.',
        contextual: true,
      },
      {
        id: 'ctx-draft-campaign',
        label: 'Draft a campaign',
        prompt: 'Help me plan and draft a brand-safe social campaign grounded in my current projects.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/people') {
    return [
      {
        id: 'ctx-design-team',
        label: 'Design my agent team',
        prompt: 'Help me design durable collaborator personas (People) suited for my projects and workflow.',
        contextual: true,
      },
      {
        id: 'ctx-pick-models',
        label: 'Pick models for my team',
        prompt: 'Recommend the best provider and model choices for each role in my agent team.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/projects' || pathname.startsWith('/projects/')) {
    const scopeHint = projectName ? ` focused on ${projectName}` : '';
    return [
      {
        id: 'ctx-discover-local',
        label: 'Discover local repos',
        prompt: `Discover local git repositories and suggest how to link them into Veasel projects${scopeHint}.`,
        contextual: true,
      },
      {
        id: 'ctx-organize-projects',
        label: 'Organize my projects',
        prompt: `Review my Veasel projects and groups${scopeHint} and recommend clean organization and manifest sync steps.`,
        contextual: true,
      },
    ];
  }
  if (pathname === '/focus') {
    return [
      {
        id: 'ctx-help-session',
        label: 'Help with this session',
        prompt: 'Inspect my active Focus sessions and suggest next steps or how to unblock waiting work.',
        contextual: true,
      },
      {
        id: 'ctx-explain-safety',
        label: 'Explain permissions & safety',
        prompt: 'Explain Veasel permission modes (ask, accept-edits, plan, bypass) and execution policy safety.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/world') {
    return [
      {
        id: 'ctx-world-agents',
        label: 'Explain what agents are doing',
        prompt: 'Summarize what each active agent session and project in Veasel World is currently doing.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/library') {
    return [
      {
        id: 'ctx-recommend-plugins',
        label: 'Recommend plugins & skills',
        prompt: 'Recommend useful Veasel plugins, skills, and workspace packs for my current projects.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/studios') {
    return [
      {
        id: 'ctx-setup-studio',
        label: 'Configure a studio profile',
        prompt: 'Help me choose and enable the right Studio profiles and check toolchain readiness.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/code') {
    return [
      {
        id: 'ctx-explain-workspace',
        label: 'Explain workspace layout',
        prompt: 'Summarize the repositories and structure in my current workspace.',
        contextual: true,
      },
    ];
  }
  if (pathname === '/terminal') {
    return [
      {
        id: 'ctx-terminal-help',
        label: 'Troubleshoot my environment',
        prompt: 'Help me check CLI tools, PATH, and runtime environment for this workspace.',
        contextual: true,
      },
    ];
  }
  return [];
}

export interface LiveAssistantScreenContext {
  uiContext: AssistantUIContext;
  contextLabel: string;
  quickActions: QuickActionItem[];
}

export function useLiveAssistantUIContext(): LiveAssistantScreenContext {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { context } = useSessionContext();
  const { backend, client } = useBackend();
  const workspace = context.workspace || backend?.harness?.path || '';
  const projectsQuery = useUniversalProjects(workspace, {
    enabled: Boolean(client && typeof client.projects === 'function'),
  });
  const projects = useMemo(() => projectsQuery.data?.projects ?? [], [projectsQuery.data?.projects]);

  return useMemo(() => {
    const pathname = location.pathname || '/';
    const isProjectDetail = pathname.startsWith('/projects/');
    const routeProjectId = isProjectDetail
      ? decodeURIComponent(pathname.slice('/projects/'.length).split('/')[0] ?? '')
      : '';
    const activeProjectRef = routeProjectId || context.project?.trim() || '';
    const matchedProject = activeProjectRef ? resolveScopedProject(projects, activeProjectRef) : undefined;
    const projectId = matchedProject?.id || activeProjectRef || undefined;
    const projectName = matchedProject?.name || activeProjectRef || undefined;

    const viewTitle = isProjectDetail ? 'Project Workbench' : ROUTE_TITLES[pathname] || 'Veasel';
    const rawTab = searchParams.get('tab') || undefined;
    const rawPanel = searchParams.get('panel') || undefined;
    const tabLabel = humanizeToken(rawTab, TAB_LABELS);
    const panelLabel = humanizeToken(rawPanel, PANEL_LABELS);

    const threadParam = searchParams.get('thread');
    const personParam = searchParams.get('person');
    const sceneParam = searchParams.get('scene');
    const fileParam = searchParams.get('file');

    let selectedKind: string | undefined;
    let selectedId: string | undefined;
    let selectedLabel: string | undefined;

    if (routeProjectId) {
      selectedKind = 'project';
      selectedId = projectId;
      selectedLabel = projectName;
    } else if (threadParam) {
      selectedKind = 'thread';
      selectedId = threadParam;
      selectedLabel = threadParam;
    } else if (personParam) {
      selectedKind = 'person';
      selectedId = personParam;
      selectedLabel = personParam;
    } else if (sceneParam) {
      selectedKind = 'scene';
      selectedId = sceneParam;
      selectedLabel = sceneParam;
    } else if (fileParam) {
      selectedKind = 'file';
      selectedId = fileParam;
      selectedLabel = fileParam;
    }

    const wsName = workspaceLabelFromPath(workspace || undefined);
    const labelParts: string[] = [viewTitle];
    if (panelLabel) labelParts.push(panelLabel);
    else if (tabLabel) labelParts.push(tabLabel);
    if (projectName) labelParts.push(projectName);
    else if (wsName) labelParts.push(wsName);
    const contextLabel = labelParts.join(' · ');

    const summaryBits: string[] = [`Viewing ${viewTitle} (${pathname})`];
    if (panelLabel) summaryBits.push(`panel: ${panelLabel}`);
    if (tabLabel) summaryBits.push(`tab: ${tabLabel}`);
    if (projectName) summaryBits.push(`project: ${projectName}`);
    if (selectedKind && selectedLabel && selectedKind !== 'project') {
      summaryBits.push(`selected ${selectedKind}: ${selectedLabel}`);
    }
    if (workspace) summaryBits.push(`workspace: ${wsName}`);
    const summary = summaryBits.join(', ');

    const uiContext: AssistantUIContext = {
      route: pathname,
      view_title: viewTitle,
      ...(rawTab ? { active_tab: rawTab } : {}),
      ...(rawPanel ? { panel: rawPanel } : {}),
      ...(workspace ? { workspace } : {}),
      ...(projectId ? { project_id: projectId } : {}),
      ...(projectName ? { project_name: projectName } : {}),
      ...(selectedKind ? { selected_entity_kind: selectedKind } : {}),
      ...(selectedId ? { selected_entity_id: selectedId } : {}),
      ...(selectedLabel ? { selected_entity_label: selectedLabel } : {}),
      summary,
    };

    const contextual = routeQuickActions(pathname, projectName);
    const quickActions: QuickActionItem[] = [...contextual, ...UNIVERSAL_QUICK_ACTIONS];

    return {
      uiContext,
      contextLabel,
      quickActions,
    };
  }, [context.project, location.pathname, projects, searchParams, workspace]);
}
