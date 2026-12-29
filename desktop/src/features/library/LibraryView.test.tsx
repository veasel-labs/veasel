import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import type {
  VeaselLibraryBridge,
  VeaselLibraryCatalog,
  VeaselPluginCatalog,
  VeaselPluginLinkCatalog,
} from '../../data/veasel-bridge';
import { ReceiptsProvider } from '../../ui';
import LibraryView from './LibraryView';

function makeBridge(overrides: Partial<VeaselLibraryBridge> = {}): VeaselLibraryBridge {
  const catalog: VeaselLibraryCatalog = {
    name: 'veasel-curated',
    entries: [
      {
        id: 'veasel-essentials',
        version: '0.1.0',
        license: 'MIT',
        trust: 'first-party',
        review: 'approved',
        installable: true,
        installable_reason: '',
        opt_in_required: false,
        permissions_summary: 'shell=false network=false mcp=none hooks=none dangerous_permissions=none',
        installed: true,
        review_provenance_valid: true,
      },
      {
        id: 'approved-external',
        version: '1.2.0',
        license: 'Apache-2.0',
        trust: 'verified',
        review: 'approved',
        installable: true,
        installable_reason: '',
        opt_in_required: false,
        permissions_summary: 'shell=false network=true mcp=none hooks=none dangerous_permissions=none',
        installed: false,
        review_provenance_valid: true,
      },
      {
        id: 'community-power',
        version: '0.4.0',
        license: 'MIT',
        trust: 'community',
        review: 'approved',
        installable: true,
        installable_reason: '',
        opt_in_required: true,
        permissions_summary: 'shell=true network=false mcp=none hooks=none dangerous_permissions=exec-host',
        installed: false,
        review_provenance_valid: true,
      },
      {
        id: 'pending-review-plugin',
        version: '0.9.0',
        license: 'MIT',
        trust: 'community',
        review: 'pending-initial-review',
        installable: false,
        installable_reason: 'review is not approved (pending-initial-review)',
        opt_in_required: true,
        permissions_summary: 'shell=false network=false mcp=none hooks=none dangerous_permissions=none',
        installed: false,
        review_provenance_valid: false,
      },
    ],
  };

  const links: VeaselPluginLinkCatalog = {
    links: [
      {
        name: 'veasel-essentials',
        path: '/opt/veasel/bundled/veasel-essentials',
        version: '0.1.0',
        description: 'Core workspace skills for Veasel sessions.',
        display_name: 'Veasel Essentials',
        skill_count: 3,
        mcp_server_count: 1,
      },
    ],
    diagnostics: [],
  };

  const plugins: VeaselPluginCatalog = {
    plugins: [
      {
        name: 'veasel-essentials',
        version: '0.1.0',
        description: 'Core workspace skills for Veasel sessions.',
        origin: 'link',
        veasel_extension: { display_name: 'Veasel Essentials' },
        skills: [{ name: 'triage', description: 'Inspect workspace health.' }],
        mcp_servers: [{ name: 'docs-mcp', transport: 'stdio' }],
        diagnostics: [],
      },
    ],
    diagnostics: [],
  };

  return {
    listLibrary: vi.fn().mockResolvedValue(catalog),
    listPluginLinks: vi.fn().mockResolvedValue(links),
    listPlugins: vi.fn().mockResolvedValue(plugins),
    installLibraryEntry: vi.fn().mockResolvedValue({
      name: 'approved-external',
      path: '/cache/approved-external',
      skill_count: 2,
      mcp_server_count: 0,
    }),
    removeLibraryEntry: vi.fn().mockResolvedValue({ removed: 'veasel-essentials' }),
    addPluginLink: vi.fn().mockResolvedValue({
      name: 'local-plugin',
      path: '/tmp/local-plugin',
      skill_count: 1,
      mcp_server_count: 0,
    }),
    updatePluginLinkScope: vi.fn().mockResolvedValue({
      name: 'veasel-essentials',
      path: '/opt/veasel/bundled/veasel-essentials',
      skill_count: 3,
      mcp_server_count: 1,
      scope: { scope: 'group', group_ids: ['client-engineering'] },
    }),
    removePluginLink: vi.fn().mockResolvedValue({ removed: 'veasel-essentials' }),
    ...overrides,
  };
}

