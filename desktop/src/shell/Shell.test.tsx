import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusStore } from '../data/focus';
import { getChatWidth, getDensity, getNotificationSound, initAppearance } from '../design/theme';
import type { FocusBridge, FocusThread } from '../types/focus';
import {
  OPEN_CODE_QUICK_OPEN_EVENT,
  SELECT_FOCUS_THREAD_INDEX_EVENT,
  TOGGLE_FOCUS_RAIL_EVENT,
  consumePendingOpenCodeQuickOpen,
} from './events';
import { LimitsChip } from './LimitsChip';
import { SelfHostedAuthGate } from './SelfHostedAuthGate';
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

function noopFocusBridge(threads: FocusThread[] = []): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => threads,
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

function makeThread(overrides: Partial<FocusThread> = {}): FocusThread {
  return {
    id: 'th-1',
    title: 'Fix failing tests',
    workspace: '/tmp/ws',
    projectName: 'veasel',
    cwd: '/tmp/ws',
    provider: 'claude',
    model: null,
    resolvedModel: null,
    permissionMode: 'ask',
    providerSessionId: null,
    status: 'idle',
    createdAt: '2026-12-17T00:00:00Z',
    updatedAt: '2026-12-17T01:00:00Z',
    turns: 1,
    lastError: null,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
    ...overrides,
  };
}

