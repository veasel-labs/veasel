import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import CreativeView from './CreativeView';

const mockNavigate = vi.fn();
const creativeState = vi.hoisted(() => ({
  patchProject: vi.fn(async (_id: string, patch: Record<string, unknown>) => ({
    ok: true,
    project: { id: 'proj_1', stage: String(patch.stage ?? 'brief') },
  })),
  createSocialCampaignFromCreative: vi.fn(async (input: Record<string, unknown>) => ({
    ok: true,
    campaign: { id: 'camp_handoff', title: 'Trailer Handoff', platform: String(input.platform ?? 'x') },
  })),
  openPath: vi.fn(async () => true),
  partialMode: false,
}));

vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return { ...actual, useNavigate: () => mockNavigate };
});

vi.mock('../../data/studios', () => ({
  useEnabledStudioSurfaces: () => ({ creativeEnabled: true, socialEnabled: false, studiosLoaded: true }),
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      listCreativeProjects: async () =>
        creativeState.partialMode
          ? ({
              ok: true,
              projects: [
                {
                  schema: 2,
                  id: 'proj_partial',
                  title: 'Partial Creative Project',
                  root_path: '/ws/creative/partial',
                  stage: 'brief',
                  aspect_ratio: '16:9',
                  target_lufs: -14,
                },
              ],
            } as never)
          : {
              ok: true,
              projects: [
                {
                  schema: 1,
                  id: 'proj_1',
                  title: 'HorneroOS Release Trailer',
                  root_path: '/ws/creative/hornero-trailer',
                  stage: 'edit',
                  aspect_ratio: '16:9',
                  target_lufs: -14,
                  brand_id: 'ulises',
                  sources: [
                    {
                      id: 'src_1',
                      rel_path: 'sources/demo.mp4',
                      sha256: 'a'.repeat(64),
                      size: 1024,
                      mtime_ns: 0,
                      mime: 'video/mp4',
                      rights_status: 'first-party-oss',
                      immutable: true,
                    },
                    {
                      id: 'src_2',
                      rel_path: 'sprites/hero.px.js',
                      sha256: 'b'.repeat(64),
                      size: 256,
                      mtime_ns: 0,
                      mime: 'text/javascript',
                      rights_status: 'first-party-oss',
                      immutable: true,
                    },
                    {
                      id: 'src_3',
                      rel_path: 'project.kdenlive',
                      sha256: 'c'.repeat(64),
                      size: 512,
                      mtime_ns: 0,
                      mime: 'application/xml',
                      rights_status: 'first-party-oss',
                      immutable: true,
                    },
                  ],
                  operations: [],
                  artifacts: [],
                  created_at: '2026-12-16T00:00:00Z',
                  updated_at: '2026-12-16T00:00:00Z',
                },
              ],
            },
      listCreativeRenders: async () => ({ ok: true, jobs: [] }),
      listCreativeQAReports: async () => ({ ok: true, reports: [] }),
      searchCreativeAssets: async (query: string) =>
        creativeState.partialMode
          ? ({} as never)
          : {
              ok: true,
              assets: query
                ? [
                    {
                      id: 'ast_1',
                      project_id: 'proj_1',
                      rel_path: 'sprites/hero.px.js',
                      kind: 'pxl',
                      mime: 'text/javascript',
                      sha256: 'd'.repeat(64),
                      bytes: 256,
                      rights_status: 'first-party-oss',
                      indexed_at: '',
                    },
                  ]
                : [],
            },
      creativeMediaUrl: (id: string, rel: string) =>
        `http://127.0.0.1:4097/api/v1/creative/projects/${id}/media?path=${encodeURIComponent(rel)}`,
      patchCreativeProject: creativeState.patchProject,
      createCreativeProject: vi.fn(),
      ingestCreativeSource: vi.fn(),
      startCreativeRender: vi.fn(),
      cancelCreativeRender: vi.fn(),
      runCreativeQA: vi.fn(),
      runCreativeQa: vi.fn(async () => ({ passed: true })),
      scanCreativeAssets: vi.fn(),
      createSocialCampaignFromCreative: creativeState.createSocialCampaignFromCreative,
      handoffCreativeToSocial: vi.fn(),
    },
  }),
}));

vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({
    context: { workspace: '/ws' },
    href: (p: string, extra?: Record<string, string>) =>
      extra?.file ? `${p}?file=${encodeURIComponent(extra.file)}` : p,
  }),
}));

