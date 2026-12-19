import { useState } from 'react';
import { formatDuration, type TimelineItem } from './timeline';
import { ToolRow } from './ToolRow';
import styles from './focus.module.css';

export interface WorkGroupData {
  readonly kind: 'work-group';
  readonly key: string;
  readonly items: readonly TimelineItem[];
  readonly stepCount: number;
  readonly reasoningCount: number;
  readonly toolCount: number;
  readonly okCount: number;
  readonly failedCount: number;
  readonly totalDurationMs: number;
  readonly running: boolean;
  readonly hasPendingApproval: boolean;
}

export function WorkGroupRow({
  group,
  hasActiveApproval = false,
}: {
  group: WorkGroupData;
  hasActiveApproval?: boolean;
}) {
  const [expanded, setExpanded] = useState(group.hasPendingApproval && !hasActiveApproval);
  const isOpen = expanded;

  const summaryParts: string[] = [];
  summaryParts.push(`${group.stepCount} step${group.stepCount === 1 ? '' : 's'}`);
  if (group.totalDurationMs > 0) {
    summaryParts.push(formatDuration(group.totalDurationMs));
  }
  if (group.hasPendingApproval && hasActiveApproval && !isOpen) {
    summaryParts.push('Awaiting decision below');
  }

  const statusTone = group.hasPendingApproval
    ? 'warn'
    : group.running
      ? 'running'
      : group.failedCount > 0
        ? 'failed'
        : 'ok';
  const statusLabel = group.hasPendingApproval
    ? 'approval'
    : group.running
      ? 'running'
      : group.failedCount > 0
        ? `${group.failedCount} failed`
        : `${group.okCount || group.stepCount} ok`;

  return (
    <div className={styles.workGroup} data-open={isOpen || undefined} data-state={statusTone}>
      <button
        type="button"
        className={styles.workGroupHeader}
        aria-expanded={isOpen}
        onClick={() => setExpanded((prev) => !prev)}
      >
        <span className={styles.workGroupChevron} aria-hidden="true">
          {isOpen ? '▾' : '▸'}
        </span>
        <span className={styles.workGroupTitle}>Work group</span>
        <span className={styles.workGroupMeta}>{summaryParts.join(' · ')}</span>
        <span className={styles.workGroupPill} data-tone={statusTone}>
          {statusLabel}
        </span>
      </button>
      {isOpen ? (
        <div className={styles.workGroupBody}>
          {group.items.map((item) => {
            if (item.kind === 'reasoning') {
              return (
                <details key={item.key} className={styles.reasoning} open={item.streaming}>
                  <summary>{item.streaming ? 'Thinking' : 'Thought process'}</summary>
                  <p>{item.text}</p>
                </details>
              );
            }
            if (item.kind === 'tool') {
              return <ToolRow key={item.key} item={item} />;
            }
            return null;
          })}
        </div>
      ) : null}
    </div>
  );
}
