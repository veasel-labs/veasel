import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CapabilityHttpError, fetchTriageReport } from '../../data/workspace-capabilities';
import { Button, ButtonRow, ErrorState, Field, KeyValue, Mono, Panel, Select, StatusBadge } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './providers.module.css';

type TriageAudience = 'all' | 'individual' | 'team' | 'homelab';

function formatByteCount(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(gb >= 100 ? 0 : 2)} GB`;
}

function statusTone(status: string): 'ok' | 'warn' | 'err' | 'idle' {
  const s = status.toLowerCase();
  if (s === 'ok' || s === 'ready' || s === 'healthy') return 'ok';
  if (s === 'partial' || s === 'warn' || s === 'warning') return 'warn';
  if (s === 'err' || s === 'error' || s === 'action-required' || s === 'blocked') return 'err';
  return 'idle';
}

export default function SystemTriagePanel({ focused = false }: { focused?: boolean }) {
  const [audience, setAudience] = useState<TriageAudience>('all');
  const [skipCliProbes, setSkipCliProbes] = useState(false);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  const triageQuery = useQuery({
    queryKey: ['veasel', 'triage', audience, skipCliProbes],
    queryFn: () => fetchTriageReport({ audience, skip_cli_probes: skipCliProbes }),
    retry: false,
  });

  const report =
    triageQuery.data &&
    typeof triageQuery.data === 'object' &&
    'sandbox' in triageQuery.data &&
    triageQuery.data.sandbox
      ? triageQuery.data
      : null;

  const isForbidden =
    triageQuery.isError && triageQuery.error instanceof CapabilityHttpError && triageQuery.error.status === 403;

  const handleCopyJson = async () => {
    if (!report) return;
    const formatted = JSON.stringify(report, null, 2);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(formatted);
        setCopiedNotice('Copied redacted triage JSON to clipboard.');
      } else {
        setCopiedNotice('Clipboard API unavailable in this environment.');
      }
    } catch {
      setCopiedNotice('Unable to copy triage JSON to clipboard.');
    }
  };

  return (
    <Panel
      title="System Triage & Diagnostics"
      meta={
        report
          ? `v${report.version} · ${report.os} · ${report.redaction_guard || 'redacted'}`
          : 'GET /v1/triage (non-destructive sandbox, harness, SQLite WAL, and self-hosted probes)'
      }
      actions={
        <ButtonRow>
          <Button size="sm" variant="secondary" disabled={!report} onClick={() => void handleCopyJson()}>
            Copy redacted JSON
          </Button>
          <Button size="sm" busy={triageQuery.isFetching} onClick={() => void triageQuery.refetch()}>
            Run Triage
          </Button>
        </ButtonRow>
      }
    >
      <div
        className={styles.policyLayout}
        data-testid="system-triage-panel"
        data-focused={focused ? 'true' : undefined}
      >
        <div className={styles.triageToolbar}>
          <Field label="Audience profile">
            {(control) => (
              <Select
                {...control}
                value={audience}
                onChange={(event) => setAudience(event.target.value as TriageAudience)}
              >
                <option value="all">All audiences</option>
                <option value="individual">Individual workstation</option>
                <option value="team">Team / enterprise</option>
                <option value="homelab">Homelab / self-hosted</option>
              </Select>
            )}
          </Field>
          <label className={styles.catalogCheckbox}>
            <input
              type="checkbox"
              checked={skipCliProbes}
              onChange={(event) => setSkipCliProbes(event.target.checked)}
            />
            <span>Skip live CLI subprocess probes (faster)</span>
          </label>
        </div>

        {copiedNotice ? (
          <p className={styles.summary} role="status">
            {copiedNotice}
          </p>
        ) : null}

        {triageQuery.isPending ? (
          <div className={styles.policyCards}>
            <Skeleton variant="card" label="Running system triage probes..." />
            <Skeleton variant="card" />
          </div>
        ) : null}

        {isForbidden ? (
          <p className={styles.notice} role="alert">
            System triage is restricted in self-hosted mode. Sign in with an organization owner, admin, or instance
            admin token to inspect host diagnostics.
          </p>
        ) : triageQuery.isError ? (
          <ErrorState
            title="System triage failed"
            error={triageQuery.error}
            onRetry={() => void triageQuery.refetch()}
            retryLabel="Retry triage"
          />
        ) : null}

        {report ? (
          <>
            {Array.isArray(report.audiences) && report.audiences.length > 0 ? (
              <div className={styles.policyCards}>
                {report.audiences.map((aud) => (
                  <article key={aud.id} className={styles.policyCard} data-enabled={aud.ready ? 'true' : 'false'}>
                    <header className={styles.policyCardHeader}>
                      <div>
                        <h3>{aud.label}</h3>
                        <span className={styles.description}>{aud.summary}</span>
                      </div>
                      <StatusBadge tone={statusTone(aud.status)} label={aud.status} />
                    </header>
                    {Array.isArray(aud.next_steps) && aud.next_steps.length > 0 ? (
                      <ul className={styles.triageSteps}>
                        {aud.next_steps.map((step, idx) => (
                          <li key={idx}>{step}</li>
                        ))}
                      </ul>
                    ) : null}
                  </article>
                ))}
              </div>
            ) : null}

            <div className={styles.runtimeGrid}>
              <section className={styles.runtimeGroup} aria-label="Sandbox containment">
                <header className={styles.policyCardHeader}>
                  <h3>OS Sandbox</h3>
                  <StatusBadge tone={statusTone(report.sandbox.status)} label={report.sandbox.status} />
                </header>
                <KeyValue
                  items={[
                    { label: 'Selected provider', value: report.sandbox.selected_provider },
                    {
                      label: 'OS native backend',
                      value: report.sandbox.os_native_available
                        ? `${report.sandbox.os_native_provider}${report.sandbox.os_native_executable ? ` (${report.sandbox.os_native_executable})` : ''}`
                        : 'Unavailable',
                    },
                    { label: 'Shell network policy', value: report.sandbox.shell_network_policy },
                    { label: 'MCP stdio sandbox', value: report.sandbox.mcp_sandbox_mode },
                    { label: 'Fail-closed', value: report.sandbox.fail_closed ? 'Yes' : 'No' },
                    {
                      label: 'Containers',
                      value:
                        Array.isArray(report.sandbox.container_providers) &&
                        report.sandbox.container_providers.length > 0
                          ? report.sandbox.container_providers.join(', ')
                          : 'None detected',
                    },
                  ]}
                />
                {report.sandbox.detail ? <p className={styles.description}>{report.sandbox.detail}</p> : null}
              </section>

              <section className={styles.runtimeGroup} aria-label="SQLite WAL store">
                <header className={styles.policyCardHeader}>
                  <h3>SQLite &amp; WAL Health</h3>
                  <StatusBadge tone={statusTone(report.sqlite.status)} label={report.sqlite.status} />
                </header>
                <KeyValue
                  items={[
                    { label: 'Integrity', value: report.sqlite.integrity_ok ? 'OK' : 'Check failed' },
                    { label: 'Journal mode', value: report.sqlite.journal_mode || 'unknown' },
                    {
                      label: 'Schema version',
                      value: `${report.sqlite.schema_version} / ${report.sqlite.expected_schema}`,
                    },
                    { label: 'Sessions stored', value: String(report.sqlite.sessions_count) },
                    {
                      label: 'DB / WAL size',
                      value: `${formatByteCount(report.sqlite.db_bytes)} / ${formatByteCount(report.sqlite.wal_bytes)}`,
                    },
                    { label: 'DB path', value: <Mono>{report.sqlite.db_path || 'in-memory'}</Mono> },
                  ]}
                />
                {report.sqlite.detail ? <p className={styles.description}>{report.sqlite.detail}</p> : null}
              </section>

              <section className={styles.runtimeGroup} aria-label="CLI Harnesses summary">
                <header className={styles.policyCardHeader}>
                  <h3>Harnesses &amp; API Keys</h3>
                  <StatusBadge
                    tone={report.harnesses.ready_count > 0 ? 'ok' : 'warn'}
                    label={`${report.harnesses.ready_count}/${report.harnesses.total_registered} ready`}
                  />
                </header>
                <KeyValue
                  items={[
                    { label: 'Installed CLIs', value: String(report.harnesses.installed_count) },
                    { label: 'Verified adapters', value: String(report.harnesses.verified_count) },
                    { label: 'Experimental', value: String(report.harnesses.experimental_count) },
                    { label: 'Blocked', value: String(report.harnesses.blocked_count) },
                    {
                      label: 'Configured env keys',
                      value:
                        Object.entries(report.harnesses.api_keys_configured ?? {})
                          .filter(([, present]) => present)
                          .map(([key]) => key)
                          .join(', ') || 'None detected',
                    },
                  ]}
                />
              </section>

              <section className={styles.runtimeGroup} aria-label="Self-hosted readiness">
                <header className={styles.policyCardHeader}>
                  <h3>Self-Hosted Posture</h3>
                  <StatusBadge
                    tone={report.self_hosted.self_hosted_enabled ? 'info' : 'idle'}
                    label={report.self_hosted.self_hosted_enabled ? 'Self-hosted' : 'Local loopback'}
                  />
                </header>
                <KeyValue
                  items={[
                    { label: 'API token configured', value: report.self_hosted.api_token_configured ? 'Yes' : 'No' },
                    { label: 'Master key configured', value: report.self_hosted.master_key_configured ? 'Yes' : 'No' },
                    {
                      label: 'Magic code login',
                      value: report.self_hosted.magic_code_enabled ? 'Enabled' : 'Disabled',
                    },
                    { label: 'OIDC SSO', value: report.self_hosted.oidc_configured ? 'Configured' : 'Off' },
                    { label: 'Data dir', value: <Mono>{report.self_hosted.data_dir || 'unset'}</Mono> },
                  ]}
                />
                {Array.isArray(report.self_hosted.issues) && report.self_hosted.issues.length > 0 ? (
                  <ul className={styles.triageSteps}>
                    {report.self_hosted.issues.map((issue, idx) => (
                      <li key={idx}>{issue}</li>
                    ))}
                  </ul>
                ) : null}
              </section>
            </div>

            <details className={styles.summary}>
              <summary>Inspect redacted triage JSON payload</summary>
              <pre className={styles.manifestPre}>{JSON.stringify(report, null, 2)}</pre>
            </details>
          </>
        ) : null}
      </div>
    </Panel>
  );
}
