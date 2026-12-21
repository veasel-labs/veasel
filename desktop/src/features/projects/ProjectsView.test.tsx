import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import ProjectsView from './ProjectsView';
import ProjectWorkbench from './ProjectWorkbench';

const projectMocks = vi.hoisted(() => ({
  projects: [
    {
      id: 'hornero-trailer',
      name: 'HorneroOS Launch Film',
      target: '/creative/hornero',
      status: 'ok',
      kind: 'creative',
      repositories: [],
      directories: ['/creative/hornero'],
      websites: [],
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      public_visibility: 'public',
      social_enabled: true,
      permission_scope: [],
      updated_at: '2026-12-16T00:00:00Z',
    },
  ],
  feedback: [
    {
      id: 'fb_1',
      project_id: 'hornero-trailer',
      source: 'youtube_comment',
      author: '@viewer',
      raw_summary: 'Audio sync issue at 02:14',
      sanitized_payload: '<untrusted-feedback>Audio sync issue at 02:14</untrusted-feedback>',
      classification: 'bug',
      confidence: 0.91,
      cluster_key: 'audio-sync',
      duplicate_count: 2,
      status: 'approved',
      created_at: '2026-12-16T00:00:00Z',
      updated_at: '2026-12-16T00:00:00Z',
    },
  ],
  createProject: vi.fn(async (input: Record<string, unknown>) => ({
    ok: true,
    project: {
      id: 'zero-repo-doc',
      name: String(input.name ?? 'zero-repo-doc'),
      target: '',
      status: 'ok',
      kind: String(input.kind ?? 'creative'),
      repositories: [],
      directories: ['/creative/doc'],
      websites: [],
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      public_visibility: 'private',
      social_enabled: false,
      permission_scope: [],
      updated_at: '2026-12-16T00:00:00Z',
    },
  })),
  syncProjects: vi.fn(async () => ({ ok: true, projects: projectMocks.projects })),
  partialMode: false,
  draftFeedbackFollowup: vi.fn(async () => ({
    ok: true,
    item: { ...projectMocks.feedback[0]!, follow_up_draft_id: 'camp_followup_1' },
    draft: { id: 'camp_followup_1', title: 'Fix shipped', status: 'review_pending' },
  })),
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      projects: async () =>
        projectMocks.partialMode
          ? ({ ok: true, projects: [{ id: 'p_partial', name: 'Partial Project' }] } as never)
          : { ok: true, projects: projectMocks.projects },
      getProject: async (id: string) => ({
        ok: true,
        project: projectMocks.projects.find((p) => p.id === id) ?? projectMocks.projects[0]!,
      }),
      createProject: projectMocks.createProject,
      syncProjects: projectMocks.syncProjects,
      listAttention: async () => ({ ok: true, items: [] }),
      listProjectArtifacts: async () => ({
        ok: true,
        project_id: 'hornero-trailer',
        artifacts: [
          {
            id: 'art_1',
            project_id: 'hornero-trailer',
            kind: 'video',
            title: 'Master Cut',
            rel_path: 'exports/master.mp4',
            abs_path: '/creative/hornero/exports/master.mp4',
            mime: 'video/mp4',
            sha256: 'abc123',
            size_bytes: 2048,
            metadata: {},
            created_at: '',
            updated_at: '',
          },
        ],
      }),
      projectArtifactMediaUrl: (_pid: string, aid: string) =>
        `http://127.0.0.1:9/api/v1/projects/hornero-trailer/artifacts/${aid}/media`,
      listFeedback: async () => ({ ok: true, items: projectMocks.feedback }),
      draftFeedbackFollowup: projectMocks.draftFeedbackFollowup,
      listIntents: async () => ({ ok: true, intents: [] }),
    },
    backend: { harness: { path: '/ws', source: 'env' } },
  }),
}));

