import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { liveActivityStore } from '../../data/liveActivity';
import type { RawLiveEvent } from '../../lib/api/eventStream';
import { OPEN_LIVE_ACTIVITY_EVENT } from '../../shell/events';
import { LiveActivityObservatory } from './LiveActivityObservatory';
import { PipelineRail } from './PipelineRail';

function makeEvent(overrides: Partial<RawLiveEvent> & Pick<RawLiveEvent, 'type'>): RawLiveEvent {
  return {
    id: '',
    seq: 0,
    sessionId: '',
    at: '2026-12-29T12:00:00.000Z',
    boot: '',
    subject: '',
    status: '',
    exitCode: 0,
    ref: '',
    message: '',
    data: {},
    ...overrides,
  };
}

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location-probe">{`${loc.pathname}${loc.search}`}</div>;
}

describe('LiveActivityObservatory', () => {
  beforeEach(() => {
    liveActivityStore.reset();
    liveActivityStore.setConnectionState('live');
  });

  it('renders idle empty state with honest message and 1-click navigation to Autopilots and Focus', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <MemoryRouter initialEntries={['/mission-control']}>
        <LocationProbe />
        <LiveActivityObservatory open onClose={onClose} />
      </MemoryRouter>,
    );

    expect(screen.getByRole('dialog', { name: 'Live Activity Observatory' })).toBeInTheDocument();
    expect(screen.getByTestId('live-activity-status-badge')).toHaveTextContent('SSE Live');
    expect(screen.getByTestId('live-activity-empty')).toHaveTextContent(
      'Live stream connected. Running tools, agent turns, autopilots, and board changes appear here in real time.',
    );

    await user.click(screen.getByRole('button', { name: 'View Autopilots' }));
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/mission-control?tab=autopilots');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders active tools, active sessions with streamed snippets, filters, pause/clear, jump navigation, and Escape close', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    liveActivityStore.ingest(
      makeEvent({
        id: '1',
        type: 'session.turn_started',
        sessionId: 'sess-live-1',
        data: { operation_id: 'op-1', provider: 'claude', model: 'claude-sonnet-4-6' },
      }),
    );
    liveActivityStore.ingest(
      makeEvent({
        id: '2',
        type: 'assistant.delta',
        sessionId: 'sess-live-1',
        data: { operation_id: 'op-1', delta: 'Inspecting failing SSE transport now.' },
      }),
    );
    liveActivityStore.ingest(
      makeEvent({
        id: '3',
        type: 'tool.started',
        sessionId: 'sess-live-1',
        data: { tool_call_id: 'tc-1', tool_name: 'run_tests', tool_title: 'Run vitest suite' },
      }),
    );
    liveActivityStore.ingest(
      makeEvent({
        id: '4',
        type: 'autopilot.run.finished',
        subject: 'nightly-audit',
        status: 'completed',
      }),
    );
    liveActivityStore.ingest(
      makeEvent({
        id: '5',
        type: 'permission.requested',
        sessionId: 'sess-live-2',
        data: { tool_name: 'git_push' },
      }),
    );
    liveActivityStore.ingest(
      makeEvent({
        id: '6',
        type: 'board.issue.updated',
        subject: 'VEA-1044',
        status: 'in_progress',
      }),
    );

    render(
      <MemoryRouter initialEntries={['/mission-control']}>
        <Routes>
          <Route
            path="*"
            element={
              <>
                <LocationProbe />
                <LiveActivityObservatory open onClose={onClose} />
              </>
            }
          />
        </Routes>
      </MemoryRouter>,
    );

    // Active Now cards show running tool and active session snippet
    expect(screen.getByTestId('active-tool-card')).toHaveTextContent('Run vitest suite');
    expect(screen.getByTestId('active-session-card')).toHaveTextContent('Inspecting failing SSE transport now.');

    // Filter pills filter events accurately
    expect(screen.getAllByTestId('live-event-item')).toHaveLength(5);

    await user.click(screen.getByTestId('live-filter-tool'));
    expect(screen.getAllByTestId('live-event-item')).toHaveLength(1);
    expect(screen.getAllByTestId('live-event-item')[0]).toHaveTextContent('Run vitest suite');

    await user.click(screen.getByTestId('live-filter-autopilot'));
    expect(screen.getAllByTestId('live-event-item')).toHaveLength(1);
    expect(screen.getAllByTestId('live-event-item')[0]).toHaveTextContent('nightly-audit');

    await user.click(screen.getByTestId('live-filter-board-social'));
    expect(screen.getAllByTestId('live-event-item')).toHaveLength(1);
    expect(screen.getAllByTestId('live-event-item')[0]).toHaveTextContent('VEA-1044');

    await user.click(screen.getByTestId('live-filter-all'));
    expect(screen.getAllByTestId('live-event-item')).toHaveLength(5);

    // Pause/resume toggle
    const pauseBtn = screen.getByTestId('live-activity-pause-btn');
    await user.click(pauseBtn);
    expect(pauseBtn).toHaveAttribute('aria-pressed', 'true');
    expect(pauseBtn).toHaveTextContent('Resume');
    await user.click(pauseBtn);
    expect(pauseBtn).toHaveAttribute('aria-pressed', 'false');

    // Jump to session from active tool card navigates to Focus with thread param
    const activeToolCard = screen.getByTestId('active-tool-card');
    await user.click(activeToolCard.querySelector('button')!);
    expect(screen.getByTestId('location-probe')).toHaveTextContent('/focus?thread=sess-live-1');
    expect(onClose).toHaveBeenCalledTimes(1);

    // Clear removes feed items
    await user.click(screen.getByTestId('live-activity-clear-btn'));
    expect(screen.queryAllByTestId('live-event-item')).toHaveLength(0);

    // Escape closes the Observatory
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('PipelineRail', () => {
  beforeEach(() => {
    liveActivityStore.reset();
    liveActivityStore.setConnectionState('live');
  });

  it('shows active tools and dispatches OPEN_LIVE_ACTIVITY_EVENT when clicking Open Observatory', async () => {
    const user = userEvent.setup();
    const openSpy = vi.fn();
    window.addEventListener(OPEN_LIVE_ACTIVITY_EVENT, openSpy);

    liveActivityStore.ingest(
      makeEvent({
        id: '20',
        type: 'tool.started',
        sessionId: 'sess-rail-1',
        data: { tool_call_id: 'tc-r1', tool_name: 'cargo_test', tool_title: 'Run cargo test' },
      }),
    );

    render(
      <MemoryRouter initialEntries={['/mission-control']}>
        <PipelineRail />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('pipeline-rail')).toHaveTextContent('Run cargo test');
    await user.click(screen.getByTestId('pipeline-open-observatory-btn'));
    expect(openSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener(OPEN_LIVE_ACTIVITY_EVENT, openSpy);
  });
});
