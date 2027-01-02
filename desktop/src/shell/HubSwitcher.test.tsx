import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AtkBridge, HubListResponse, HubProfile } from '../types/desktop-bridge';
import { HUB_CHANGED_EVENT } from './events';
import { HubSwitcher } from './HubSwitcher';

const mockBackendState = vi.hoisted(() => ({
  current: {
    backend: null as null | { hubId?: string; hubName?: string; isRemote?: boolean },
  },
}));

vi.mock('../data/backend', () => ({
  useBackend: () => ({
    client: null,
    backend: mockBackendState.current.backend,
    backendUrl: 'http://127.0.0.1:4097',
    restartBackend: async () => {},
  }),
}));

const localHub: HubProfile = {
  id: 'local',
  name: 'Local',
  url: '',
  isRemote: false,
  hasToken: false,
  tokenSource: 'local',
  createdAt: '',
};

const colibriHub: HubProfile = {
  id: 'colibri-hub',
  name: 'Colibri Hub',
  url: 'https://colibri.tailnet.ts.net',
  isRemote: true,
  hasToken: true,
  tokenSource: 'cli',
  createdAt: '2027-01-01T00:00:00Z',
};

function renderWithQuery(ui: React.ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
  const removeSpy = vi.spyOn(qc, 'removeQueries');
  return {
    ...render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>),
    invalidateSpy,
    removeSpy,
  };
}

describe('HubSwitcher', () => {
  const originalAtk = window.atk;

  afterEach(() => {
    window.atk = originalAtk;
    mockBackendState.current.backend = null;
  });

  it('degrades to a read-only host badge in plain browser mode when window.atk is absent', () => {
    delete window.atk;
    renderWithQuery(<HubSwitcher />);

    const badge = screen.getByTestId('hub-switcher-readonly');
    expect(badge).toBeInTheDocument();
    expect(screen.queryByTestId('hub-switcher-trigger')).not.toBeInTheDocument();
  });

  it('shows distinct remote badge, switches hubs with cache invalidation, and adds/removes hubs', async () => {
    const user = userEvent.setup();
    let listState: HubListResponse = {
      activeHubId: 'local',
      activeHub: localHub,
      hubs: [localHub, colibriHub],
    };

    const hubList = vi.fn(async () => listState);
    const hubSelect = vi.fn(async (id: string) => {
      const target = listState.hubs.find((h) => h.id === id) ?? localHub;
      listState = { activeHubId: target.id, activeHub: target, hubs: listState.hubs };
      return { ok: true as const, activeHubId: target.id, activeHub: target, backend: null };
    });
    const hubUpsert = vi.fn(async (input: { name: string; url: string; token?: string }) => {
      const created: HubProfile = {
        id: 'staging-hub',
        name: input.name,
        url: input.url,
        isRemote: true,
        hasToken: Boolean(input.token),
        tokenSource: input.token ? 'saved' : 'none',
        createdAt: '2027-01-02T00:00:00Z',
      };
      listState = { ...listState, hubs: [...listState.hubs, created] };
      return { ok: true as const, updated: false, hub: created };
    });
    const hubRemove = vi.fn(async (id: string) => {
      listState = {
        activeHubId: listState.activeHubId === id ? 'local' : listState.activeHubId,
        activeHub: localHub,
        hubs: listState.hubs.filter((h) => h.id !== id),
      };
      return { ok: true as const, activeHubId: listState.activeHubId };
    });

    window.atk = {
      hubList,
      hubSelect,
      hubUpsert,
      hubRemove,
    } as unknown as AtkBridge;

    const hubChangedSpy = vi.fn();
    window.addEventListener(HUB_CHANGED_EVENT, hubChangedSpy);

    const { invalidateSpy, removeSpy } = renderWithQuery(<HubSwitcher />);

    const trigger = await screen.findByTestId('hub-switcher-trigger');
    expect(trigger).toHaveTextContent('Local');
    expect(trigger).not.toHaveAttribute('data-remote');

    // Open popover and switch to Colibri Hub
    await user.click(trigger);
    expect(screen.getByRole('region', { name: 'Hub switcher' })).toBeInTheDocument();
    expect(screen.getByText(/CLI auth token/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Colibri Hub/i }));

    await waitFor(() => {
      expect(hubSelect).toHaveBeenCalledWith('colibri-hub');
      expect(removeSpy).toHaveBeenCalled();
      expect(invalidateSpy).toHaveBeenCalled();
      expect(hubChangedSpy).toHaveBeenCalledTimes(1);
    });

    expect(trigger).toHaveTextContent('Remote: Colibri Hub');
    expect(trigger).toHaveAttribute('data-remote', 'true');

    // Reject plain non-loopback http:// URL in inline add form
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: '+ Add Remote Hub' }));
    await user.type(screen.getByPlaceholderText('Colibri Hub'), 'Unsafe Hub');
    await user.type(screen.getByPlaceholderText('https://colibri.tailnet.ts.net'), 'http://insecure.example.com');
    await user.click(screen.getByRole('button', { name: 'Save Hub' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/https:\/\//i);
    expect(hubUpsert).not.toHaveBeenCalled();

    // Save valid HTTPS hub
    const urlInput = screen.getByPlaceholderText('https://colibri.tailnet.ts.net');
    const nameInput = screen.getByPlaceholderText('Colibri Hub');
    await user.clear(nameInput);
    await user.type(nameInput, 'Staging Hub');
    await user.clear(urlInput);
    await user.type(urlInput, 'https://staging.tailnet.ts.net');
    await user.click(screen.getByRole('button', { name: 'Save Hub' }));

    await waitFor(() => {
      expect(hubUpsert).toHaveBeenCalledWith({
        name: 'Staging Hub',
        url: 'https://staging.tailnet.ts.net',
      });
    });

    // Remove newly added hub
    await user.click(await screen.findByRole('button', { name: 'Remove Staging Hub' }));
    await waitFor(() => {
      expect(hubRemove).toHaveBeenCalledWith('staging-hub');
    });

    // Escape closes popover
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: 'Hub switcher' })).not.toBeInTheDocument();

    window.removeEventListener(HUB_CHANGED_EVENT, hubChangedSpy);
  });
});
