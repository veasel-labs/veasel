import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export interface Destination {
  path: DestinationPath;
  label: string;
  /** The question the destination answers (docs/desktop/UX_ARCHITECTURE.md). */
  question: string;
  component: LazyExoticComponent<ComponentType>;
}

export type DestinationPath = '/focus' | '/world' | '/providers' | '/library' | '/terminal';

export const DESTINATIONS: readonly Destination[] = [
  {
    path: '/focus',
    label: 'Focus',
    question: 'What should we build together in this session?',
    component: lazy(() => import('../features/focus/FocusView')),
  },
  {
    path: '/world',
    label: 'World',
    question: 'Where is everything, and what is actually happening?',
    component: lazy(() => import('../features/world/WorldView')),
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
