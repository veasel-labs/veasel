import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { requireClient, useBackend } from '../../data/backend';
import { useEnabledStudioSurfaces } from '../../data/studios';
import {
  type CreativeProjectManifest,
  type CreativeQAReport,
  type CreativeRenderJob,
  type CreativeStage,
} from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  KeyValue,
  LoadingState,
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
import styles from './creative.module.css';

export const CREATIVE_STAGES: readonly CreativeStage[] = [
  'brief',
  'research',
  'brand',
  'script',
  'capture',
  'edit',
  'revision',
  'render',
  'qa',
  'delivery',
  'archive',
];

type CreativeDetailTab = 'overview' | 'sources' | 'render' | 'assets' | 'operations';

const HANDOFF_PLATFORMS = [
  { id: 'x', label: 'X (Twitter)' },
  { id: 'youtube', label: 'YouTube (Data API v3)' },
  { id: 'linkedin', label: 'LinkedIn (Posts API)' },
  { id: 'buffer', label: 'Buffer (GraphQL)' },
  { id: 'bluesky', label: 'Bluesky' },
  { id: 'mastodon', label: 'Mastodon' },
  { id: 'github-discussions', label: 'GitHub Discussions' },
] as const;

const NATIVE_EDITABLE_EXTS = new Set(['.kdenlive', '.blend', '.svg', '.kra', '.xcf', '.rpp', '.aup3']);

function fileExt(path: string): string {
  const idx = path.lastIndexOf('.');
  return idx >= 0 ? path.slice(idx).toLowerCase() : '';
}

export function isPxlSourceFile(path: string): boolean {
  return path.trim().toLowerCase().endsWith('.px.js');
}

export function isNativeEditableProject(path: string): boolean {
  return NATIVE_EDITABLE_EXTS.has(fileExt(path));
}

export function pxlPreviewPngPath(path: string): string {
  return path.replace(/\.px\.js$/i, '.png');
}