describe('Projects Hub & Project Workbench (M8)', () => {
  it('displays 0-repo projects and creates a new 0-repo creative project', async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/projects?workspace=%2Fws']}>
            <Routes>
              <Route path="/projects" element={<ProjectsView />} />
              <Route path="/projects/:id" element={<ProjectWorkbench />} />
            </Routes>
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('HorneroOS Launch Film')).toBeInTheDocument();
    expect(screen.getByText('0 repos · Non-Git')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'New Project' }));
    await user.type(screen.getByLabelText('Project name'), 'Zero Repo Film');
    await user.click(screen.getByRole('button', { name: 'Create Project' }));

    await waitFor(() => {
      expect(projectMocks.createProject).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Zero Repo Film',
          repositories: [],
        }),
      );
    });
  });

  it('renders Feedback Triage follow-up traceability and Unified Artifacts in ProjectWorkbench', async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/projects/hornero-trailer?workspace=%2Fws']}>
            <Routes>
              <Route path="/projects/:id" element={<ProjectWorkbench />} />
            </Routes>
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS Launch Film' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Feedback & Growth/i }));
    expect(await screen.findByText(/<untrusted-feedback>/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Draft Follow-Up Reply' }));
    await waitFor(() => {
      expect(projectMocks.draftFeedbackFollowup).toHaveBeenCalledWith('fb_1', expect.any(Object));
    });

    await user.click(screen.getByRole('tab', { name: /Artifacts/i }));
    expect(await screen.findByText('Master Cut')).toBeInTheDocument();
  });

  it('renders cleanly when projects, createProject, and syncProjects omit repositories or projects arrays', async () => {
    const user = userEvent.setup();
    projectMocks.partialMode = true;
    projectMocks.syncProjects.mockResolvedValueOnce({} as never);
    projectMocks.createProject.mockResolvedValueOnce({
      ok: true,
      project: { id: 'created-partial', name: 'Created Partial', kind: 'creative' },
    } as never);

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <ReceiptsProvider>
            <MemoryRouter initialEntries={['/projects?workspace=%2Fws']}>
              <Routes>
                <Route path="/projects" element={<ProjectsView />} />
                <Route path="/projects/:id" element={<ProjectWorkbench />} />
              </Routes>
            </MemoryRouter>
          </ReceiptsProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('Partial Project')).toBeInTheDocument();
      expect(screen.getByText('0 repos · Non-Git')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Sync Workspace' }));
      await waitFor(() => expect(projectMocks.syncProjects).toHaveBeenCalled());

      await user.click(screen.getByRole('button', { name: 'New Project' }));
      await user.type(screen.getByLabelText('Project name'), 'Created Partial');
      await user.click(screen.getByRole('button', { name: 'Create Project' }));
      await waitFor(() => expect(projectMocks.createProject).toHaveBeenCalled());
    } finally {
      projectMocks.partialMode = false;
    }
  });

  it('renders Feedback & Growth tab cleanly when a feedback item omits confidence', async () => {
    const user = userEvent.setup();
    const prevFeedback = projectMocks.feedback;
    projectMocks.feedback = [
      {
        id: 'fb_partial',
        project_id: 'hornero-trailer',
        source: 'youtube_comment',
        author: '@viewer',
        raw_summary: 'Missing confidence',
        sanitized_payload: 'Missing confidence',
        classification: 'bug',
        status: 'pending_review',
        duplicate_count: 1,
      } as never,
    ];

    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc}>
          <ReceiptsProvider>
            <MemoryRouter initialEntries={['/projects/hornero-trailer?workspace=%2Fws']}>
              <Routes>
                <Route path="/projects/:id" element={<ProjectWorkbench />} />
              </Routes>
            </MemoryRouter>
          </ReceiptsProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS Launch Film' })).toBeInTheDocument();
      await user.click(screen.getByRole('tab', { name: /Feedback & Growth/i }));
      expect(await screen.findByText('Missing confidence')).toBeInTheDocument();
    } finally {
      projectMocks.feedback = prevFeedback;
    }
  });
});
