import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import ProjectWorkbench from './ProjectWorkbench';

const workbenchMocks = vi.hoisted(() => {
  const projects = [
    {
      id: 'hornero-os',
      name: 'HorneroOS',
      target: '/repos/HorneroOS/hornero',
      status: 'active',
      kind: 'multidisciplinary',
      repositories: [
        { name: 'hornero', path: '/repos/HorneroOS/hornero', default_branch: 'main' },
        { name: 'shell', path: '/repos/HorneroOS/shell', default_branch: 'main' },
      ],
      directories: ['/home/ulisesjcf/Videos/hornero-flagship-trailer', '/home/ulisesjcf/Videos/hornero-flagship'],
      websites: ['https://www.horneroos.com'],
      brand_id: 'ulises',
      social_accounts: ['x:@ulisesjcf'],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      public_visibility: 'public',
      social_enabled: true,
      permission_scope: ['repository.read', 'repository.write'],
      updated_at: '2026-12-17T00:00:00Z',
    },
    {
      id: 'veasel',
      name: 'Veasel Labs',
      target: '/repos/veasel-labs/veasel',
      status: 'active',
      kind: 'multidisciplinary',
      repositories: [
        { name: 'veasel', path: '/repos/veasel-labs/veasel', default_branch: 'main' },
        { name: 'website', path: '/repos/veasel-labs/website', default_branch: 'main' },
      ],
      directories: ['/home/ulisesjcf/.ai-workspace'],
      websites: ['https://www.veasel.dev'],
      brand_id: 'ulises',
      social_accounts: [],
      knowledge_paths: [],
      goal_ids: [],
      intent_ids: [],
      person_ids: [],
      public_visibility: 'public',
      social_enabled: true,
      permission_scope: ['repository.read', 'repository.write'],
      updated_at: '2026-12-17T00:00:00Z',
    },
  ];

  const projectGitStatus = vi.fn(async (_workspace: string, projectId: string, repo?: string) => ({
    ok: true,
    project: projectId,
    branch: 'main',
    staged: [],
    unstaged:
      repo === 'shell'
        ? [{ path: 'shell.v', code: 'M' }]
        : repo === 'veasel'
          ? [{ path: 'main.v', code: 'M' }]
          : [{ path: 'kernel.v', code: 'M' }],
    untracked: [],
    detail: '',
  }));

  const projectGitDiff = vi.fn(
    async (_workspace: string, projectId: string, path: string, staged: boolean, repo?: string) => ({
      ok: true,
      project: projectId,
      path,
      staged,
      diff: `diff --git a/${path} b/${path}\n--- repo=${repo ?? 'default'}\n@@ -1,2 +1,2 @@\n-old line\n+new line`,
      truncated: false,
      detail: '',
    }),
  );

  const projectGitLog = vi.fn(async (_workspace: string, projectId: string, _limit = 25, repo?: string) => ({
    ok: true,
    project: projectId,
    commits: [
      {
        hash: `${projectId}-${repo ?? 'default'}-abc1234`,
        short: 'abc1234',
        subject: `commit in ${repo ?? 'default'}`,
        author: 'Ulises',
        date: '2026-12-17T00:00:00Z',
      },
    ],
    detail: '',
  }));

  const projectGitShow = vi.fn(async (_workspace: string, projectId: string, hash: string) => ({
    ok: true,
    project: projectId,
    hash,
    diff: `commit ${hash}`,
    truncated: false,
    detail: '',
  }));

  const projectGitStage = vi.fn(async (_workspace: string, projectId: string, paths: string[]) => ({
    ok: true,
    project: projectId,
    branch: 'main',
    staged: paths.map((p) => ({ path: p, code: 'M' })),
    unstaged: [],
    untracked: [],
    detail: '',
  }));

  const projectGitUnstage = vi.fn(async (_workspace: string, projectId: string) => ({
    ok: true,
    project: projectId,
    branch: 'main',
    staged: [],
    unstaged: [],
    untracked: [],
    detail: '',
  }));

  const projectGitCommit = vi.fn(async (_workspace: string, projectId: string) => ({
    ok: true,
    project: projectId,
    branch: 'main',
    staged: [],
    unstaged: [],
    untracked: [],
    detail: '',
  }));

  const listProjectActivity = vi.fn(async (projectId: string) => ({
    ok: true,
    project_id: projectId,
    items: [
      {
        id: 1,
        project_id: projectId,
        event_kind: 'steer',
        title: 'Steering directive queued',
        summary: 'Focus on shell tests',
        created_at: '2026-12-17T12:00:00Z',
      },
    ],
    has_more: false,
    total_in_page: 1,
  }));

  const listBoardIssues = vi.fn(async ({ project_id }: { project_id?: string } = {}) => ({
    ok: true,
    issues: [
      {
        id: 'iss-proj-1',
        project_id: project_id ?? 'hornero-os',
        title: 'Ship shell refactor',
        body: '',
        status: 'in_progress',
        priority: 'urgent',
        assignee_preset_id: 'coder',
        linked_session_id: '',
        wakeup_at: '2026-12-17T14:00:00Z',
        wakeup_reason: 'follow_up',
        created_at: '2026-12-17T12:00:00Z',
        updated_at: '2026-12-17T12:00:00Z',
      },
    ],
  }));

  return {
    projects,
    projectGitStatus,
    projectGitDiff,
    projectGitLog,
    projectGitShow,
    projectGitStage,
    projectGitUnstage,
    projectGitCommit,
    listProjectActivity,
    listBoardIssues,
  };
});

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      projects: async () => ({ ok: true, projects: workbenchMocks.projects }),
      getProject: async (id: string) => ({
        ok: true,
        project: workbenchMocks.projects.find((p) => p.id === id) ?? workbenchMocks.projects[0]!,
      }),
      listAttention: async () => ({ ok: true, items: [] }),
      listProjectArtifacts: async (id: string) => ({ ok: true, project_id: id, artifacts: [] }),
      listFeedback: async () => ({ ok: true, items: [] }),
      listIntents: async () => ({ ok: true, intents: [] }),
      projectGitStatus: workbenchMocks.projectGitStatus,
      projectGitDiff: workbenchMocks.projectGitDiff,
      projectGitLog: workbenchMocks.projectGitLog,
      projectGitShow: workbenchMocks.projectGitShow,
      projectGitStage: workbenchMocks.projectGitStage,
      projectGitUnstage: workbenchMocks.projectGitUnstage,
      projectGitCommit: workbenchMocks.projectGitCommit,
      listProjectActivity: workbenchMocks.listProjectActivity,
      listBoardIssues: workbenchMocks.listBoardIssues,
    },
    backend: { harness: { path: '/ws', source: 'env' } },
  }),
}));

