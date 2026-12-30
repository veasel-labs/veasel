import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  clearLiveActivity,
  toggleLiveActivityPaused,
  useLiveActivity,
  type LiveActivityCategory,
  type LiveActivityEntry,
  type LiveStreamConnectionState,
} from '../../data/liveActivity';
import { saveLastFocusThreadId } from '../focus/attentionState';
import { useSessionContext } from '../../shell/useSessionContext';
import styles from './liveActivity.module.css';

export type ObservatoryFilter = 'all' | 'tool' | 'agent' | 'autopilot' | 'approval' | 'board-social';

const FILTER_OPTIONS: ReadonlyArray<{ id: ObservatoryFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'tool', label: 'Tools' },
  { id: 'agent', label: 'Agents' },
  { id: 'autopilot', label: 'Autopilots' },
  { id: 'approval', label: 'Approvals' },
  { id: 'board-social', label: 'Board & Social' },
];

function matchesFilter(entry: LiveActivityEntry, filter: ObservatoryFilter): boolean {
  if (filter === 'all') return true;
  if (filter === 'board-social') return entry.category === 'board' || entry.category === 'social';
  return entry.category === filter;
}

function categoryLabel(category: LiveActivityCategory): string {
  switch (category) {
    case 'tool':
      return 'Tool';
    case 'agent':
      return 'Agent';
    case 'autopilot':
      return 'Autopilot';
    case 'approval':
      return 'Approval';
    case 'board':
      return 'Board';
    case 'social':
      return 'Social';
    case 'system':
    default:
      return 'System';
  }
}

export function connectionBadgeMeta(state: LiveStreamConnectionState): {
  label: string;
  tone: 'ok' | 'warn' | 'err' | 'info' | 'idle';
  pulsing: boolean;
} {
  switch (state) {
    case 'live':
      return { label: 'SSE Live', tone: 'ok', pulsing: true };
    case 'connecting':
      return { label: 'Connecting', tone: 'info', pulsing: true };
    case 'reconnecting':
      return { label: 'Reconnecting', tone: 'warn', pulsing: false };
    case 'offline':
      return { label: 'Offline', tone: 'err', pulsing: false };
    case 'idle':
    default:
      return { label: 'SSE Idle', tone: 'idle', pulsing: false };
  }
}

