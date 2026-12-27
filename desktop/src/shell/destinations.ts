import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { VectorIconName } from '../ui';

export interface Destination {
  id?: string;
  path: DestinationPath;
  label: string;
  icon?: VectorIconName;
  /** The question the destination answers (docs/desktop/UX_ARCHITECTURE.md). */
  question: string;
  component: LazyExoticComponent<ComponentType>;
  /** Contextual studio routes hidden from primary navigation when their studio profile is disabled. */
  contextualStudioId?: 'creative-studio' | 'social-studio';
}

export type DestinationPath =
  | '/focus'
  | '/projects'
  | '/assistant'
  | '/code'
  | '/mission-control'
  | '/world'
  | '/studios'
  | '/people'
  | '/creative'
  | '/social'
  | '/providers'
  | '/library'
  | '/terminal';

export const DESTINATIONS: readonly Destination[] = [
  {
    path: '/focus',
    label: 'Focus',
    question: 'What should we build together in this session?',
    component: lazy(() => import('../features/focus/FocusView')),
  },
  {
    path: '/projects',
    label: 'Projects',
    question: 'Manage unified engineering, research, creative, and social projects.',
    component: lazy(() => import('../features/projects/ProjectsView')),
  },
  {
    id: 'assistant',
    path: '/assistant',
    label: 'Assistant',
    icon: 'assistant',
    question: 'Query and manage projects, repositories, sessions, and configuration across Veasel.',
    component: lazy(() => import('../features/assistant/AssistantView')),
  },
  {
    path: '/code',
    label: 'Code',
    question: 'Inspect, edit, and diff files in the active workspace.',
    component: lazy(() => import('../features/code/CodeView')),
  },
  {
    path: '/mission-control',
    label: 'Mission',
    question: 'Monitor live sessions, approvals, teamwork, goals, continuous loops, worktrees, and providers.',
    component: lazy(() => import('../features/mission-control/MissionControlView')),
  },
  {
    path: '/world',
    label: 'World',
    question: 'Where is everything, and what is actually happening?',
    component: lazy(() => import('../features/world/WorldView')),
  },
  {
    path: '/studios',
    label: 'Studios',
    question: 'Which studio capabilities, workspace packs, and native toolchains are active?',
    component: lazy(() => import('../features/studios/StudiosView')),
  },
  {
    path: '/people',
    label: 'People',
    question: 'Which durable collaborators are defined and actively running in sessions?',
    component: lazy(() => import('../features/people/People')),
  },
  {
    path: '/creative',
    label: 'Creative',
    question: 'Plan, ingest, edit, preview, and ship 11-stage creative productions.',
    component: lazy(() => import('../features/creative/CreativeView')),
    contextualStudioId: 'creative-studio',
  },
  {
    path: '/social',
    label: 'Social',
    question: 'Compose, lint, review, schedule, and monitor brand-safe social dispatches.',
    component: lazy(() => import('../features/social/SocialView')),
    contextualStudioId: 'social-studio',
  },
  {
    path: '/providers',
    label: 'Providers',
    question: 'Which installed tools and workspace capabilities can Veasel use?',
    component: lazy(() => import('../features/providers/ProvidersView')),
  },
  {
    path: '/library',
    label: 'Library',
    question: 'Which curated Veasel plugins and linked packages are available?',
    component: lazy(() => import('../features/library/LibraryView')),
  },
  {
    path: '/terminal',
    label: 'Terminal',
    question: 'Where can I work directly in a local terminal session?',
    component: lazy(() => import('../features/terminal/TerminalView')),
  },
];

export function isDestinationVisibleInNav(
  destination: Destination,
  _surfaces: { creativeEnabled: boolean; socialEnabled: boolean },
  options?: { visualRegister?: 'workshop' | 'executive' },
): boolean {
  // M8 Unified IA: Creative & Social are embedded inside /projects/:id Project Workbench
  // while keeping /creative and /social routes mounted for backwards-compatible deep links.
  if (destination.path === '/creative' || destination.path === '/social') return false;
  // Executive visual register keeps the left rail focused on engineering surfaces;
  // Veasel World remains mounted and reachable via Ctrl+K or Alt+W.
  if (options?.visualRegister === 'executive' && destination.path === '/world') return false;
  return true;
}
