import { useMemo, useState } from 'react';
import type { TimelineTurn } from './timeline';
import styles from './focus.module.css';

export interface MinimapTurnMeta {
  turn: number;
  preview: string;
  toolCount: number;
  tone: 'default' | 'running' | 'approval' | 'error' | 'completed';
}

export function summarizeMinimapTurns(turns: readonly TimelineTurn[]): MinimapTurnMeta[] {
  return turns.map((turn) => {
    const userItem = turn.items.find((item) => item.kind === 'user');
    const preview =
      userItem && userItem.kind === 'user'
        ? userItem.text.replace(/\s+/g, ' ').trim().slice(0, 84)
        : `Turn ${turn.turn}`;
    let toolCount = 0;
    let hasApproval = false;
    let hasError = false;
    let hasRunning = turn.open;
    for (const item of turn.items) {
      if (item.kind === 'tool') {
        toolCount += 1 + item.children.length;
        if (item.state === 'awaiting-approval') hasApproval = true;
        if (item.state === 'failed' || item.state === 'denied') hasError = true;
        if (item.state === 'running') hasRunning = true;
      } else if (item.kind === 'user-input' && item.pending) {
        hasApproval = true;
      } else if (item.kind === 'turn-end') {
        if (item.outcome === 'failed') hasError = true;
      }
    }
    const tone: MinimapTurnMeta['tone'] = hasError
      ? 'error'
      : hasApproval
        ? 'approval'
        : hasRunning
          ? 'running'
          : turn.items.some((item) => item.kind === 'turn-end')
            ? 'completed'
            : 'default';
    return {
      turn: turn.turn,
      preview: preview || `Turn ${turn.turn}`,
      toolCount,
      tone,
    };
  });
}

export function TimelineMinimap({
  turns,
  activeTurn,
  viewportRatio = 0,
  onSelectTurn,
}: {
  turns: readonly TimelineTurn[];
  activeTurn?: number | null;
  viewportRatio?: number;
  onSelectTurn: (turnNumber: number) => void;
}) {
  const [hoveredTurn, setHoveredTurn] = useState<MinimapTurnMeta | null>(null);
  const items = useMemo(() => summarizeMinimapTurns(turns), [turns]);

  if (turns.length < 4) return null;

  const clampedRatio = Math.max(0, Math.min(1, viewportRatio));

  return (
    <nav className={styles.minimap} aria-label="Conversation minimap">
      <div className={styles.minimapViewport} aria-hidden="true" style={{ top: `${Math.round(clampedRatio * 78)}%` }} />
      <ul className={styles.minimapList}>
        {items.map((meta) => {
          const active = activeTurn === meta.turn;
          const burstWidth = Math.min(100, 38 + meta.toolCount * 12);
          return (
            <li key={meta.turn} className={styles.minimapItem}>
              <button
                type="button"
                className={styles.minimapTick}
                data-tone={meta.tone}
                data-active={active || undefined}
                aria-label={`Jump to turn ${meta.turn}: ${meta.preview}`}
                aria-current={active ? 'location' : undefined}
                onMouseEnter={() => setHoveredTurn(meta)}
                onMouseLeave={() => setHoveredTurn((cur) => (cur?.turn === meta.turn ? null : cur))}
                onFocus={() => setHoveredTurn(meta)}
                onBlur={() => setHoveredTurn((cur) => (cur?.turn === meta.turn ? null : cur))}
                onClick={() => onSelectTurn(meta.turn)}
              >
                <span className={styles.minimapBar} style={{ width: `${burstWidth}%` }} />
              </button>
            </li>
          );
        })}
      </ul>
      {hoveredTurn ? (
        <div className={styles.minimapPreview} role="tooltip">
          <div className={styles.minimapPreviewHead}>
            <strong>Turn {hoveredTurn.turn}</strong>
            {hoveredTurn.toolCount > 0 ? (
              <span>{hoveredTurn.toolCount === 1 ? '1 tool' : `${hoveredTurn.toolCount} tools`}</span>
            ) : null}
          </div>
          <p className={styles.minimapPreviewBody}>{hoveredTurn.preview}</p>
        </div>
      ) : null}
    </nav>
  );
}