function formatClock(iso: string, epochMs: number): string {
  const date = iso ? new Date(iso) : new Date(epochMs);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function formatElapsed(startedAt: number, nowMs: number): string {
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return `${mins}m ${rem}s`;
}

function shortSessionId(sessionId: string): string {
  if (sessionId.length <= 18) return sessionId;
  return `${sessionId.slice(0, 14)}...`;
}

export interface LiveActivityObservatoryProps {
  open: boolean;
  onClose: () => void;
}

export function LiveActivityObservatory({ open, onClose }: LiveActivityObservatoryProps) {
  const snapshot = useLiveActivity();
  const navigate = useNavigate();
  const { href } = useSessionContext();
  const [filter, setFilter] = useState<ObservatoryFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasActive = snapshot.activeTools.length > 0 || snapshot.activeSessions.length > 0;

  useEffect(() => {
    if (!open || !hasActive) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [hasActive, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, open]);

  const filterCounts = useMemo<Record<ObservatoryFilter, number>>(() => {
    const counts: Record<ObservatoryFilter, number> = {
      all: snapshot.events.length,
      tool: 0,
      agent: 0,
      autopilot: 0,
      approval: 0,
      'board-social': 0,
    };
    for (const ev of snapshot.events) {
      if (ev.category === 'tool') counts.tool += 1;
      else if (ev.category === 'agent') counts.agent += 1;
      else if (ev.category === 'autopilot') counts.autopilot += 1;
      else if (ev.category === 'approval') counts.approval += 1;
      else if (ev.category === 'board' || ev.category === 'social') counts['board-social'] += 1;
    }
    return counts;
  }, [snapshot.events]);

  const filteredEvents = useMemo(
    () => snapshot.events.filter((entry) => matchesFilter(entry, filter)),
    [filter, snapshot.events],
  );

  if (!open) return null;

  const badge = connectionBadgeMeta(snapshot.connectionState);

  const jumpToSession = (sessionId: string) => {
    saveLastFocusThreadId(sessionId);
    navigate(href('/focus', { thread: sessionId }));
    onClose();
  };

  const navigateForEntry = (entry: LiveActivityEntry) => {
    if (entry.sessionId) {
      jumpToSession(entry.sessionId);
      return;
    }
    if (entry.category === 'autopilot') {
      navigate(href('/mission-control', { tab: 'autopilots' }));
    } else if (entry.category === 'board') {
      navigate(href('/mission-control', { tab: 'board' }));
    } else if (entry.category === 'social') {
      navigate(href('/social'));
    } else {
      navigate(href('/mission-control'));
    }
    onClose();
  };

  const navLabelForEntry = (entry: LiveActivityEntry): string => {
    if (entry.sessionId) return 'Jump to session';
    if (entry.category === 'autopilot') return 'Autopilots';
    if (entry.category === 'board') return 'Ops Board';
    if (entry.category === 'social') return 'Social Studio';
    return 'Mission Control';
  };

  return (
    <aside
      className={styles.observatory}
      role="dialog"
      aria-modal="false"
      aria-label="Live Activity Observatory"
      data-testid="live-activity-observatory"
    >
      <header className={styles.header}>
        <div className={styles.headerTitleRow}>
          <h2 className={styles.title}>Live Activity</h2>
          <span
            className={styles.connBadge}
            data-tone={badge.tone}
            data-testid="live-activity-status-badge"
            role="status"
            aria-live="polite"
          >
            <span className={styles.liveDot} data-pulsing={badge.pulsing ? 'true' : undefined} aria-hidden="true" />
            <span>{badge.label}</span>
          </span>
        </div>

        <div className={styles.headerControls}>
          <button
            type="button"
            className={styles.controlBtn}
            data-testid="live-activity-pause-btn"
            aria-pressed={snapshot.paused}
            onClick={toggleLiveActivityPaused}
          >
            {snapshot.paused ? 'Resume' : 'Pause'}
          </button>
          <button
            type="button"
            className={styles.controlBtn}
            data-testid="live-activity-clear-btn"
            disabled={snapshot.events.length === 0 && snapshot.bufferedWhilePaused === 0}
            onClick={clearLiveActivity}
          >
            Clear
          </button>
          <button
            type="button"
            className={styles.controlBtn}
            data-testid="live-activity-close-btn"
            aria-label="Close Live Activity Observatory"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </header>

      <div className={styles.body}>
        <section className={styles.activeSection} aria-label="Active now">
          <div className={styles.sectionHeader}>
            <h3 className={styles.sectionLabel}>Active Now</h3>
            <span className={styles.sectionMeta}>
              {snapshot.activeTools.length} tool{snapshot.activeTools.length === 1 ? '' : 's'} ·{' '}
              {snapshot.activeSessions.length} agent{snapshot.activeSessions.length === 1 ? '' : 's'}
            </span>
          </div>

          {!hasActive ? (
            <p className={styles.emptyText}>No tools or agent turns are executing right now.</p>
          ) : (
            <div className={styles.activeList}>
              {snapshot.activeTools.map((tool) => (
                <div key={tool.key} className={styles.activeCard} data-testid="active-tool-card">
                  <div className={styles.activeCardTop}>
                    <div className={styles.activeCardIdentity}>
                      <span className={styles.categoryPill} data-category="tool">
                        {tool.toolName}
                      </span>
                      <span className={styles.activeCardTitle} title={tool.title}>
                        {tool.title}
                      </span>
                    </div>
                    <span className={styles.elapsedTag}>{formatElapsed(tool.startedAt, nowMs)}</span>
                  </div>
                  <div className={styles.activeCardFooter}>
                    <span className={styles.sessionMono} title={tool.sessionId}>
                      Session {shortSessionId(tool.sessionId)}
                    </span>
                    {tool.sessionId !== 'global' ? (
                      <button type="button" className={styles.jumpBtn} onClick={() => jumpToSession(tool.sessionId)}>
                        Jump to session
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}

              {snapshot.activeSessions.map((sess) => (
                <div key={sess.sessionId} className={styles.activeCard} data-testid="active-session-card">
                  <div className={styles.activeCardTop}>
                    <div className={styles.activeCardIdentity}>
                      <span className={styles.categoryPill} data-category="agent">
                        {sess.status === 'queued' ? 'Queued' : 'Running'}
                      </span>
                      <span className={styles.activeCardTitle} title={sess.sessionId}>
                        {[sess.provider, sess.model].filter(Boolean).join(' / ') || shortSessionId(sess.sessionId)}
                      </span>
                    </div>
                    <span className={styles.elapsedTag}>{formatElapsed(sess.startedAt, nowMs)}</span>
                  </div>
                  {sess.latestSnippet ? <p className={styles.activeSnippet}>{sess.latestSnippet}</p> : null}
                  <div className={styles.activeCardFooter}>
                    <span className={styles.sessionMono} title={sess.sessionId}>
                      Session {shortSessionId(sess.sessionId)}
                      {sess.activeToolCount > 0
                        ? ` · ${sess.activeToolCount} active tool${sess.activeToolCount === 1 ? '' : 's'}`
                        : ''}
                    </span>
                    <button type="button" className={styles.jumpBtn} onClick={() => jumpToSession(sess.sessionId)}>
                      Jump to session
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        <div className={styles.sectionHeader}>
          <h3 className={styles.sectionLabel}>Live Event Stream</h3>
          <span className={styles.sectionMeta}>
            {filteredEvents.length} shown · {snapshot.totalReceived} received
          </span>
        </div>

        <div className={styles.filterBar} role="group" aria-label="Filter live events">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={styles.filterPill}
              data-testid={`live-filter-${opt.id}`}
              aria-pressed={filter === opt.id}
              onClick={() => setFilter(opt.id)}
            >
              <span>{opt.label}</span>
              <span>({filterCounts[opt.id]})</span>
            </button>
          ))}
        </div>

        {snapshot.paused ? (
          <div className={styles.pausedBanner} role="status">
            <span>
              Feed paused
              {snapshot.bufferedWhilePaused > 0
                ? ` (${snapshot.bufferedWhilePaused} new event${snapshot.bufferedWhilePaused === 1 ? '' : 's'} skipped)`
                : ''}
            </span>
            <button type="button" className={styles.jumpBtn} onClick={toggleLiveActivityPaused}>
              Resume
            </button>
          </div>
        ) : null}

        {filteredEvents.length === 0 ? (
          <div className={styles.emptyState} data-testid="live-activity-empty">
            <p className={styles.emptyText}>
              {snapshot.events.length === 0
                ? 'Live stream connected. Running tools, agent turns, autopilots, and board changes appear here in real time.'
                : 'No events match this category filter yet.'}
            </p>
            <div className={styles.emptyActions}>
              <button
                type="button"
                className={styles.controlBtn}
                onClick={() => {
                  navigate(href('/mission-control', { tab: 'autopilots' }));
                  onClose();
                }}
              >
                View Autopilots
              </button>
              <button
                type="button"
                className={styles.controlBtn}
                onClick={() => {
                  navigate(href('/focus'));
                  onClose();
                }}
              >
                Open Focus
              </button>
            </div>
          </div>
        ) : (
          <ul className={styles.feedList} aria-label="Chronological live events">
            {filteredEvents.map((entry) => (
              <li key={entry.id} className={styles.feedItem} data-testid="live-event-item">
                <div className={styles.feedItemTop}>
                  <div className={styles.feedMetaLeft}>
                    <span className={styles.feedTime}>{formatClock(entry.timestamp, entry.epochMs)}</span>
                    <span className={styles.categoryPill} data-category={entry.category}>
                      {categoryLabel(entry.category)}
                    </span>
                    {entry.toolName ? <span className={styles.sessionMono}>{entry.toolName}</span> : null}
                  </div>
                  <span className={styles.statusTag} data-status={entry.status}>
                    {entry.status}
                  </span>
                </div>
                <span className={styles.feedTitle}>{entry.title}</span>
                {entry.detail ? <span className={styles.feedDetail}>{entry.detail}</span> : null}
                <div className={styles.feedFooter}>
                  <span className={styles.sessionMono}>
                    {entry.sessionId ? `Session ${shortSessionId(entry.sessionId)}` : entry.type}
                  </span>
                  <button type="button" className={styles.jumpBtn} onClick={() => navigateForEntry(entry)}>
                    {navLabelForEntry(entry)}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}
