import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router';
import { requireClient, useBackend } from '../../data/backend';
import { useLinkProject, useProjects } from '../../data/projects';
import { useStudios } from '../../data/studios';
import { useActivateWorkspacePack, useWorkspacePacks } from '../../data/workspacePacks';
import { errorMessage, type StudioProfile, type StudioSetupResult, type StudioUninstallResult } from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  BrandMark,
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  KeyValue,
  Mono,
  PageHeader,
  Pagination,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextInput,
  usePagination,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './studios.module.css';

function readinessTone(readiness: string | undefined, enabled: boolean): Tone {
  if (!enabled || readiness === 'disabled') return 'idle';
  if (readiness === 'ready-verified' || readiness === 'available') return 'ok';
  if (readiness === 'installed-not-configured') return 'warn';
  if (readiness === 'missing-deps' || readiness === 'configured-unavailable' || readiness === 'unsupported') {
    return 'err';
  }
  return 'info';
}

function doctorStateTone(state: string): Tone {
  if (state === 'ready-verified' || state === 'available') return 'ok';
  if (state === 'installed-not-configured' || state === 'experimental') return 'warn';
  if (state === 'configured-unavailable' || state === 'unsupported') return 'err';
  return 'idle';
}

export default function StudiosView() {
  const { client } = useBackend();
  const { context, href } = useSessionContext();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { push: pushReceipt } = useReceipts();
  const workspace = context.workspace;

  const studiosQuery = useStudios(workspace);
  const studios = useMemo(
    () =>
      (Array.isArray(studiosQuery.data?.studios) ? studiosQuery.data.studios : []).filter((s): s is StudioProfile =>
        Boolean(s && typeof s === 'object' && typeof s.id === 'string'),
      ),
    [studiosQuery.data],
  );
  const requestedId = params.get('studio');
  const [selectedId, setSelectedId] = useState<string>(requestedId || 'creative-studio');

  useEffect(() => {
    if (requestedId) setSelectedId(requestedId);
  }, [requestedId]);

  const selectedStudio: StudioProfile | undefined = studios.find((s) => s.id === selectedId) ?? studios[0];
  const activeStudioId = selectedStudio?.id ?? selectedId;

  const [creativeRootDraft, setCreativeRootDraft] = useState('');
  const [policyDraft, setPolicyDraft] = useState('ask');
  useEffect(() => {
    if (!selectedStudio) return;
    setCreativeRootDraft(selectedStudio.creative_root ?? '');
    setPolicyDraft(selectedStudio.default_policy || 'ask');
  }, [selectedStudio]);

  const doctorQuery = useQuery({
    queryKey: qk.studios.doctor(activeStudioId, workspace),
    queryFn: () => requireClient(client).studioDoctor(activeStudioId, workspace || undefined),
    enabled: client !== null && Boolean(activeStudioId),
    retry: false,
  });

  const [setupOpen, setSetupOpen] = useState(params.get('wizard') === '1');
  const [setupPlan, setSetupPlan] = useState<StudioSetupResult | null>(null);
  const [setupCreativeRoot, setSetupCreativeRoot] = useState('');
  const [allowCommunity, setAllowCommunity] = useState(false);
  const [acceptDangerous, setAcceptDangerous] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newRoot, setNewRoot] = useState('');
  const [newSurfaces, setNewSurfaces] = useState('/creative');

  const [uninstallResult, setUninstallResult] = useState<StudioUninstallResult | null>(null);
  const [doctorFilter, setDoctorFilter] = useState<'all' | 'issues' | 'ready'>('all');

  const packsQuery = useWorkspacePacks(workspace);
  const activatePack = useActivateWorkspacePack(workspace);
  const projectsQuery = useProjects(workspace);
  const linkProject = useLinkProject(workspace);
  const packs = useMemo(
    () => (Array.isArray(packsQuery.data?.packs) ? packsQuery.data.packs : []),
    [packsQuery.data?.packs],
  );
  const linkedProjects = useMemo(
    () => (Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []),
    [projectsQuery.data?.projects],
  );
  const doctorChecks = useMemo(
    () => (Array.isArray(doctorQuery.data?.checks) ? doctorQuery.data.checks : []),
    [doctorQuery.data?.checks],
  );

  const isDoctorCheckReady = (state: string) => state === 'ready-verified' || state === 'available';
  const doctorReadyCount = useMemo(
    () => doctorChecks.filter((c) => isDoctorCheckReady(c.state)).length,
    [doctorChecks],
  );
  const doctorIssuesCount = doctorChecks.length - doctorReadyCount;
  const filteredDoctorChecks = useMemo(() => {
    if (doctorFilter === 'ready') return doctorChecks.filter((c) => isDoctorCheckReady(c.state));
    if (doctorFilter === 'issues') return doctorChecks.filter((c) => !isDoctorCheckReady(c.state));
    return doctorChecks;
  }, [doctorChecks, doctorFilter]);

  const doctorPagination = usePagination(filteredDoctorChecks, 8, `${activeStudioId}:${doctorFilter}`);
  const packsPagination = usePagination(packs, 6, workspace);

  const handleCopyCommand = async (cmd: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cmd).catch(() => undefined);
      pushReceipt({ tone: 'ok', title: 'Copied remediation command' });
    }
  };

  const invalidateStudios = async () => {
    await queryClient.invalidateQueries({ queryKey: qk.domain('studios') });
  };

  const patchStudio = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Parameters<NonNullable<typeof client>['patchStudio']>[1] }) =>
      requireClient(client).patchStudio(id, { ...patch, ...(workspace ? { workspace } : {}) }),
    onSuccess: async (res) => {
      await invalidateStudios();
      pushReceipt({
        tone: 'ok',
        title: `${res.studio.name} ${res.studio.enabled ? 'enabled' : 'updated'}`,
        detail: `Readiness: ${res.studio.readiness ?? (res.studio.enabled ? 'active' : 'disabled')} · zero-restart`,
      });
    },
    onError: (err) => {
      pushReceipt({ tone: 'err', title: 'Studio update failed', detail: errorMessage(err) });
    },
  });

  const createStudio = useMutation({
    mutationFn: () =>
      requireClient(client).createStudio({
        id: newId.trim(),
        name: newName.trim(),
        description: newDesc.trim(),
        enabled: true,
        default_policy: 'ask',
        creative_root: newRoot.trim() || undefined,
        surfaces: newSurfaces
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        workspace: workspace || undefined,
      }),
    onSuccess: async (res) => {
      await invalidateStudios();
      setSelectedId(res.studio.id);
      setCreateOpen(false);
      setNewId('');
      setNewName('');
      setNewDesc('');
      setNewRoot('');
      pushReceipt({ tone: 'ok', title: `Created studio ${res.studio.name}` });
    },
  });

  const deleteStudio = useMutation({
    mutationFn: (id: string) => requireClient(client).deleteStudio(id, workspace || undefined),
    onSuccess: async (res) => {
      await invalidateStudios();
      setSelectedId('engineering');
      pushReceipt({ tone: 'info', title: `Deleted custom studio ${res.deleted}` });
    },
  });

  const runSetup = useMutation({
    mutationFn: (apply: boolean) =>
      requireClient(client).setupStudio(activeStudioId, {
        workspace: workspace || undefined,
        creative_root: setupCreativeRoot.trim() || creativeRootDraft.trim() || undefined,
        apply,
        allow_community: allowCommunity,
        accept_dangerous: acceptDangerous,
        enable_studio: true,
      }),
    onSuccess: async (res) => {
      setSetupPlan(res);
      if (res.applied) {
        const configuredMcps = Array.isArray(res.configured_mcps) ? res.configured_mcps : [];
        await invalidateStudios();
        await doctorQuery.refetch();
        pushReceipt({
          tone: 'ok',
          title: `${activeStudioId} setup applied`,
          detail:
            configuredMcps.length > 0
              ? `Configured MCP: ${configuredMcps.join(', ')}`
              : 'Studio enabled and configured.',
        });
      }
    },
  });

  const uninstallStudio = useMutation({
    mutationFn: (id: string) => requireClient(client).uninstallStudio(id, workspace || undefined),
    onSuccess: async (res) => {
      setUninstallResult(res);
      await invalidateStudios();
      await doctorQuery.refetch();
      const preservedPaths = Array.isArray(res.preserved_paths) ? res.preserved_paths : [];
      pushReceipt({
        tone: 'info',
        title: `Disabled ${res.studio_id} (non-destructive)`,
        detail: `Preserved ${preservedPaths.length} user data location(s).`,
      });
    },
  });

  const openWizardForSelected = () => {
    setSetupCreativeRoot(selectedStudio?.creative_root ?? '');
    setAllowCommunity(false);
    setAcceptDangerous(false);
    setSetupPlan(null);
    setSetupOpen(true);
    runSetup.mutate(false);
  };

  useEffect(() => {
    if (params.get('wizard') === '1' && client !== null && selectedStudio) {
      setSetupOpen(true);
      runSetup.mutate(false);
      const next = new URLSearchParams(params);
      next.delete('wizard');
      setParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, selectedStudio?.id]);

  return (
    <div className={styles.studios}>
      <PageHeader
        eyebrow="Workspaces & Studios"
        title="Studios"
        lede="Configure studio profiles live without environment variables or daemon restarts. Default coding stays lightweight until you enable Creative Studio or Social Studio."
        actions={
          <ButtonRow>
            <Button size="sm" onClick={() => void studiosQuery.refetch()}>
              Refresh
            </Button>
            <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)} disabled={!client}>
              New Custom Studio
            </Button>
          </ButtonRow>
        }
      />

      {studiosQuery.isPending ? (
        <div className={styles.profileGrid}>
          <Skeleton variant="card" label="Loading studio profiles…" />
          <Skeleton variant="card" />
          <Skeleton variant="card" />
        </div>
      ) : null}
      {studiosQuery.isError ? (
        <ErrorState
          title="Could not load studio profiles"
          error={studiosQuery.error}
          onRetry={() => void studiosQuery.refetch()}
        />
      ) : null}
      {!studiosQuery.isPending && !studiosQuery.isError && studios.length === 0 ? (
        <EmptyState icon="studios" title="No studio profiles configured." />
      ) : null}

      {studios.length > 0 ? (
        <section aria-label="Studio profiles">
          <div className={styles.profileGrid}>
            {studios.map((studio) => {
              const selected = studio.id === activeStudioId;
              const surfaces = Array.isArray(studio.surfaces) ? studio.surfaces : [];
              const mcpRefs = Array.isArray(studio.mcp_refs) ? studio.mcp_refs : [];
              return (
                <article
                  key={studio.id}
                  className={styles.profileCard}
                  data-selected={selected ? 'true' : undefined}
                  data-testid={`studio-card-${studio.id}`}
                >
                  <div className={styles.profileHeader}>
                    <button
                      type="button"
                      className={styles.profileTitleBtn}
                      onClick={() => setSelectedId(studio.id)}
                      aria-pressed={selected}
                    >
                      {studio.name}
                    </button>
                    <StatusBadge
                      tone={readinessTone(studio.readiness, studio.enabled)}
                      label={studio.enabled ? studio.readiness || 'enabled' : 'disabled'}
                    />
                  </div>
                  <p className={styles.profileDesc}>{studio.description}</p>
                  <div className={styles.chipRow}>
                    {surfaces.map((surface) => (
                      <span key={surface} className={styles.chip}>
                        {surface}
                      </span>
                    ))}
                    {mcpRefs.map((mcp) => (
                      <span key={mcp} className={styles.chip}>
                        <BrandMark brand={mcp} size={14} tinted />
                        <span>{mcp}</span>
                      </span>
                    ))}
                  </div>
                  <div className={styles.cardFooter}>
                    <Button
                      size="sm"
                      role="switch"
                      aria-checked={studio.enabled}
                      aria-label={`Toggle ${studio.name}`}
                      variant={studio.enabled ? 'secondary' : 'primary'}
                      busy={patchStudio.isPending && patchStudio.variables?.id === studio.id}
                      onClick={() =>
                        patchStudio.mutate({
                          id: studio.id,
                          patch: { enabled: !studio.enabled },
                        })
                      }
                    >
                      {studio.enabled ? 'Disable' : 'Enable'}
                    </Button>
                    {studio.enabled && surfaces.includes('/creative') ? (
                      <Button size="sm" variant="ghost" onClick={() => navigate(href('/creative'))}>
                        Open Creative →
                      </Button>
                    ) : studio.enabled && surfaces.includes('/social') ? (
                      <Button size="sm" variant="ghost" onClick={() => navigate(href('/social'))}>
                        Open Social →
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => setSelectedId(studio.id)}>
                        Inspect
                      </Button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      ) : null}

      {selectedStudio ? (
        <div className={styles.columns}>
          <Stack>
            <Panel
              title={`${selectedStudio.name} · Live Configuration`}
              meta={<Mono>{selectedStudio.id}</Mono>}
              actions={
                <ButtonRow>
                  <Button size="sm" variant="primary" onClick={openWizardForSelected}>
                    Guided Setup Wizard
                  </Button>
                  {selectedStudio.enabled ? (
                    <ConfirmAction
                      label="Uninstall Studio"
                      size="sm"
                      variant="danger"
                      title={`Uninstall ${selectedStudio.name}?`}
                      description="Disables this studio profile, stops studio MCP children/loops, and removes studio-managed MCP entries. All user projects, media, People, brands, and intents on disk are preserved."
                      confirmLabel="Disable & clean studio MCPs"
                      busy={uninstallStudio.isPending}
                      onConfirm={() => uninstallStudio.mutate(selectedStudio.id)}
                    />
                  ) : null}
                  {!selectedStudio.builtin ? (
                    <ConfirmAction
                      label="Delete"
                      size="sm"
                      variant="danger"
                      title={`Delete custom studio ${selectedStudio.name}?`}
                      description="Removes this custom studio profile definition. User projects and files are never deleted."
                      confirmLabel="Delete profile"
                      onConfirm={() => deleteStudio.mutate(selectedStudio.id)}
                    />
                  ) : null}
                </ButtonRow>
              }
            >
              <form
                className={styles.formGrid}
                onSubmit={(event) => {
                  event.preventDefault();
                  patchStudio.mutate({
                    id: selectedStudio.id,
                    patch: {
                      default_policy: policyDraft,
                      creative_root: creativeRootDraft.trim() || undefined,
                    },
                  });
                }}
              >
                <Field label="Default execution policy" hint="Applied live without restart.">
                  {(control) => (
                    <Select {...control} value={policyDraft} onChange={(event) => setPolicyDraft(event.target.value)}>
                      <option value="ask">ask</option>
                      <option value="auto-edit">auto-edit</option>
                      <option value="sandbox-auto">sandbox-auto</option>
                    </Select>
                  )}
                </Field>
                <Field
                  label="Creative project root"
                  hint="Resolves ${CREATIVE_PROJECT_ROOT} cleanly for Kdenlive/creative MCP."
                >
                  {(control) => (
                    <TextInput
                      {...control}
                      mono
                      value={creativeRootDraft}
                      placeholder="~/Videos"
                      onChange={(event) => setCreativeRootDraft(event.target.value)}
                    />
                  )}
                </Field>
                <div className={styles.formActionEnd}>
                  <Button type="submit" variant="secondary" busy={patchStudio.isPending} busyLabel="Saving…">
                    Save Live Config
                  </Button>
                </div>
              </form>

              <KeyValue
                items={[
                  { label: 'Team template', value: selectedStudio.team_template || 'None' },
                  {
                    label: 'Plugins',
                    value:
                      (Array.isArray(selectedStudio.plugin_refs) ? selectedStudio.plugin_refs : []).join(', ') ||
                      'None',
                  },
                  {
                    label: 'MCP refs',
                    value:
                      Array.isArray(selectedStudio.mcp_refs) && selectedStudio.mcp_refs.length > 0 ? (
                        <span className={styles.chipRow}>
                          {selectedStudio.mcp_refs.map((ref) => (
                            <span key={ref} className={styles.chip}>
                              <BrandMark brand={ref} size={14} tinted />
                              <span>{ref}</span>
                            </span>
                          ))}
                        </span>
                      ) : (
                        'None'
                      ),
                  },
                  {
                    label: 'Required tools',
                    value:
                      Array.isArray(selectedStudio.required_bins) && selectedStudio.required_bins.length > 0 ? (
                        <span className={styles.chipRow}>
                          {selectedStudio.required_bins.map((bin) => (
                            <span key={bin} className={styles.chip}>
                              <BrandMark brand={bin} size={14} tinted />
                              <span>{bin}</span>
                            </span>
                          ))}
                        </span>
                      ) : (
                        'None'
                      ),
                  },
                  {
                    label: 'Optional tools',
                    value:
                      Array.isArray(selectedStudio.optional_bins) && selectedStudio.optional_bins.length > 0 ? (
                        <span className={styles.chipRow}>
                          {selectedStudio.optional_bins.map((bin) => (
                            <span key={bin} className={styles.chip}>
                              <BrandMark brand={bin} size={14} tinted />
                              <span>{bin}</span>
                            </span>
                          ))}
                        </span>
                      ) : (
                        'None'
                      ),
                  },
                ]}
              />

              {uninstallResult && uninstallResult.studio_id === selectedStudio.id ? (
                <div className={styles.checkRow} role="status">
                  <strong>Non-destructive uninstall complete</strong>
                  <p className={styles.checkDetail}>
                    Removed MCPs:{' '}
                    {(Array.isArray(uninstallResult.removed_mcps) ? uninstallResult.removed_mcps : []).join(', ') ||
                      'None'}
                  </p>
                  <p className={styles.checkDetail}>
                    Preserved user data:{' '}
                    {(Array.isArray(uninstallResult.preserved_paths) ? uninstallResult.preserved_paths : []).join(
                      ', ',
                    ) || '~/.ai-workspace, ~/Videos'}
                  </p>
                </div>
              ) : null}
            </Panel>

            <Panel
              title="Workspace Context Packs & Linked Projects"
              meta={workspace || 'Active workspace'}
              actions={
                <Button size="sm" onClick={() => linkProject.mutate()} disabled={!workspace || linkProject.isPending}>
                  Link Project Folder
                </Button>
              }
            >
              {packsQuery.data ? (
                packs.length > 0 ? (
                  <Stack>
                    <ul className={styles.packList} aria-label="Workspace context packs">
                      {packsPagination.pageItems.map((pack) => {
                        const active = packsQuery.data.active_pack === pack.path;
                        return (
                          <li key={pack.path} className={styles.packRow}>
                            <div className={styles.packInfo}>
                              <span className={styles.packTitle}>{pack.name}</span>
                              <span className={styles.packMeta}>{pack.description || pack.path}</span>
                            </div>
                            <Button
                              size="sm"
                              variant={active ? 'secondary' : 'primary'}
                              disabled={active || activatePack.isPending}
                              onClick={() => activatePack.mutate(pack.path)}
                            >
                              {active ? 'Active' : 'Activate'}
                            </Button>
                          </li>
                        );
                      })}
                    </ul>
                    <Pagination pagination={packsPagination} label="Workspace packs" itemName="pack" compact />
                  </Stack>
                ) : (
                  <p className={styles.notice}>No workspace packs found in {workspace || 'workspace'}.</p>
                )
              ) : null}
              {projectsQuery.data ? (
                linkedProjects.length === 0 ? (
                  <p className={styles.notice}>Linked repositories (0): None yet</p>
                ) : (
                  <Stack>
                    <p className={styles.notice}>Linked repositories ({linkedProjects.length}):</p>
                    <div className={styles.chipRow} aria-label="Linked repositories">
                      {linkedProjects.map((p) => (
                        <button
                          key={p.name}
                          type="button"
                          className={styles.projectChipBtn}
                          onClick={() => navigate(href('/projects'))}
                        >
                          {p.name}
                        </button>
                      ))}
                    </div>
                  </Stack>
                )
              ) : null}
            </Panel>
          </Stack>

          <Panel
            title={`Studio Doctor · ${selectedStudio.name}`}
            tone={doctorQuery.data?.overall_state === 'ready-verified' ? 'menu' : 'notice'}
            meta={
              doctorQuery.data
                ? `${doctorQuery.data.overall_state} · checked ${doctorQuery.data.checked_at}`
                : 'GET /api/v1/studios/:id/doctor'
            }
            actions={
              <Button
                size="sm"
                busy={doctorQuery.isFetching}
                busyLabel="Probing…"
                onClick={() => void doctorQuery.refetch()}
              >
                Run Doctor
              </Button>
            }
          >
            {doctorQuery.isPending ? (
              <Stack>
                <Skeleton variant="row" label="Probing host environment & HorneroOS…" />
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </Stack>
            ) : null}
            {doctorQuery.isError ? (
              <ErrorState
                title="Studio Doctor probe failed"
                error={doctorQuery.error}
                onRetry={() => void doctorQuery.refetch()}
              />
            ) : null}
            {doctorQuery.data ? (
              <Stack>
                <div className={styles.checkRow}>
                  <div className={styles.checkHeader}>
                    <strong>HorneroOS Delegation (`horneroctl studio doctor --json`)</strong>
                    <StatusBadge
                      tone={
                        doctorQuery.data.hornero?.available ? (doctorQuery.data.hornero.ok ? 'ok' : 'warn') : 'idle'
                      }
                      label={
                        doctorQuery.data.hornero?.available
                          ? doctorQuery.data.hornero.ok
                            ? 'Hornero verified'
                            : 'Hornero reported issues'
                          : 'Not on HorneroOS host'
                      }
                    />
                  </div>
                  {doctorQuery.data.hornero?.message ? (
                    <p className={styles.checkDetail}>{doctorQuery.data.hornero.message}</p>
                  ) : null}
                </div>

                <div className={styles.filterBar} role="group" aria-label="Filter doctor checks">
                  <button
                    type="button"
                    className={styles.filterPill}
                    data-active={doctorFilter === 'all'}
                    onClick={() => setDoctorFilter('all')}
                  >
                    All ({doctorChecks.length})
                  </button>
                  <button
                    type="button"
                    className={styles.filterPill}
                    data-active={doctorFilter === 'issues'}
                    onClick={() => setDoctorFilter('issues')}
                  >
                    Issues ({doctorIssuesCount})
                  </button>
                  <button
                    type="button"
                    className={styles.filterPill}
                    data-active={doctorFilter === 'ready'}
                    onClick={() => setDoctorFilter('ready')}
                  >
                    Ready ({doctorReadyCount})
                  </button>
                </div>

                {filteredDoctorChecks.length === 0 ? (
                  <p className={styles.notice}>No diagnostic checks match this filter.</p>
                ) : (
                  <>
                    <ul className={styles.checkList} aria-label="Doctor diagnostic checks">
                      {doctorPagination.pageItems.map((chk) => (
                        <li key={chk.id} className={styles.checkRow}>
                          <div className={styles.checkHeader}>
                            <div className={styles.checkMeta}>
                              <BrandMark brand={chk.id} size={14} tinted />
                              <Mono>{chk.id}</Mono>
                              <span className={styles.chip}>{chk.category}</span>
                            </div>
                            <div className={styles.checkMeta}>
                              {chk.requires_sudo ? <StatusBadge tone="warn" label="Manual / sudo required" /> : null}
                              <StatusBadge tone={doctorStateTone(chk.state)} label={chk.state} />
                            </div>
                          </div>
                          <p className={styles.checkDetail}>
                            {chk.detail}
                            {chk.path ? ` (${chk.path})` : ''}
                          </p>
                          {chk.remediation ? (
                            <div className={styles.remediationRow}>
                              <p className={styles.remediation}>{chk.remediation}</p>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => void handleCopyCommand(chk.remediation!)}
                              >
                                Copy
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                    <Pagination pagination={doctorPagination} label="Studio doctor checks" itemName="check" compact />
                  </>
                )}
              </Stack>
            ) : null}
          </Panel>
        </div>
      ) : null}

      <Dialog
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        title={`Guided Setup Wizard · ${selectedStudio?.name ?? activeStudioId}`}
        description="Reviews plugin trust gates, resolves ${CREATIVE_PROJECT_ROOT}, and provisions only explicitly approved MCP/tooling steps. Never runs silent sudo."
        size="wide"
        footer={
          <ButtonRow>
            <Button variant="ghost" onClick={() => setSetupOpen(false)}>
              Close
            </Button>
            <Button
              variant="secondary"
              busy={runSetup.isPending && !runSetup.variables}
              onClick={() => runSetup.mutate(false)}
            >
              Preview Plan
            </Button>
            <Button
              variant="primary"
              busy={runSetup.isPending && Boolean(runSetup.variables)}
              busyLabel="Applying…"
              disabled={
                (typeof setupPlan?.trust_gate === 'string' &&
                  setupPlan.trust_gate.includes('community') &&
                  !allowCommunity) ||
                runSetup.isPending
              }
              onClick={() => runSetup.mutate(true)}
            >
              Apply Guided Setup
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.wizardBox}>
          <Field
            label="Creative / Studio Root Directory"
            hint="Used to interpolate ${CREATIVE_PROJECT_ROOT} cleanly in configured MCP servers."
          >
            {(control) => (
              <TextInput
                {...control}
                mono
                value={setupCreativeRoot}
                placeholder="~/Videos"
                onChange={(event) => setSetupCreativeRoot(event.target.value)}
              />
            )}
          </Field>

          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={allowCommunity}
              onChange={(event) => setAllowCommunity(event.target.checked)}
            />
            <span>
              Explicitly approve community-tier studio plugins (`allow_community`) after reviewing provenance.
            </span>
          </label>

          <label className={styles.checkboxLabel}>
            <input
              type="checkbox"
              checked={acceptDangerous}
              onChange={(event) => setAcceptDangerous(event.target.checked)}
            />
            <span>
              Acknowledge native creative tool execution permissions (`accept_dangerous`) when required by plugin
              manifests.
            </span>
          </label>

          {runSetup.isError ? <ErrorState title="Setup preview/apply failed" error={runSetup.error} /> : null}

          {setupPlan ? (
            <Stack>
              <KeyValue
                items={[
                  { label: 'Trust gate', value: setupPlan.trust_gate || 'Unknown' },
                  { label: 'Applied', value: setupPlan.applied ? 'Yes' : 'Dry-run preview only' },
                  {
                    label: 'Configured MCPs',
                    value:
                      (Array.isArray(setupPlan.configured_mcps) ? setupPlan.configured_mcps : []).join(', ') ||
                      'None yet',
                  },
                ]}
              />
              {Array.isArray(setupPlan.warnings) && setupPlan.warnings.length > 0 ? (
                <p className={styles.notice} role="alert">
                  {setupPlan.warnings.join(' · ')}
                </p>
              ) : null}
              <ul className={styles.checkList} aria-label="Setup steps">
                {(Array.isArray(setupPlan.steps) ? setupPlan.steps : []).map((step) => (
                  <li key={step.id} className={styles.checkRow}>
                    <div className={styles.checkHeader}>
                      <strong>{step.title}</strong>
                      <StatusBadge
                        tone={step.status === 'ready' ? 'ok' : step.status === 'blocked' ? 'err' : 'warn'}
                        label={step.status}
                      />
                    </div>
                    <p className={styles.checkDetail}>{step.detail}</p>
                    {step.command ? (
                      <div className={styles.remediationRow}>
                        <p className={styles.remediation}>{step.command}</p>
                        <Button size="sm" variant="ghost" onClick={() => void handleCopyCommand(step.command!)}>
                          Copy
                        </Button>
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Stack>
          ) : null}
        </div>
      </Dialog>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Create Custom Studio Profile"
        description="Composes a reusable custom studio stored under ~/.ai-workspace/studios/<id>.json."
        footer={
          <ButtonRow>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={createStudio.isPending}
              disabled={!newId.trim() || !newName.trim()}
              onClick={() => createStudio.mutate()}
            >
              Create Studio
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.wizardBox}>
          <Field label="Studio ID" hint="Will normalize to custom:<id> if needed.">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newId}
                placeholder="custom:podcast-lab"
                onChange={(event) => setNewId(event.target.value)}
              />
            )}
          </Field>
          <Field label="Display Name">
            {(control) => (
              <TextInput
                {...control}
                value={newName}
                placeholder="Podcast & Audio Lab"
                onChange={(event) => setNewName(event.target.value)}
              />
            )}
          </Field>
          <Field label="Description">
            {(control) => (
              <TextInput
                {...control}
                value={newDesc}
                placeholder="Audio recording, mastering, and release clips"
                onChange={(event) => setNewDesc(event.target.value)}
              />
            )}
          </Field>
          <Field label="Creative Root (optional)">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newRoot}
                placeholder="~/Audio/podcast-lab"
                onChange={(event) => setNewRoot(event.target.value)}
              />
            )}
          </Field>
          <Field label="Surfaces (comma-separated)">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newSurfaces}
                onChange={(event) => setNewSurfaces(event.target.value)}
              />
            )}
          </Field>
          {createStudio.isError ? <ErrorState title="Could not create studio" error={createStudio.error} /> : null}
        </div>
      </Dialog>
    </div>
  );
}
