import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusStore } from '../data/focus';
import type { FocusBridge } from '../types/focus';
import Shell from './Shell';

const mockFocusStore = vi.hoisted(() => ({ current: null as FocusStore | null }));
const mockStudios = vi.hoisted(() => ({
  list: [
    { id: 'engineering', name: 'Engineering', enabled: true, surfaces: ['/focus', '/code'] },
    { id: 'creative-studio', name: 'Creative Studio', enabled: false, surfaces: ['/creative'] },
    { id: 'social-studio', name: 'Social Studio', enabled: false, surfaces: ['/social'] },
  ],
}));

vi.mock('../data/veasel-focus', () => ({
  useVeaselFocusStore: () => mockFocusStore.current,
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

vi.mock('../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      listStudios: async () => ({ ok: true, studios: mockStudios.list }),
    },
    backend: null,
    backendUrl: 'http://127.0.0.1:4097',
    restartBackend: async () => {},
  }),
  useHealth: () => ({ data: { version: '1.0.0' } }),
}));

vi.mock('../data/live', () => ({
  LiveProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('../data/terminal', () => ({
  TerminalProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useTerminalSessions: () => ({
    available: false,
    loading: false,
    sessions: [],
    extras: {},
    activeId: null,
    creating: false,
    setCreating: () => {},
    setActiveId: () => {},
    focusSession: () => false,
    create: async () => null,
    stop: async () => false,
    close: async () => {},
    restart: async () => {},
  }),
}));

vi.mock('../features/library/LibraryView', () => ({
  default: () => (
    <div>
      <h1>Plugin Library</h1>
      <p>Mocked route target</p>
    </div>
  ),
}));

vi.mock('../features/focus/FocusView', () => ({
  default: () => <h1>Focus workspace</h1>,
}));

vi.mock('../features/code/CodeView', () => ({
  default: () => <h1>Code Workbench</h1>,
}));

vi.mock('../features/mission-control/MissionControlView', () => ({
  default: () => <h1>Mission Control</h1>,
}));

function noopFocusBridge(): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => [],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'noop' }),
    readThread: async () => null,
    updateThread: async () => ({ ok: false, error: 'noop' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: false, error: 'noop' }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async (_id, path, staged) => ({ ok: true, value: { path, staged, diff: '', truncated: false } }),
    onUpdate: () => () => {},
  };
}

describe('Shell routing for #/library', () => {
  beforeEach(() => {
    mockFocusStore.current = new FocusStore(noopFocusBridge());
    window.location.hash = '';
  });

  it('routes #/library to LibraryView and highlights the Library nav item instead of redirecting to #/focus', async () => {
    window.location.hash = '#/library';
    render(<Shell />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Plugin Library' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1, name: 'Focus workspace' })).not.toBeInTheDocument();

    const nav = screen.getByRole('navigation', { name: 'Destinations' });
    const libraryLink = Array.from(nav.querySelectorAll('a')).find((link) => link.textContent?.includes('Library'));
    expect(libraryLink).toBeDefined();
    expect(libraryLink).toHaveAttribute('aria-current', 'page');
    expect(libraryLink?.getAttribute('href')).toContain('#/library');
  });

  it('routes #/code to CodeView and highlights the Code nav item', async () => {
    window.location.hash = '#/code';
    render(<Shell />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Code Workbench' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Destinations' });
    const codeLink = Array.from(nav.querySelectorAll('a')).find((link) => link.textContent?.includes('Code'));
    expect(codeLink).toHaveAttribute('aria-current', 'page');
  });

  it('routes #/mission-control to MissionControlView and highlights the Mission nav item', async () => {
    window.location.hash = '#/mission-control';
    render(<Shell />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Mission Control' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Destinations' });
    const missionLink = Array.from(nav.querySelectorAll('a')).find((link) => link.textContent?.includes('Mission'));
    expect(missionLink).toHaveAttribute('aria-current', 'page');
  });

  it('still redirects unknown hash routes to #/focus', async () => {
    window.location.hash = '#/unknown-destination';
    render(<Shell />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();
  });

  it('renders the top command bar, live agent ribbon, theme toggle, and engineering status bar', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/focus';
    render(<Shell />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    // Command palette trigger in Top Command Bar
    expect(screen.getByRole('button', { name: /Search commands, sessions/i })).toBeInTheDocument();

    // Engineering status bar at bottom
    const statusBar = screen.getByRole('contentinfo', { name: 'Status bar' });
    expect(statusBar).toHaveTextContent('Connected');
    expect(statusBar).toHaveTextContent('veasel 1.0.0');

    // Theme toggle round-trips between Obsidian (dusk) and Daylight (meadow)
    const themeToggle = screen.getByRole('button', { name: /Switch to (Daylight light|Obsidian dark) theme/i });
    const firstExpected = document.documentElement.dataset.theme === 'dusk' ? 'meadow' : 'dusk';
    const secondExpected = firstExpected === 'dusk' ? 'meadow' : 'dusk';
    await user.click(themeToggle);
    expect(document.documentElement.dataset.theme).toBe(firstExpected);
    await user.click(themeToggle);
    expect(document.documentElement.dataset.theme).toBe(secondExpected);
  });

  it('mounts /studios and /people while hiding contextual /creative and /social until their studios are enabled', async () => {
    mockStudios.list = [
      { id: 'engineering', name: 'Engineering', enabled: true, surfaces: ['/focus', '/code'] },
      { id: 'creative-studio', name: 'Creative Studio', enabled: false, surfaces: ['/creative'] },
      { id: 'social-studio', name: 'Social Studio', enabled: false, surfaces: ['/social'] },
    ];
    window.location.hash = '#/focus';
    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <Shell />
      </QueryClientProvider>,
    );

    const nav = screen.getByRole('navigation', { name: 'Destinations' });
    await waitFor(() => {
      expect(nav.querySelector('a[href="#/studios"]')).not.toBeNull();
      expect(nav.querySelector('a[href="#/people"]')).not.toBeNull();
    });
    expect(nav.querySelector('a[href="#/creative"]')).toBeNull();
    expect(nav.querySelector('a[href="#/social"]')).toBeNull();
    unmount();

    // Enable Creative & Social studios -> contextual links appear immediately
    mockStudios.list = [
      { id: 'engineering', name: 'Engineering', enabled: true, surfaces: ['/focus', '/code'] },
      { id: 'creative-studio', name: 'Creative Studio', enabled: true, surfaces: ['/creative'] },
      { id: 'social-studio', name: 'Social Studio', enabled: true, surfaces: ['/social'] },
    ];
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc2}>
        <Shell />
      </QueryClientProvider>,
    );
    const nav2 = screen.getByRole('navigation', { name: 'Destinations' });
    await waitFor(() => {
      expect(nav2.querySelector('a[href="#/creative"]')).not.toBeNull();
      expect(nav2.querySelector('a[href="#/social"]')).not.toBeNull();
    });
  });
});
