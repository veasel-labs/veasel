import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import StudiosView from './StudiosView';

const mockState = vi.hoisted(() => ({
  creativeEnabled: false,
  patchStudio: vi.fn(async (id: string, patch: Record<string, unknown>) => ({
    ok: true,
    studio: { id, enabled: Boolean(patch.enabled) },
  })),
  setupStudio: vi.fn(async (id: string, input: Record<string, unknown>) => ({
    ok: true,
    studio_id: id,
    applied: Boolean(input.apply),
    trust_gate: input.allow_community ? 'community-approved' : 'community-blocked',
    configured_mcps: input.apply ? ['ffmpeg-mcp'] : [],
    steps: [
      {
        id: 'step-pxl',
        kind: 'plugin',
        title: 'Install pixel-art community skill',
        status: input.apply ? 'ready' : 'blocked',
        detail: 'Requires allow_community consent',
        requires_sudo: false,
      },
    ],
    studio: {
      id,
      name: 'Creative Studio',
      description: 'Media workflows',
      builtin: true,
      enabled: true,
      surfaces: ['/creative'],
      plugin_refs: [],
      mcp_refs: ['ffmpeg-mcp'],
      skill_refs: [],
      default_policy: 'ask',
      creative_root: '~/Videos',
      readiness: 'ready-verified',
    },
    warnings: [],
  })),
  uninstallStudio: vi.fn(async (id: string) => ({
    ok: true,
    studio_id: id,
    disabled: true,
    removed_mcps: ['ffmpeg-mcp'],
    preserved_paths: ['~/Videos/demo-reel'],
    studio: {
      id,
      name: 'Creative Studio',
      description: 'Media workflows',
      builtin: true,
      enabled: false,
      surfaces: ['/creative'],
      plugin_refs: [],
      mcp_refs: [],
      skill_refs: [],
      default_policy: 'ask',
      creative_root: '~/Videos',
      readiness: 'disabled',
    },
  })),
  listStudiosOverride: null as null | (() => Promise<unknown>),
  studioDoctorOverride: null as null | (() => Promise<unknown>),
  projectsOverride: null as null | { projects?: unknown },
  packsOverride: null as null | { active_pack?: string; packs?: unknown },
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      listStudios: async () =>
        mockState.listStudiosOverride
          ? mockState.listStudiosOverride()
          : {
              ok: true,
              studios: [
                {
                  id: 'engineering',
                  name: 'Engineering',
                  description: 'Default software development workspace',
                  builtin: true,
                  enabled: true,
                  surfaces: ['/focus', '/code', '/mission-control', '/world'],
                  plugin_refs: [],
                  mcp_refs: [],
                  skill_refs: [],
                  required_bins: ['git'],
                  optional_bins: [],
                  default_policy: 'ask',
                  creative_root: '',
                  readiness: 'ready-verified',
                },
                {
                  id: 'creative-studio',
                  name: 'Creative Studio',
                  description: 'FFmpeg, Kdenlive, Blender, and PXL sprite production',
                  builtin: true,
                  enabled: mockState.creativeEnabled,
                  surfaces: ['/creative'],
                  plugin_refs: ['veasel-creative-pack'],
                  mcp_refs: ['ffmpeg-mcp'],
                  skill_refs: ['pxl-pixel-art'],
                  required_bins: ['ffmpeg'],
                  optional_bins: ['kdenlive', 'blender'],
                  default_policy: 'ask',
                  creative_root: '~/Videos',
                  readiness: mockState.creativeEnabled ? 'ready-verified' : 'available',
                },
              ],
            },
      studioDoctor: async () =>
        mockState.studioDoctorOverride
          ? mockState.studioDoctorOverride()
          : {
              ok: true,
              studio_id: 'creative-studio',
              overall_state: 'available',
              checked_at: '2026-12-16T00:00:00Z',
              hornero: { available: false, ok: false, message: 'horneroctl absent; native checks running' },
              checks: [
                {
                  id: 'ffmpeg',
                  category: 'binary',
                  state: 'ready-verified',
                  detail: 'FFmpeg 7.1 ready',
                  requires_sudo: false,
                },
                {
                  id: 'design/pxl-pixel-art',
                  category: 'pxl',
                  state: 'available',
                  detail: 'Vendored PXL detected',
                  requires_sudo: false,
                },
              ],
            },
      patchStudio: (id: string, patch: Record<string, unknown>) => {
        if (id === 'creative-studio' && typeof patch.enabled === 'boolean') {
          mockState.creativeEnabled = patch.enabled;
        }
        return mockState.patchStudio(id, patch);
      },
      setupStudio: mockState.setupStudio,
      uninstallStudio: mockState.uninstallStudio,
      createStudio: vi.fn(),
      deleteStudio: vi.fn(),
    },
  }),
}));

