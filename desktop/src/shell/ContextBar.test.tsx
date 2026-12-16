import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ContextBar } from './ContextBar';

vi.mock('../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      projects: async () => ({
        ok: true,
        projects: [
          { id: 'proj-alpha', name: 'Alpha Film', target: '/creative/alpha', status: 'ok', kind: 'creative' },
          { id: 'veasel', name: 'veasel', target: '/repos/veasel', status: 'ok', kind: 'engineering' },
        ],
      }),
    },
    backend: {
      status: 'ready',
      harness: {
        path: '/ws',
        source: 'env',
        notice: 'Check provider auth',
      },
    },
    backendUrl: 'http://127.0.0.1:4097',
    restartBackend: async () => {},
  }),
}));

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="location-search">{loc.search}</output>;
}

describe('ContextBar', () => {
  it('links harness notice to /providers instead of broken /settings and switches active project in URL', async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/focus?workspace=%2Fws']}>
          <ContextBar />
          <LocationProbe />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const noticeLink = screen.getByRole('link', { name: 'notice' });
    expect(noticeLink.getAttribute('href')).toContain('/providers');
    expect(noticeLink.getAttribute('href')).not.toContain('/settings');

    const projectSelect = await screen.findByLabelText('Active project');
    await waitFor(() => {
      expect(screen.getByRole('option', { name: 'Alpha Film' })).toBeInTheDocument();
    });

    await user.selectOptions(projectSelect, 'proj-alpha');
    expect(screen.getByTestId('location-search')).toHaveTextContent('project=proj-alpha');
  });
});
