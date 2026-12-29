import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import {
  BrandMark,
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Grid,
  KeyValue,
  Mono,
  PageHeader,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { openAssistantDrawer } from '../../data/assistant';
import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import type {
  ArtifactGCResult,
  ImportedUrlSkillRecord,
  ManifestApplyResult,
  ProviderCliQuota,
} from '../../lib/api/contracts';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  authStatusLabel,
  fetchCliProviders,
  fetchMcpCatalog,
  fetchSkillsCatalog,
  getExecutionPolicy,
  importSkillFromUrl,
  providerAuthTone,
  refreshImportedSkill,
  rotateApiAuthToken,
  updateExecutionPolicy,
  veaselGet,
  type DefaultExecutionPolicy,
  type ExecutionPolicySettingsInput,
} from '../../data/workspace-capabilities';
import styles from './providers.module.css';
import McpManagerPanel from './McpManagerPanel';
import ModelCatalogPanel from './ModelCatalogPanel';
import PresetsManagerPanel from './PresetsManagerPanel';
import RuntimeControlsPanel from './RuntimeControlsPanel';
import SystemTriagePanel from './SystemTriagePanel';
import { WorkspaceSkillList } from './WorkspaceSkillList';

type ProvidersPanelFilter = 'all' | 'connect' | 'runtime' | 'triage' | 'mcp' | 'skills' | 'presets' | 'storage';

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

function parseProvidersPanel(raw: string | null): ProvidersPanelFilter {
  const val = (raw ?? '').trim().toLowerCase();
  if (val === 'connect' || val === 'models') return 'connect';
  if (val === 'settings' || val === 'runtime') return 'runtime';
  if (val === 'triage' || val === 'doctor') return 'triage';
  if (val === 'mcp') return 'mcp';
  if (val === 'skills') return 'skills';
  if (val === 'presets') return 'presets';
  if (val === 'storage') return 'storage';
  if (val === 'all') return 'all';
  return 'runtime';
}