vi.mock('../../data/projects', () => ({
  useProjects: () => ({
    data: mockState.projectsOverride ?? { projects: [{ name: 'veasel', target: '/ws/veasel', status: 'linked' }] },
    isPending: false,
  }),
  useLinkProject: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../../data/workspacePacks', () => ({
  useWorkspacePacks: () => ({
    data: mockState.packsOverride ?? { active_pack: '', packs: [] },
    isPending: false,
  }),
  useActivateWorkspacePack: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({ context: { workspace: '/ws' }, href: (p: string) => p }),
}));

function renderStudios(route = '/studios') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsProvider>
        <MemoryRouter initialEntries={[route]}>
          <StudiosView />
        </MemoryRouter>
      </ReceiptsProvider>
    </QueryClientProvider>,
  );
}

describe('StudiosView', () => {
  it('renders studio profiles, toggles Creative Studio, inspects hornero/PXL doctor checks, and preserves data on uninstall', async () => {
    const user = userEvent.setup();
    renderStudios();

    expect(await screen.findByText('Creative Studio')).toBeInTheDocument();
    expect(screen.getByText('Engineering')).toBeInTheDocument();

    // Toggle Creative Studio enabled
    await user.click(screen.getByRole('switch', { name: 'Toggle Creative Studio' }));
    await waitFor(() => {
      expect(mockState.patchStudio).toHaveBeenCalledWith('creative-studio', expect.objectContaining({ enabled: true }));
    });

    // Doctor panel surfaces horneroctl degraded notice and vendored PXL check
    await user.click(screen.getByTestId('studio-card-creative-studio').querySelector('button')!);
    expect(await screen.findByText('FFmpeg 7.1 ready')).toBeInTheDocument();
    expect(screen.getByText(/horneroctl absent/i)).toBeInTheDocument();
    expect(screen.getByText('Vendored PXL detected')).toBeInTheDocument();

    // Open Setup Wizard and verify community trust gate unlocks Apply Guided Setup
    await user.click(screen.getByRole('button', { name: 'Guided Setup Wizard' }));
    await user.click(await screen.findByRole('button', { name: 'Preview Plan' }));
    const applyBtn = await screen.findByRole('button', { name: 'Apply Guided Setup' });
    expect(applyBtn).toBeDisabled();
    await user.click(screen.getByRole('checkbox', { name: /allow_community/i }));
    expect(applyBtn).toBeEnabled();
    await user.click(applyBtn);
    await waitFor(() => {
      expect(mockState.setupStudio).toHaveBeenCalledWith(
        'creative-studio',
        expect.objectContaining({ apply: true, allow_community: true }),
      );
    });

    // Close dialog & trigger non-destructive Uninstall
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await user.click(screen.getByRole('button', { name: 'Uninstall Studio' }));
    await user.click(await screen.findByRole('button', { name: 'Disable & clean studio MCPs' }));
    await waitFor(() => {
      expect(mockState.uninstallStudio).toHaveBeenCalledWith('creative-studio', '/ws');
    });
    expect(await screen.findByText(/Preserved user data:/i)).toBeInTheDocument();
    expect(screen.getByText(/~\/Videos\/demo-reel/i)).toBeInTheDocument();
  });

  it('renders cleanly when studios, packs, projects, doctor, setup, and uninstall omit arrays or trust_gate', async () => {
    const user = userEvent.setup();
    mockState.listStudiosOverride = async () => ({
      ok: true,
      studios: [
        {
          id: 'creative-studio',
          name: 'Creative Studio',
          description: 'Partial studio payload',
          builtin: true,
          enabled: true,
          default_policy: 'ask',
          creative_root: '',
        },
      ],
    });
    mockState.studioDoctorOverride = async () => ({
      ok: true,
      studio_id: 'creative-studio',
      overall_state: 'available',
      checked_at: '2026-12-21T00:00:00Z',
    });
    mockState.projectsOverride = {};
    mockState.packsOverride = {};
    mockState.setupStudio.mockResolvedValueOnce({
      ok: true,
      studio_id: 'creative-studio',
      applied: false,
    } as never);
    mockState.uninstallStudio.mockResolvedValueOnce({
      ok: true,
      studio_id: 'creative-studio',
      disabled: true,
    } as never);

    try {
      renderStudios();
      expect(await screen.findByText('Creative Studio')).toBeInTheDocument();
      expect(screen.getByText('Linked repositories (0): None yet')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Guided Setup Wizard' }));
      expect(await screen.findByRole('button', { name: 'Apply Guided Setup' })).toBeEnabled();
      await user.click(screen.getByRole('button', { name: 'Close' }));

      await user.click(screen.getByRole('button', { name: 'Uninstall Studio' }));
      await user.click(await screen.findByRole('button', { name: 'Disable & clean studio MCPs' }));
      expect(await screen.findByText(/Removed MCPs: None/i)).toBeInTheDocument();
    } finally {
      mockState.listStudiosOverride = null;
      mockState.studioDoctorOverride = null;
      mockState.projectsOverride = null;
      mockState.packsOverride = null;
    }
  });

  it('renders cleanly when /v1/studios contains a null entry', async () => {
    mockState.listStudiosOverride = async () => ({
      ok: true,
      studios: [null as never],
    });
    try {
      renderStudios();
      expect(await screen.findByText('No studio profiles configured.')).toBeInTheDocument();
    } finally {
      mockState.listStudiosOverride = null;
    }
  });

  it('filters Studio Doctor checks by All / Issues / Ready and renders linked projects as clickable chips', async () => {
    const user = userEvent.setup();
    mockState.studioDoctorOverride = async () => ({
      ok: true,
      studio_id: 'creative-studio',
      overall_state: 'installed-not-configured',
      checked_at: '2026-12-22T00:00:00Z',
      hornero: { available: false, ok: false, message: 'native checks' },
      checks: [
        {
          id: 'ffmpeg',
          category: 'binary',
          state: 'ready-verified',
          detail: 'FFmpeg ready',
          requires_sudo: false,
        },
        {
          id: 'kdenlive',
          category: 'binary',
          state: 'installed-not-configured',
          detail: 'Kdenlive missing MCP bridge',
          remediation: 'veasel studio setup creative-studio',
          requires_sudo: false,
        },
      ],
    });
    try {
      renderStudios();
      expect(await screen.findByText('FFmpeg ready')).toBeInTheDocument();
      expect(screen.getByText('Kdenlive missing MCP bridge')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Issues (1)' }));
      expect(screen.getByText('Kdenlive missing MCP bridge')).toBeInTheDocument();
      expect(screen.queryByText('FFmpeg ready')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Ready (1)' }));
      expect(screen.getByText('FFmpeg ready')).toBeInTheDocument();
      expect(screen.queryByText('Kdenlive missing MCP bridge')).not.toBeInTheDocument();

      // Linked repository renders as clickable chip button
      expect(screen.getByRole('button', { name: 'veasel' })).toBeInTheDocument();
    } finally {
      mockState.studioDoctorOverride = null;
    }
  });
});