function renderLibrary(bridge: VeaselLibraryBridge, initialEntry = '/library?panel=all') {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <ReceiptsProvider>
          <LibraryView bridge={bridge} />
        </ReceiptsProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('LibraryView', () => {
  it('renders approved provenance-valid plugins alongside pending/unverified entries and honest status', async () => {
    const bridge = makeBridge();
    renderLibrary(bridge);

    expect(await screen.findByRole('heading', { level: 1, name: 'Plugin Library' })).toBeInTheDocument();
    const essentialsHeading = await screen.findByRole('heading', { level: 3, name: 'Veasel Essentials' });
    const essentialsCard = essentialsHeading.closest('article')!;
    expect(within(essentialsCard).getByText('Core workspace skills for Veasel sessions.')).toBeInTheDocument();
    expect(within(essentialsCard).getByText('3 skills · 1 MCP server')).toBeInTheDocument();

    const approvedCard = screen.getByRole('heading', { level: 3, name: 'approved-external' }).closest('article')!;
    expect(within(approvedCard).getByText('Verified')).toBeInTheDocument();
    expect(within(approvedCard).getByText('Provenance verified')).toBeInTheDocument();
    expect(within(approvedCard).getByText('network=true')).toHaveAttribute('data-elevated', 'true');
    expect(within(approvedCard).getByRole('button', { name: 'Install' })).toBeEnabled();

    const pendingCard = screen.getByRole('heading', { level: 3, name: 'pending-review-plugin' }).closest('article')!;
    expect(within(pendingCard).getByText('Provenance unverified')).toBeInTheDocument();
    expect(within(pendingCard).getByText(/Blocked: review is not approved/)).toBeInTheDocument();
    expect(within(pendingCard).getByRole('button', { name: 'Install unavailable' })).toBeDisabled();
  });

  it('requires explicit community opt-in and dangerous permissions acknowledgement before installing', async () => {
    const user = userEvent.setup();
    const bridge = makeBridge();
    renderLibrary(bridge);

    const communityCard = (await screen.findByRole('heading', { level: 3, name: 'community-power' })).closest(
      'article',
    )!;
    await user.click(within(communityCard).getByRole('button', { name: 'Install' }));

    const dialog = screen.getByRole('dialog', { name: 'Install community-power?' });
    const confirmBtn = within(dialog).getByRole('button', { name: 'Confirm install' });
    expect(confirmBtn).toBeDisabled();

    await user.click(within(dialog).getByRole('checkbox', { name: /community plugin/i }));
    expect(confirmBtn).toBeDisabled();

    await user.click(within(dialog).getByRole('checkbox', { name: /dangerous permissions/i }));
    expect(confirmBtn).toBeEnabled();

    await user.click(confirmBtn);
    await waitFor(() => {
      expect(bridge.installLibraryEntry).toHaveBeenCalledWith('community-power', {
        allow_community: true,
        accept_dangerous: true,
        update: false,
      });
    });
  });

  it('filters catalog entries by search query and availability filter', async () => {
    const user = userEvent.setup();
    const bridge = makeBridge();
    const { container } = renderLibrary(bridge);

    await screen.findByRole('heading', { level: 3, name: 'Veasel Essentials' });
    expect(container.querySelector('[class*="toolbar"]')).toBeInTheDocument();
    expect(container.querySelector('[class*="filterGroup"]')).toBeInTheDocument();
    expect(container.querySelector('[class*="bottomGrid"]')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Installed \(1\)/ }));
    expect(screen.getByRole('heading', { level: 3, name: 'Veasel Essentials' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'approved-external' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /All \(4\)/ }));
    await user.type(screen.getByLabelText('Filter catalog'), 'apache');
    expect(screen.getByRole('heading', { level: 3, name: 'approved-external' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 3, name: 'Veasel Essentials' })).not.toBeInTheDocument();
  });

  it('renders empty and error catalog states without hiding managed plugin links', async () => {
    const emptyBridge = makeBridge({
      listLibrary: vi.fn().mockResolvedValue({ name: 'empty', entries: [] }),
    });
    const { unmount } = renderLibrary(emptyBridge);
    expect(await screen.findByText('No plugins are listed in the Library catalog.')).toBeInTheDocument();
    unmount();

    const errorBridge = makeBridge({
      listLibrary: vi.fn().mockRejectedValue(new Error('no library catalog is configured or bundled')),
    });
    renderLibrary(errorBridge);
    expect(await screen.findByText('Plugin library catalog is unavailable')).toBeInTheDocument();
    expect(screen.getByText('no library catalog is configured or bundled')).toBeInTheDocument();
    // Managed plugin links from GET /v1/plugins/links still render cleanly.
    expect(await screen.findByText('/opt/veasel/bundled/veasel-essentials')).toBeInTheDocument();
  });

  it('uninstalls an installed Library plugin and links/unlinks local packages via the real endpoints', async () => {
    const user = userEvent.setup();
    const bridge = makeBridge();
    renderLibrary(bridge);

    const installedCard = (await screen.findByRole('heading', { level: 3, name: 'Veasel Essentials' })).closest(
      'article',
    )!;
    await user.click(within(installedCard).getByRole('button', { name: 'Uninstall' }));
    const confirmDialog = screen.getByRole('dialog', { name: 'Uninstall veasel-essentials?' });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Uninstall plugin' }));
    await waitFor(() => expect(bridge.removeLibraryEntry).toHaveBeenCalledWith('veasel-essentials'));

    await user.click(screen.getByRole('button', { name: 'Link local plugin' }));
    const linkDialog = screen.getByRole('dialog', { name: 'Link a local Agent Plugin' });
    await user.type(within(linkDialog).getByLabelText('Absolute package path'), '/tmp/local-plugin');
    await user.click(within(linkDialog).getByRole('checkbox', { name: /Replace an existing managed link/i }));
    await user.click(within(linkDialog).getByRole('button', { name: 'Link package' }));
    await waitFor(() => expect(bridge.addPluginLink).toHaveBeenCalledWith('/tmp/local-plugin', true));

    await user.click(screen.getByRole('button', { name: 'Unlink' }));
    const unlinkDialog = screen.getByRole('dialog', { name: 'Unlink veasel-essentials?' });
    await user.click(within(unlinkDialog).getByRole('button', { name: 'Unlink plugin' }));
    await waitFor(() => expect(bridge.removePluginLink).toHaveBeenCalledWith('veasel-essentials'));
  });

  it('renders plugin name, version, and description in separate stacked elements and wraps package paths cleanly', async () => {
    const bridge = makeBridge({
      listPluginLinks: vi.fn().mockResolvedValue({
        links: [
          {
            name: 'agent-toolkit-creative-studio',
            path: '/home/operator/.local/share/veasel/plugins/agent-toolkit-creative-studio-very-long-package-path',
            version: '1.50.0',
            description: 'AI-native creative production: design systems, illustration, and motion.',
            display_name: 'agent-toolkit-creative-studio',
            skill_count: 5,
            mcp_server_count: 2,
          },
        ],
        diagnostics: [],
      }),
      listPlugins: vi.fn().mockResolvedValue({
        plugins: [
          {
            name: 'agents',
            version: '0.118.0',
            description: 'Standalone Agent Skills discovered from ~/.agents/skills.',
            origin: 'standalone',
            skills: [{ name: 'triage', description: 'Inspect workspace health.' }],
            mcp_servers: [],
            diagnostics: [],
          },
        ],
        diagnostics: [],
      }),
    });

    renderLibrary(bridge);

    const linksTable = await screen.findByRole('table', {
      name: 'Symlinked Agent Plugin packages registered with Veasel',
    });
    const linkRow = within(linksTable).getAllByRole('row')[1]!;
    const linkNameEl = within(linkRow).getByText('agent-toolkit-creative-studio');
    const linkVersionEl = within(linkRow).getByText('v1.50.0');
    const linkDescEl = within(linkRow).getByText(
      'AI-native creative production: design systems, illustration, and motion.',
    );
    expect(linkNameEl).not.toBe(linkVersionEl);
    expect(linkNameEl.closest('div')).toContainElement(linkVersionEl);
    expect(linkNameEl.closest('div')).not.toContainElement(linkDescEl);
    expect(linkDescEl.tagName).toBe('P');

    const pathEl = within(linkRow).getByText(
      '/home/operator/.local/share/veasel/plugins/agent-toolkit-creative-studio-very-long-package-path',
    );
    expect(pathEl.className).toMatch(/packagePath/);
    expect(within(linkRow).getByRole('button', { name: 'Unlink' })).toBeEnabled();

    const activeTable = await screen.findByRole('table', {
      name: 'Discovered plugins and standalone skills exposed to sessions',
    });
    const activeRow = within(activeTable).getAllByRole('row')[1]!;
    const activeNameEl = within(activeRow).getByText('agents');
    const activeVersionEl = within(activeRow).getByText('v0.118.0');
    const activeDescEl = within(activeRow).getByText('Standalone Agent Skills discovered from ~/.agents/skills.');
    expect(activeNameEl.closest('div')).toContainElement(activeVersionEl);
    expect(activeNameEl.closest('div')).not.toContainElement(activeDescEl);
    expect(activeDescEl.tagName).toBe('P');
  });

  it('renders scope badges, agent counts, plugin agents in Inspect components, scoped linking, and Edit scope modal', async () => {
    const user = userEvent.setup();
    const bridge = makeBridge({
      listPluginLinks: vi.fn().mockResolvedValue({
        links: [
          {
            name: 'nanlabs-agents',
            path: '/opt/nanlabs/plugins/nanlabs-agents',
            version: '1.0.0',
            description: 'Nanlabs specialist agents.',
            display_name: 'Nanlabs Agents',
            skill_count: 2,
            mcp_server_count: 0,
            agent_count: 18,
            scope: { scope: 'group', group_ids: ['client-engineering'] },
          },
          {
            name: 'agent-toolkit-social-studio',
            path: '/opt/veasel/plugins/agent-toolkit-social-studio',
            version: '1.2.0',
            description: 'Social studio skills and x MCP.',
            display_name: 'Social Studio',
            skill_count: 3,
            mcp_server_count: 1,
            agent_count: 1,
            scope: { scope: 'social', require_social_enabled: true },
          },
        ],
        diagnostics: [],
      }),
      listPlugins: vi.fn().mockResolvedValue({
        plugins: [
          {
            name: 'nanlabs-agents',
            version: '1.0.0',
            description: 'Nanlabs specialist agents.',
            origin: 'link',
            scope: { scope: 'group', group_ids: ['client-engineering'] },
            skills: [{ name: 'nanlabs-review', description: 'Code review checklist.' }],
            mcp_servers: [],
            agents: [
              {
                name: 'nanlabs-architect',
                description: 'Systems architecture specialist',
                kind: 'specialist',
              },
            ],
            diagnostics: [],
          },
        ],
        diagnostics: [],
      }),
    });

    renderLibrary(bridge);

    const linksTable = await screen.findByRole('table', {
      name: 'Symlinked Agent Plugin packages registered with Veasel',
    });
    const nanlabsRow = within(linksTable).getAllByRole('row')[1]!;
    expect(within(nanlabsRow).getByText('Group: client-engineering')).toBeInTheDocument();
    expect(within(nanlabsRow).getByText('2 skills · 0 MCP · 18 agents')).toBeInTheDocument();

    const socialRow = within(linksTable).getAllByRole('row')[2]!;
    expect(within(socialRow).getByText('Social only')).toBeInTheDocument();
    expect(within(socialRow).getByText('3 skills · 1 MCP · 1 agent')).toBeInTheDocument();

    const activeTable = await screen.findByRole('table', {
      name: 'Discovered plugins and standalone skills exposed to sessions',
    });
    const activeRow = within(activeTable).getAllByRole('row')[1]!;
    expect(within(activeRow).getByText('Group: client-engineering')).toBeInTheDocument();
    expect(within(activeRow).getByText('1 skill · 0 MCP · 1 agent')).toBeInTheDocument();
    await user.click(within(activeRow).getByRole('button', { name: 'Inspect components' }));
    const compDialog = screen.getByRole('dialog', { name: /Components:/i });
    await user.click(within(compDialog).getByRole('tab', { name: /Agents/i }));
    expect(within(compDialog).getByText('nanlabs-architect')).toBeInTheDocument();
    expect(within(compDialog).getByText(/Systems architecture specialist/)).toBeInTheDocument();
    await user.click(within(compDialog).getByRole('button', { name: 'Close' }));

    // Edit scope modal
    await user.click(within(nanlabsRow).getByRole('button', { name: 'Edit scope' }));
    const editDialog = screen.getByRole('dialog', { name: 'Edit scope for nanlabs-agents' });
    await user.selectOptions(within(editDialog).getByLabelText('Scope'), 'project');
    await user.type(within(editDialog).getByLabelText('Project IDs'), 'nanlabs, client-alpha');
    await user.click(within(editDialog).getByRole('button', { name: 'Save scope' }));

    await waitFor(() => {
      expect(bridge.updatePluginLinkScope).toHaveBeenCalledWith('nanlabs-agents', {
        scope: 'project',
        group_ids: [],
        project_ids: ['nanlabs', 'client-alpha'],
        require_social_enabled: false,
      });
    });

    // Scoped addPluginLink
    await user.click(screen.getByRole('button', { name: 'Link local plugin' }));
    const linkDialog = screen.getByRole('dialog', { name: 'Link a local Agent Plugin' });
    await user.type(within(linkDialog).getByLabelText('Absolute package path'), '/tmp/nanlabs-forge');
    await user.selectOptions(within(linkDialog).getByLabelText('Scope'), 'group');
    await user.type(within(linkDialog).getByLabelText('Group IDs'), 'client-engineering');
    await user.click(within(linkDialog).getByRole('button', { name: 'Link package' }));

    await waitFor(() => {
      expect(bridge.addPluginLink).toHaveBeenCalledWith('/tmp/nanlabs-forge', false, {
        scope: 'group',
        group_ids: ['client-engineering'],
        project_ids: [],
        require_social_enabled: false,
      });
    });
  });

  it('clears stale group_ids and project_ids when switching scopes in Edit scope modal', async () => {
    const user = userEvent.setup();
    const bridge = makeBridge({
      listPluginLinks: vi.fn().mockResolvedValue({
        links: [
          {
            name: 'nanlabs-agents',
            path: '/opt/nanlabs/plugins/nanlabs-agents',
            version: '1.0.0',
            description: 'Nanlabs specialist agents.',
            display_name: 'Nanlabs Agents',
            skill_count: 2,
            mcp_server_count: 0,
            agent_count: 18,
            scope: { scope: 'group', group_ids: ['client-engineering'] },
          },
        ],
        diagnostics: [],
      }),
    });

    renderLibrary(bridge);

    const linksTable = await screen.findByRole('table', {
      name: 'Symlinked Agent Plugin packages registered with Veasel',
    });
    const row = within(linksTable).getAllByRole('row')[1]!;
    await user.click(within(row).getByRole('button', { name: 'Edit scope' }));

    const editDialog = screen.getByRole('dialog', { name: 'Edit scope for nanlabs-agents' });
    const scopeSelect = within(editDialog).getByLabelText('Scope');

    // Switch group -> project -> social and ensure stale group_ids are cleared.
    await user.selectOptions(scopeSelect, 'project');
    await user.type(within(editDialog).getByLabelText('Project IDs'), 'nanlabs');
    await user.selectOptions(scopeSelect, 'group');
    expect(within(editDialog).getByLabelText('Group IDs')).toHaveValue('');
    await user.type(within(editDialog).getByLabelText('Group IDs'), 'temp-group');
    await user.selectOptions(scopeSelect, 'project');
    await user.selectOptions(scopeSelect, 'social');

    expect(within(editDialog).getByLabelText('Group IDs')).toHaveValue('');
    expect(within(editDialog).getByLabelText('Project IDs')).toHaveValue('');

    await user.click(within(editDialog).getByRole('button', { name: 'Save scope' }));

    await waitFor(() => {
      expect(bridge.updatePluginLinkScope).toHaveBeenCalledWith('nanlabs-agents', {
        scope: 'social',
        group_ids: [],
        project_ids: [],
        require_social_enabled: true,
      });
    });
  });

  it('renders cleanly when /v1/plugins, /v1/plugins/links, and /v1/plugins/library omit or nullify array fields', async () => {
    const partialBridge = makeBridge({
      listLibrary: vi.fn().mockResolvedValue({
        name: 'partial',
        entries: [
          {
            id: 'partial-plugin',
            version: '0.1.0',
            license: 'MIT',
            trust: 'verified',
            review: 'approved',
            installable: true,
            installable_reason: '',
            opt_in_required: false,
            permissions_summary: null as unknown as string,
            installed: false,
          },
        ],
      }),
      listPluginLinks: vi.fn().mockResolvedValue({} as unknown as VeaselPluginLinkCatalog),
      listPlugins: vi.fn().mockResolvedValue({} as unknown as VeaselPluginCatalog),
    });

    const { unmount } = renderLibrary(partialBridge);
    expect(await screen.findByRole('heading', { level: 3, name: 'partial-plugin' })).toBeInTheDocument();
    expect(await screen.findByText('No operator-linked plugins yet.')).toBeInTheDocument();
    expect(await screen.findByText('No active plugins discovered in the runtime.')).toBeInTheDocument();
    unmount();

    const nestedNullBridge = makeBridge({
      listLibrary: vi.fn().mockResolvedValue({} as unknown as VeaselLibraryCatalog),
      listPluginLinks: vi.fn().mockResolvedValue({
        links: [
          {
            name: 'broken-link',
            path: '/opt/broken-link',
            skill_count: 0,
            mcp_server_count: 0,
            scope: { scope: 'project', project_ids: null as unknown as string[] },
          },
        ],
        diagnostics: null as unknown as VeaselPluginLinkCatalog['diagnostics'],
      }),
      listPlugins: vi.fn().mockResolvedValue({
        plugins: [
          {
            name: 'partial-runtime-plugin',
            version: '1.0.0',
            description: 'Plugin with null nested arrays',
            skills: null as unknown as VeaselPluginCatalog['plugins'][number]['skills'],
            mcp_servers: undefined as unknown as VeaselPluginCatalog['plugins'][number]['mcp_servers'],
            agents: null as unknown as VeaselPluginCatalog['plugins'][number]['agents'],
            diagnostics: null as unknown as VeaselPluginCatalog['plugins'][number]['diagnostics'],
          },
        ],
        diagnostics: null as unknown as VeaselPluginCatalog['diagnostics'],
      }),
    });

    renderLibrary(nestedNullBridge);
    expect(await screen.findByText('No plugins are listed in the Library catalog.')).toBeInTheDocument();
    expect(await screen.findByText('broken-link')).toBeInTheDocument();
    expect(await screen.findByText('partial-runtime-plugin')).toBeInTheDocument();
    expect(screen.getAllByText('0 skills · 0 MCP')).toHaveLength(2);
  });

  it('toggles plugin components via PATCH /v1/plugins/components and controls Extension Host via /v1/extensions*', async () => {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ method, url, body: init?.body ? String(init.body) : undefined });

        if (url.endsWith('/v1/plugins/components') && method === 'GET') {
          return new Response(
            JSON.stringify({
              components: [{ plugin: 'veasel-essentials', kind: 'skill', name: 'triage', enabled: true }],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/plugins/components') && method === 'PATCH') {
          return new Response(
            JSON.stringify({ plugin: 'veasel-essentials', kind: 'skill', name: 'triage', enabled: false }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/extensions')) {
          return new Response(
            JSON.stringify({
              extensions: [
                {
                  id: 'acme.theme-pack',
                  name: 'theme-pack',
                  display_name: 'Theme Pack',
                  version: '1.0.0',
                  description: 'Custom themes',
                },
              ],
              roots: [],
              diagnostics: [],
              activated_ids: [],
              host_status: {
                available: true,
                runtime: 'node',
                runtime_mode: 'auto',
                state: 'running',
                pid: 4242,
                loaded_count: 1,
                activated: [],
                activated_ids: [],
                commands: [{ command: 'themePack.apply', registered: true }],
                diagnostics_count: 0,
                notices: [],
                output_channels: [],
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/extensions/host')) {
          return new Response(
            JSON.stringify({
              available: true,
              runtime: 'node',
              runtime_mode: 'auto',
              state: 'running',
              pid: 4242,
              loaded_count: 1,
              activated: [],
              activated_ids: [],
              commands: [{ command: 'themePack.apply', registered: true }],
              diagnostics_count: 0,
              notices: [],
              output_channels: [],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/extensions/activate')) {
          return new Response(
            JSON.stringify({
              extension_id: 'acme.theme-pack',
              activated: ['acme.theme-pack'],
              activated_ids: ['acme.theme-pack'],
              deduplicated: false,
              runtime: 'node',
              state: 'running',
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/extensions/commands/execute')) {
          return new Response(
            JSON.stringify({ command: 'themePack.apply', executed: true, result_json: '{"ok":true}', runtime: 'node' }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/extensions/host/restart')) {
          return new Response(JSON.stringify({ available: true, runtime: 'node', state: 'running', pid: 5151 }), {
            status: 200,
          });
        }
        if (url.endsWith('/v1/extensions/host/stop')) {
          return new Response(JSON.stringify({ available: true, runtime: 'node', state: 'stopped', pid: 0 }), {
            status: 200,
          });
        }
        return new Response('{}', { status: 200 });
      }),
    );

    const user = userEvent.setup();
    const bridge = makeBridge();
    renderLibrary(bridge);

    const activeTable = await screen.findByRole('table', {
      name: 'Discovered plugins and standalone skills exposed to sessions',
    });
    await user.click(within(activeTable).getByRole('button', { name: 'Inspect components' }));
    const compDialog = screen.getByRole('dialog', { name: /Components:/i });
    const toggleBtn = await within(compDialog).findByRole('switch', {
      name: 'Toggle skill veasel-essentials/triage',
    });
    await user.click(toggleBtn);
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/v1/plugins/components'))).toBe(true);
    });
    await user.click(within(compDialog).getByRole('button', { name: 'Close' }));

    const extPanel = await screen.findByRole('region', { name: 'Extension Host & Extensions' });
    expect(await within(extPanel).findByText('Theme Pack')).toBeInTheDocument();
    await user.click(within(extPanel).getByRole('button', { name: 'Activate' }));
    expect(await within(extPanel).findByText(/Activated acme.theme-pack/i)).toBeInTheDocument();

    await user.type(within(extPanel).getByLabelText('Execute extension command'), 'themePack.apply');
    await user.click(within(extPanel).getByRole('button', { name: 'Execute Command' }));
    expect(await within(extPanel).findByText(/Executed themePack.apply/i)).toBeInTheDocument();

    await user.click(within(extPanel).getByRole('button', { name: 'Restart Host' }));
    await user.click(within(extPanel).getByRole('button', { name: 'Stop Host' }));
    await waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/extensions/host/restart'))).toBe(true);
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/v1/extensions/host/stop'))).toBe(true);
    });

    vi.unstubAllGlobals();
  });

  it('defaults to curated catalog tab when opened without ?panel param', async () => {
    const bridge = makeBridge();
    renderLibrary(bridge, '/library');

    expect(await screen.findByRole('heading', { level: 3, name: 'Veasel Essentials' })).toBeInTheDocument();
    expect(
      screen.queryByRole('table', { name: 'Symlinked Agent Plugin packages registered with Veasel' }),
    ).not.toBeInTheDocument();
  });
});