function mediaKind(path: string): 'video' | 'audio' | 'image' | 'other' {
  const ext = fileExt(path);
  if (['.mp4', '.webm', '.mov', '.mkv'].includes(ext)) return 'video';
  if (['.wav', '.mp3', '.flac', '.ogg'].includes(ext)) return 'audio';
  if (['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) return 'image';
  return 'other';
}

function rightsTone(rights: string): Tone {
  if (rights === 'first-party-oss' || rights === 'authorized-capture') return 'ok';
  if (rights === 'cc-licensed') return 'info';
  return 'warn';
}

function joinProjectPath(root: string, rel: string): string {
  const cleanRoot = root.replace(/[\\/]+$/, '');
  const cleanRel = rel.replace(/^[\\/]+/, '');
  return `${cleanRoot}/${cleanRel}`;
}

export interface CreativeViewProps {
  embedded?: boolean;
  projectId?: string;
}

export default function CreativeView(props: CreativeViewProps = {}) {
  const { embedded = false, projectId } = props;
  const { client } = useBackend();
  const { context, href } = useSessionContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push: pushReceipt } = useReceipts();
  const workspace = context.workspace;

  const { creativeEnabled, studiosLoaded } = useEnabledStudioSurfaces(workspace);

  const projectsQuery = useQuery({
    queryKey: qk.creative.projects(),
    queryFn: () => requireClient(client).listCreativeProjects(),
    enabled: client !== null,
  });

  const allProjects = useMemo(
    () => (Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []),
    [projectsQuery.data],
  );
  const scopedProjects = useMemo(() => {
    if (!projectId) return allProjects;
    const matched = allProjects.filter(
      (p) => p.id === projectId || p.title.toLowerCase().includes(projectId.toLowerCase()),
    );
    return matched.length > 0 ? matched : allProjects;
  }, [allProjects, projectId]);

  const [projectSearch, setProjectSearch] = useState('');
  const [projectStageFilter, setProjectStageFilter] = useState<string>('all');
  const projects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    return scopedProjects.filter((p) => {
      if (projectStageFilter !== 'all' && p.stage !== projectStageFilter) return false;
      if (!q) return true;
      return `${p.title} ${p.id} ${p.root_path} ${p.stage} ${p.brand_id ?? ''}`.toLowerCase().includes(q);
    });
  }, [projectSearch, projectStageFilter, scopedProjects]);

  const projectsPagination = usePagination(
    projects,
    8,
    `${projectId ?? ''}:${projectStageFilter}:${projectSearch.trim().toLowerCase()}`,
  );

  const [selectedId, setSelectedId] = useState<string>('');
  const [detailTab, setDetailTab] = useState<CreativeDetailTab>('overview');
  const selectedSummary = projects.find((p) => p.id === selectedId) ?? projects[0];
  const activeProjectId = selectedSummary?.id ?? '';

  const detailQuery = useQuery({
    queryKey: qk.creative.project(activeProjectId),
    queryFn: () => requireClient(client).getCreativeProject(activeProjectId),
    enabled: client !== null && Boolean(activeProjectId),
  });

  const project: CreativeProjectManifest | undefined = detailQuery.data?.project ?? selectedSummary;
  const projectSources = useMemo(() => (Array.isArray(project?.sources) ? project.sources : []), [project?.sources]);
  const projectArtifacts = useMemo(
    () => (Array.isArray(project?.artifacts) ? project.artifacts : []),
    [project?.artifacts],
  );
  const projectOperations = useMemo(
    () => (Array.isArray(project?.operations) ? [...project.operations].reverse() : []),
    [project?.operations],
  );

  // Modals
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newRoot, setNewRoot] = useState('');
  const [newAspect, setNewAspect] = useState('16:9');
  const [newBrand, setNewBrand] = useState('ulises');

  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestRelPath, setIngestRelPath] = useState('');
  const [ingestRights, setIngestRights] = useState('authorized-capture');
  const [ingestOrigin, setIngestOrigin] = useState('');

  const [scanOpen, setScanOpen] = useState(false);
  const [scanRoot, setScanRoot] = useState('');
  const [scanRights, setScanRights] = useState('first-party-oss');

  const [handoffOpen, setHandoffOpen] = useState(false);
  const [handoffPlatform, setHandoffPlatform] = useState('x');

  const [previewRelPath, setPreviewRelPath] = useState('');
  const [nativeOpenNotice, setNativeOpenNotice] = useState<string | null>(null);

  const [renderKind, setRenderKind] = useState('kdenlive');
  const [renderInput, setRenderInput] = useState('edit/master.kdenlive');
  const [renderOutput, setRenderOutput] = useState('export/master.mp4');
  const [renderDryRun, setRenderDryRun] = useState(true);
  const [activeRenderJob, setActiveRenderJob] = useState<CreativeRenderJob | null>(null);
  const [qaReport, setQaReport] = useState<CreativeQAReport | null>(null);

  const [assetQuery, setAssetQuery] = useState('');
  const [assetRightsFilter, setAssetRightsFilter] = useState('');

  useEffect(() => {
    if (!project) return;
    const firstMedia =
      projectArtifacts.find((a) => mediaKind(a.rel_path) !== 'other')?.rel_path ??
      projectSources.find((s) => mediaKind(s.rel_path) !== 'other')?.rel_path ??
      '';
    setPreviewRelPath((cur) => cur || firstMedia);
  }, [project, projectArtifacts, projectSources]);

  const assetsQuery = useQuery({
    queryKey: qk.creative.assets(assetQuery, assetRightsFilter),
    queryFn: () =>
      requireClient(client).searchCreativeAssets({
        q: assetQuery.trim() || undefined,
        rights: assetRightsFilter || undefined,
      }),
    enabled: client !== null,
  });
  const discoveredAssets = useMemo(
    () => (Array.isArray(assetsQuery.data?.assets) ? assetsQuery.data.assets : []),
    [assetsQuery.data?.assets],
  );

  const sourcesPagination = usePagination(projectSources, 8, activeProjectId);
  const artifactsPagination = usePagination(projectArtifacts, 8, activeProjectId);
  const operationsPagination = usePagination(projectOperations, 10, activeProjectId);
  const assetsPagination = usePagination(discoveredAssets, 10, `${assetQuery}:${assetRightsFilter}`);

  const renderJobPoll = useQuery({
    queryKey: ['creative', 'render-job', activeProjectId, activeRenderJob?.id ?? ''],
    queryFn: () => requireClient(client).getCreativeRenderJob(activeProjectId, activeRenderJob!.id),
    enabled:
      client !== null &&
      Boolean(activeProjectId) &&
      Boolean(activeRenderJob?.id) &&
      (activeRenderJob?.status === 'queued' || activeRenderJob?.status === 'running'),
    refetchInterval: 2_000,
  });

  useEffect(() => {
    if (renderJobPoll.data?.job) {
      setActiveRenderJob(renderJobPoll.data.job);
    }
  }, [renderJobPoll.data]);

  const enableStudio = useMutation({
    mutationFn: () =>
      requireClient(client).patchStudio('creative-studio', {
        enabled: true,
        ...(workspace ? { workspace } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('studios') });
      pushReceipt({ tone: 'ok', title: 'Creative Studio enabled' });
    },
  });

  const createProject = useMutation({
    mutationFn: () =>
      requireClient(client).createCreativeProject({
        title: newTitle.trim(),
        root_path: newRoot.trim(),
        aspect_ratio: newAspect,
        brand_id: newBrand.trim() || undefined,
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.creative.projects() });
      setSelectedId(res.project.id);
      setCreateOpen(false);
      setNewTitle('');
      setNewRoot('');
      pushReceipt({ tone: 'ok', title: `Created creative project ${res.project.title}` });
    },
  });

  const updateStage = useMutation({
    mutationFn: (stage: CreativeStage) => requireClient(client).patchCreativeProject(activeProjectId, { stage }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.creative.project(activeProjectId) });
      await queryClient.invalidateQueries({ queryKey: qk.creative.projects() });
      pushReceipt({ tone: 'ok', title: `Stage updated to ${res.project.stage}` });
    },
  });

  const ingestSource = useMutation({
    mutationFn: () =>
      requireClient(client).ingestCreativeSource(activeProjectId, {
        rel_path: ingestRelPath.trim(),
        rights_status: ingestRights,
        origin: ingestOrigin.trim() || undefined,
      }),
    onSuccess: async () => {
      setIngestRelPath('');
      setIngestOpen(false);
      await queryClient.invalidateQueries({ queryKey: qk.creative.project(activeProjectId) });
      pushReceipt({ tone: 'ok', title: 'Source ingested with SHA-256 lock' });
    },
  });

  const startRender = useMutation({
    mutationFn: () =>
      requireClient(client).startCreativeRender(activeProjectId, {
        job_kind: renderKind,
        input_path: renderInput.trim(),
        output_path: renderOutput.trim(),
        dry_run: renderDryRun,
      }),
    onSuccess: (res) => {
      setActiveRenderJob(res.job);
      pushReceipt({
        tone: res.job.status === 'failed' ? 'err' : 'info',
        title: `Render ${res.job.status}`,
        detail: res.job.output_path,
      });
    },
  });

  const cancelRender = useMutation({
    mutationFn: () => requireClient(client).cancelCreativeRenderJob(activeProjectId, activeRenderJob!.id),
    onSuccess: (res) => {
      setActiveRenderJob(res.job);
      pushReceipt({ tone: 'warn', title: `Render job ${res.job.id} cancelled` });
    },
  });

  const runQa = useMutation({
    mutationFn: () => requireClient(client).runCreativeQa(activeProjectId, previewRelPath.trim() || undefined),
    onSuccess: (report) => {
      setQaReport(report);
      const qaChecks = Array.isArray(report.checks) ? report.checks : [];
      pushReceipt({
        tone: report.passed ? 'ok' : 'warn',
        title: report.passed ? 'Creative QA passed' : 'Creative QA reported warnings',
        detail: `${qaChecks.length} checks`,
      });
    },
  });

  const scanAssets = useMutation({
    mutationFn: () =>
      requireClient(client).scanCreativeAssets({
        root_path: scanRoot.trim() || project?.root_path || '',
        project_id: activeProjectId || undefined,
        rights_status: scanRights,
      }),
    onSuccess: async (res) => {
      setScanOpen(false);
      await queryClient.invalidateQueries({ queryKey: qk.domain('creative') });
      pushReceipt({ tone: 'ok', title: `Indexed ${res.indexed} asset(s)` });
    },
  });

  const handoffToSocial = useMutation({
    mutationFn: (platform: string) =>
      requireClient(client).createSocialCampaignFromCreative({
        workspace: workspace || undefined,
        creative_project_id: activeProjectId,
        platform,
        brand_id: project?.brand_id || 'ulises',
      }),
    onSuccess: async (res) => {
      setHandoffOpen(false);
      await queryClient.invalidateQueries({ queryKey: qk.domain('social') });
      pushReceipt({
        tone: 'ok',
        title: `Created Social Studio draft (${handoffPlatform})`,
        detail: res.campaign.title,
      });
    },
  });

  const handleOpenInNativeApp = async (relPath: string) => {
    setNativeOpenNotice(null);
    if (!project) return;
    if (isPxlSourceFile(relPath)) {
      const absPxl = joinProjectPath(project.root_path, relPath);
      setPreviewRelPath(pxlPreviewPngPath(relPath));
      navigate(href('/code', { file: absPxl }));
      return;
    }
    const absPath = joinProjectPath(project.root_path, relPath);
    const openPath = window.atk?.openPath;
    if (openPath) {
      const ok = await openPath(absPath).catch(() => false);
      setNativeOpenNotice(
        ok
          ? `Opened ${relPath} in native application.`
          : `Native launcher refused or could not open ${relPath} (verify project root containment and extension policy).`,
      );
      return;
    }
    setNativeOpenNotice(`Native app launch requires Veasel Desktop (${absPath}).`);
  };

  const effectivePreviewPath = isPxlSourceFile(previewRelPath) ? pxlPreviewPngPath(previewRelPath) : previewRelPath;
  const mediaUrl =
    client && project && effectivePreviewPath ? client.creativeMediaUrl(project.id, effectivePreviewPath) : '';
  const currentStageIndex = project ? CREATIVE_STAGES.indexOf(project.stage as CreativeStage) : -1;

  return (
    <div className={styles.creative}>
      {!embedded ? (
        <PageHeader
          eyebrow="Creative Studio"
          title="Creative Production"
          lede="11-stage creative lifecycle prioritizing native editable projects (.kdenlive, .blend, .svg, .kra, .xcf, .rpp), immutable SHA-256 sources, range-proxied previews, and FTS5 asset intelligence."
          actions={
            <ButtonRow>
              <Button size="sm" onClick={() => navigate(href('/studios', { studio: 'creative-studio' }))}>
                Studio Doctor
              </Button>
              <Button size="sm" variant="primary" disabled={!client} onClick={() => setCreateOpen(true)}>
                New Creative Project
              </Button>
            </ButtonRow>
          }
        />
      ) : (
        <ButtonRow>
          <Button size="sm" onClick={() => navigate(href('/studios', { studio: 'creative-studio' }))}>
            Studio Doctor
          </Button>
          <Button size="sm" variant="primary" disabled={!client} onClick={() => setCreateOpen(true)}>
            New Creative Project
          </Button>
        </ButtonRow>
      )}

      {studiosLoaded && !creativeEnabled ? (
        <Panel
          tone="notice"
          title="Creative Studio profile is currently disabled"
          meta="Lightweight coding mode active"
          actions={
            <Button size="sm" variant="primary" busy={enableStudio.isPending} onClick={() => enableStudio.mutate()}>
              Enable Creative Studio
            </Button>
          }
        >
          <p className={styles.notice}>
            Enabling Creative Studio surfaces this workspace in navigation and activates studio capability checks
            without restarting Veasel.
          </p>
        </Panel>
      ) : null}

      {projectsQuery.isPending ? <LoadingState label="Loading creative projects" /> : null}
      {projectsQuery.isError ? (
        <ErrorState
          title="Could not load creative projects"
          error={projectsQuery.error}
          onRetry={() => void projectsQuery.refetch()}
        />
      ) : null}

      <div className={styles.layout}>
        <Panel title="Projects" meta={`${projects.length} of ${scopedProjects.length} tracked`}>
          <div className={styles.filterStack}>
            <input
              type="search"
              aria-label="Search creative projects"
              className={styles.searchInput}
              placeholder="Search projects..."
              value={projectSearch}
              onChange={(e) => setProjectSearch(e.target.value)}
            />
            <select
              aria-label="Filter projects by stage"
              className={styles.compactSelect}
              value={projectStageFilter}
              onChange={(e) => setProjectStageFilter(e.target.value)}
            >
              <option value="all">All stages</option>
              {CREATIVE_STAGES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>
          {projects.length === 0 ? (
            <EmptyState
              title={scopedProjects.length === 0 ? 'No creative projects yet.' : 'No projects match these filters.'}
            >
              Create a project to initialize `project.json` (schema v2) and track immutable sources, edits, renders, and
              QA receipts.
            </EmptyState>
          ) : (
            <Stack>
              <div className={styles.projectList}>
                {projectsPagination.pageItems.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={styles.projectCard}
                    data-selected={p.id === project?.id}
                    onClick={() => setSelectedId(p.id)}
                  >
                    <div className={styles.projectCardTop}>
                      <strong>{p.title}</strong>
                      <StatusBadge tone={p.stage === 'archive' ? 'ok' : 'info'} label={p.stage} />
                    </div>
                    <span className={styles.projectMeta}>{p.root_path}</span>
                  </button>
                ))}
              </div>
              <Pagination pagination={projectsPagination} label="Creative projects" itemName="project" compact />
            </Stack>
          )}
        </Panel>

        {project ? (
          <Stack>
            <div className={styles.stickyProjectHeader}>
              <div className={styles.projectHeaderTop}>
                <div>
                  <h2 className={styles.projectHeaderTitle}>{project.title}</h2>
                  <div className={styles.projectHeaderSub}>
                    <Mono>{project.root_path}</Mono>
                    <StatusBadge tone="info" label={project.stage} />
                    <span>{project.aspect_ratio || '16:9'}</span>
                    <span>{project.target_lufs} LUFS</span>
                  </div>
                </div>
                <ButtonRow>
                  <Button size="sm" variant="secondary" onClick={() => setHandoffOpen(true)}>
                    Handoff to Social
                  </Button>
                </ButtonRow>
              </div>

              <section aria-label="11-stage creative lifecycle">
                <ol className={styles.stepper}>
                  {CREATIVE_STAGES.map((stage, idx) => {
                    const isCurrent = stage === project.stage;
                    const isDone = currentStageIndex > idx;
                    return (
                      <li key={stage}>
                        <button
                          type="button"
                          className={styles.stageBtn}
                          data-current={isCurrent ? 'true' : undefined}
                          data-done={isDone ? 'true' : undefined}
                          aria-current={isCurrent ? 'step' : undefined}
                          disabled={updateStage.isPending}
                          onClick={() => updateStage.mutate(stage)}
                        >
                          {idx + 1}. {stage}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </section>

              <div className={styles.subTabBar} role="tablist" aria-label="Creative project sections">
                {(
                  [
                    ['overview', 'Overview & Preview', undefined],
                    ['sources', 'Sources & Artifacts', projectSources.length + projectArtifacts.length],
                    ['render', 'Render & QA', activeRenderJob ? 1 : 0],
                    ['assets', 'Asset Library', discoveredAssets.length],
                    ['operations', 'Operation Log', projectOperations.length],
                  ] as const
                ).map(([id, label, count]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={detailTab === id}
                    className={styles.subTab}
                    onClick={() => setDetailTab(id)}
                  >
                    <span>{label}</span>
                    {typeof count === 'number' ? <span className={styles.subTabCount}>{count}</span> : null}
                  </button>
                ))}
              </div>
            </div>

            {detailTab === 'overview' ? (
              <Stack>
                <Panel title="Project Metadata" meta={project.id}>
                  <KeyValue
                    items={[
                      { label: 'Current stage', value: <StatusBadge tone="info" label={project.stage} /> },
                      { label: 'Aspect ratio', value: project.aspect_ratio || '16:9' },
                      { label: 'Target loudness', value: `${project.target_lufs} LUFS` },
                      { label: 'Brand', value: project.brand_id || 'Unlinked' },
                      { label: 'Sources', value: `${projectSources.length} immutable` },
                      { label: 'Artifacts', value: `${projectArtifacts.length} tracked` },
                    ]}
                  />
                </Panel>

                <Panel
                  title="Unified In-App Media Preview & Native Launch"
                  meta={effectivePreviewPath || 'Select an artifact or source'}
                  actions={
                    previewRelPath ? (
                      <Button size="sm" variant="primary" onClick={() => void handleOpenInNativeApp(previewRelPath)}>
                        {isPxlSourceFile(previewRelPath) ? 'Open .px.js in Code' : 'Open in Native App'}
                      </Button>
                    ) : null
                  }
                >
                  <Field
                    label="Preview path (relative to project root)"
                    hint="Served via authenticated byte-range proxy GET /v1/creative/projects/:id/media?path=..."
                  >
                    {(control) => (
                      <TextInput
                        {...control}
                        mono
                        value={previewRelPath}
                        placeholder="export/master.mp4 or edit/master.kdenlive or assets/sprite.px.js"
                        onChange={(event) => setPreviewRelPath(event.target.value)}
                      />
                    )}
                  </Field>
                  {nativeOpenNotice ? (
                    <p className={styles.notice} role="status">
                      {nativeOpenNotice}
                    </p>
                  ) : null}
                  {isPxlSourceFile(previewRelPath) ? (
                    <p className={styles.notice} role="status">
                      `.px.js` files open in Code Workbench (`/code`) and preview as rendered PNG (`
                      {pxlPreviewPngPath(previewRelPath)}`).
                    </p>
                  ) : null}
                  {mediaUrl ? (
                    <div className={styles.mediaBox}>
                      {mediaKind(effectivePreviewPath) === 'video' ? (
                        <video className={styles.mediaFrame} controls preload="metadata" src={mediaUrl}>
                          <track kind="captions" />
                        </video>
                      ) : mediaKind(effectivePreviewPath) === 'audio' ? (
                        <audio controls src={mediaUrl} className={styles.audioPlayer}>
                          <track kind="captions" />
                        </audio>
                      ) : mediaKind(effectivePreviewPath) === 'image' ? (
                        <img className={styles.mediaFrame} src={mediaUrl} alt={`Preview of ${effectivePreviewPath}`} />
                      ) : (
                        <p className={styles.notice}>
                          Editable native project file: <Mono>{effectivePreviewPath}</Mono>. Use &ldquo;Open in Native
                          App&rdquo; to launch in Kdenlive / Blender / Inkscape / GIMP / Krita / REAPER.
                        </p>
                      )}
                    </div>
                  ) : null}
                </Panel>
              </Stack>
            ) : null}

            {detailTab === 'sources' ? (
              <Stack>
                <Panel
                  title="Immutable Sources"
                  meta={`${projectSources.length} locked`}
                  actions={
                    <Button size="sm" variant="primary" onClick={() => setIngestOpen(true)}>
                      + Ingest Source
                    </Button>
                  }
                >
                  {projectSources.length === 0 ? (
                    <p className={styles.notice}>No sources ingested yet.</p>
                  ) : (
                    <Stack>
                      <ul className={styles.list}>
                        {sourcesPagination.pageItems.map((src) => (
                          <li key={src.id} className={styles.row}>
                            <div className={styles.rowMain}>
                              <span className={styles.rowTitle}>{src.rel_path}</span>
                              <span className={styles.rowDetail}>
                                sha256:{(src.sha256 ?? '').slice(0, 12)} · {src.size} B · {src.mime}
                              </span>
                            </div>
                            <StatusBadge tone={rightsTone(src.rights_status)} label={src.rights_status} />
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => {
                                setPreviewRelPath(src.rel_path);
                                setDetailTab('overview');
                              }}
                            >
                              Preview
                            </Button>
                          </li>
                        ))}
                      </ul>
                      <Pagination pagination={sourcesPagination} label="Immutable sources" itemName="source" compact />
                    </Stack>
                  )}
                </Panel>

                <Panel title="Project Artifacts" meta={`${projectArtifacts.length} artifacts`}>
                  {projectArtifacts.length === 0 ? (
                    <p className={styles.notice}>No project artifacts recorded yet.</p>
                  ) : (
                    <Stack>
                      <ul className={styles.list} aria-label="Project artifacts">
                        {artifactsPagination.pageItems.map((art) => (
                          <li key={art.id} className={styles.row}>
                            <div className={styles.rowMain}>
                              <span className={styles.rowTitle}>{art.rel_path}</span>
                              <span className={styles.rowDetail}>{art.kind}</span>
                            </div>
                            <ButtonRow>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setPreviewRelPath(art.rel_path);
                                  setDetailTab('overview');
                                }}
                              >
                                Preview
                              </Button>
                              {isNativeEditableProject(art.rel_path) || isPxlSourceFile(art.rel_path) ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => void handleOpenInNativeApp(art.rel_path)}
                                >
                                  {isPxlSourceFile(art.rel_path) ? 'Edit in Code' : 'Open Native'}
                                </Button>
                              ) : null}
                            </ButtonRow>
                          </li>
                        ))}
                      </ul>
                      <Pagination
                        pagination={artifactsPagination}
                        label="Project artifacts"
                        itemName="artifact"
                        compact
                      />
                    </Stack>
                  )}
                </Panel>
              </Stack>
            ) : null}

            {detailTab === 'render' ? (
              <Panel title="Render & Export + Objective QA" meta="Backed by durable_jobs.v">
                <form
                  className={styles.formGrid}
                  onSubmit={(event) => {
                    event.preventDefault();
                    startRender.mutate();
                  }}
                >
                  <Field label="Engine">
                    {(control) => (
                      <Select {...control} value={renderKind} onChange={(event) => setRenderKind(event.target.value)}>
                        <option value="kdenlive">kdenlive</option>
                        <option value="melt">melt</option>
                        <option value="ffmpeg">ffmpeg</option>
                        <option value="blender">blender</option>
                      </Select>
                    )}
                  </Field>
                  <Field label="Input path">
                    {(control) => (
                      <TextInput
                        {...control}
                        mono
                        value={renderInput}
                        onChange={(event) => setRenderInput(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Output path">
                    {(control) => (
                      <TextInput
                        {...control}
                        mono
                        value={renderOutput}
                        onChange={(event) => setRenderOutput(event.target.value)}
                      />
                    )}
                  </Field>
                  <label className={styles.checkboxLabel}>
                    <input
                      type="checkbox"
                      checked={renderDryRun}
                      onChange={(event) => setRenderDryRun(event.target.checked)}
                    />
                    Dry-run preflight only
                  </label>
                  <ButtonRow>
                    <Button type="submit" size="sm" variant="primary" busy={startRender.isPending}>
                      Start Render
                    </Button>
                    <Button size="sm" variant="secondary" busy={runQa.isPending} onClick={() => runQa.mutate()}>
                      Run QA Gate
                    </Button>
                  </ButtonRow>
                </form>

                {activeRenderJob ? (
                  <div className={styles.row} role="status">
                    <div className={styles.rowMain}>
                      <span className={styles.rowTitle}>
                        Render {activeRenderJob.job_kind}: {activeRenderJob.output_path}
                      </span>
                      <span className={styles.rowDetail}>
                        {activeRenderJob.id} · status: {activeRenderJob.status}
                        {activeRenderJob.error ? ` · ${activeRenderJob.error}` : ''}
                      </span>
                    </div>
                    <StatusBadge
                      tone={
                        activeRenderJob.status === 'completed'
                          ? 'ok'
                          : activeRenderJob.status === 'failed'
                            ? 'err'
                            : 'info'
                      }
                      label={activeRenderJob.status}
                    />
                    {activeRenderJob.status === 'queued' || activeRenderJob.status === 'running' ? (
                      <Button size="sm" variant="danger" onClick={() => cancelRender.mutate()}>
                        Cancel Render
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {qaReport
                  ? (() => {
                      const qaChecks = Array.isArray(qaReport.checks) ? qaReport.checks : [];
                      const qaWarnings = Array.isArray(qaReport.warnings) ? qaReport.warnings : [];
                      return (
                        <div className={styles.row} role="status">
                          <div className={styles.rowMain}>
                            <span className={styles.rowTitle}>
                              QA Report · {qaReport.passed ? 'Passed' : 'Warnings'}
                            </span>
                            <span className={styles.rowDetail}>
                              Checks: {qaChecks.join(', ') || 'none'}
                              {qaWarnings.length > 0 ? ` · Warnings: ${qaWarnings.join('; ')}` : ''}
                            </span>
                          </div>
                        </div>
                      );
                    })()
                  : null}
              </Panel>
            ) : null}

            {detailTab === 'assets' ? (
              <Panel
                title="Project-Aware FTS5 Asset Discovery & Provenance"
                meta="Indexed in store.v SQLite FTS5"
                actions={
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setScanRoot(project.root_path || '');
                      setScanOpen(true);
                    }}
                  >
                    Scan Directory
                  </Button>
                }
              >
                <div className={styles.toolbar}>
                  <Field label="Search FTS5 assets">
                    {(control) => (
                      <TextInput
                        {...control}
                        type="search"
                        value={assetQuery}
                        placeholder="Search title, tag, mime, path..."
                        onChange={(event) => setAssetQuery(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Rights filter">
                    {(control) => (
                      <Select
                        {...control}
                        value={assetRightsFilter}
                        onChange={(event) => setAssetRightsFilter(event.target.value)}
                      >
                        <option value="">All rights</option>
                        <option value="first-party-oss">first-party-oss</option>
                        <option value="authorized-capture">authorized-capture</option>
                        <option value="cc-licensed">cc-licensed</option>
                        <option value="unverified-hold">unverified-hold</option>
                      </Select>
                    )}
                  </Field>
                </div>

                {assetsQuery.data ? (
                  discoveredAssets.length === 0 ? (
                    <p className={styles.notice}>No indexed creative assets match the current query.</p>
                  ) : (
                    <Stack>
                      <ul className={styles.list} aria-label="Discovered creative assets">
                        {assetsPagination.pageItems.map((asset) => (
                          <li key={asset.id} className={styles.row}>
                            <div className={styles.rowMain}>
                              <span className={styles.rowTitle}>{asset.rel_path}</span>
                              <span className={styles.rowDetail}>
                                {asset.mime || 'asset'} · sha256:{(asset.sha256 ?? '').slice(0, 12) || 'unhashed'}
                                {asset.origin_repo ? ` · origin: ${asset.origin_repo}` : ''}
                                {asset.duplicate_count && asset.duplicate_count > 1
                                  ? ` · ${asset.duplicate_count} duplicates`
                                  : ''}
                              </span>
                            </div>
                            <StatusBadge tone={rightsTone(asset.rights_status)} label={asset.rights_status} />
                            {asset.project_id === project.id ? (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setPreviewRelPath(asset.rel_path);
                                  setDetailTab('overview');
                                }}
                              >
                                Preview
                              </Button>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                      <Pagination pagination={assetsPagination} label="Asset library" itemName="asset" compact />
                    </Stack>
                  )
                ) : null}
              </Panel>
            ) : null}

            {detailTab === 'operations' ? (
              <Panel title="Operation Log & Crash Resume History" meta={`${projectOperations.length} checkpoints`}>
                {projectOperations.length === 0 ? (
                  <p className={styles.notice}>No operations logged yet.</p>
                ) : (
                  <Stack>
                    <ul className={styles.list}>
                      {operationsPagination.pageItems.map((op) => (
                        <li key={op.id} className={styles.row}>
                          <div className={styles.rowMain}>
                            <span className={styles.rowTitle}>
                              {op.kind} ({op.stage})
                            </span>
                            <span className={styles.rowDetail}>
                              {op.detail} · {op.timestamp}
                            </span>
                          </div>
                        </li>
                      ))}
                    </ul>
                    <Pagination pagination={operationsPagination} label="Operation log" itemName="operation" compact />
                  </Stack>
                )}
              </Panel>
            ) : null}
          </Stack>
        ) : null}
      </div>

      {/* Ingest Source Dialog */}
      <Dialog
        open={ingestOpen}
        onClose={() => setIngestOpen(false)}
        title="Ingest Immutable Source"
        description="Hashes and locks a source file under the active creative project root."
        footer={
          <ButtonRow>
            <Button variant="ghost" onClick={() => setIngestOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={ingestSource.isPending}
              disabled={!ingestRelPath.trim()}
              onClick={() => ingestSource.mutate()}
            >
              Ingest Source
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.formGrid}>
          <Field label="Relative file path">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={ingestRelPath}
                placeholder="sources/capture.mp4"
                onChange={(event) => setIngestRelPath(event.target.value)}
              />
            )}
          </Field>
          <Field label="Rights">
            {(control) => (
              <Select {...control} value={ingestRights} onChange={(event) => setIngestRights(event.target.value)}>
                <option value="first-party-oss">first-party-oss</option>
                <option value="authorized-capture">authorized-capture</option>
                <option value="cc-licensed">cc-licensed</option>
                <option value="unverified-hold">unverified-hold</option>
              </Select>
            )}
          </Field>
          <Field label="Origin (optional)">
            {(control) => (
              <TextInput
                {...control}
                value={ingestOrigin}
                placeholder="HorneroOS capture"
                onChange={(event) => setIngestOrigin(event.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>

      {/* Scan Directory Dialog */}
      <Dialog
        open={scanOpen}
        onClose={() => setScanOpen(false)}
        title="Scan Directory into FTS5 Asset Index"
        description="Indexes media and native editable files with SHA-256 provenance and rights status."
        footer={
          <ButtonRow>
            <Button variant="ghost" onClick={() => setScanOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={scanAssets.isPending}
              disabled={!scanRoot.trim() && !project?.root_path}
              onClick={() => scanAssets.mutate()}
            >
              Scan Directory
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.formGrid}>
          <Field label="Scan root directory">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={scanRoot}
                placeholder={project?.root_path || '~/Videos'}
                onChange={(event) => setScanRoot(event.target.value)}
              />
            )}
          </Field>
          <Field label="Scan rights classification">
            {(control) => (
              <Select {...control} value={scanRights} onChange={(event) => setScanRights(event.target.value)}>
                <option value="first-party-oss">first-party-oss</option>
                <option value="authorized-capture">authorized-capture</option>
                <option value="cc-licensed">cc-licensed</option>
                <option value="unverified-hold">unverified-hold</option>
              </Select>
            )}
          </Field>
        </div>
      </Dialog>

      {/* Handoff to Social Platform Picker Dialog */}
      <Dialog
        open={handoffOpen}
        onClose={() => setHandoffOpen(false)}
        title="Handoff to Social Studio"
        description="Pick the target social platform to create a draft campaign from this creative project."
        footer={
          <ButtonRow>
            <Button variant="ghost" onClick={() => setHandoffOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={handoffToSocial.isPending}
              disabled={!activeProjectId}
              onClick={() => handoffToSocial.mutate(handoffPlatform)}
            >
              Create Social Draft
            </Button>
          </ButtonRow>
        }
      >
        <Field label="Target platform">
          {(control) => (
            <Select {...control} value={handoffPlatform} onChange={(event) => setHandoffPlatform(event.target.value)}>
              {HANDOFF_PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </Dialog>

      {/* New Creative Project Dialog */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Creative Project"
        description="Initializes a schema v2 project.json manifest with immutable sources[] tracking."
        footer={
          <ButtonRow>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              busy={createProject.isPending}
              disabled={!newTitle.trim() || !newRoot.trim()}
              onClick={() => createProject.mutate()}
            >
              Create Project
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.formGrid}>
          <Field label="Project Title">
            {(control) => (
              <TextInput
                {...control}
                value={newTitle}
                placeholder="HorneroOS Flagship Trailer"
                onChange={(event) => setNewTitle(event.target.value)}
              />
            )}
          </Field>
          <Field label="Project Root Path">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newRoot}
                placeholder="~/Videos/hornero-flagship-trailer"
                onChange={(event) => setNewRoot(event.target.value)}
              />
            )}
          </Field>
          <Field label="Aspect Ratio">
            {(control) => (
              <Select {...control} value={newAspect} onChange={(event) => setNewAspect(event.target.value)}>
                <option value="16:9">16:9 (Landscape master)</option>
                <option value="9:16">9:16 (Vertical short)</option>
                <option value="1:1">1:1 (Square social)</option>
              </Select>
            )}
          </Field>
          <Field label="Brand Profile ID (optional)">
            {(control) => (
              <TextInput {...control} mono value={newBrand} onChange={(event) => setNewBrand(event.target.value)} />
            )}
          </Field>
        </div>
        {createProject.isError ? <ErrorState title="Could not create project" error={createProject.error} /> : null}
      </Dialog>
    </div>
  );
}