export default function ProvidersView() {
  const { context } = useSessionContext();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const activePanel = parseProvidersPanel(searchParams.get('panel') ?? searchParams.get('tab'));
  const showAll = activePanel === 'all';
  const showSection = (section: Exclude<ProvidersPanelFilter, 'all'>) => showAll || activePanel === section;

  const executionPolicy = useQuery({
    queryKey: ['veasel', 'execution-policy'],
    queryFn: () => getExecutionPolicy(),
    retry: false,
  });
  const updatePolicy = useMutation({
    mutationFn: (input: ExecutionPolicySettingsInput) => updateExecutionPolicy(input),
    onSuccess: (updated) => {
      queryClient.setQueryData(['veasel', 'execution-policy'], updated);
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'execution-policy'] });
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'capabilities'] });
    },
  });
  const providers = useQuery({
    queryKey: ['veasel', 'providers-cli'],
    queryFn: () => fetchCliProviders(),
    retry: false,
  });
  const quotasQuery = useQuery({
    queryKey: ['veasel', 'providers-cli-quotas'],
    queryFn: async () => {
      try {
        const res = await veaselGet<ProviderCliQuota[] | { quotas?: ProviderCliQuota[] }>('/v1/providers/cli/quotas');
        if (Array.isArray(res)) return res;
        return Array.isArray(res?.quotas) ? res.quotas : [];
      } catch {
        return [] as ProviderCliQuota[];
      }
    },
    retry: false,
  });
  const quotaByProvider = new Map<string, ProviderCliQuota>(
    (Array.isArray(quotasQuery.data) ? quotasQuery.data : [])
      .filter((q): q is ProviderCliQuota => Boolean(q && typeof q === 'object' && typeof q.provider_id === 'string'))
      .map((q) => [q.provider_id, q]),
  );
  const skills = useQuery({
    queryKey: ['veasel', 'skills', context.workspace],
    queryFn: () => fetchSkillsCatalog(context.workspace),
    retry: false,
  });
  const mcp = useQuery({
    queryKey: ['veasel', 'mcp-servers', context.workspace],
    queryFn: () => fetchMcpCatalog(context.workspace),
    retry: false,
  });
  const cliProviders = Array.isArray(providers.data) ? providers.data : [];
  const skillRoots = Array.isArray(skills.data?.roots) ? skills.data.roots : [];
  const skillItems = Array.isArray(skills.data?.skills) ? skills.data.skills : [];
  const skillDiagnostics = Array.isArray(skills.data?.diagnostics) ? skills.data.diagnostics : [];

  // --- Coding CLI filter ---
  const [cliFilter, setCliFilter] = useState<'all' | 'installed' | 'missing'>('all');
  const filteredCliProviders = cliProviders.filter((provider) => {
    if (cliFilter === 'installed') return provider.installed;
    if (cliFilter === 'missing') return !provider.installed;
    return true;
  });

  // --- Skills URL Import & Refresh ---
  const [skillImportModalOpen, setSkillImportModalOpen] = useState(false);
  const [skillImportUrl, setSkillImportUrl] = useState('');
  const [skillGitRef, setSkillGitRef] = useState('main');
  const [skillAcceptUnreviewed, setSkillAcceptUnreviewed] = useState(false);
  const [importedSkills, setImportedSkills] = useState<ImportedUrlSkillRecord[]>([]);
  const [skillNotice, setSkillNotice] = useState<string | null>(null);

  const importSkillMutation = useMutation({
    mutationFn: () =>
      importSkillFromUrl({
        url: skillImportUrl.trim(),
        ...(skillGitRef.trim() ? { ref: skillGitRef.trim() } : {}),
        accept_unreviewed: skillAcceptUnreviewed,
      }),
    onSuccess: async (res) => {
      setImportedSkills((prev) => [res.skill, ...prev.filter((item) => item.id !== res.skill.id)]);
      setSkillImportUrl('');
      setSkillAcceptUnreviewed(false);
      setSkillImportModalOpen(false);
      setSkillNotice(
        `Imported "${res.skill.skill_name}" (SHA-256 ${res.skill.content_sha256.slice(0, 12)}, script_execution: ${res.skill.script_execution}).`,
      );
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'skills', context.workspace] });
    },
    onError: (err) => {
      setSkillNotice(err instanceof Error ? err.message : 'Unable to import skill from Git URL.');
    },
  });

  const refreshSkillMutation = useMutation({
    mutationFn: (id: string) => refreshImportedSkill(id),
    onSuccess: async (res) => {
      setImportedSkills((prev) => [res.skill, ...prev.filter((item) => item.id !== res.skill.id)]);
      setSkillNotice(`Refreshed "${res.skill.skill_name}" (${res.skill.resolved_sha.slice(0, 10)}).`);
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'skills', context.workspace] });
    },
    onError: (err) => {
      setSkillNotice(err instanceof Error ? err.message : 'Unable to refresh imported skill.');
    },
  });

  const handleImportSkillSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!skillImportUrl.trim() || !skillAcceptUnreviewed) return;
    importSkillMutation.mutate();
  };

  // --- Self-Hosted API Token Rotation ---
  const [tokenRotateNotice, setTokenRotateNotice] = useState<string | null>(null);
  const rotateTokenMutation = useMutation({
    mutationFn: () => rotateApiAuthToken(),
    onSuccess: (res) => {
      if (res.rotated) {
        setTokenRotateNotice(
          'API token rotated in $VEASEL_DATA_DIR/api-token. Previous bearer tokens are invalidated; copy the new token from your server data directory or sign in again in remote browsers.',
        );
      }
    },
    onError: (err) => {
      setTokenRotateNotice(err instanceof Error ? err.message : 'Token rotation failed.');
    },
  });

  // --- Workspace Manifest & Cache GC ---
  const [manifestYaml, setManifestYaml] = useState<string>('');
  const [manifestJsonInput, setManifestJsonInput] = useState<string>('');
  const [manifestNotice, setManifestNotice] = useState<string | null>(null);
  const [gcResult, setGcResult] = useState<ArtifactGCResult | null>(null);

  const exportManifestMutation = useMutation({
    mutationFn: async () => {
      const base = (await resolveVeaselBackendUrl()) ?? '';
      const res = await fetch(`${base.replace(/\/$/, '')}/v1/manifest/export?format=yaml`);
      if (!res.ok) throw new Error(`Export failed (HTTP ${res.status})`);
      return res.text();
    },
    onSuccess: (yaml) => {
      setManifestYaml(yaml);
      setManifestNotice('Exported veasel.manifest.yaml from local SQLite store.');
      if (typeof window !== 'undefined' && typeof URL.createObjectURL === 'function') {
        try {
          const blob = new Blob([yaml], { type: 'text/yaml;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'veasel.manifest.yaml';
          a.click();
          URL.revokeObjectURL(url);
        } catch {
          // Download helper is best-effort in headless test environments.
        }
      }
    },
    onError: (err) => {
      setManifestNotice(err instanceof Error ? err.message : 'Unable to export manifest.');
    },
  });

  const applyManifestMutation = useMutation({
    mutationFn: async () => {
      const base = ((await resolveVeaselBackendUrl()) ?? '').replace(/\/$/, '');
      let payloadText = manifestJsonInput.trim();
      if (!payloadText) {
        const exportRes = await fetch(`${base}/v1/manifest/export`);
        if (!exportRes.ok) throw new Error(`Unable to read current manifest (HTTP ${exportRes.status})`);
        payloadText = await exportRes.text();
      }
      const res = await fetch(`${base}/v1/manifest/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payloadText,
      });
      if (!res.ok) throw new Error(`Apply failed (HTTP ${res.status})`);
      return (await res.json()) as ManifestApplyResult;
    },
    onSuccess: (result) => {
      setManifestNotice(
        `Applied manifest: ${result.projects} projects, ${result.presets} presets, ${result.automations} automations, ${result.project_groups} groups.`,
      );
    },
    onError: (err) => {
      setManifestNotice(err instanceof Error ? err.message : 'Unable to apply manifest.');
    },
  });

  const runGcMutation = useMutation({
    mutationFn: async () => {
      const base = ((await resolveVeaselBackendUrl()) ?? '').replace(/\/$/, '');
      const res = await fetch(`${base}/v1/gc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`Artifact GC failed (HTTP ${res.status})`);
      return (await res.json()) as ArtifactGCResult;
    },
    onSuccess: (result) => {
      setGcResult(result);
    },
  });
  const refresh = () => {
    void executionPolicy.refetch();
    void queryClient.invalidateQueries({ queryKey: ['veasel', 'runtime-settings'] });
    void queryClient.invalidateQueries({ queryKey: ['veasel', 'model-settings'] });
    void providers.refetch();
    void skills.refetch();
    void mcp.refetch();
  };

  return (
    <>
      <PageHeader
        title="Settings"
        lede="Manage the Veasel runtime, provider connections, and workspace integrations."
        actions={
          <Button size="sm" onClick={refresh}>
            Refresh status
          </Button>
        }
      />
      <Stack>
        <nav className={styles.panelNav} aria-label="Settings sections">
          {(
            [
              ['runtime', 'Runtime & Security'],
              ['connect', 'Providers & Models'],
              ['presets', 'Agent Presets'],
              [
                'mcp',
                `MCP Manager${Array.isArray(mcp.data?.servers) && mcp.data.servers.length > 0 ? ` (${mcp.data.servers.length})` : ''}`,
              ],
              ['skills', `Skills${skillItems.length > 0 ? ` (${skillItems.length})` : ''}`],
              ['storage', 'Backups & Cache'],
              ['triage', 'System Triage'],
              ['all', 'All settings'],
            ] as const
          ).map(([id, label]) => {
            const next = new URLSearchParams(searchParams);
            next.delete('tab');
            next.set('panel', id);
            return (
              <Link
                key={id}
                to={{ search: next.toString() }}
                className={styles.panelNavBtn}
                aria-current={activePanel === id ? 'page' : undefined}
              >
                {label}
              </Link>
            );
          })}
        </nav>

        {activePanel === 'triage' ? <SystemTriagePanel focused /> : null}

        {showSection('runtime') ? (
          <Panel
            title="Execution Policy & Autonomy"
            meta="Configured live without restarting Veasel or setting environment variables"
          >
            {executionPolicy.isPending ? (
              <div className={styles.policyCards}>
                <Skeleton variant="card" label="Loading execution policy settings…" />
                <Skeleton variant="card" />
              </div>
            ) : null}
            {executionPolicy.isError ? (
              <div className={styles.connectionState}>
                <ErrorState
                  title="Execution policy settings are unavailable"
                  error={executionPolicy.error}
                  guidance="The Veasel backend is not responding, so execution policy settings could not be loaded."
                  onRetry={() => void executionPolicy.refetch()}
                  retryLabel="Retry connection"
                />
              </div>
            ) : null}
            {executionPolicy.data ? (
              <div className={styles.policyLayout}>
                <div className={styles.policyDefaultRow}>
                  <Field
                    label="Default execution policy"
                    hint="Default mode used for new sessions unless overridden per turn."
                  >
                    {(control) => (
                      <Select
                        {...control}
                        value={executionPolicy.data.default_policy}
                        disabled={updatePolicy.isPending}
                        onChange={(event) =>
                          updatePolicy.mutate({
                            default_policy: event.target.value as DefaultExecutionPolicy,
                          })
                        }
                      >
                        <option value="ask">Ask before edits</option>
                        <option value="auto-edit">Auto-Edit</option>
                        <option value="sandbox-auto">Autonomous (OS sandbox)</option>
                      </Select>
                    )}
                  </Field>
                </div>

                <div className={styles.policyCards}>
                  <article
                    className={styles.policyCard}
                    data-enabled={executionPolicy.data.effective_allow_auto_edit ? 'true' : 'false'}
                  >
                    <header className={styles.policyCardHeader}>
                      <div>
                        <h3>Allow Auto-Edit</h3>
                        <span className={styles.description}>Teamwork &amp; workspace edits</span>
                      </div>
                      <StatusBadge
                        tone={
                          executionPolicy.data.env_allow_auto_edit
                            ? 'info'
                            : executionPolicy.data.effective_allow_auto_edit
                              ? 'ok'
                              : 'idle'
                        }
                        label={
                          executionPolicy.data.env_allow_auto_edit
                            ? 'Enabled by env'
                            : executionPolicy.data.effective_allow_auto_edit
                              ? 'Enabled'
                              : 'Disabled'
                        }
                      />
                    </header>
                    <p className={styles.summary}>
                      Allows Teamwork and Auto-Edit turns to apply file edits inside the workspace and isolated Git
                      worktrees. Shell commands and MCP tool calls still require approval.
                    </p>
                    <div className={styles.policyCardActions}>
                      <Button
                        role="switch"
                        aria-checked={Boolean(executionPolicy.data.effective_allow_auto_edit)}
                        aria-label="Allow Auto-Edit (Teamwork & workspace edits)"
                        variant={executionPolicy.data.allow_auto_edit ? 'secondary' : 'primary'}
                        size="sm"
                        disabled={updatePolicy.isPending || executionPolicy.data.env_allow_auto_edit}
                        busy={updatePolicy.isPending}
                        onClick={() =>
                          updatePolicy.mutate({
                            allow_auto_edit: !executionPolicy.data.allow_auto_edit,
                          })
                        }
                      >
                        {executionPolicy.data.env_allow_auto_edit
                          ? 'Locked by VEASEL_ALLOW_AUTO_EDIT'
                          : executionPolicy.data.allow_auto_edit
                            ? 'Disable Auto-Edit'
                            : 'Enable Auto-Edit'}
                      </Button>
                    </div>
                  </article>

                  <article
                    className={styles.policyCard}
                    data-enabled={executionPolicy.data.effective_allow_autonomous ? 'true' : 'false'}
                  >
                    <header className={styles.policyCardHeader}>
                      <div>
                        <h3>Allow Autonomous Execution</h3>
                        <span className={styles.description}>OS-sandboxed shell + edits</span>
                      </div>
                      <StatusBadge
                        tone={
                          executionPolicy.data.env_allow_autonomous
                            ? 'info'
                            : executionPolicy.data.effective_allow_autonomous
                              ? 'ok'
                              : 'idle'
                        }
                        label={
                          executionPolicy.data.env_allow_autonomous
                            ? 'Enabled by env'
                            : executionPolicy.data.effective_allow_autonomous
                              ? 'Enabled'
                              : 'Disabled'
                        }
                      />
                    </header>
                    <p className={styles.summary}>
                      Permits edits and shell commands to run without prompts under the fail-closed OS sandbox
                      (Bubblewrap, Seatbelt, or AppContainer). Commands are denied if no sandbox backend is available;
                      enable only in trusted or isolated workspaces.
                    </p>
                    <div className={styles.policyCardActions}>
                      <Button
                        role="switch"
                        aria-checked={Boolean(executionPolicy.data.effective_allow_autonomous)}
                        aria-label="Allow Autonomous Execution (OS-sandboxed shell + edits)"
                        variant={executionPolicy.data.allow_autonomous ? 'danger' : 'secondary'}
                        size="sm"
                        disabled={updatePolicy.isPending || executionPolicy.data.env_allow_autonomous}
                        busy={updatePolicy.isPending}
                        onClick={() =>
                          updatePolicy.mutate({
                            allow_autonomous: !executionPolicy.data.allow_autonomous,
                          })
                        }
                      >
                        {executionPolicy.data.env_allow_autonomous
                          ? 'Locked by VEASEL_ALLOW_AUTONOMOUS_EXECUTION'
                          : executionPolicy.data.allow_autonomous
                            ? 'Disable Autonomous'
                            : 'Enable Autonomous'}
                      </Button>
                    </div>
                  </article>
                </div>

                {updatePolicy.isError ? (
                  <p className={styles.notice} role="alert">
                    {updatePolicy.error.message}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Panel>
        ) : null}

        {showSection('runtime') ? <RuntimeControlsPanel /> : null}

        {showSection('runtime') ? (
          <Panel
            title="Runtime & Self-Hosted Token Security"
            meta="Rotate API bearer token used by CLI remote callers and self-hosted sessions (POST /v1/auth/rotate)"
          >
            <div className={styles.policyLayout} data-testid="auth-token-rotation-card">
              <p className={styles.summary}>
                Rotating the API token replaces the active token stored in <Mono>$VEASEL_DATA_DIR/api-token</Mono>. All
                CLI callers and remote browser sessions using the previous token must re-authenticate.
              </p>
              <ButtonRow>
                <ConfirmAction
                  label="Rotate API Token"
                  variant="danger"
                  size="sm"
                  title="Rotate active Veasel API token?"
                  description="Immediately invalidates the previous API bearer token and writes a fresh cryptographic token to $VEASEL_DATA_DIR/api-token."
                  confirmLabel="Rotate API Token"
                  busy={rotateTokenMutation.isPending}
                  onConfirm={() => rotateTokenMutation.mutate()}
                />
              </ButtonRow>
              {tokenRotateNotice ? (
                <p className={styles.notice} role="status">
                  {tokenRotateNotice}
                </p>
              ) : null}
            </div>
          </Panel>
        ) : null}

        {showSection('connect') ? <ModelCatalogPanel cliProviders={cliProviders} /> : null}

        {showSection('connect') ? (
          <Panel
            title="Coding providers"
            meta="Detected on this machine through their supported CLI status contracts"
            actions={
              cliProviders.length > 0 ? (
                <div
                  className={styles.catalogScopes}
                  role="group"
                  aria-label="Filter coding providers by install status"
                >
                  {(
                    [
                      ['all', `All (${cliProviders.length})`],
                      ['installed', `Installed (${cliProviders.filter((p) => p.installed).length})`],
                      ['missing', `Missing (${cliProviders.filter((p) => !p.installed).length})`],
                    ] as const
                  ).map(([id, label]) => (
                    <Button
                      key={id}
                      size="sm"
                      variant={cliFilter === id ? 'primary' : 'ghost'}
                      aria-pressed={cliFilter === id}
                      onClick={() => setCliFilter(id)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
              ) : undefined
            }
          >
            {providers.isPending ? (
              <div className={styles.providerGrid}>
                <Skeleton variant="card" label="Checking installed provider CLIs…" />
                <Skeleton variant="card" />
                <Skeleton variant="card" />
              </div>
            ) : null}
            {providers.isError ? (
              <div className={styles.connectionState}>
                <ErrorState
                  title="Provider status is unavailable"
                  error={providers.error}
                  guidance="The Veasel backend is not responding, so no login or provider state was changed. Retry when it is running."
                  onRetry={() => void providers.refetch()}
                  retryLabel="Retry connection"
                />
              </div>
            ) : null}
            {providers.data ? (
              cliProviders.length === 0 ? (
                <EmptyState
                  icon="providers"
                  title="No provider adapters are registered."
                  action={
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        openAssistantDrawer({
                          prompt: 'Help me connect and verify an AI provider or coding CLI in Veasel.',
                        })
                      }
                    >
                      Ask Assistant
                    </Button>
                  }
                />
              ) : filteredCliProviders.length === 0 ? (
                <EmptyState icon="providers" title="No coding providers match this status filter." />
              ) : (
                <div className={styles.providerGrid}>
                  {filteredCliProviders.map((provider) => {
                    const permModes = Array.isArray(provider.permission_modes) ? provider.permission_modes : [];
                    const quotaSummary = (() => {
                      const q = quotaByProvider.get(provider.id);
                      if (!q) return 'Unknown; this status check does not query quota';
                      if (q.status === 'unavailable') return 'No live quota signal';
                      const parts: string[] = [];
                      if (typeof q.window_5h_pct === 'number') parts.push(`5h: ${Math.round(q.window_5h_pct)}%`);
                      if (typeof q.window_weekly_pct === 'number')
                        parts.push(`Weekly: ${Math.round(q.window_weekly_pct)}%`);
                      return parts.length > 0 ? parts.join(', ') : 'No live quota signal';
                    })();
                    const probeDetails = provider.installed
                      ? [
                          ...(provider.exec ? [{ label: 'Executable', value: <Mono>{provider.exec}</Mono> }] : []),
                          ...(provider.protocol ? [{ label: 'Adapter', value: provider.protocol }] : []),
                          ...(provider.launch_reason
                            ? [{ label: 'Runner availability', value: provider.launch_reason }]
                            : []),
                          ...(provider.auth_method ? [{ label: 'Login method', value: provider.auth_method }] : []),
                          ...(provider.account_mode ? [{ label: 'Account mode', value: provider.account_mode }] : []),
                          ...(provider.auth_error ? [{ label: 'Status detail', value: provider.auth_error }] : []),
                          {
                            label: 'Session resume',
                            value: provider.session_resume_verified ? 'Verified' : 'Not verified',
                          },
                          ...(permModes.length > 0 ? [{ label: 'Permission modes', value: permModes.join(', ') }] : []),
                          ...(provider.usage_reporting
                            ? [{ label: 'Usage reporting', value: provider.usage_reporting }]
                            : []),
                        ]
                      : [];
                    return (
                      <article
                        className={styles.provider}
                        key={provider.id}
                        data-installed={provider.installed ? 'true' : 'false'}
                        data-auth={provider.auth_state}
                      >
                        <header className={styles.providerHeader}>
                          <div className={styles.providerTitleRow}>
                            <BrandMark brand={provider.id} size={18} tinted />
                            <h3>{provider.name}</h3>
                          </div>
                          <StatusBadge
                            tone={provider.installed ? 'ok' : 'idle'}
                            label={provider.installed ? 'Installed' : 'Missing'}
                          />
                        </header>
                        <KeyValue
                          items={[
                            {
                              label: 'Version',
                              value:
                                provider.installed && provider.version
                                  ? provider.version
                                  : provider.installed
                                    ? 'Unknown'
                                    : '--',
                            },
                            {
                              label: 'Sign-in',
                              value: (
                                <StatusBadge
                                  tone={providerAuthTone(provider.auth_state)}
                                  label={provider.installed ? authStatusLabel(provider.auth_state) : 'Not applicable'}
                                />
                              ),
                            },
                            ...(provider.installed ? [{ label: 'Quota', value: quotaSummary }] : []),
                          ]}
                        />
                        {probeDetails.length > 0 ? (
                          <details className={styles.providerDetails}>
                            <summary>Probe details</summary>
                            <KeyValue items={probeDetails} />
                          </details>
                        ) : null}
                      </article>
                    );
                  })}
                </div>
              )
            ) : null}
          </Panel>
        ) : null}

        {activePanel !== 'triage' && showAll ? <SystemTriagePanel /> : null}

        {showSection('skills') || showSection('mcp') ? (
          <Grid>
            {showSection('skills') ? (
              <Panel
                title="Workspace skills"
                meta={context.workspace || 'User-level skill roots'}
                actions={
                  <Button size="sm" variant="primary" onClick={() => setSkillImportModalOpen(true)}>
                    Import Skill from Git URL
                  </Button>
                }
              >
                {skills.isPending ? (
                  <Stack>
                    <Skeleton variant="row" label="Discovering skills…" />
                    <Skeleton variant="row" />
                    <Skeleton variant="row" />
                  </Stack>
                ) : null}
                {skills.isError ? (
                  <div className={styles.connectionState}>
                    <ErrorState
                      title="Skills could not be discovered"
                      error={skills.error}
                      guidance="The backend could not inspect your skill roots. Nothing was imported or executed. Retry when it is available."
                      onRetry={() => void skills.refetch()}
                      retryLabel="Retry discovery"
                    />
                  </div>
                ) : null}
                {skills.data ? (
                  <>
                    {skillRoots.length > 0 ? (
                      <details className={styles.summary}>
                        <summary>Scanned {skillRoots.length} skill roots</summary>
                        <ul>
                          {skillRoots.map((root) => (
                            <li key={`${root.source}:${root.path}`}>
                              {root.label}: <Mono>{root.path}</Mono> ({root.scope}, {root.source})
                            </li>
                          ))}
                        </ul>
                        <p>Skills are discovered in place; this view does not copy or execute them.</p>
                      </details>
                    ) : null}
                    <WorkspaceSkillList key={context.workspace} skills={skillItems} />
                    {skillDiagnostics.length > 0 ? (
                      <p className={styles.notice} role="status">
                        {skillDiagnostics.length} discovery diagnostics are available from the Veasel backend; some
                        entries may be unreadable or invalid.
                      </p>
                    ) : null}
                  </>
                ) : null}

                {skillNotice ? (
                  <p className={styles.summary} role="status">
                    {skillNotice}
                  </p>
                ) : null}
                {importedSkills.length > 0 ? (
                  <div className={styles.policyCards}>
                    {importedSkills.map((rec) => (
                      <article key={rec.id} className={styles.policyCard}>
                        <header className={styles.policyCardHeader}>
                          <div>
                            <h3>{rec.skill_name}</h3>
                            <span className={styles.description}>
                              <Mono>{rec.id}</Mono> · SHA-256 {rec.content_sha256.slice(0, 12)}
                            </span>
                          </div>
                          <StatusBadge tone="info" label={`script_execution: ${rec.script_execution}`} />
                        </header>
                        <ButtonRow>
                          <Button
                            size="sm"
                            variant="secondary"
                            busy={refreshSkillMutation.isPending && refreshSkillMutation.variables === rec.id}
                            onClick={() => refreshSkillMutation.mutate(rec.id)}
                          >
                            Refresh Skill
                          </Button>
                        </ButtonRow>
                      </article>
                    ))}
                  </div>
                ) : null}

                <Dialog
                  open={skillImportModalOpen}
                  onClose={() => setSkillImportModalOpen(false)}
                  title="Import Skill from Git URL"
                  description="Import an external skill pinned by SHA-256 content hash with script execution denied by default."
                  size="wide"
                  footer={
                    <ButtonRow>
                      <Button size="sm" variant="ghost" onClick={() => setSkillImportModalOpen(false)}>
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        form="import-skill-url-form"
                        size="sm"
                        variant="primary"
                        disabled={!skillImportUrl.trim() || !skillAcceptUnreviewed}
                        busy={importSkillMutation.isPending}
                      >
                        Import Skill
                      </Button>
                    </ButtonRow>
                  }
                >
                  <form id="import-skill-url-form" className={styles.policyLayout} onSubmit={handleImportSkillSubmit}>
                    <div className={styles.runtimeBudgetGrid}>
                      <Field label="Git source URL">
                        {(control) => (
                          <TextInput
                            {...control}
                            mono
                            value={skillImportUrl}
                            placeholder="https://github.com/org/skills/tree/main/my-skill"
                            onChange={(event) => setSkillImportUrl(event.target.value)}
                          />
                        )}
                      </Field>
                      <Field label="Git ref (branch / tag / SHA)">
                        {(control) => (
                          <TextInput
                            {...control}
                            mono
                            value={skillGitRef}
                            placeholder="main"
                            onChange={(event) => setSkillGitRef(event.target.value)}
                          />
                        )}
                      </Field>
                    </div>
                    <label className={styles.catalogCheckbox}>
                      <input
                        type="checkbox"
                        checked={skillAcceptUnreviewed}
                        onChange={(event) => setSkillAcceptUnreviewed(event.target.checked)}
                      />
                      <span>
                        Accept unreviewed remote skill (pinned by SHA-256 content hash; script_execution: denied).
                      </span>
                    </label>
                  </form>
                </Dialog>
              </Panel>
            ) : null}

            {showSection('mcp') ? (
              <McpManagerPanel
                workspace={context.workspace}
                mcpData={mcp.data}
                isPending={mcp.isPending}
                isError={mcp.isError}
                error={mcp.error}
                onRetry={() => void mcp.refetch()}
              />
            ) : null}
          </Grid>
        ) : null}

        {showSection('presets') ? <PresetsManagerPanel /> : null}

        {showSection('storage') ? (
          <Panel
            title="Workspace Manifest & Cache GC"
            meta="Portable clean-slate SQLite state (veasel.manifest.yaml) & local artifact cache cleanup"
          >
            <div className={styles.policyLayout} data-testid="workspace-manifest-gc-card">
              <ButtonRow>
                <Button
                  size="sm"
                  variant="primary"
                  busy={exportManifestMutation.isPending}
                  onClick={() => exportManifestMutation.mutate()}
                >
                  Export Manifest (veasel.manifest.yaml)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  busy={applyManifestMutation.isPending}
                  onClick={() => applyManifestMutation.mutate()}
                >
                  Apply Manifest
                </Button>
                <Button size="sm" variant="ghost" busy={runGcMutation.isPending} onClick={() => runGcMutation.mutate()}>
                  Run Artifact GC (veasel gc)
                </Button>
              </ButtonRow>

              <Field
                label="Optional manifest JSON payload to apply"
                hint="Leave blank to re-apply the current exported manifest JSON, or paste a CleanSlateManifest JSON object."
              >
                {(control) => (
                  <TextArea
                    {...control}
                    rows={4}
                    value={manifestJsonInput}
                    placeholder='{"schema_version":1,"project_groups":[],"projects":[],"presets":[],"automations":[]}'
                    onChange={(event) => setManifestJsonInput(event.target.value)}
                  />
                )}
              </Field>

              {manifestNotice ? (
                <p className={styles.summary} role="status">
                  {manifestNotice}
                </p>
              ) : null}

              {manifestYaml ? <pre className={styles.manifestPre}>{manifestYaml}</pre> : null}

              {runGcMutation.isError ? (
                <p className={styles.notice} role="alert">
                  {runGcMutation.error instanceof Error ? runGcMutation.error.message : 'Artifact GC failed.'}
                </p>
              ) : null}

              {gcResult ? (
                <KeyValue
                  items={[
                    { label: 'Deleted files', value: String(gcResult.deleted_files) },
                    { label: 'Reclaimed space', value: formatByteCount(gcResult.reclaimed_bytes) },
                    { label: 'TTL window', value: `${gcResult.days} days` },
                    { label: 'Cache dir', value: <Mono>{gcResult.cache_dir}</Mono> },
                  ]}
                />
              ) : null}
            </div>
          </Panel>
        ) : null}
        <p className={styles.footnote}>
          An enabled MCP configuration is available to new sessions; it does not mean the server is running or trusted
          by an active session. Imported project files remain read-only.
        </p>
        <p className={styles.footnote}>
          A verified CLI sign-in does not establish quota, model availability, or permission for API billing. No test
          prompts were sent.
        </p>
      </Stack>
    </>
  );
}
