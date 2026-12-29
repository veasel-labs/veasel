import { useState } from 'react';
import { useAnalyticsSummary } from '../../data/board';
import { Button, ErrorState, Panel, StatusBadge } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './missionControl.module.css';

export function AnalyticsSummary({ projectId }: { projectId?: string }) {
  const [windowRange, setWindowRange] = useState<'7d' | '30d'>('7d');
  const query = useAnalyticsSummary({ project_id: projectId, window: windowRange });

  if (query.isLoading) {
    return (
      <Panel title="Ops Analytics" meta="Loading summary...">
        <div className={styles.analyticsGrid}>
          <Skeleton variant="card" height={64} />
          <Skeleton variant="card" height={64} />
          <Skeleton variant="card" height={64} />
          <Skeleton variant="card" height={64} />
        </div>
      </Panel>
    );
  }

  if (query.isError) {
    return (
      <Panel title="Ops Analytics" meta="Summary">
        <ErrorState title="Could not load Ops Analytics" error={query.error} onRetry={() => void query.refetch()} />
      </Panel>
    );
  }

  if (!query.data) {
    return (
      <Panel title="Ops Analytics" meta="Summary">
        <p className={styles.emptyNote}>No live analytics summary available yet.</p>
      </Panel>
    );
  }

  const data = query.data;
  const daily = data.daily_activity ?? [];
  const maxDayRuns = Math.max(1, ...daily.map((d) => d.runs));
  const totalRuns = data.total_runs ?? 0;
  const failedRuns = data.failed_runs ?? 0;
  const succeededRuns = Math.max(0, totalRuns - failedRuns);
  const successRatePct = totalRuns > 0 ? Math.round((succeededRuns / totalRuns) * 100) : null;
  const labelStride = daily.length > 14 ? Math.ceil(daily.length / 8) : 1;

  return (
    <Panel
      title="Ops Analytics"
      meta={`${data.window || windowRange} board & autopilot activity`}
      actions={
        <div className={styles.inlineRow}>
          <Button size="sm" variant={windowRange === '7d' ? 'primary' : 'ghost'} onClick={() => setWindowRange('7d')}>
            7d
          </Button>
          <Button size="sm" variant={windowRange === '30d' ? 'primary' : 'ghost'} onClick={() => setWindowRange('30d')}>
            30d
          </Button>
        </div>
      }
    >
      <div className={styles.analyticsGrid}>
        <div className={styles.analyticsCard}>
          <span className={styles.analyticsLabel}>Total Runs</span>
          <strong className={styles.analyticsValue}>{totalRuns}</strong>
          <span className={styles.analyticsHint}>
            {successRatePct !== null ? `${successRatePct}% success` : 'No runs'}
          </span>
        </div>
        <div className={styles.analyticsCard}>
          <span className={styles.analyticsLabel}>Failed Runs</span>
          <strong className={styles.analyticsValue}>{failedRuns}</strong>
          <span className={styles.analyticsHint}>{succeededRuns} succeeded</span>
        </div>
        <div className={styles.analyticsCard}>
          <span className={styles.analyticsLabel}>Tokens</span>
          <strong className={styles.analyticsValue}>{(data.total_tokens ?? 0).toLocaleString()}</strong>
          <span className={styles.analyticsHint}>{windowRange} usage</span>
        </div>
        <div className={styles.analyticsCard}>
          <span className={styles.analyticsLabel}>Spend</span>
          <strong className={styles.analyticsValue}>${((data.total_cost_cents ?? 0) / 100).toFixed(2)}</strong>
          <span className={styles.analyticsHint}>{data.total_cost_cents ?? 0} cents</span>
        </div>
      </div>

      {daily.length > 0 ? (
        <div className={styles.analyticsBars}>
          {daily.map((day, idx) => {
            const showLabel = labelStride === 1 || idx % labelStride === 0 || idx === daily.length - 1;
            return (
              <div
                key={day.date}
                className={styles.analyticsBarCol}
                title={`${day.date}: ${day.runs} run(s), ${day.tokens} tokens`}
              >
                <div className={styles.analyticsBarTrack}>
                  <div
                    className={styles.analyticsBarFill}
                    style={{ height: `${Math.max(8, Math.round((day.runs / maxDayRuns) * 100))}%` }}
                  />
                </div>
                <span className={styles.analyticsBarLabel} aria-hidden={!showLabel}>
                  {showLabel ? day.date.slice(5) : ''}
                </span>
              </div>
            );
          })}
        </div>
      ) : null}

      {data.error_buckets && data.error_buckets.length > 0 ? (
        <div className={styles.analyticsAgents}>
          {data.error_buckets.map((bucket) => (
            <StatusBadge key={bucket.kind} tone="warn" label={`${bucket.kind}: ${bucket.count}`} />
          ))}
        </div>
      ) : null}
    </Panel>
  );
}