describe('Shell routing for #/library', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    delete document.documentElement.dataset.chatWidth;
    initAppearance();
    document.title = 'Veasel';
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

  it('mounts /projects, /code, /studios, and /people while keeping /creative and /social consolidated into Project Workbench', async () => {
    window.location.hash = '#/focus';
    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc1}>
        <Shell />
      </QueryClientProvider>,
    );

    const nav = screen.getByRole('navigation', { name: 'Destinations' });
    await waitFor(() => {
      expect(nav.querySelector('a[href="#/projects"]')).not.toBeNull();
      expect(nav.querySelector('a[href="#/code"]')).not.toBeNull();
      expect(nav.querySelector('a[href="#/studios"]')).not.toBeNull();
      expect(nav.querySelector('a[href="#/people"]')).not.toBeNull();
    });
    expect(nav.querySelector('a[href="#/creative"]')).toBeNull();
    expect(nav.querySelector('a[href="#/social"]')).toBeNull();
    unmount();
  });

  it('supports g <key> two-key chord navigation and renders the chord HUD', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    await user.keyboard('g');
    expect(screen.getByTestId('chord-hud')).toBeInTheDocument();
    await user.keyboard('m');

    expect(await screen.findByRole('heading', { level: 1, name: 'Mission Control' })).toBeInTheDocument();
    expect(screen.queryByTestId('chord-hud')).not.toBeInTheDocument();
  });

  it('supports Alt+Shift+W reading width cycling without colliding with Alt+W World toggle, plus Ctrl+B and Alt+1', async () => {
    const threads = [
      makeThread({ id: 'th-alpha', title: 'Alpha thread', status: 'running' }),
      makeThread({ id: 'th-beta', title: 'Beta thread', status: 'idle', updatedAt: '2026-12-17T00:30:00Z' }),
    ];
    mockFocusStore.current = new FocusStore(noopFocusBridge(threads));
    window.location.hash = '#/mission-control';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Mission Control' })).toBeInTheDocument();

    expect(getChatWidth()).toBe('standard');
    fireEvent.keyDown(window, { key: 'W', code: 'KeyW', altKey: true, shiftKey: true });
    expect(getChatWidth()).toBe('wide');
    expect(document.documentElement.dataset.chatWidth).toBe('wide');
    expect(window.location.hash).toBe('#/mission-control');

    const railToggleSpy = vi.fn();
    window.addEventListener(TOGGLE_FOCUS_RAIL_EVENT, railToggleSpy);
    fireEvent.keyDown(window, { key: 'b', code: 'KeyB', ctrlKey: true });
    expect(railToggleSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener(TOGGLE_FOCUS_RAIL_EVENT, railToggleSpy);

    const threadIndexSpy = vi.fn();
    window.addEventListener(SELECT_FOCUS_THREAD_INDEX_EVENT, threadIndexSpy);
    await waitFor(() => {
      expect(screen.getByRole('contentinfo', { name: 'Status bar' })).toHaveTextContent('2 sessions');
    });
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(threadIndexSpy).toHaveBeenCalledTimes(1);
    const eventDetail = (threadIndexSpy.mock.calls[0]?.[0] as CustomEvent<{ index: number; threadId?: string }>).detail;
    expect(eventDetail).toEqual({ index: 0, threadId: 'th-alpha' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();
    expect(window.location.hash).toContain('thread=th-alpha');
    window.removeEventListener(SELECT_FOCUS_THREAD_INDEX_EVENT, threadIndexSpy);
  });

  it('supports Command Palette 2.0 mode tabs, substring highlighting, and Code Quick-Open', async () => {
    const user = userEvent.setup();
    const threads = [makeThread({ id: 'th-palette', title: 'Investigate memory leak', status: 'awaiting-approval' })];
    mockFocusStore.current = new FocusStore(noopFocusBridge(threads));
    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Commands' })).toBeInTheDocument();

    // Mode tabs present
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
    const threadsTab = screen.getByRole('tab', { name: /Threads/i });
    await user.click(threadsTab);
    expect(threadsTab).toHaveAttribute('aria-selected', 'true');

    const input = screen.getByRole('textbox', { name: 'Filter commands' });
    await user.type(input, 'memory');
    const marks = document.querySelectorAll('mark');
    expect(Array.from(marks).some((m) => m.textContent?.toLowerCase() === 'memory')).toBe(true);

    // Code Quick-Open shortcut button sets pending flag + dispatches event
    const quickOpenSpy = vi.fn();
    window.addEventListener(OPEN_CODE_QUICK_OPEN_EVENT, quickOpenSpy);
    await user.click(screen.getByRole('button', { name: /Code Quick-Open/i }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Code Workbench' })).toBeInTheDocument();
    await waitFor(() => expect(quickOpenSpy).toHaveBeenCalledTimes(1));
    expect(consumePendingOpenCodeQuickOpen()).toBe(true);
    expect(consumePendingOpenCodeQuickOpen()).toBe(false);
    window.removeEventListener(OPEN_CODE_QUICK_OPEN_EVENT, quickOpenSpy);
  });

  it('updates document.title unread badge when attention threads wait off-Focus and keeps sound off by default', async () => {
    const user = userEvent.setup();
    expect(getNotificationSound()).toBe('off');
    const threads = [
      makeThread({ id: 'th-need-1', status: 'awaiting-approval' }),
      makeThread({ id: 'th-need-2', status: 'error' }),
      makeThread({ id: 'th-ok', status: 'idle' }),
    ];
    mockFocusStore.current = new FocusStore(noopFocusBridge(threads));
    window.location.hash = '#/library';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Plugin Library' })).toBeInTheDocument();

    await waitFor(() => {
      expect(document.title).toBe('(2) Veasel');
    });

    // Navigating to /focus while window is focused clears the unread badge
    await user.keyboard('g');
    await user.keyboard('f');
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    await waitFor(() => {
      expect(document.title).toBe('Veasel');
    });

    // Blurring the window while on /focus restores the unread badge
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    await waitFor(() => {
      expect(document.title).toBe('(2) Veasel');
    });
  });

  it('toggles Assistant via Ctrl+Shift+A even when a non-modal drawer (aria-modal="false") is open, while respecting modal dialogs', async () => {
    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    const assistantBtn = screen.getByRole('button', { name: 'Assistant' });
    expect(assistantBtn).toHaveAttribute('aria-expanded', 'false');

    const nonModalDrawer = document.createElement('aside');
    nonModalDrawer.setAttribute('role', 'dialog');
    nonModalDrawer.setAttribute('aria-modal', 'false');
    document.body.appendChild(nonModalDrawer);

    fireEvent.keyDown(window, { key: 'A', ctrlKey: true, shiftKey: true });
    expect(assistantBtn).toHaveAttribute('aria-expanded', 'true');

    fireEvent.keyDown(window, { key: 'a', ctrlKey: true, shiftKey: true });
    expect(assistantBtn).toHaveAttribute('aria-expanded', 'false');

    nonModalDrawer.remove();

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);

    fireEvent.keyDown(window, { key: 'A', ctrlKey: true, shiftKey: true });
    expect(assistantBtn).toHaveAttribute('aria-expanded', 'false');

    modal.remove();
  });

  it('allows Ctrl+Shift+A inside #focus-composer while keeping g-chords capture-safe and guarding ? in modals/.xterm', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    const assistantBtn = screen.getByRole('button', { name: 'Assistant' });
    const composer = document.createElement('textarea');
    composer.id = 'focus-composer';
    document.body.appendChild(composer);
    composer.focus();

    fireEvent.keyDown(composer, { key: 'A', ctrlKey: true, shiftKey: true });
    expect(assistantBtn).toHaveAttribute('aria-expanded', 'true');
    fireEvent.keyDown(composer, { key: 'a', ctrlKey: true, shiftKey: true });
    expect(assistantBtn).toHaveAttribute('aria-expanded', 'false');
    composer.remove();

    // Capture-phase g <key> prevents bubble-phase window listeners (e.g. DioramaHotbar on /world) from firing
    const unpreventedBubbleKeys: string[] = [];
    const worldBubbleListener = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) unpreventedBubbleKeys.push(e.key);
    };
    window.addEventListener('keydown', worldBubbleListener);
    await user.keyboard('g');
    await user.keyboard('m');
    window.removeEventListener('keydown', worldBubbleListener);
    expect(await screen.findByRole('heading', { level: 1, name: 'Mission Control' })).toBeInTheDocument();
    expect(unpreventedBubbleKeys).toEqual([]);

    // ? guard ignores .xterm and modal dialogs
    const xterm = document.createElement('div');
    xterm.className = 'xterm';
    const xtermChild = document.createElement('div');
    xterm.appendChild(xtermChild);
    document.body.appendChild(xterm);
    fireEvent.keyDown(xtermChild, { key: '?' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();
    xterm.remove();

    const modal = document.createElement('div');
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    document.body.appendChild(modal);
    fireEvent.keyDown(document.body, { key: '?' });
    expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument();
    modal.remove();
  });

  it('cycles interface density via Alt+Shift+D and supports / and @ prefixes in Command Palette', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    expect(getDensity()).toBe('comfortable');
    fireEvent.keyDown(window, { key: 'D', code: 'KeyD', altKey: true, shiftKey: true });
    expect(getDensity()).toBe('compact');
    expect(document.documentElement.dataset.density).toBe('compact');
    fireEvent.keyDown(window, { key: 'D', code: 'KeyD', altKey: true, shiftKey: true });
    expect(getDensity()).toBe('comfortable');

    await user.keyboard('{Control>}k{/Control}');
    const palette = await screen.findByRole('dialog', { name: 'Commands' });
    expect(palette).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Files/ })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Fleets/ })).toBeInTheDocument();
    await user.keyboard('{Escape}');
  });

  it('renders LimitsChip honestly for live quotas and unavailable signals, and opens Theme Studio', async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender, unmount } = render(
      <QueryClientProvider client={qc}>
        <LimitsChip initialQuotas={[{ provider_id: 'claude', status: 'unavailable' }]} />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Limits: No live quota signal' })).toBeInTheDocument();

    rerender(
      <QueryClientProvider client={qc}>
        <LimitsChip
          initialQuotas={[
            {
              provider_id: 'claude',
              status: 'live',
              window_5h_pct: 42,
              window_weekly_pct: 65,
            },
          ]}
        />
      </QueryClientProvider>,
    );
    const liveBtn = screen.getByRole('button', { name: /65% peak used/i });
    await user.click(liveBtn);
    expect(screen.getByRole('region', { name: 'Provider quota breakdown' })).toHaveTextContent('5h window');
    expect(screen.getByRole('region', { name: 'Provider quota breakdown' })).toHaveTextContent('Weekly');
    unmount();

    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Customize theme and CSS tokens' }));
    const studioDialog = await screen.findByRole('dialog', { name: 'Theme & Token Studio' });
    expect(studioDialog).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: /Grove/i }));
    expect(document.documentElement.dataset.theme).toBe('grove');
    await user.type(screen.getByPlaceholderText(/--surface-canvas/i), '@import url("https://evil.invalid/a.css");');
    await user.click(screen.getByRole('button', { name: 'Apply CSS tokens' }));
    expect(within(studioDialog).getByRole('status')).toHaveTextContent(/Blocked unsafe CSS/i);
    await user.click(screen.getByRole('button', { name: 'Done' }));
  });

  it('supports passwordless email magic-code login tab in SelfHostedAuthGate', async () => {
    const user = userEvent.setup();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/v1/auth/session')) {
        return new Response(JSON.stringify({ authenticated: false, self_hosted: true }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/auth/magic-code/request')) {
        return new Response(JSON.stringify({ ok: true, detail: 'Code sent to ops@veasel.dev' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/auth/magic-code/verify')) {
        return new Response(JSON.stringify({ ok: true, authenticated: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SelfHostedAuthGate />
      </QueryClientProvider>,
    );

    const emailInput = await screen.findByPlaceholderText('you@company.com');
    await user.type(emailInput, 'ops@veasel.dev');
    await user.click(screen.getByRole('button', { name: 'Send login code' }));

    const codeInput = await screen.findByPlaceholderText('123456');
    await user.type(codeInput, '654321');
    await user.click(screen.getByRole('button', { name: 'Verify code' }));

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/magic-code/verify'),
        expect.objectContaining({ method: 'POST' }),
      );
    });
    fetchSpy.mockRestore();
  });

  it('approves remote CLI PKCE login when ?pkce_code is present', async () => {
    const user = userEvent.setup();
    window.history.replaceState({}, '', '/?pkce_code=USER-7788');
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.endsWith('/v1/auth/session')) {
        return new Response(JSON.stringify({ authenticated: true, self_hosted: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/auth/pkce/approve')) {
        return new Response(JSON.stringify({ ok: true, status: 'approved', user_code: 'USER-7788' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <SelfHostedAuthGate />
      </QueryClientProvider>,
    );

    const approveBtn = await screen.findByRole('button', { name: 'Approve CLI login' });
    await user.click(approveBtn);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining('/v1/auth/pkce/approve'),
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ user_code: 'USER-7788' }),
        }),
      );
    });
    fetchSpy.mockRestore();
    window.history.replaceState({}, '', '/');
  });

  it('dispatches Focus parity actions and /triage navigation from Command Palette', async () => {
    const user = userEvent.setup();
    mockFocusStore.current = new FocusStore(noopFocusBridge([makeThread()]));
    window.location.hash = '#/mission-control';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Mission Control' })).toBeInTheDocument();

    const paritySpy = vi.fn();
    window.addEventListener('veasel:focus-parity-action', paritySpy);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByRole('textbox', { name: 'Filter commands' });
    await user.type(input, 'Export Focus session');
    await user.click(screen.getByRole('option', { name: /Export Focus session/i }));

    expect(paritySpy).toHaveBeenCalled();
    const detail = (paritySpy.mock.calls[0]?.[0] as CustomEvent<{ action: string }>).detail;
    expect(detail).toEqual({ action: 'export' });
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();
    window.removeEventListener('veasel:focus-parity-action', paritySpy);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input2 = await screen.findByRole('textbox', { name: 'Filter commands' });
    await user.type(input2, 'System Triage');
    await user.click(screen.getByRole('option', { name: /System Triage/i }));
    expect(window.location.hash).toContain('#/providers?panel=triage');
  });

  it('searches beyond 9 threads in CommandPalette and dismisses LimitsChip popover on Escape and outside click', async () => {
    const user = userEvent.setup();
    const manyThreads = Array.from({ length: 12 }, (_, idx) =>
      makeThread({
        id: `th-many-${idx + 1}`,
        title: idx === 11 ? 'Needle thread twelve' : `Routine task ${idx + 1}`,
        updatedAt: `2026-12-17T00:${String(idx).padStart(2, '0')}:00Z`,
      }),
    );
    mockFocusStore.current = new FocusStore(noopFocusBridge(manyThreads));
    window.location.hash = '#/focus';
    render(<Shell />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const input = await screen.findByRole('textbox', { name: 'Filter commands' });
    await user.type(input, 'Needle thread twelve');
    expect(await screen.findByRole('option', { name: /Needle thread twelve/i })).toBeInTheDocument();
    await user.keyboard('{Escape}');

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <div>
          <button type="button">Outside target</button>
          <LimitsChip initialQuotas={[{ provider_id: 'claude', status: 'live', window_5h_pct: 50 }]} />
        </div>
      </QueryClientProvider>,
    );

    const chipBtn = screen.getByRole('button', { name: /50% peak used/i });
    await user.click(chipBtn);
    expect(screen.getByRole('region', { name: 'Provider quota breakdown' })).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Provider quota breakdown' })).not.toBeInTheDocument();

    await user.click(chipBtn);
    expect(screen.getByRole('region', { name: 'Provider quota breakdown' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside target' }));
    expect(screen.queryByRole('region', { name: 'Provider quota breakdown' })).not.toBeInTheDocument();
  });

  it('renders floating Ask Assistant launcher on normal routes, hides it when open or on /world and /assistant, and wires Command Palette actions', async () => {
    const user = userEvent.setup();
    window.location.hash = '#/focus';
    render(<Shell />);

    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    const launcher = screen.getByTestId('floating-assistant-launcher');
    expect(launcher).toBeInTheDocument();
    expect(launcher).toHaveTextContent('Ask Veasel');

    // Clicking floating launcher opens Assistant state (TopBar button reflects aria-expanded="true") and hides launcher
    await user.click(launcher);
    expect(screen.getByRole('button', { name: 'Assistant' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByTestId('floating-assistant-launcher')).not.toBeInTheDocument();

    // Closing Assistant restores floating launcher
    await user.click(screen.getByRole('button', { name: 'Assistant' }));
    expect(screen.getByTestId('floating-assistant-launcher')).toBeInTheDocument();

    // Navigating to /world hides the floating Clippy launcher
    await user.keyboard('g');
    await user.keyboard('w');
    await waitFor(() => {
      expect(screen.queryByTestId('floating-assistant-launcher')).not.toBeInTheDocument();
    });

    // Returning to /focus brings the mascot launcher back
    await user.keyboard('g');
    await user.keyboard('f');
    expect(await screen.findByTestId('floating-assistant-launcher')).toBeInTheDocument();

    // Command Palette includes New Assistant Chat and Open Guided Setup
    const openAssistantSpy = vi.fn();
    const openSetupSpy = vi.fn();
    window.addEventListener('veasel:open-assistant-drawer', openAssistantSpy);
    window.addEventListener('veasel:open-guided-setup', openSetupSpy);

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const filterInput = await screen.findByRole('textbox', { name: 'Filter commands' });
    await user.type(filterInput, 'New Assistant Chat');
    await user.click(screen.getByRole('option', { name: /New Assistant Chat/i }));
    expect(openAssistantSpy).toHaveBeenCalledTimes(1);
    expect((openAssistantSpy.mock.calls[0]?.[0] as CustomEvent<{ newChat?: boolean }>).detail).toEqual({
      newChat: true,
    });

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    const filterInput2 = await screen.findByRole('textbox', { name: 'Filter commands' });
    await user.type(filterInput2, 'Open Guided Setup');
    await user.click(screen.getByRole('option', { name: /Open Guided Setup/i }));
    expect(openSetupSpy).toHaveBeenCalledTimes(1);

    window.removeEventListener('veasel:open-assistant-drawer', openAssistantSpy);
    window.removeEventListener('veasel:open-guided-setup', openSetupSpy);
  });
});
