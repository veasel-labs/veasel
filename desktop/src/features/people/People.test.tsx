import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import People from './People';

const peopleState = vi.hoisted(() => ({
  createPerson: vi.fn(async (_ws: string, person: Record<string, unknown>) => ({ ok: true, person })),
  startPersonSession: vi.fn(async () => ({
    ok: true,
    session: {
      id: 'ps_new',
      person_id: 'creator',
      person: 'Creator',
      role: 'director',
      provider: 'claude',
      status: 'running',
    },
    veasel_session: { id: 'vs_1', title: 'Director session', directory: '/ws', created_at: '' },
  })),
  stopPersonSession: vi.fn(async () => ({
    ok: true,
    status: 'stopped',
    session: { id: 'ps_active', status: 'stopped' },
  })),
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      people: async () => ({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'director',
            name: 'Creative Director',
            role: 'creative-director',
            goal: 'Plan briefs and storyboards',
            archived: false,
            preferred_provider: 'claude',
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'copywriter',
            name: 'Social Copywriter',
            role: 'social-copywriter',
            goal: 'Draft brand-linted social updates',
            archived: false,
            preferred_provider: 'codex',
          },
        ],
      }),
      personBindings: async () => ({
        ok: true,
        roles: [{ role: 'creative-director', person_id: 'director', preferred_people: ['director'] }],
      }),
      personSessions: async () => ({
        ok: true,
        sessions: [
          {
            id: 'ps_active',
            workspace: '/ws',
            person_id: 'director',
            person: 'Creative Director',
            role: 'creative-director',
            project_id: 'demo-reel',
            cwd: '/ws',
            provider: 'claude',
            model: 'sonnet',
            status: 'running',
            started_at: '2026-12-16T00:00:00Z',
            ended_at: '',
            exit_code: -1,
          },
        ],
      }),
      agents: async () => ({ ok: true, agents: [] }),
      librarySkills: async () => ({ ok: true, count: 0, message: '', skills: [] }),
      mcpProviders: async () => ({ ok: true, message: '', config_path: '', providers: [] }),
      providers: async () => ({ ok: true, providers: [{ id: 'claude', available: true }] }),
      models: async () => ({ ok: true, models: [{ runner: 'claude', profile: 'default', model: 'sonnet' }] }),
      projects: async () => ({ ok: true, projects: [] }),
      createPerson: peopleState.createPerson,
      startPersonSession: peopleState.startPersonSession,
      stopPersonSession: peopleState.stopPersonSession,
      updatePerson: vi.fn(),
      archivePerson: vi.fn(),
      restorePerson: vi.fn(),
      previewMunderImport: vi.fn(),
      applyMunderImport: vi.fn(),
    },
  }),
}));

vi.mock('../../data/terminal', () => ({
  useTerminalSessions: () => ({ available: false, sessions: [], create: vi.fn() }),
}));

vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({ context: { workspace: '/ws' }, href: (p: string) => p }),
}));

function renderPeople() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsProvider>
        <MemoryRouter>
          <People />
        </MemoryRouter>
      </ReceiptsProvider>
    </QueryClientProvider>,
  );
}

describe('PeopleView', () => {
  it('shows truthful active vs idle presence, stops a running PersonSession, and quick-adds team templates', async () => {
    const user = userEvent.setup();
    renderPeople();

    expect((await screen.findAllByText('Creative Director')).length).toBeGreaterThan(0);
    expect(screen.getByText('Social Copywriter')).toBeInTheDocument();

    // Director has an active running session; Copywriter has Idle
    expect(screen.getAllByText('Running').length).toBeGreaterThan(0);
    expect(screen.getByText('Idle')).toBeInTheDocument();

    // Stop active session via canonical /api/v1/people/sessions/:id/stop
    await user.click(screen.getByRole('button', { name: 'Stop Session' }));
    await waitFor(() => {
      expect(peopleState.stopPersonSession).toHaveBeenCalledWith('ps_active');
    });

    // Quick-add Creative & Social team templates
    await user.click(screen.getByRole('button', { name: 'Add Creative & Social Team' }));
    await waitFor(() => {
      expect(peopleState.createPerson).toHaveBeenCalled();
    });
  });
});
