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
  Grid,
  KeyValue,
  LoadingState,
  Mono,
  PageHeader,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextInput,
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
  const projects = useMemo(() => {
    if (!projectId) return allProjects;
    const matched = allProjects.filter(
      (p) => p.id === projectId || p.title.toLowerCase().includes(projectId.toLowerCase()),
    );
    return matched.length > 0 ? matched : allProjects;
  }, [allProjects, projectId]);
  const [selectedId, setSelectedId] = useState<string>('');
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
    () => (Array.isArray(project?.operations) ? project.operations : []),
    [project?.operations],
  );

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newRoot, setNewRoot] = useState('');
  const [newAspect, setNewAspect] = useState('16:9');
  const [newBrand, setNewBrand] = useState('ulises');

  const [ingestRelPath, setIngestRelPath] = useState('');
  const [ingestRights, setIngestRights] = useState('authorized-capture');
  const [ingestOrigin, setIngestOrigin] = useState('');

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
  const [scanRoot, setScanRoot] = useState('');
  const [scanRights, setScanRights] = useState('first-party-oss');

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
  const discoveredAssets = Array.isArray(assetsQuery.data?.assets) ? assetsQuery.data.assets : [];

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
      await queryClient.invalidateQueries({ queryKey: qk.domain('creative') });
      pushReceipt({ tone: 'ok', title: `Indexed ${res.indexed} asset(s)` });
    },
  });

  const handoffToSocial = useMutation({
    mutationFn: () =>
      requireClient(client).createSocialCampaignFromCreative({
        workspace: workspace || undefined,
        creative_project_id: activeProjectId,
        platform: 'x',
        brand_id: project?.brand_id || 'ulises',
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('social') });
      pushReceipt({
        tone: 'ok',
        title: 'Created Social Studio draft from creative export',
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
        <Panel title="Projects" meta={`${projects.length} tracked`}>
          {projects.length === 0 ? (
            <EmptyState title="No creative projects yet.">
              Create a project to initialize `project.json` (schema v2) and track immutable sources, edits, renders, and
              QA receipts.
            </EmptyState>
          ) : (
            <div className={styles.projectList}>
              {projects.map((p) => (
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
          )}
        </Panel>

        {project ? (
          <Stack>
            <Panel
              title={project.title}
              meta={<Mono>{project.root_path}</Mono>}
              actions={
                <ButtonRow>
                  <Button
                    size="sm"
                    variant="secondary"
                    busy={handoffToSocial.isPending}
                    onClick={() => handoffToSocial.mutate()}
                  >
                    Handoff to Social
                  </Button>
                </ButtonRow>
              }
            >
              <KeyValue
                items={[
                  { label: 'Current stage', value: <StatusBadge tone="info" label={project.stage} /> },
                  { label: 'Aspect ratio', value: project.aspect_ratio || '16:9' },
                  { label: 'Target loudness', value: `${project.target_lufs} LUFS` },
                  { label: 'Brand', value: project.brand_id || 'Unlinked' },
                  { label: 'Sources', value: `${projectSources.length} immutable` },
                ]}
              />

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

            <Grid>
              <Panel title="Immutable Sources" meta={`${projectSources.length} locked`}>
                <form
                  className={styles.toolbar}
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (ingestRelPath.trim()) ingestSource.mutate();
                  }}
                >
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
                      <Select
                        {...control}
                        value={ingestRights}
                        onChange={(event) => setIngestRights(event.target.value)}
                      >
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
                  <Button
                    type="submit"
                    size="sm"
                    variant="primary"
                    busy={ingestSource.isPending}
                    disabled={!ingestRelPath.trim()}
                  >
                    Ingest Source
                  </Button>
                </form>

                {projectSources.length === 0 ? (
                  <p className={styles.notice}>No sources ingested yet.</p>
                ) : (
                  <ul className={styles.list}>
                    {projectSources.map((src) => (
                      <li key={src.id} className={styles.row}>
                        <div className={styles.rowMain}>
                          <span className={styles.rowTitle}>{src.rel_path}</span>
                          <span className={styles.rowDetail}>
                            sha256:{(src.sha256 ?? '').slice(0, 12)} · {src.size} B · {src.mime}
                          </span>
                        </div>
                        <StatusBadge tone={rightsTone(src.rights_status)} label={src.rights_status} />
                        <Button size="sm" variant="ghost" onClick={() => setPreviewRelPath(src.rel_path)}>
                          Preview
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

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

                {projectArtifacts.length > 0 ? (
                  <ul className={styles.list} aria-label="Project artifacts">
                    {projectArtifacts.map((art) => (
                      <li key={art.id} className={styles.row}>
                        <div className={styles.rowMain}>
                          <span className={styles.rowTitle}>{art.rel_path}</span>
                          <span className={styles.rowDetail}>{art.kind}</span>
                        </div>
                        <ButtonRow>
                          <Button size="sm" variant="ghost" onClick={() => setPreviewRelPath(art.rel_path)}>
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
                ) : null}
              </Panel>
            </Grid>

            <Panel title="Operation Log & Crash Resume History" meta={`${projectOperations.length} checkpoints`}>
              {projectOperations.length === 0 ? (
                <p className={styles.notice}>No operations logged yet.</p>
              ) : (
                <ul className={styles.list}>
                  {projectOperations
                    .slice(-8)
                    .reverse()
                    .map((op) => (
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
              )}
            </Panel>
          </Stack>
        ) : null}
      </div>

      <Panel title="Project-Aware FTS5 Asset Discovery & Provenance" meta="Indexed in store.v SQLite FTS5">
        <div className={styles.toolbar}>
          <Field label="Search FTS5 assets">
            {(control) => (
              <TextInput
                {...control}
                type="search"
                value={assetQuery}
                placeholder="Search title, tag, mime, path…"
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
          <Button
            size="sm"
            variant="secondary"
            busy={scanAssets.isPending}
            disabled={!scanRoot.trim() && !project?.root_path}
            onClick={() => scanAssets.mutate()}
          >
            Scan Directory
          </Button>
        </div>

        {assetsQuery.data ? (
          discoveredAssets.length === 0 ? (
            <p className={styles.notice}>No indexed creative assets match the current query.</p>
          ) : (
            <ul className={styles.list} aria-label="Discovered creative assets">
              {discoveredAssets.map((asset) => (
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
                  {project && asset.project_id === project.id ? (
                    <Button size="sm" variant="ghost" onClick={() => setPreviewRelPath(asset.rel_path)}>
                      Preview
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )
        ) : null}
      </Panel>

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
