import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useLiveActivity } from '../../data/liveActivity';
import { saveLastFocusThreadId } from '../focus/attentionState';
import { openLiveActivityObservatory } from '../../shell/events';
import { useSessionContext } from '../../shell/useSessionContext';
import { connectionBadgeMeta } from './LiveActivityObservatory';
import styles from './liveActivity.module.css';

function elapsedShort(startedAt: number, nowMs: number): string {
  const secs = Math.max(0, Math.floor((nowMs - startedAt) / 1000));
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m${secs % 60}s`;
}

/**
 * Compact inline live telemetry strip mounted inside Mission Control (Live Fleet).
 * Surfaces currently running tools, active agent turns, and recent autopilot/pipeline
 * events as they stream over `/v1/events`, with a 1-click jump into the full
 * Live Activity Observatory.
 */
export function PipelineRail() {
  const snapshot = useLiveActivity();
  const navigate = useNavigate();
  const { href } = useSessionContext();
  const [nowMs, setNowMs] = useState(() => Date.now());

  const activeCount = snapshot.activeTools.length + snapshot.activeSessions.length;

  useEffect(() => {
    if (activeCount === 0) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeCount]);

  const badge = connectionBadgeMeta(snapshot.connectionState);
  const recentHighlights = snapshot.events.slice(0, 2);

  const jumpToSession = (sessionId: string) => {
    saveLastFocusThreadId(sessionId);
    navigate(href('/focus', { thread: sessionId }));
  };

  return (
    <section
      className={styles.pipelineRail}
      data-testid="pipeline-rail"
      data-active={activeCount > 0 ? 'true' : undefined}
      aria-label="Live pipeline telemetry"
    >
      <div className={styles.pipelineLeft}>
        <span className={styles.connBadge} data-tone={badge.tone}>
          <span
            className={styles.liveDot}
            data-pulsing={badge.pulsing || activeCount > 0 ? 'true' : undefined}
            aria-hidden="true"
          />
          <span>{badge.label}</span>
        </span>
        <span className={styles.pipelineTitle}>Live Pipeline</span>

        {activeCount > 0 ? (
          <div className={styles.pipelineChips}>
            {snapshot.activeTools.slice(0, 3).map((tool) => (
              <button
                key={tool.key}
                type="button"
                className={styles.pipelineChip}
                onClick={() =>
                  tool.sessionId !== 'global' ? jumpToSession(tool.sessionId) : openLiveActivityObservatory()
                }
                title={`${tool.toolName}: ${tool.title}`}
              >
                <span className={styles.categoryPill} data-category="tool">
                  {tool.toolName}
                </span>
                <span className={styles.pipelineChipText}>{tool.title}</span>
                <span className={styles.elapsedTag}>{elapsedShort(tool.startedAt, nowMs)}</span>
              </button>
            ))}
            {snapshot.activeSessions.slice(0, 2).map((sess) => (
              <button
                key={sess.sessionId}
                type="button"
                className={styles.pipelineChip}
                onClick={() => jumpToSession(sess.sessionId)}
                title={sess.latestSnippet || `Session ${sess.sessionId}`}
              >
                <span className={styles.categoryPill} data-category="agent">
                  Agent
                </span>
                <span className={styles.pipelineChipText}>{sess.latestSnippet || sess.model || sess.sessionId}</span>
                <span className={styles.elapsedTag}>{elapsedShort(sess.startedAt, nowMs)}</span>
              </button>
            ))}
          </div>
        ) : recentHighlights.length > 0 ? (
          <div className={styles.pipelineChips}>
            {recentHighlights.map((ev) => (
              <button
                key={ev.id}
                type="button"
                className={styles.pipelineChip}
                onClick={() => (ev.sessionId ? jumpToSession(ev.sessionId) : openLiveActivityObservatory())}
                title={`${ev.title}: ${ev.detail}`}
              >
                <span className={styles.categoryPill} data-category={ev.category}>
                  {ev.category}
                </span>
                <span className={styles.pipelineChipText}>{ev.title}</span>
              </button>
            ))}
          </div>
        ) : (
          <span className={styles.pipelineIdleText}>Listening to live agent turns, tools, and autopilot activity.</span>
        )}
      </div>

      <div className={styles.pipelineActions}>
        <button
          type="button"
          className={styles.controlBtn}
          data-testid="pipeline-open-observatory-btn"
          onClick={openLiveActivityObservatory}
        >
          Open Observatory
        </button>
      </div>
    </section>
  );
}
