import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useBackend } from '../data/backend';
import { resolveVeaselBackendUrl } from '../data/veasel-focus';
import type { ProviderCliQuota } from '../lib/api/contracts';
import styles from './shell.module.css';

export const LIMITS_POLL_MS = 60_000;

export function formatQuotaCountdown(resetsAt: string | undefined, nowMs = Date.now()): string | null {
  if (!resetsAt) return null;
  const targetMs = Date.parse(resetsAt);
  if (!Number.isFinite(targetMs)) return null;
  const diffSec = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ${mins % 60}m`;
  const days = Math.floor(hours / 24);
  return `${days}d ${hours % 24}h`;
}

async function fetchQuotasSafe(
  getViaClient?: () => Promise<{ ok?: boolean; quotas: ProviderCliQuota[] }>,
): Promise<ProviderCliQuota[]> {
  if (getViaClient) {
    try {
      const res = await getViaClient();
      if (Array.isArray(res?.quotas)) return res.quotas;
    } catch {
      // Fall through to direct /v1 endpoint or honest unavailable state
    }
  }
  try {
    const base = (await resolveVeaselBackendUrl()) ?? '';
    const cleanBase = base.replace(/\/$/, '');
    const res = await fetch(`${cleanBase}/v1/providers/cli/quotas`, {
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { quotas?: ProviderCliQuota[] } | null;
    return Array.isArray(json?.quotas) ? json.quotas : [];
  } catch {
    return [];
  }
}

export function LimitsChip({ initialQuotas }: { initialQuotas?: ProviderCliQuota[] } = {}) {
  const { client } = useBackend();
  const [open, setOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const wrapRef = useRef<HTMLDivElement>(null);

  const quotasQuery = useQuery({
    queryKey: ['providers', 'cli', 'quotas'],
    queryFn: () =>
      fetchQuotasSafe(
        client && typeof client.getProviderCliQuotas === 'function' ? () => client.getProviderCliQuotas() : undefined,
      ),
    enabled: initialQuotas === undefined,
    refetchInterval: LIMITS_POLL_MS,
    retry: false,
    staleTime: 30_000,
  });

  useEffect(() => {
    if (!open) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 30_000);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (wrapRef.current && event.target instanceof Node && !wrapRef.current.contains(event.target)) {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open]);

  const quotas = initialQuotas ?? quotasQuery.data ?? [];
  const liveQuotas = quotas.filter(
    (q) =>
      q.status !== 'unavailable' && (typeof q.window_5h_pct === 'number' || typeof q.window_weekly_pct === 'number'),
  );

  const highestPercent = liveQuotas.reduce((max, q) => {
    const p5 = q.window_5h_pct ?? 0;
    const pw = q.window_weekly_pct ?? 0;
    return Math.max(max, p5, pw);
  }, 0);

  const tone = liveQuotas.length === 0 ? 'idle' : highestPercent >= 90 ? 'err' : highestPercent >= 70 ? 'warn' : 'ok';

  return (
    <div ref={wrapRef} className={styles.limitsChipWrap}>
      <button
        type="button"
        className={styles.limitsChip}
        data-tone={tone}
        data-empty={liveQuotas.length === 0 ? 'true' : undefined}
        aria-expanded={open}
        title={
          liveQuotas.length > 0
            ? `Provider CLI limits: ${Math.round(highestPercent)}% peak used`
            : 'No live quota signal'
        }
        aria-label={
          liveQuotas.length > 0
            ? `Limits ${Math.round(highestPercent)}%: Provider CLI limits, ${Math.round(highestPercent)}% peak used`
            : 'Limits: No live quota signal'
        }
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={styles.dot} data-tone={tone} aria-hidden="true" />
        <span className={styles.limitsChipLabel}>
          {liveQuotas.length > 0 ? `Limits ${Math.round(highestPercent)}%` : 'Limits'}
        </span>
      </button>

      {open ? (
        <div className={styles.limitsPopover} role="region" aria-label="Provider quota breakdown">
          <div className={styles.limitsPopoverHeader}>
            <span>CLI Provider Limits</span>
            <button type="button" className={styles.limitsCloseBtn} onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          {liveQuotas.length === 0 ? (
            <p className={styles.limitsEmpty}>No live quota signal</p>
          ) : (
            <div className={styles.limitsList}>
              {liveQuotas.map((q) => {
                const resetHint = formatQuotaCountdown(q.resets_at, nowMs);
                return (
                  <div key={q.provider_id} className={styles.limitsProviderRow}>
                    <div className={styles.limitsProviderHead}>
                      <strong>{q.provider_id}</strong>
                      <span>{q.source ? `${q.status} · ${q.source}` : q.status}</span>
                    </div>
                    {typeof q.window_5h_pct === 'number' ? (
                      <div className={styles.limitsBarBlock}>
                        <div className={styles.limitsBarMeta}>
                          <span>5h window</span>
                          <span>
                            {Math.round(q.window_5h_pct)}%{resetHint ? ` (resets in ${resetHint})` : ''}
                          </span>
                        </div>
                        <div className={styles.limitsTrack}>
                          <div
                            className={styles.limitsFill}
                            style={{ width: `${Math.min(100, Math.max(0, q.window_5h_pct))}%` }}
                          />
                        </div>
                      </div>
                    ) : null}
                    {typeof q.window_weekly_pct === 'number' ? (
                      <div className={styles.limitsBarBlock}>
                        <div className={styles.limitsBarMeta}>
                          <span>Weekly</span>
                          <span>
                            {Math.round(q.window_weekly_pct)}%{resetHint ? ` (resets in ${resetHint})` : ''}
                          </span>
                        </div>
                        <div className={styles.limitsTrack}>
                          <div
                            className={styles.limitsFill}
                            style={{ width: `${Math.min(100, Math.max(0, q.window_weekly_pct))}%` }}
                          />
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
