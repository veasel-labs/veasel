import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProvidersView from './ProvidersView';

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProvidersView Execution Policy & Autonomy panel', () => {
  it('renders live policy controls at the top and persists updates via POST /v1/config/execution-policy', async () => {
    let policyState = {
      allow_auto_edit: false,
      allow_autonomous: false,
      default_policy: 'ask' as 'ask' | 'auto-edit' | 'sandbox-auto',
      effective_allow_auto_edit: false,
      effective_allow_autonomous: false,
      env_allow_auto_edit: false,
      env_allow_autonomous: false,
    };
    const postedPayloads: Array<Record<string, unknown>> = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/v1/config/execution-policy') && method === 'GET') {
        return new Response(JSON.stringify(policyState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/config/execution-policy') && method === 'POST') {
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        postedPayloads.push(body);
        policyState = {
          ...policyState,
          ...(typeof body.allow_auto_edit === 'boolean' ? { allow_auto_edit: body.allow_auto_edit } : {}),
          ...(typeof body.allow_autonomous === 'boolean' ? { allow_autonomous: body.allow_autonomous } : {}),
          ...(typeof body.default_policy === 'string'
            ? { default_policy: body.default_policy as 'ask' | 'auto-edit' | 'sandbox-auto' }
            : {}),
        };
        policyState.effective_allow_auto_edit = policyState.allow_auto_edit || policyState.allow_autonomous;
        policyState.effective_allow_autonomous = policyState.allow_autonomous;
        return new Response(JSON.stringify(policyState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'Execution Policy & Autonomy' });
    const defaultSelect = await within(panel).findByLabelText('Default execution policy');
    expect(defaultSelect).toHaveValue('ask');
    expect(within(panel).getAllByText('Disabled')).toHaveLength(2);

    // Toggle Allow Auto-Edit ON.
    const autoEditSwitch = within(panel).getByRole('switch', {
      name: 'Allow Auto-Edit (Teamwork & workspace edits)',
    });
    expect(autoEditSwitch).toHaveAttribute('aria-checked', 'false');
    await user.click(autoEditSwitch);

    await waitFor(() =>
      expect(
        within(panel).getByRole('switch', { name: 'Allow Auto-Edit (Teamwork & workspace edits)' }),
      ).toHaveAttribute('aria-checked', 'true'),
    );
    expect(within(panel).getByText('Enabled')).toBeInTheDocument();

    // Change Default execution policy to auto-edit.
    await user.selectOptions(defaultSelect, 'auto-edit');
    await waitFor(() => expect(defaultSelect).toHaveValue('auto-edit'));

    // Toggle Allow Autonomous Execution ON.
    const autonomousSwitch = within(panel).getByRole('switch', {
      name: 'Allow Autonomous Execution (OS-sandboxed shell + edits)',
    });
    await user.click(autonomousSwitch);
    await waitFor(() =>
      expect(
        within(panel).getByRole('switch', { name: 'Allow Autonomous Execution (OS-sandboxed shell + edits)' }),
      ).toHaveAttribute('aria-checked', 'true'),
    );

    expect(postedPayloads).toEqual([
      { allow_auto_edit: true },
      { default_policy: 'auto-edit' },
      { allow_autonomous: true },
    ]);
  });

  it('shows Enabled by env badge and locks toggle when set by environment variables', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/config/execution-policy')) {
        return new Response(
          JSON.stringify({
            allow_auto_edit: false,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: true,
            effective_allow_autonomous: false,
            env_allow_auto_edit: true,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url.includes('/v1/skills')) {
        return new Response(JSON.stringify({ skills: [], diagnostics: [], roots: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/mcp-servers')) {
        return new Response(JSON.stringify({ scope: 'user', servers: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/providers']}>
          <ProvidersView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const panel = await screen.findByRole('region', { name: 'Execution Policy & Autonomy' });
    expect(await within(panel).findByText('Enabled by env')).toBeInTheDocument();
    expect(within(panel).getByRole('switch', { name: 'Allow Auto-Edit (Teamwork & workspace edits)' })).toBeDisabled();
  });
});
