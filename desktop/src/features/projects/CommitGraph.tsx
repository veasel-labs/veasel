import { useMemo } from 'react';
import type { GitCommitInfo } from '../../lib/api';
import { Pagination, usePagination } from '../../ui';
import styles from './projects.module.css';

interface GraphRowLayout {
  commit: GitCommitInfo;
  lane: number;
  maxLane: number;
  parentEdges: Array<{ fromLane: number; toLane: number; toRow: number }>;
}

const LANE_COLORS = [
  'var(--accent-amber)',
  'var(--accent-cyan)',
  'var(--status-ok-fg)',
  'var(--status-info-fg)',
  'var(--status-warn-fg)',
];

export function computeCommitGraphLayout(commits: readonly GitCommitInfo[]): GraphRowLayout[] {
  const indexByHash = new Map<string, number>();
  commits.forEach((c, i) => indexByHash.set(c.hash, i));

  const activeLanes: Array<string | null> = [];
  const laneByHash = new Map<string, number>();

  return commits.map((commit, rowIndex) => {
    let lane = typeof commit.lane === 'number' ? commit.lane : laneByHash.get(commit.hash);
    if (lane === undefined) {
      const free = activeLanes.indexOf(null);
      lane = free >= 0 ? free : activeLanes.length;
    }
    activeLanes[lane] = null;
    laneByHash.set(commit.hash, lane);

    const parents = commit.parents && commit.parents.length > 0 ? commit.parents : [];
    const parentEdges: Array<{ fromLane: number; toLane: number; toRow: number }> = [];

    parents.forEach((parentHash, pIdx) => {
      const toRow = indexByHash.get(parentHash);
      let targetLane = laneByHash.get(parentHash);
      if (targetLane === undefined) {
        if (pIdx === 0) {
          targetLane = lane;
        } else {
          const free = activeLanes.indexOf(null);
          targetLane = free >= 0 ? free : activeLanes.length;
        }
        laneByHash.set(parentHash, targetLane);
        activeLanes[targetLane] = parentHash;
      }
      if (toRow !== undefined) {
        parentEdges.push({ fromLane: lane!, toLane: targetLane, toRow });
      }
    });

    // Sequential fallback edge when backend does not include parent hashes.
    if (parents.length === 0 && rowIndex < commits.length - 1) {
      parentEdges.push({ fromLane: lane, toLane: lane, toRow: rowIndex + 1 });
    }

    const maxLane = Math.max(
      lane,
      ...parentEdges.map((e) => Math.max(e.fromLane, e.toLane)),
      activeLanes.length - 1,
      0,
    );

    return {
      commit,
      lane,
      maxLane,
      parentEdges,
    };
  });
}

export function CommitGraph({
  commits,
  selectedHash,
  onSelectCommit,
  pageSize = 10,
}: {
  commits: readonly GitCommitInfo[];
  selectedHash: string;
  onSelectCommit: (hash: string) => void;
  pageSize?: number;
}) {
  const layout = useMemo(() => computeCommitGraphLayout(commits), [commits]);
  const pagination = usePagination(layout, pageSize, `${commits.length}:${commits[0]?.hash ?? ''}`);
  const laneCount = useMemo(() => Math.max(1, ...layout.map((row) => row.maxLane + 1)), [layout]);
  const svgWidth = Math.max(24, laneCount * 14 + 12);

  return (
    <div className={styles.commitGraphWrap}>
      <ul className={styles.commitGraphList} aria-label="Commit DAG graph">
        {pagination.pageItems.map((row) => {
          const { commit, lane, parentEdges } = row;
          const cx = 10 + lane * 14;
          const color = LANE_COLORS[lane % LANE_COLORS.length]!;
          return (
            <li key={commit.hash} className={styles.commitGraphRow}>
              <svg
                width={svgWidth}
                height={38}
                viewBox={`0 0 ${svgWidth} 38`}
                className={styles.commitGraphSvg}
                aria-hidden="true"
              >
                {parentEdges.map((edge, idx) => {
                  const x1 = 10 + edge.fromLane * 14;
                  const x2 = 10 + edge.toLane * 14;
                  const edgeColor = LANE_COLORS[edge.toLane % LANE_COLORS.length]!;
                  return (
                    <path
                      key={idx}
                      d={`M ${x1} 19 C ${x1} 30, ${x2} 28, ${x2} 38`}
                      fill="none"
                      stroke={edgeColor}
                      strokeWidth={1.75}
                      strokeOpacity={0.75}
                    />
                  );
                })}
                <circle cx={cx} cy={19} r={4.2} fill={color} stroke="var(--surface-panel)" strokeWidth={1.5} />
              </svg>
              <div className={styles.commitGraphInfo}>
                <div className={styles.cardHeader}>
                  <button
                    type="button"
                    className={styles.tabBtn}
                    aria-pressed={selectedHash === commit.hash}
                    onClick={() => onSelectCommit(commit.hash)}
                  >
                    {commit.short || commit.hash.slice(0, 7)} · {commit.subject}
                  </button>
                  {commit.refs && commit.refs.length > 0 ? (
                    <div className={styles.commitRefsRow}>
                      {commit.refs.map((ref) => (
                        <span key={ref} className={styles.commitRefBadge}>
                          {ref}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
                <span className={styles.meta}>
                  {commit.author} · {commit.date}
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <Pagination pagination={pagination} label="Commits" itemName="commit" itemNamePlural="commits" compact />
    </div>
  );
}