afterEach(() => {
  delete (window as { atk?: unknown }).atk;
  creativeState.openPath.mockClear();
  mockNavigate.mockClear();
});

function renderCreative() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsProvider>
        <MemoryRouter>
          <CreativeView />
        </MemoryRouter>
      </ReceiptsProvider>
    </QueryClientProvider>,
  );
}

describe('CreativeView', () => {
  it('supports 11-stage stepping, media preview proxy URLs, .px.js -> /code + PNG preview, and hardened native openPath for .kdenlive', async () => {
    const user = userEvent.setup();
    (window as { atk?: unknown }).atk = { openPath: creativeState.openPath };
    renderCreative();

    expect(await screen.findByRole('heading', { name: 'HorneroOS Release Trailer' })).toBeInTheDocument();

    // Step to QA stage
    await user.click(screen.getByRole('button', { name: '9. qa' }));
    await waitFor(() => {
      expect(creativeState.patchProject).toHaveBeenCalledWith('proj_1', { stage: 'qa' });
    });

    // Video preview uses authenticated range proxy
    const previewInput = screen.getByLabelText('Preview path (relative to project root)');
    await user.clear(previewInput);
    await user.type(previewInput, 'sources/demo.mp4');
    const videoEl = document.querySelector('video');
    expect(videoEl?.getAttribute('src')).toContain('/api/v1/creative/projects/proj_1/media?path=sources%2Fdemo.mp4');

    // .px.js routes safely to /code with PNG companion preview (never invokes openPath)
    await user.clear(previewInput);
    await user.type(previewInput, 'sprites/hero.px.js');
    expect(screen.getByRole('img', { name: /sprites\/hero\.png/i })).toHaveAttribute(
      'src',
      expect.stringContaining('sprites%2Fhero.png'),
    );
    await user.click(screen.getByRole('button', { name: 'Open .px.js in Code' }));
    expect(creativeState.openPath).not.toHaveBeenCalled();
    expect(mockNavigate).toHaveBeenCalledWith('/code?file=%2Fws%2Fcreative%2Fhornero-trailer%2Fsprites%2Fhero.px.js');

    // .kdenlive launches natively via hardened desktop.open_path
    await user.clear(previewInput);
    await user.type(previewInput, 'project.kdenlive');
    await user.click(screen.getByRole('button', { name: 'Open in Native App' }));
    await waitFor(() => {
      expect(creativeState.openPath).toHaveBeenCalledWith('/ws/creative/hornero-trailer/project.kdenlive');
    });
  });

  it('renders cleanly when creative project sources, operations, artifacts, and QA checks are omitted', async () => {
    const user = userEvent.setup();
    creativeState.partialMode = true;
    try {
      renderCreative();
      expect(await screen.findByRole('heading', { name: 'Partial Creative Project' })).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Sources & Artifacts/i }));
      expect(screen.getByText('No sources ingested yet.')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Operation Log/i }));
      expect(screen.getByText('No operations logged yet.')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Render & QA/i }));
      await user.click(screen.getByRole('button', { name: 'Run QA Gate' }));
      expect(await screen.findByText(/Checks: none/i)).toBeInTheDocument();
    } finally {
      creativeState.partialMode = false;
    }
  });

  it('supports Handoff to Social platform picker modal and Ingest Source modal', async () => {
    const user = userEvent.setup();
    renderCreative();

    expect(await screen.findByRole('heading', { name: 'HorneroOS Release Trailer' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Handoff to Social' }));
    const handoffDialog = await screen.findByRole('dialog', { name: 'Handoff to Social Studio' });
    await user.selectOptions(within(handoffDialog).getByLabelText('Target platform'), 'youtube');
    await user.click(within(handoffDialog).getByRole('button', { name: 'Create Social Draft' }));
    await waitFor(() => {
      expect(creativeState.createSocialCampaignFromCreative).toHaveBeenCalledWith(
        expect.objectContaining({ creative_project_id: 'proj_1', platform: 'youtube' }),
      );
    });

    await user.click(screen.getByRole('tab', { name: /Sources & Artifacts/i }));
    await user.click(screen.getByRole('button', { name: '+ Ingest Source' }));
    expect(await screen.findByRole('dialog', { name: 'Ingest Immutable Source' })).toBeInTheDocument();
  });
});