function ProjectSwitcherHarness() {
  const navigate = useNavigate();
  return (
    <>
      <button type="button" onClick={() => navigate('/projects/veasel?workspace=%2Fws')}>
        Switch to Veasel
      </button>
      <ProjectWorkbench />
    </>
  );
}

function LocationSpy() {
  const loc = useLocation();
  return <div data-testid="navigated-location">{`${loc.pathname}${loc.search}`}</div>;
}

function renderWorkbench(initialEntry = '/projects/hornero-os?workspace=%2Fws') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/projects/:id" element={<ProjectSwitcherHarness />} />
            <Route path="/mission-control" element={<LocationSpy />} />
          </Routes>
        </MemoryRouter>
      </ReceiptsProvider>
    </QueryClientProvider>,
  );
}

describe('ProjectWorkbench multi-repo support', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('passes projectId (not repositories[0].name) to git hooks and renders Overview repos and directories', async () => {
    renderWorkbench('/projects/hornero-os?workspace=%2Fws');

    expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS' })).toBeInTheDocument();

    // Overview lists all linked repositories and directories
    const reposPanel = screen.getByRole('heading', { name: 'Linked Repositories' }).closest('section')!;
    expect(within(reposPanel).getByText('/repos/HorneroOS/hornero')).toBeInTheDocument();
    expect(within(reposPanel).getByText('/repos/HorneroOS/shell')).toBeInTheDocument();

    const dirsPanel = screen.getByRole('heading', { name: 'Linked Directories' }).closest('section')!;
    expect(within(dirsPanel).getByText('/home/ulisesjcf/Videos/hornero-flagship-trailer')).toBeInTheDocument();
    expect(within(dirsPanel).getByText('/home/ulisesjcf/Videos/hornero-flagship')).toBeInTheDocument();

    // Git status query receives projectId ('hornero-os') and default repo ('hornero')
    await waitFor(() => {
      expect(workbenchMocks.projectGitStatus).toHaveBeenCalledWith('/ws', 'hornero-os', 'hornero');
    });
    expect(workbenchMocks.projectGitStatus).not.toHaveBeenCalledWith('/ws', 'hornero', expect.anything());
  });

  it('renders Repository Selector when repositories.length > 1 and scopes git queries/mutations to selected repo', async () => {
    const user = userEvent.setup();
    renderWorkbench('/projects/hornero-os?workspace=%2Fws');

    expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Engineering \(2\)/i }));

    const repoSelect = await screen.findByLabelText('Repository');
    expect(repoSelect).toHaveValue('hornero');
    expect(await screen.findByText(/kernel\.v/)).toBeInTheDocument();

    await user.selectOptions(repoSelect, 'shell');

    await waitFor(() => {
      expect(workbenchMocks.projectGitStatus).toHaveBeenCalledWith('/ws', 'hornero-os', 'shell');
      expect(workbenchMocks.projectGitLog).toHaveBeenCalledWith('/ws', 'hornero-os', 25, 'shell');
    });
    expect(await screen.findByText(/shell\.v/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /M shell\.v/i }));
    await waitFor(() => {
      expect(workbenchMocks.projectGitDiff).toHaveBeenCalledWith('/ws', 'hornero-os', 'shell.v', false, 'shell');
    });
    expect(await screen.findByText(/--- repo=shell/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Stage' }));
    await waitFor(() => {
      expect(workbenchMocks.projectGitStage).toHaveBeenCalledWith('/ws', 'hornero-os', ['shell.v'], 'shell');
    });

    await user.type(screen.getByLabelText('Commit message'), 'chore: update shell');
    await user.click(screen.getByRole('button', { name: 'Commit Staged' }));
    await waitFor(() => {
      expect(workbenchMocks.projectGitCommit).toHaveBeenCalledWith('/ws', 'hornero-os', 'chore: update shell', 'shell');
    });
  });

  it('resets selectedRepo to the new project default when switching projectId', async () => {
    const user = userEvent.setup();
    renderWorkbench('/projects/hornero-os?workspace=%2Fws');

    expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Engineering \(2\)/i }));

    const repoSelect = await screen.findByLabelText('Repository');
    await user.selectOptions(repoSelect, 'shell');
    expect(repoSelect).toHaveValue('shell');

    await user.click(screen.getByRole('button', { name: 'Switch to Veasel' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Veasel Labs' })).toBeInTheDocument();

    const nextSelect = await screen.findByLabelText('Repository');
    expect(nextSelect).toHaveValue('veasel');

    await waitFor(() => {
      expect(workbenchMocks.projectGitStatus).toHaveBeenCalledWith('/ws', 'veasel', 'veasel');
      expect(workbenchMocks.projectGitLog).toHaveBeenCalledWith('/ws', 'veasel', 25, 'veasel');
    });
  });

  it('renders Project Activity & Board in Overview and line-colored unified diffs in Engineering', async () => {
    const user = userEvent.setup();
    renderWorkbench('/projects/hornero-os?workspace=%2Fws');

    expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS' })).toBeInTheDocument();
    const activityPanel = screen.getByRole('heading', { name: 'Project Activity & Board' }).closest('section')!;
    expect(await within(activityPanel).findByText('Steering directive queued')).toBeInTheDocument();
    expect(await within(activityPanel).findByText('Ship shell refactor')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Engineering \(2\)/i }));
    await user.click(await screen.findByRole('button', { name: /M kernel\.v/i }));

    const diffRegion = await screen.findByRole('region', { name: 'Unified diff output' });
    expect(
      within(diffRegion)
        .getByText((_c, el) => el?.tagName === 'SPAN' && el.textContent === '-old line')
        .closest('[data-kind="del"]'),
    ).toBeInTheDocument();
    expect(
      within(diffRegion)
        .getByText((_c, el) => el?.tagName === 'SPAN' && el.textContent === '+new line')
        .closest('[data-kind="add"]'),
    ).toBeInTheDocument();

    // Verify Open Ops Board merges ?tab=board cleanly without a double '?'
    await user.click(screen.getByRole('tab', { name: 'Overview' }));
    await user.click(await screen.findByRole('button', { name: 'Open Ops Board' }));
    const navTarget = await screen.findByTestId('navigated-location');
    expect(navTarget.textContent).toBe('/mission-control?workspace=%2Fws&tab=board');
    expect(navTarget.textContent?.match(/\?/g)).toHaveLength(1);
  });

  it('renders multi-lane CommitGraph DAG with branch refs in Engineering', async () => {
    const user = userEvent.setup();
    renderWorkbench('/projects/hornero-os?workspace=%2Fws');

    await user.click(await screen.findByRole('tab', { name: /Engineering \(2\)/i }));
    const graphList = await screen.findByRole('list', { name: 'Commit DAG graph' });
    expect(within(graphList).getByRole('button', { name: /abc1234 · commit in hornero/i })).toBeInTheDocument();
  });

  it('renders cleanly when gitStatus and gitLog omit staged, unstaged, untracked, or commits arrays', async () => {
    const user = userEvent.setup();
    workbenchMocks.projectGitStatus.mockResolvedValueOnce({
      ok: true,
      project: 'hornero-os',
      branch: 'main',
    } as never);
    workbenchMocks.projectGitLog.mockResolvedValueOnce({
      ok: true,
      project: 'hornero-os',
    } as never);

    renderWorkbench('/projects/hornero-os?workspace=%2Fws');

    expect(await screen.findByRole('heading', { level: 1, name: 'HorneroOS' })).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Engineering \(2\)/i }));
    expect(await screen.findByText('Working tree clean.')).toBeInTheDocument();
    expect(await screen.findByText('No commits found.')).toBeInTheDocument();
  });
});
