import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router';
import { requireClient, useBackend } from '../../data/backend';
import { useFocusBridge } from '../../data/focus';
import { useBoardIssues } from '../../data/board';
import {
  useProjectGitCommit,
  useProjectGitDiff,
  useProjectGitLog,
  useProjectGitShow,
  useProjectGitStage,
  useProjectGitStatus,
  useProjectGitUnstage,
} from '../../data/projects';
import {
  useProjectSharing,
  useSharedFleets,
  useUpdateProjectSharing,
  type ProjectVisibility,
} from '../../data/enterprise';
import { useAttentionFeed, useFeedbackList, useProjectArtifacts, useProjectDetail } from '../../data/unified';
import {
  type ArtifactKind,
  type ArtifactRecord,
  type FeedbackItemRecord,
  type ProjectActivityPage,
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
  PageHeader,
  Pagination,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextArea,
  TextInput,
  usePagination,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { CommitGraph } from './CommitGraph';
import { parseUnifiedDiff } from '../code/syntaxHighlight';
import { buildSplitDiffRows } from '../focus/diffFileActions';
import { computeWordDiffPair, type WordDiffSegment } from '../focus/diffWord';
import CreativeView, { isPxlSourceFile } from '../creative/CreativeView';
import SocialView from '../social/SocialView';
import styles from './projects.module.css';

type WorkbenchTab =
  'overview' | 'engineering' | 'research' | 'creative' | 'social' | 'feedback' | 'artifacts' | 'goals' | 'access';

type FeedbackStatusFilter = 'all' | 'pending' | 'approved' | 'rejected';

const ARTIFACT_KINDS: readonly ArtifactKind[] = [
  'code_diff',
  'document',
  'research_report',
  'image',
  'svg',
  'video',
  'audio',
  'native_project',
  'storyboard',
  'diagram',
  'benchmark',
  'release_package',
  'social_draft',
  'publication_receipt',
  'qa_report',
];

function statusTone(status: string): Tone {
  if (status === 'approved' || status === 'resolved' || status === 'published') return 'ok';
  if (status === 'pending_review' || status === 'pending' || status === 'linked') return 'warn';
  if (status === 'rejected') return 'err';
  return 'idle';
}

function previewMediaKind(mime: string, relPath: string): 'image' | 'video' | 'audio' | 'other' {
  const m = mime.toLowerCase();
  const p = relPath.toLowerCase();
  if (m.startsWith('image/') || /\.(png|jpg|jpeg|webp|svg)$/i.test(p)) return 'image';
  if (m.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(p)) return 'video';
  if (m.startsWith('audio/') || /\.(wav|mp3|flac|ogg)$/i.test(p)) return 'audio';
  return 'other';
}

function stripLinePrefix(text: string): string {
  return text.startsWith('+') || text.startsWith('-') || text.startsWith(' ') ? text.slice(1) : text;
}

function renderDiffSegments(text: string, segments?: readonly WordDiffSegment[], kind?: 'added' | 'removed') {
  if (!text) return ' ';
  if (!segments || segments.length === 0 || !kind) return text;
  const prefix = text.startsWith('+') || text.startsWith('-') || text.startsWith(' ') ? text.slice(0, 1) : '';
  return (
    <>
      {prefix}
      {segments.map((seg, i) =>
        seg.emphasized ? (
          <span key={i} className={styles.diffWordEmph} data-change={kind}>
            {seg.text}
          </span>
        ) : (
          seg.text
        ),
      )}
    </>
  );
}

function ColoredDiffViewer({ diff }: { diff: string; path?: string }) {
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');
  const [wrapLines, setWrapLines] = useState(false);
  const [hideWhitespace, setHideWhitespace] = useState(false);

  const effectiveDiff = useMemo(() => {
    if (!hideWhitespace) return diff;
    const raw = diff.split('\n');
    const out: string[] = [];
    for (let i = 0; i < raw.length; i += 1) {
      const a = raw[i] ?? '';
      const b = raw[i + 1] ?? '';
      if (
        a.startsWith('-') &&
        !a.startsWith('---') &&
        b.startsWith('+') &&
        !b.startsWith('+++') &&
        stripLinePrefix(a).replace(/\s+/g, '') === stripLinePrefix(b).replace(/\s+/g, '')
      ) {
        out.push(` ${stripLinePrefix(b)}`);
        i += 1;
        continue;
      }
      out.push(a);
    }
    return out.join('\n');
  }, [diff, hideWhitespace]);

  const lines = useMemo(() => parseUnifiedDiff(effectiveDiff), [effectiveDiff]);
  const splitRows = useMemo(() => buildSplitDiffRows(effectiveDiff), [effectiveDiff]);

  const wordMap = useMemo(() => {
    const map = new Map<number, { segments: readonly WordDiffSegment[]; kind: 'added' | 'removed' }>();
    for (let i = 0; i < lines.length - 1; i += 1) {
      const a = lines[i];
      const b = lines[i + 1];
      if (a?.kind === 'del' && b?.kind === 'add') {
        const pair = computeWordDiffPair(stripLinePrefix(a.text), stripLinePrefix(b.text));
        map.set(i, { segments: pair.removed, kind: 'removed' });
        map.set(i + 1, { segments: pair.added, kind: 'added' });
      }
    }
    return map;
  }, [lines]);

  if (!diff.trim() || lines.length === 0) {
    return <pre className={styles.diffPre}>(no diff output)</pre>;
  }

  return (
    <div
      className={styles.diffSurface}
      data-wrap={wrapLines || undefined}
      role="region"
      aria-label="Unified diff output"
    >
      <div className={styles.diffControlsBar}>
        <Button size="sm" variant="ghost" aria-pressed={layout === 'unified'} onClick={() => setLayout('unified')}>
          Unified
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={layout === 'split'} onClick={() => setLayout('split')}>
          Split
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={wrapLines} onClick={() => setWrapLines((w) => !w)}>
          Wrap lines
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={hideWhitespace} onClick={() => setHideWhitespace((w) => !w)}>
          Hide whitespace
        </Button>
      </div>
      {layout === 'split'
        ? splitRows.map((row, idx) => {
            if (row.kind === 'hunk') {
              return (
                <div key={`h-${idx}`} className={styles.diffLine} data-kind="hunk">
                  <span className={styles.diffLineNum} />
                  <span className={styles.diffLineNum} />
                  <span className={styles.diffLineText}>{row.header}</span>
                </div>
              );
            }
            const pair =
              row.left?.kind === 'removed' && row.right?.kind === 'added'
                ? computeWordDiffPair(stripLinePrefix(row.left.text), stripLinePrefix(row.right.text))
                : null;
            return (
              <div key={`r-${idx}`} className={styles.splitDiffRow}>
                <div className={styles.splitDiffLine} data-kind={row.left?.kind === 'removed' ? 'del' : row.left?.kind}>
                  <span className={styles.diffLineNum}>{row.left?.oldLine ?? ''}</span>
                  <span className={styles.diffLineText}>
                    {row.left ? renderDiffSegments(row.left.text, pair?.removed, 'removed') : ' '}
                  </span>
                </div>
                <div className={styles.splitDiffLine} data-kind={row.right?.kind === 'added' ? 'add' : row.right?.kind}>
                  <span className={styles.diffLineNum}>{row.right?.newLine ?? ''}</span>
                  <span className={styles.diffLineText}>
                    {row.right ? renderDiffSegments(row.right.text, pair?.added, 'added') : ' '}
                  </span>
                </div>
              </div>
            );
          })
        : lines.map((line, index) => {
            const word = wordMap.get(index);
            return (
              <div key={index} className={styles.diffLine} data-kind={line.kind}>
                <span className={styles.diffLineNum}>{line.oldLine ?? ''}</span>
                <span className={styles.diffLineNum}>{line.newLine ?? ''}</span>
                <span className={styles.diffLineText}>{renderDiffSegments(line.text, word?.segments, word?.kind)}</span>
              </div>
            );
          })}
    </div>
  );
}

function ProjectSharingPanel({ projectId }: { projectId: string }) {
  const { push: pushReceipt } = useReceipts();
  const sharingQuery = useProjectSharing(projectId);
  const fleetsQuery = useSharedFleets();
  const updateSharing = useUpdateProjectSharing(projectId);
  const current = sharingQuery.data?.sharing;
  const [visibility, setVisibility] = useState<ProjectVisibility | null>(null);
  const [teamIdsInput, setTeamIdsInput] = useState<string | null>(null);
  const [userIdsInput, setUserIdsInput] = useState<string | null>(null);
  const [defaultFleetId, setDefaultFleetId] = useState<string | null>(null);

  const effectiveVis = visibility ?? current?.visibility ?? 'private';
  const effectiveTeams = teamIdsInput ?? (current?.shared_team_ids ?? []).join(', ');
  const effectiveUsers = userIdsInput ?? (current?.shared_user_ids ?? []).join(', ');
  const effectiveFleet = defaultFleetId ?? current?.default_fleet_id ?? '';
  const fleets = fleetsQuery.data?.fleets ?? [];

  const handleSaveSharing = async () => {
    try {
      await updateSharing.mutateAsync({
        visibility: effectiveVis,
        shared_team_ids: effectiveTeams
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        shared_user_ids: effectiveUsers
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        default_fleet_id: effectiveFleet || undefined,
      });
      pushReceipt({
        tone: 'ok',
        title: 'Updated project sharing policy',
        detail: `${projectId} (${effectiveVis})`,
      });
    } catch (err) {
      pushReceipt({
        tone: 'err',
        title: 'Could not update project sharing',
        detail: err instanceof Error ? err.message : 'Sharing API unavailable.',
      });
    }
  };

  return (
    <Panel
      title="Sharing & Access"
      meta={current ? `${current.visibility} · org:${current.org_id || 'default'}` : 'Team & Org RBAC'}
      actions={
        <Button size="sm" variant="primary" busy={updateSharing.isPending} onClick={() => void handleSaveSharing()}>
          Save Sharing
        </Button>
      }
    >
      <div className={styles.formGrid}>
        <Field label="Access visibility">
          {(control) => (
            <Select
              {...control}
              value={effectiveVis}
              onChange={(e) => setVisibility(e.target.value as ProjectVisibility)}
            >
              <option value="private">Private (owner &amp; explicit shares only)</option>
              <option value="team">Team (shared teams only)</option>
              <option value="org">Organization (all org members)</option>
              <option value="public">Public</option>
            </Select>
          )}
        </Field>
        <Field label="Default shared fleet / squad">
          {(control) => (
            <Select {...control} value={effectiveFleet} onChange={(e) => setDefaultFleetId(e.target.value)}>
              <option value="">None</option>
              {fleets.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} ({f.handoff_mode})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label="Shared team IDs (csv)">
          {(control) => (
            <TextInput
              {...control}
              mono
              value={effectiveTeams}
              placeholder="team-platform, team-qa"
              onChange={(e) => setTeamIdsInput(e.target.value)}
            />
          )}
        </Field>
        <Field label="Explicit user IDs / guests (csv)">
          {(control) => (
            <TextInput
              {...control}
              mono
              value={effectiveUsers}
              placeholder="usr_alice, usr_bob"
              onChange={(e) => setUserIdsInput(e.target.value)}
            />
          )}
        </Field>
      </div>
    </Panel>
  );
}

export default function ProjectWorkbench() {
  const { id = '' } = useParams();
  const projectId = decodeURIComponent(id);
  const { backend, client } = useBackend();
  const focusBridge = useFocusBridge();
  const { context, setContext, href } = useSessionContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push: pushReceipt } = useReceipts();
  const workspace = context.workspace || backend?.harness?.path || '';

  const [tab, setTab] = useState<WorkbenchTab>('overview');

  const detailQuery = useProjectDetail(projectId, workspace);
  const project = detailQuery.data?.project;

  const attentionQuery = useAttentionFeed({ project_id: projectId, status: 'pending' });
  const attentionItems = Array.isArray(attentionQuery.data?.items) ? attentionQuery.data.items : [];

  const hasListProjectActivity = typeof client?.listProjectActivity === 'function';
  const activityQuery = useQuery<ProjectActivityPage>({
    queryKey: qk.projects.activity(projectId),
    queryFn: () => requireClient(client).listProjectActivity(projectId, { limit: 10 }),
    enabled: client !== null && hasListProjectActivity && projectId.trim().length > 0 && tab === 'overview',
    staleTime: 5_000,
    retry: false,
  });
  const activityItems = Array.isArray(activityQuery.data?.items) ? activityQuery.data.items : [];

  const boardIssuesQuery = useBoardIssues({
    project_id: projectId,
    enabled: typeof client?.listBoardIssues === 'function' && projectId.trim().length > 0 && tab === 'overview',
  });
  const boardIssues = Array.isArray(boardIssuesQuery.data?.issues) ? boardIssuesQuery.data.issues : [];

  // --- Engineering git tab ---
  const repositories = Array.isArray(project?.repositories) ? project.repositories : [];
  const directories = Array.isArray(project?.directories) ? project.directories : [];
  const repoCount = repositories.length;
  const [selectedRepoState, setSelectedRepoState] = useState<{ projectId: string; repo: string }>({
    projectId,
    repo: '',
  });
  const rawSelectedRepo = selectedRepoState.projectId === projectId ? selectedRepoState.repo : '';
  const selectedRepo = repositories.find((r) => r.name === rawSelectedRepo)?.name ?? repositories[0]?.name ?? '';
  const activeRepo = selectedRepo || undefined;
  const activeRepoSpec = repositories.find((r) => r.name === selectedRepo) ?? repositories[0];

  const [diffSelection, setDiffSelection] = useState<{
    projectId: string;
    repo: string;
    path: string;
    staged: boolean;
  }>({ projectId, repo: '', path: '', staged: false });
  const diffPath =
    diffSelection.projectId === projectId && diffSelection.repo === selectedRepo ? diffSelection.path : '';
  const diffStaged =
    diffSelection.projectId === projectId && diffSelection.repo === selectedRepo ? diffSelection.staged : false;

  const [diffCompareScope, setDiffCompareScope] = useState<'working' | 'merge-base'>('working');
  const [commitSelection, setCommitSelection] = useState<{ projectId: string; repo: string; hash: string }>({
    projectId,
    repo: '',
    hash: '',
  });
  const selectedCommitHash =
    commitSelection.projectId === projectId && commitSelection.repo === selectedRepo ? commitSelection.hash : '';

  const gitStatusQuery = useProjectGitStatus(workspace, projectId, activeRepo, { enabled: repoCount > 0 });
  const diffQuery = useProjectGitDiff(workspace, projectId, diffPath, diffStaged, activeRepo, diffCompareScope, {
    enabled: repoCount > 0,
  });
  const gitLogQuery = useProjectGitLog(workspace, projectId, activeRepo, 25, {
    enabled: repoCount > 0 && tab === 'engineering',
  });
  const gitShowQuery = useProjectGitShow(workspace, projectId, selectedCommitHash, activeRepo, {
    enabled: repoCount > 0 && tab === 'engineering',
  });
  const stageMutation = useProjectGitStage(workspace, projectId, activeRepo);
  const unstageMutation = useProjectGitUnstage(workspace, projectId, activeRepo);
  const commitMutation = useProjectGitCommit(workspace, projectId, activeRepo);
  const [commitMessage, setCommitMessage] = useState('');
  const [gitFileFilter, setGitFileFilter] = useState('');

  // --- Research & Memory ---
  const [memorySearch, setMemorySearch] = useState('');
  const memoryQuery = useQuery({
    queryKey: qk.memory.list({ workspace, project: projectId }),
    queryFn: () => requireClient(client).listMemory({ workspace: workspace || undefined }),
    enabled: client !== null && tab === 'research',
    retry: false,
  });

  // --- Clean-Slate Opt-In Project Memory ---
  const [projectMemorySearch, setProjectMemorySearch] = useState('');
  const [newMemTitle, setNewMemTitle] = useState('');
  const [newMemKind, setNewMemKind] = useState('note');
  const [newMemBody, setNewMemBody] = useState('');
  const [newMemPinned, setNewMemPinned] = useState(false);
  const [memorySettingsOverride, setMemorySettingsOverride] = useState<{
    memory_enabled?: boolean;
    memory_file_sync?: boolean;
    synced_path?: string;
  }>({});

  const effectiveMemoryEnabled = memorySettingsOverride.memory_enabled ?? Boolean(project?.memory_enabled);
  const effectiveMemoryFileSync = memorySettingsOverride.memory_file_sync ?? Boolean(project?.memory_file_sync);

  const projectMemoriesQuery = useQuery({
    queryKey: ['veasel', 'project-memories', projectId, projectMemorySearch.trim()],
    queryFn: () => {
      const api = requireClient(client);
      const q = projectMemorySearch.trim();
      return q ? api.searchProjectMemories(projectId, q) : api.listProjectMemories(projectId);
    },
    enabled: client !== null && tab === 'research',
    retry: false,
  });

  const updateMemorySettingsMutation = useMutation({
    mutationFn: (input: { memory_enabled?: boolean; memory_file_sync?: boolean }) =>
      requireClient(client).updateProjectMemorySettings(projectId, input),
    onSuccess: async (res) => {
      setMemorySettingsOverride({
        memory_enabled: res.memory_enabled,
        memory_file_sync: res.memory_file_sync,
        synced_path: res.synced_path,
      });
      await queryClient.invalidateQueries({ queryKey: qk.domain('projects') });
      pushReceipt({
        tone: 'ok',
        title: res.memory_file_sync
          ? `Project memory updated (synced to ${res.synced_path || '.veasel/memory.md'})`
          : 'Project memory settings updated',
      });
    },
  });

  const createProjectMemoryMutation = useMutation({
    mutationFn: () =>
      requireClient(client).createProjectMemory(projectId, {
        title: newMemTitle.trim(),
        kind: newMemKind,
        body_md: newMemBody.trim(),
        pinned: newMemPinned,
      }),
    onSuccess: async () => {
      setNewMemTitle('');
      setNewMemBody('');
      setNewMemPinned(false);
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'project-memories', projectId] });
      pushReceipt({ tone: 'ok', title: 'Saved curated project memory' });
    },
  });

  const deleteProjectMemoryMutation = useMutation({
    mutationFn: (memoryId: string) => requireClient(client).deleteProjectMemory(projectId, memoryId),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'project-memories', projectId] });
      pushReceipt({ tone: 'ok', title: 'Deleted project memory' });
    },
  });

  // --- Artifacts tab ---
  const [artifactKindFilter, setArtifactKindFilter] = useState('');
  const [artifactSearch, setArtifactSearch] = useState('');
  const artifactsQuery = useProjectArtifacts(projectId, {
    kind: artifactKindFilter || undefined,
    q: artifactSearch.trim() || undefined,
  });
  const artifacts = useMemo(
    () => (Array.isArray(artifactsQuery.data?.artifacts) ? artifactsQuery.data.artifacts : []),
    [artifactsQuery.data?.artifacts],
  );
  const [selectedArtifact, setSelectedArtifact] = useState<ArtifactRecord | null>(null);
  const [nativeNotice, setNativeNotice] = useState<string | null>(null);

  const [newArtTitle, setNewArtTitle] = useState('');
  const [newArtKind, setNewArtKind] = useState<ArtifactKind>('research_report');
  const [newArtPath, setNewArtPath] = useState('');
  const [registerArtifactOpen, setRegisterArtifactOpen] = useState(false);
  const createArtifact = useMutation({
    mutationFn: () =>
      requireClient(client).upsertProjectArtifact(projectId, {
        title: newArtTitle.trim(),
        kind: newArtKind,
        rel_path: newArtPath.trim(),
        abs_path: newArtPath.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('artifacts') });
      setNewArtTitle('');
      setNewArtPath('');
      setRegisterArtifactOpen(false);
      pushReceipt({ tone: 'ok', title: 'Registered project artifact' });
    },
  });

  // --- Feedback & Growth tab ---
  const feedbackQuery = useFeedbackList({ project_id: projectId });
  const feedbackItems = useMemo(
    () => (Array.isArray(feedbackQuery.data?.items) ? feedbackQuery.data.items : []),
    [feedbackQuery.data?.items],
  );
  const [fbSource, setFbSource] = useState('youtube_comment');
  const [fbAuthor, setFbAuthor] = useState('');
  const [fbBody, setFbBody] = useState('');
  const [fbNote, setFbNote] = useState('');
  const [fbStatusFilter, setFbStatusFilter] = useState<FeedbackStatusFilter>('all');
  const [fbSearch, setFbSearch] = useState('');

  const ingestFeedback = useMutation({
    mutationFn: () =>
      requireClient(client).ingestFeedback({
        project_id: projectId,
        source: fbSource,
        author: fbAuthor.trim() || '@community',
        body: fbBody.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('feedback') });
      await queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
      setFbBody('');
      pushReceipt({ tone: 'ok', title: 'Feedback ingested & classified' });
    },
  });

  const decideFeedback = useMutation({
    mutationFn: ({ fid, decision }: { fid: string; decision: 'approve' | 'reject' }) =>
      requireClient(client).decideFeedback(fid, {
        decision,
        note: fbNote.trim() || undefined,
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('feedback') });
      await queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
      pushReceipt({ tone: 'info', title: `Feedback ${res.item.status}`, detail: res.item.classification });
    },
  });

  const draftFollowup = useMutation({
    mutationFn: (fid: string) =>
      requireClient(client).draftFeedbackFollowup(fid, {
        workspace: workspace || undefined,
        release_ref: project?.name,
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('feedback') });
      await queryClient.invalidateQueries({ queryKey: qk.domain('social') });
      pushReceipt({
        tone: 'ok',
        title: 'Created social follow-up draft',
        detail: res.draft.id,
      });
    },
  });

  // --- Goals & Intents tab ---
  const intentsQuery = useQuery({
    queryKey: qk.intents.list(workspace),
    queryFn: () => requireClient(client).listIntents(workspace || undefined),
    enabled: client !== null,
    retry: false,
  });
  const projectIntents = useMemo(() => {
    const all = Array.isArray(intentsQuery.data?.intents) ? intentsQuery.data.intents : [];
    const linked = new Set(Array.isArray(project?.intent_ids) ? project.intent_ids : []);
    return all.filter(
      (i) =>
        linked.has(i.id) ||
        (typeof i.scope === 'string' &&
          (i.scope.includes(projectId) || (project?.name ? i.scope.includes(project.name) : false))),
    );
  }, [intentsQuery.data, project, projectId]);

  const [intentTitle, setIntentTitle] = useState('');
  const [intentSpec, setIntentSpec] = useState('');
  const createIntent = useMutation({
    mutationFn: () =>
      requireClient(client).createIntent({
        title: intentTitle.trim(),
        kind: project?.kind === 'creative' ? 'creative' : 'goal',
        scope: `project:${projectId}`,
        priority: 70,
        natural_language_spec: intentSpec.trim(),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('intents') });
      setIntentTitle('');
      setIntentSpec('');
      pushReceipt({ tone: 'ok', title: 'Added project intent' });
    },
  });

  // --- Overview settings patch ---
  const updateProjectMutation = useMutation({
    mutationFn: (patch: { public_visibility?: string; social_enabled?: boolean }) =>
      requireClient(client).updateProject(projectId, patch),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('projects') });
      pushReceipt({ tone: 'ok', title: 'Project updated' });
    },
  });

  // --- Git Graph, Push, and Create PR via active project Focus session ---
  const sessionListQuery = useQuery({
    queryKey: ['projects', projectId, 'focus-threads'],
    queryFn: async () => (focusBridge ? await focusBridge.listThreads() : []),
    enabled: Boolean(focusBridge && tab === 'engineering'),
    staleTime: 15_000,
    retry: false,
  });
  const activeSessionId = useMemo(() => {
    const list = sessionListQuery.data ?? [];
    const targetPath = (activeRepoSpec?.path || project?.target || '').replace(/\/+$/, '');
    const match =
      list.find((t) => targetPath && t.cwd.replace(/\/+$/, '') === targetPath) ??
      list.find((t) => project?.name && t.projectName === project.name);
    return match?.id ?? '';
  }, [activeRepoSpec?.path, project?.name, project?.target, sessionListQuery.data]);

  const gitGraphQuery = useQuery({
    queryKey: ['projects', projectId, 'git-graph', activeSessionId],
    queryFn: async () => {
      if (!focusBridge?.gitGraph || !activeSessionId) return [];
      const res = await focusBridge.gitGraph(activeSessionId, 30);
      return res.ok ? res.value : [];
    },
    enabled: Boolean(
      activeSessionId && typeof focusBridge?.gitGraph === 'function' && tab === 'engineering' && repoCount > 0,
    ),
    retry: false,
  });

  const [pushConfirmOpen, setPushConfirmOpen] = useState(false);
  const [pushConfirmKind, setPushConfirmKind] = useState<'push_hooks' | 'default_branch' | null>(null);
  const [pushConfirmedHooks, setPushConfirmedHooks] = useState(false);
  const [pushConfirmedDefault, setPushConfirmedDefault] = useState(false);
  const [pushWarningText, setPushWarningText] = useState('');
  const [prDialogOpen, setPrDialogOpen] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prBase, setPrBase] = useState('main');
  const [prDraft, setPrDraft] = useState(false);

  const pushMutation = useMutation({
    mutationFn: async (confirmStep: boolean) => {
      if (!focusBridge?.gitPush || !activeSessionId) {
        throw new Error('Open a session in this project repository to push from Workbench.');
      }
      const confirmDefault = confirmStep
        ? pushConfirmedDefault || pushConfirmKind === 'default_branch' || pushConfirmKind === null
        : false;
      const confirmHooks = confirmStep ? pushConfirmedHooks || pushConfirmKind === 'push_hooks' : false;
      if (confirmStep) {
        setPushConfirmedDefault(confirmDefault);
        setPushConfirmedHooks(confirmHooks);
      } else {
        setPushConfirmedDefault(false);
        setPushConfirmedHooks(false);
        setPushConfirmKind(null);
      }
      const res = await focusBridge.gitPush(activeSessionId, {
        branch: gitStatusQuery.data?.branch || undefined,
        confirmDefaultBranch: confirmDefault,
        ...(confirmHooks ? { confirmPushHooks: true } : {}),
      });
      if (!res.ok) throw new Error(res.error);
      return { res: res.value, confirmDefault, confirmHooks };
    },
    onSuccess: ({ res, confirmDefault, confirmHooks }) => {
      if (res.requiresConfirmation) {
        const kind =
          res.confirmationKind ??
          (res.prePushHookOutput?.includes('push_hooks_confirmation_required') ? 'push_hooks' : 'default_branch');
        if ((kind === 'push_hooks' && !confirmHooks) || (kind === 'default_branch' && !confirmDefault)) {
          setPushConfirmKind(kind);
          setPushWarningText(
            res.prePushHookOutput ||
              `Confirm pushing directly to ${res.branch || gitStatusQuery.data?.branch || 'default branch'}.`,
          );
          setPushConfirmOpen(true);
          return;
        }
      }
      setPushConfirmOpen(false);
      setPushConfirmKind(null);
      pushReceipt({ tone: 'ok', title: `Pushed ${res.branch || 'branch'}`, detail: res.detail || res.output });
    },
    onError: (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      const isHooks = msg.includes('push_hooks_confirmation_required');
      const isDefault = msg.includes('default_branch_push_confirmation_required');
      if (isHooks || isDefault) {
        setPushConfirmKind(isHooks ? 'push_hooks' : 'default_branch');
        setPushWarningText(msg);
        setPushConfirmOpen(true);
        return;
      }
      pushReceipt({ tone: 'err', title: 'Git push failed', detail: msg });
    },
  });

  const createPrMutation = useMutation({
    mutationFn: async () => {
      if (!focusBridge?.gitCreatePr || !activeSessionId) {
        throw new Error('Open a session in this project repository to create a PR.');
      }
      const res = await focusBridge.gitCreatePr(activeSessionId, {
        title: prTitle.trim(),
        body: prBody.trim(),
        base: prBase.trim() || 'main',
        draft: prDraft,
      });
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    onSuccess: (res) => {
      setPrDialogOpen(false);
      pushReceipt({
        tone: 'ok',
        title: res.number ? `Opened PR #${res.number}` : 'Pull request created',
        detail: res.url || res.title,
      });
    },
    onError: (err) => {
      pushReceipt({ tone: 'err', title: 'Create PR failed', detail: err instanceof Error ? err.message : String(err) });
    },
  });

  const projectMemories = useMemo(
    () => (Array.isArray(projectMemoriesQuery.data?.memories) ? projectMemoriesQuery.data.memories : []),
    [projectMemoriesQuery.data],
  );
  const filteredWorkspaceMemory = useMemo(() => {
    const entries = Array.isArray(memoryQuery.data?.entries) ? memoryQuery.data.entries : [];
    const q = memorySearch.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => (e.title ?? '').toLowerCase().includes(q) || (e.body ?? '').toLowerCase().includes(q));
  }, [memoryQuery.data, memorySearch]);

  const researchArtifacts = useMemo(
    () => artifacts.filter((a) => a.kind === 'research_report' || a.kind === 'document' || a.kind === 'benchmark'),
    [artifacts],
  );

  const feedbackCounts = useMemo(() => {
    let pending = 0;
    let approved = 0;
    let rejected = 0;
    for (const item of feedbackItems) {
      if (item.status === 'pending_review' || item.status === 'pending') pending += 1;
      else if (item.status === 'approved' || item.status === 'linked' || item.status === 'resolved') approved += 1;
      else if (item.status === 'rejected') rejected += 1;
    }
    return { all: feedbackItems.length, pending, approved, rejected };
  }, [feedbackItems]);

  const filteredFeedbackItems = useMemo(() => {
    const q = fbSearch.trim().toLowerCase();
    return feedbackItems.filter((item) => {
      if (fbStatusFilter === 'pending' && item.status !== 'pending_review' && item.status !== 'pending') return false;
      if (
        fbStatusFilter === 'approved' &&
        item.status !== 'approved' &&
        item.status !== 'linked' &&
        item.status !== 'resolved'
      ) {
        return false;
      }
      if (fbStatusFilter === 'rejected' && item.status !== 'rejected') return false;
      if (!q) return true;
      return `${item.author ?? ''} ${item.source ?? ''} ${item.classification ?? ''} ${item.sanitized_payload ?? ''} ${item.raw_summary ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [fbSearch, fbStatusFilter, feedbackItems]);

  const attentionPagination = usePagination(attentionItems, 5, projectId);
  const activityPagination = usePagination(activityItems, 6, projectId);
  const boardIssuesPagination = usePagination(boardIssues, 6, projectId);
  const projectMemoriesPagination = usePagination(projectMemories, 6, `${projectId}:${projectMemorySearch}`);
  const workspaceMemoryPagination = usePagination(filteredWorkspaceMemory, 8, `${projectId}:${memorySearch}`);
  const researchArtifactsPagination = usePagination(researchArtifacts, 6, projectId);
  const feedbackPagination = usePagination(filteredFeedbackItems, 6, `${projectId}:${fbStatusFilter}:${fbSearch}`);
  const artifactsPagination = usePagination(artifacts, 8, `${projectId}:${artifactKindFilter}:${artifactSearch}`);
  const intentsPagination = usePagination(projectIntents, 6, projectId);

  const handleOpenArtifactNative = async (artifact: ArtifactRecord) => {
    setNativeNotice(null);
    const targetPath = artifact.abs_path || artifact.rel_path;
    if (isPxlSourceFile(targetPath)) {
      navigate(href('/code', { file: targetPath, project: projectId }));
      return;
    }
    const openPath = window.atk?.openPath;
    if (openPath && targetPath) {
      const ok = await openPath(targetPath).catch(() => false);
      setNativeNotice(
        ok
          ? `Opened ${artifact.rel_path} in native application.`
          : `Native launcher could not open ${artifact.rel_path}.`,
      );
      return;
    }
    setNativeNotice(`Native open requires Veasel Desktop (${targetPath}).`);
  };

  if (detailQuery.isPending) {
    return (
      <div className={styles.projects}>
        <Skeleton variant="line" width="35%" height={24} label={`Loading project ${projectId}`} />
        <Skeleton variant="card" height={140} />
      </div>
    );
  }
  if (detailQuery.isError || !project) {
    return (
      <div className={styles.projects}>
        <PageHeader
          eyebrow="Project Workbench"
          title={projectId || 'Project'}
          actions={
            <Button size="sm" onClick={() => navigate(href('/projects'))}>
              Back to Projects
            </Button>
          }
        />
        <ErrorState
          title="Could not load project"
          error={detailQuery.error ?? new Error('Project not found')}
          onRetry={() => void detailQuery.refetch()}
        />
      </div>
    );
  }

  return (
    <div className={styles.projects}>
      <PageHeader
        eyebrow={`Project Workbench · ${project.kind}`}
        title={project.name}
        lede={
          repoCount === 0
            ? '0-repo non-git project combining authorized directories, artifacts, creative production, feedback triage, and goals.'
            : `${repoCount} linked ${repoCount === 1 ? 'repository' : 'repositories'} · unified engineering, research, creative, distribution, and feedback.`
        }
        actions={
          <ButtonRow>
            <StatusBadge
              tone={project.public_visibility === 'public' ? 'ok' : 'idle'}
              label={project.public_visibility || 'private'}
            />
            <StatusBadge
              tone={repoCount === 0 ? 'info' : 'ok'}
              label={repoCount === 0 ? '0 repos · Non-Git' : `${repoCount} repo${repoCount === 1 ? '' : 's'}`}
            />
            <Button
              size="sm"
              onClick={() => {
                setContext({ project: projectId });
                navigate(href('/focus', { project: projectId }));
              }}
            >
              Start Focus Session
            </Button>
            {repoCount > 0 ? (
              <Button size="sm" onClick={() => navigate(href('/code', { project: projectId }))}>
                Open /code
              </Button>
            ) : null}
          </ButtonRow>
        }
      />

      <div className={styles.tabBar} role="tablist" aria-label="Project workbench sections">
        {(
          [
            ['overview', 'Overview'],
            ['engineering', `Engineering (${repoCount})`],
            ['research', 'Research & Knowledge'],
            ['creative', 'Creative Production'],
            ['social', 'Distribution & Social'],
            ['feedback', `Feedback & Growth (${feedbackItems.length})`],
            ['artifacts', `Artifacts (${artifacts.length})`],
            ['goals', `Goals & Intents (${projectIntents.length})`],
            ['access', 'Access'],
          ] as const
        ).map(([idKey, label]) => (
          <button
            key={idKey}
            type="button"
            role="tab"
            aria-selected={tab === idKey}
            className={styles.tabBtn}
            onClick={() => setTab(idKey)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' ? (
        <Stack>
          <div className={styles.columns}>
            <Panel title="Project Profile & Policy" meta={project.id}>
              <div className={styles.list}>
                <KeyValue
                  items={[
                    { label: 'Kind', value: project.kind },
                    { label: 'Visibility', value: project.public_visibility },
                    { label: 'Social enabled', value: String(project.social_enabled) },
                    { label: 'Repositories', value: String(repoCount) },
                    { label: 'Directories', value: String(directories.length) },
                    { label: 'Primary target', value: project.target || 'None', mono: Boolean(project.target) },
                    { label: 'Brand ID', value: project.brand_id || 'None' },
                  ]}
                />
                <ButtonRow>
                  <Button
                    size="sm"
                    onClick={() =>
                      updateProjectMutation.mutate({
                        social_enabled: !project.social_enabled,
                        public_visibility: !project.social_enabled ? 'public' : project.public_visibility,
                      })
                    }
                  >
                    {project.social_enabled ? 'Disable Social' : 'Enable Social (Public)'}
                  </Button>
                </ButtonRow>
              </div>
            </Panel>

            <Panel title="Project Attention Items" meta={`${attentionItems.length} pending`}>
              {attentionItems.length === 0 ? (
                <EmptyState title="No pending approvals for this project.">
                  Pending edits, creative QA checks, social publish reviews, and feedback proposals appear here and in
                  Mission Control.
                </EmptyState>
              ) : (
                <>
                  <ul className={styles.list}>
                    {attentionPagination.pageItems.map((item) => (
                      <li key={item.id} className={styles.card}>
                        <div className={styles.cardHeader}>
                          <strong>{item.title}</strong>
                          <StatusBadge tone="warn" label={item.kind} />
                        </div>
                        <p className={styles.notice}>{item.summary}</p>
                        <Button size="sm" onClick={() => navigate(href('/mission-control'))}>
                          Review in Mission Control
                        </Button>
                      </li>
                    ))}
                  </ul>
                  <Pagination
                    pagination={attentionPagination}
                    label="Project attention"
                    itemName="item"
                    itemNamePlural="items"
                    compact
                  />
                </>
              )}
            </Panel>
          </div>

          <div className={styles.columns}>
            <Panel title="Linked Repositories" meta={`${repoCount} ${repoCount === 1 ? 'repository' : 'repositories'}`}>
              {repoCount === 0 ? (
                <EmptyState title="No Git repositories linked to this project." />
              ) : (
                <ul className={styles.list}>
                  {repositories.map((repo) => (
                    <li key={repo.id || repo.path || repo.name} className={styles.card}>
                      <div className={styles.cardHeader}>
                        <strong>{repo.name}</strong>
                        <ButtonRow>
                          {repo.default_branch ? <StatusBadge tone="info" label={repo.default_branch} /> : null}
                          <Button
                            size="sm"
                            onClick={() => {
                              setSelectedRepoState({ projectId, repo: repo.name });
                              setTab('engineering');
                            }}
                          >
                            Inspect Git
                          </Button>
                        </ButtonRow>
                      </div>
                      <span className={styles.meta}>{repo.path}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>

            <Panel
              title="Linked Directories"
              meta={`${directories.length} ${directories.length === 1 ? 'directory' : 'directories'}`}
            >
              {directories.length === 0 ? (
                <EmptyState title="No linked directories for this project." />
              ) : (
                <ul className={styles.list}>
                  {directories.map((dir) => (
                    <li key={dir} className={styles.card}>
                      <span className={styles.meta}>{dir}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <Panel
            title="Project Activity & Board"
            meta={`${activityItems.length} recent ${activityItems.length === 1 ? 'event' : 'events'} · ${boardIssues.length} board ${boardIssues.length === 1 ? 'issue' : 'issues'}`}
            actions={
              <Button
                size="sm"
                variant="secondary"
                onClick={() => navigate(href('/mission-control', { tab: 'board' }))}
              >
                Open Ops Board
              </Button>
            }
          >
            <div className={styles.columns}>
              <div className={styles.list}>
                <span className={styles.meta}>Recent Activity Replay</span>
                {activityQuery.isLoading ? (
                  <Skeleton variant="row" />
                ) : activityItems.length === 0 ? (
                  <EmptyState title="No activity replay entries recorded for this project yet." />
                ) : (
                  <>
                    <ul className={styles.list}>
                      {activityPagination.pageItems.map((item) => (
                        <li key={item.id} className={styles.card}>
                          <div className={styles.cardHeader}>
                            <strong>{item.title}</strong>
                            <StatusBadge tone="info" label={item.event_kind} />
                          </div>
                          {item.summary ? <p className={styles.notice}>{item.summary}</p> : null}
                          <span className={styles.meta}>{item.created_at}</span>
                        </li>
                      ))}
                    </ul>
                    <Pagination
                      pagination={activityPagination}
                      label="Recent activity"
                      itemName="event"
                      itemNamePlural="events"
                      compact
                    />
                  </>
                )}
              </div>

              <div className={styles.list}>
                <span className={styles.meta}>Project Board Issues</span>
                {boardIssuesQuery.isLoading ? (
                  <Skeleton variant="row" />
                ) : boardIssues.length === 0 ? (
                  <EmptyState title="No board issues linked to this project yet." />
                ) : (
                  <>
                    <ul className={styles.list}>
                      {boardIssuesPagination.pageItems.map((issue) => (
                        <li key={issue.id} className={styles.card}>
                          <div className={styles.cardHeader}>
                            <strong>{issue.title}</strong>
                            <ButtonRow>
                              <StatusBadge tone={statusTone(issue.status)} label={issue.status.replace('_', ' ')} />
                              <StatusBadge
                                tone={issue.priority === 'urgent' || issue.priority === 'high' ? 'warn' : 'idle'}
                                label={issue.priority}
                              />
                            </ButtonRow>
                          </div>
                          <div className={styles.splitMetaRow}>
                            <span className={styles.meta}>
                              {issue.assignee_preset_id ? `@${issue.assignee_preset_id}` : 'Unassigned'}
                            </span>
                            {issue.wakeup_at ? <StatusBadge tone="info" label="Wakeup" live /> : null}
                          </div>
                        </li>
                      ))}
                    </ul>
                    <Pagination
                      pagination={boardIssuesPagination}
                      label="Board issues"
                      itemName="issue"
                      itemNamePlural="issues"
                      compact
                    />
                  </>
                )}
              </div>
            </div>
          </Panel>
        </Stack>
      ) : null}

      {tab === 'engineering' ? (
        repoCount === 0 ? (
          <Panel title="Non-Git Project (0 Repositories)" meta="Engineering repo optional">
            <EmptyState title="No Git repository attached to this project.">
              Creative, research, and brand projects work end-to-end without Git repositories. Authorized directories:{' '}
              {directories.join(', ') || workspace || 'workspace root'}.
            </EmptyState>
          </Panel>
        ) : (
          <Stack>
            {repoCount > 1 ? (
              <Panel
                title="Repository Selector"
                meta={`${repoCount} linked repositories`}
                actions={activeRepoSpec?.path ? <span className={styles.meta}>{activeRepoSpec.path}</span> : undefined}
              >
                <div className={styles.filterRow}>
                  <Field label="Repository">
                    {(control) => (
                      <Select
                        {...control}
                        aria-label="Repository"
                        value={selectedRepo}
                        onChange={(event) => {
                          setSelectedRepoState({ projectId, repo: event.target.value });
                        }}
                      >
                        {repositories.map((repo) => (
                          <option key={repo.id || repo.path || repo.name} value={repo.name}>
                            {repo.name} ({repo.path})
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>
              </Panel>
            ) : null}

            <div className={styles.columns}>
              <Stack>
                <Panel
                  title={`Git Changes (${selectedRepo || project.name})`}
                  meta={gitStatusQuery.data?.branch || activeRepoSpec?.default_branch || 'HEAD'}
                  actions={
                    <ButtonRow>
                      {activeSessionId && typeof focusBridge?.gitPush === 'function' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          busy={pushMutation.isPending}
                          onClick={() => pushMutation.mutate(false)}
                        >
                          Push
                        </Button>
                      ) : null}
                      {activeSessionId && typeof focusBridge?.gitCreatePr === 'function' ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setPrTitle(gitStatusQuery.data?.branch ? `feat: ${gitStatusQuery.data.branch}` : 'Update');
                            setPrBase(activeRepoSpec?.default_branch || 'main');
                            setPrDialogOpen(true);
                          }}
                        >
                          Create PR
                        </Button>
                      ) : null}
                      <Button size="sm" onClick={() => navigate(href('/code', { project: projectId }))}>
                        Full /code Editor
                      </Button>
                    </ButtonRow>
                  }
                >
                  {gitStatusQuery.isPending ? <Skeleton variant="row" label="Reading git status" /> : null}
                  {gitStatusQuery.isError ? (
                    <ErrorState
                      title="Could not read git status"
                      error={gitStatusQuery.error}
                      onRetry={() => void gitStatusQuery.refetch()}
                    />
                  ) : null}
                  {gitStatusQuery.data
                    ? (() => {
                        const stagedFiles = Array.isArray(gitStatusQuery.data.staged) ? gitStatusQuery.data.staged : [];
                        const unstagedFiles = Array.isArray(gitStatusQuery.data.unstaged)
                          ? gitStatusQuery.data.unstaged
                          : [];
                        const untrackedFiles = Array.isArray(gitStatusQuery.data.untracked)
                          ? gitStatusQuery.data.untracked
                          : [];
                        const totalChanged = stagedFiles.length + unstagedFiles.length + untrackedFiles.length;
                        const fileQuery = gitFileFilter.trim().toLowerCase();
                        const filterList = <T extends { path: string }>(items: readonly T[]) =>
                          fileQuery ? items.filter((item) => item.path.toLowerCase().includes(fileQuery)) : items;
                        const filteredStaged = filterList(stagedFiles);
                        const filteredUnstaged = filterList(unstagedFiles);
                        const filteredUntracked = filterList(untrackedFiles);
                        const totalFiltered =
                          filteredStaged.length + filteredUnstaged.length + filteredUntracked.length;
                        return (
                          <div className={styles.list}>
                            {totalChanged > 0 ? (
                              <TextInput
                                value={gitFileFilter}
                                onChange={(event) => setGitFileFilter(event.target.value)}
                                placeholder="Filter changed files..."
                                aria-label="Filter changed files"
                              />
                            ) : null}
                            {totalChanged === 0 ? (
                              <EmptyState title="Working tree clean." />
                            ) : totalFiltered === 0 ? (
                              <EmptyState title="No changed files match that filter." />
                            ) : null}
                            {(['staged', 'unstaged', 'untracked'] as const).map((group) => {
                              const list =
                                group === 'staged'
                                  ? filteredStaged
                                  : group === 'unstaged'
                                    ? filteredUnstaged
                                    : filteredUntracked;
                              if (list.length === 0) return null;
                              return (
                                <div key={group} className={styles.card}>
                                  <strong>
                                    {group} ({list.length})
                                  </strong>
                                  <ul className={styles.list}>
                                    {list.map((f) => (
                                      <li key={`${group}-${f.path}`} className={styles.cardHeader}>
                                        <button
                                          type="button"
                                          className={styles.tabBtn}
                                          onClick={() => {
                                            setCommitSelection({ projectId, repo: selectedRepo, hash: '' });
                                            setDiffSelection({
                                              projectId,
                                              repo: selectedRepo,
                                              path: f.path,
                                              staged: group === 'staged',
                                            });
                                          }}
                                        >
                                          {f.code} {f.path}
                                        </button>
                                        {group === 'staged' ? (
                                          <Button size="sm" onClick={() => unstageMutation.mutate([f.path])}>
                                            Unstage
                                          </Button>
                                        ) : (
                                          <Button size="sm" onClick={() => stageMutation.mutate([f.path])}>
                                            Stage
                                          </Button>
                                        )}
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              );
                            })}
                            <div className={styles.formGrid}>
                              <Field label="Commit message">
                                {(control) => (
                                  <TextInput
                                    {...control}
                                    value={commitMessage}
                                    placeholder="feat: update project changes"
                                    onChange={(event) => setCommitMessage(event.target.value)}
                                  />
                                )}
                              </Field>
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={!commitMessage.trim()}
                                busy={commitMutation.isPending}
                                onClick={() => {
                                  commitMutation.mutate(commitMessage.trim(), {
                                    onSuccess: () => setCommitMessage(''),
                                  });
                                }}
                              >
                                Commit Staged
                              </Button>
                            </div>
                          </div>
                        );
                      })()
                    : null}
                </Panel>

                <Panel
                  title={`Recent Commits (${selectedRepo || project.name})`}
                  meta={`${(Array.isArray(gitLogQuery.data?.commits) ? gitLogQuery.data.commits : []).length} commits`}
                >
                  {gitLogQuery.isPending ? <Skeleton variant="row" label="Reading git log" /> : null}
                  {gitLogQuery.isError ? (
                    <ErrorState
                      title="Could not read git log"
                      error={gitLogQuery.error}
                      onRetry={() => void gitLogQuery.refetch()}
                    />
                  ) : null}
                  {gitLogQuery.data
                    ? (() => {
                        const logCommits = Array.isArray(gitLogQuery.data.commits) ? gitLogQuery.data.commits : [];
                        const graphCommits =
                          Array.isArray(gitGraphQuery.data) && gitGraphQuery.data.length > 0
                            ? gitGraphQuery.data
                            : null;
                        const displayCommits = graphCommits ?? logCommits;
                        return displayCommits.length === 0 ? (
                          <EmptyState title="No commits found." />
                        ) : (
                          <CommitGraph
                            commits={displayCommits}
                            selectedHash={selectedCommitHash}
                            onSelectCommit={(hash) => {
                              setDiffSelection({ projectId, repo: selectedRepo, path: '', staged: false });
                              setCommitSelection({ projectId, repo: selectedRepo, hash });
                            }}
                          />
                        );
                      })()
                    : null}
                </Panel>
              </Stack>

              <Panel
                title={selectedCommitHash ? 'Commit Diff Inspector' : 'Diff Inspector'}
                meta={selectedCommitHash ? selectedCommitHash.slice(0, 12) : diffPath || 'Select a file or commit'}
                actions={
                  !selectedCommitHash && diffPath ? (
                    <select
                      aria-label="Engineering diff scope"
                      className={styles.tabBtn}
                      value={diffCompareScope}
                      onChange={(e) => setDiffCompareScope(e.target.value as 'working' | 'merge-base')}
                    >
                      <option value="working">Working tree</option>
                      <option value="merge-base">Merge base ({activeRepoSpec?.default_branch || 'main'})</option>
                    </select>
                  ) : undefined
                }
              >
                {selectedCommitHash ? (
                  gitShowQuery.isPending ? (
                    <Skeleton variant="card" height={120} label="Loading commit diff" />
                  ) : gitShowQuery.isError ? (
                    <ErrorState
                      title="Could not load commit diff"
                      error={gitShowQuery.error}
                      onRetry={() => void gitShowQuery.refetch()}
                    />
                  ) : (
                    <ColoredDiffViewer diff={gitShowQuery.data?.diff || ''} path={selectedCommitHash} />
                  )
                ) : diffPath ? (
                  diffQuery.isPending ? (
                    <Skeleton variant="card" height={120} label="Loading file diff" />
                  ) : diffQuery.isError ? (
                    <ErrorState
                      title="Could not load file diff"
                      error={diffQuery.error}
                      onRetry={() => void diffQuery.refetch()}
                    />
                  ) : (
                    <ColoredDiffViewer diff={diffQuery.data?.diff || ''} path={diffPath} />
                  )
                ) : (
                  <EmptyState title="Select a changed file or commit to inspect diff." />
                )}
              </Panel>
            </div>
          </Stack>
        )
      ) : null}

      {tab === 'research' ? (
        <Stack>
          <Panel
            title="Opt-In Project Memory"
            meta={effectiveMemoryEnabled ? 'Enabled (SQLite FTS)' : 'Opt-in disabled'}
          >
            <div className={styles.list} data-testid="project-memory-section">
              <ButtonRow>
                <Button
                  size="sm"
                  role="switch"
                  aria-checked={effectiveMemoryEnabled}
                  variant={effectiveMemoryEnabled ? 'primary' : 'secondary'}
                  disabled={updateMemorySettingsMutation.isPending}
                  onClick={() =>
                    updateMemorySettingsMutation.mutate({
                      memory_enabled: !effectiveMemoryEnabled,
                    })
                  }
                >
                  {effectiveMemoryEnabled ? 'Memory Enabled' : 'Enable Project Memory'}
                </Button>
                <Button
                  size="sm"
                  role="switch"
                  aria-checked={effectiveMemoryFileSync}
                  variant={effectiveMemoryFileSync ? 'primary' : 'secondary'}
                  disabled={updateMemorySettingsMutation.isPending}
                  onClick={() =>
                    updateMemorySettingsMutation.mutate({
                      memory_file_sync: !effectiveMemoryFileSync,
                    })
                  }
                >
                  {effectiveMemoryFileSync ? 'Syncing to .veasel/memory.md' : 'Sync to .veasel/memory.md'}
                </Button>
                {memorySettingsOverride.synced_path ? (
                  <StatusBadge tone="ok" label={memorySettingsOverride.synced_path} />
                ) : null}
              </ButtonRow>

              <div className={styles.columns}>
                <div className={styles.list}>
                  <Field label="Search curated project memories">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={projectMemorySearch}
                        placeholder="Live FTS search across titles and notes..."
                        onChange={(event) => setProjectMemorySearch(event.target.value)}
                      />
                    )}
                  </Field>

                  {projectMemoriesQuery.isPending ? (
                    <Skeleton variant="row" label="Loading project memories" />
                  ) : projectMemories.length === 0 ? (
                    <EmptyState
                      title={
                        projectMemorySearch.trim()
                          ? 'No project memories match that search.'
                          : 'No curated project memories saved yet.'
                      }
                    />
                  ) : (
                    <>
                      <ul className={styles.list}>
                        {projectMemoriesPagination.pageItems.map((mem) => (
                          <li key={mem.id} className={styles.card}>
                            <div className={styles.cardHeader}>
                              <strong>{mem.title}</strong>
                              <ButtonRow>
                                <StatusBadge
                                  tone={mem.pinned ? 'warn' : 'info'}
                                  label={mem.pinned ? `${mem.kind} · pinned` : mem.kind}
                                />
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  disabled={deleteProjectMemoryMutation.isPending}
                                  onClick={() => deleteProjectMemoryMutation.mutate(mem.id)}
                                >
                                  Delete
                                </Button>
                              </ButtonRow>
                            </div>
                            <p className={styles.notice}>{mem.body_md}</p>
                          </li>
                        ))}
                      </ul>
                      <Pagination
                        pagination={projectMemoriesPagination}
                        label="Project memories"
                        itemName="memory"
                        itemNamePlural="memories"
                        compact
                      />
                    </>
                  )}
                </div>

                <div className={styles.list}>
                  <div className={styles.formGrid}>
                    <Field label="Memory title">
                      {(control) => (
                        <TextInput
                          {...control}
                          value={newMemTitle}
                          placeholder="Architecture convention or decision"
                          onChange={(event) => setNewMemTitle(event.target.value)}
                        />
                      )}
                    </Field>
                    <Field label="Kind">
                      {(control) => (
                        <Select {...control} value={newMemKind} onChange={(event) => setNewMemKind(event.target.value)}>
                          <option value="note">Note</option>
                          <option value="decision">Decision</option>
                          <option value="convention">Convention</option>
                          <option value="runbook">Runbook</option>
                        </Select>
                      )}
                    </Field>
                  </div>
                  <Field label="Curated text (Markdown)">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={newMemBody}
                        placeholder="Short, curated fact or constraint agents should remember..."
                        onChange={(event) => setNewMemBody(event.target.value)}
                      />
                    )}
                  </Field>
                  <ButtonRow>
                    <Button
                      size="sm"
                      role="switch"
                      aria-checked={newMemPinned}
                      variant={newMemPinned ? 'secondary' : 'ghost'}
                      onClick={() => setNewMemPinned((prev) => !prev)}
                    >
                      {newMemPinned ? 'Pinned' : 'Pin memory'}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={!newMemTitle.trim() || !newMemBody.trim() || createProjectMemoryMutation.isPending}
                      busy={createProjectMemoryMutation.isPending}
                      onClick={() => createProjectMemoryMutation.mutate()}
                    >
                      Add Memory
                    </Button>
                  </ButtonRow>
                </div>
              </div>
            </div>
          </Panel>

          <div className={styles.columns}>
            <Panel
              title="Knowledge Paths & Memory"
              meta={(Array.isArray(project.knowledge_paths) ? project.knowledge_paths.length : 0) + ' paths'}
            >
              <div className={styles.list}>
                <Field label="Filter workspace memory">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={memorySearch}
                      placeholder="Filter findings, notes, sources..."
                      onChange={(event) => setMemorySearch(event.target.value)}
                    />
                  )}
                </Field>
                {filteredWorkspaceMemory.length === 0 ? (
                  <EmptyState
                    title={
                      memorySearch.trim()
                        ? 'No workspace memory entries match that filter.'
                        : 'No workspace memory yet.'
                    }
                  />
                ) : (
                  <>
                    {workspaceMemoryPagination.pageItems.map((entry) => (
                      <div key={entry.id} className={styles.card}>
                        <div className={styles.cardHeader}>
                          <strong>{entry.title}</strong>
                          <StatusBadge tone="info" label={entry.kind} />
                        </div>
                        <p className={styles.notice}>{entry.snippet}</p>
                        <span className={styles.meta}>{entry.provenance?.file ?? ''}</span>
                      </div>
                    ))}
                    <Pagination
                      pagination={workspaceMemoryPagination}
                      label="Workspace memory"
                      itemName="entry"
                      itemNamePlural="entries"
                      compact
                    />
                  </>
                )}
              </div>
            </Panel>

            <Panel title="Research Reports & Documents" meta={`${researchArtifacts.length} artifacts`}>
              {researchArtifacts.length === 0 ? (
                <EmptyState title="No research reports, documents, or benchmarks registered yet.">
                  Register research artifacts in the Artifacts tab to track reports and benchmarks here.
                </EmptyState>
              ) : (
                <>
                  <ul className={styles.list}>
                    {researchArtifactsPagination.pageItems.map((art) => (
                      <li key={art.id} className={styles.card}>
                        <div className={styles.cardHeader}>
                          <strong>{art.title}</strong>
                          <StatusBadge tone="info" label={art.kind} />
                        </div>
                        <span className={styles.meta}>{art.rel_path}</span>
                      </li>
                    ))}
                  </ul>
                  <Pagination
                    pagination={researchArtifactsPagination}
                    label="Research artifacts"
                    itemName="artifact"
                    itemNamePlural="artifacts"
                    compact
                  />
                </>
              )}
            </Panel>
          </div>
        </Stack>
      ) : null}

      {tab === 'creative' ? <CreativeView embedded projectId={projectId} /> : null}

      {tab === 'social' ? (
        project.social_enabled ? (
          <SocialView embedded projectId={projectId} />
        ) : (
          <Panel
            tone="notice"
            title="Social distribution disabled for this project"
            meta={`Visibility: ${project.public_visibility}`}
            actions={
              project.public_visibility !== 'private' ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => updateProjectMutation.mutate({ social_enabled: true })}
                >
                  Enable Social Distribution
                </Button>
              ) : undefined
            }
          >
            <p className={styles.notice}>
              Private and client projects enforce `social_enabled: false` to prevent accidental public brand leaks. Set
              visibility to Public or Internal first to enable social workflows.
            </p>
          </Panel>
        )
      ) : null}

      {tab === 'feedback' ? (
        <div className={styles.columns}>
          <Panel title="Ingest Community Feedback" meta="Tagged untrusted-feedback before classification">
            <div className={styles.list}>
              <div className={styles.formGrid}>
                <Field label="Source">
                  {(control) => (
                    <Select {...control} value={fbSource} onChange={(event) => setFbSource(event.target.value)}>
                      <option value="youtube_comment">YouTube Comment</option>
                      <option value="x_mention">X Mention</option>
                      <option value="github_issue">GitHub Issue</option>
                      <option value="manual">Manual Note</option>
                    </Select>
                  )}
                </Field>
                <Field label="Author">
                  {(control) => (
                    <TextInput
                      {...control}
                      value={fbAuthor}
                      placeholder="@viewer"
                      onChange={(event) => setFbAuthor(event.target.value)}
                    />
                  )}
                </Field>
              </div>
              <Field label="Feedback body (untrusted external input)">
                {(control) => (
                  <TextInput
                    {...control}
                    value={fbBody}
                    placeholder="Audio sync bug at 02:14 and feature request for captions"
                    onChange={(event) => setFbBody(event.target.value)}
                  />
                )}
              </Field>
              <Button
                size="sm"
                variant="primary"
                disabled={!fbBody.trim()}
                busy={ingestFeedback.isPending}
                onClick={() => ingestFeedback.mutate()}
              >
                Ingest & Classify Feedback
              </Button>
            </div>
          </Panel>

          <Panel
            title="Feedback Triage & Follow-Up Traceability"
            meta={`${filteredFeedbackItems.length} of ${feedbackItems.length} item(s)`}
          >
            {feedbackItems.length === 0 ? (
              <EmptyState title="No feedback items yet.">
                Ingest YouTube comments, X mentions, or community notes to classify bugs/requests and generate
                approval-gated follow-up drafts.
              </EmptyState>
            ) : (
              <div className={styles.list}>
                <div className={styles.filterRow} role="group" aria-label="Filter feedback by status">
                  {(
                    [
                      ['all', `All (${feedbackCounts.all})`],
                      ['pending', `Pending (${feedbackCounts.pending})`],
                      ['approved', `Approved (${feedbackCounts.approved})`],
                      ['rejected', `Rejected (${feedbackCounts.rejected})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className={styles.filterPill}
                      aria-pressed={fbStatusFilter === key}
                      onClick={() => setFbStatusFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className={styles.formGrid}>
                  <Field label="Search feedback">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={fbSearch}
                        placeholder="Search author, source, summary..."
                        onChange={(event) => setFbSearch(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Operator decision note (optional)">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={fbNote}
                        placeholder="Fix shipped in v0.5.3"
                        onChange={(event) => setFbNote(event.target.value)}
                      />
                    )}
                  </Field>
                </div>
                {filteredFeedbackItems.length === 0 ? (
                  <EmptyState title="No feedback items match this filter." />
                ) : (
                  <>
                    <ul className={styles.list}>
                      {feedbackPagination.pageItems.map((item: FeedbackItemRecord) => (
                        <li key={item.id} className={styles.card}>
                          <div className={styles.cardHeader}>
                            <strong>
                              {item.author || 'Anonymous'} · {item.source}
                            </strong>
                            <StatusBadge tone={statusTone(item.status)} label={item.status} />
                          </div>
                          <div className={styles.badgeRow}>
                            <span className={styles.chip}>{item.classification}</span>
                            <span className={styles.chip}>
                              conf:
                              {typeof item.confidence === 'number' && Number.isFinite(item.confidence)
                                ? item.confidence.toFixed(2)
                                : '0.00'}
                            </span>
                            <span className={styles.chip}>duplicates:{item.duplicate_count ?? 0}</span>
                            {item.follow_up_draft_id ? (
                              <span className={styles.chip}>follow_up_draft_id:{item.follow_up_draft_id}</span>
                            ) : null}
                          </div>
                          <pre className={styles.sanitizedBox}>{item.sanitized_payload || item.raw_summary}</pre>
                          <ButtonRow>
                            {item.status === 'pending_review' ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  onClick={() => decideFeedback.mutate({ fid: item.id, decision: 'approve' })}
                                >
                                  Approve Proposal
                                </Button>
                                <Button
                                  size="sm"
                                  variant="danger"
                                  onClick={() => decideFeedback.mutate({ fid: item.id, decision: 'reject' })}
                                >
                                  Reject
                                </Button>
                              </>
                            ) : null}
                            {(item.status === 'approved' || item.status === 'linked' || item.status === 'resolved') &&
                            !item.follow_up_draft_id ? (
                              <Button size="sm" onClick={() => draftFollowup.mutate(item.id)}>
                                Draft Follow-Up Reply
                              </Button>
                            ) : null}
                          </ButtonRow>
                        </li>
                      ))}
                    </ul>
                    <Pagination
                      pagination={feedbackPagination}
                      label="Feedback items"
                      itemName="item"
                      itemNamePlural="items"
                      compact
                    />
                  </>
                )}
              </div>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === 'artifacts' ? (
        <div className={styles.columns}>
          <Stack>
            <Panel
              title="Unified FTS5 Artifact Index"
              meta={`${artifacts.length} indexed`}
              actions={
                <Button size="sm" variant="primary" onClick={() => setRegisterArtifactOpen(true)}>
                  + Register Artifact
                </Button>
              }
            >
              <div className={styles.list}>
                <div className={styles.formGrid}>
                  <Field label="Search artifacts (FTS5)">
                    {(control) => (
                      <TextInput
                        {...control}
                        value={artifactSearch}
                        placeholder="Search title, path, kind..."
                        onChange={(event) => setArtifactSearch(event.target.value)}
                      />
                    )}
                  </Field>
                  <Field label="Kind">
                    {(control) => (
                      <Select
                        {...control}
                        value={artifactKindFilter}
                        onChange={(event) => setArtifactKindFilter(event.target.value)}
                      >
                        <option value="">All kinds</option>
                        {ARTIFACT_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {k}
                          </option>
                        ))}
                      </Select>
                    )}
                  </Field>
                </div>

                {artifacts.length === 0 ? (
                  <EmptyState title="No artifacts match." />
                ) : (
                  <>
                    <ul className={styles.list}>
                      {artifactsPagination.pageItems.map((art) => (
                        <li key={art.id} className={styles.card}>
                          <div className={styles.cardHeader}>
                            <strong>{art.title}</strong>
                            <StatusBadge tone="info" label={art.kind} />
                          </div>
                          <span className={styles.meta}>
                            {art.rel_path} · {art.mime}
                          </span>
                          <ButtonRow>
                            <Button size="sm" onClick={() => setSelectedArtifact(art)}>
                              Preview
                            </Button>
                            <Button size="sm" onClick={() => void handleOpenArtifactNative(art)}>
                              Open in Native App
                            </Button>
                          </ButtonRow>
                        </li>
                      ))}
                    </ul>
                    <Pagination
                      pagination={artifactsPagination}
                      label="Project artifacts"
                      itemName="artifact"
                      itemNamePlural="artifacts"
                      compact
                    />
                  </>
                )}
              </div>
            </Panel>
          </Stack>

          <Panel title="Range-Proxied Media Preview" meta={selectedArtifact?.rel_path || 'No selection'}>
            {nativeNotice ? (
              <p className={styles.notice} role="status">
                {nativeNotice}
              </p>
            ) : null}
            {!selectedArtifact ? (
              <EmptyState title="Select an artifact to preview." />
            ) : (
              <div className={styles.previewFrame}>
                {(() => {
                  const mediaUrl = client ? client.projectArtifactMediaUrl(projectId, selectedArtifact.id) : '';
                  const mk = previewMediaKind(selectedArtifact.mime, selectedArtifact.rel_path);
                  if (mk === 'image' && mediaUrl) {
                    return <img src={mediaUrl} alt={selectedArtifact.title} className={styles.previewMedia} />;
                  }
                  if (mk === 'video' && mediaUrl) {
                    return (
                      <video src={mediaUrl} controls className={styles.previewMedia}>
                        <track kind="captions" />
                      </video>
                    );
                  }
                  if (mk === 'audio' && mediaUrl) {
                    return (
                      <audio src={mediaUrl} controls>
                        <track kind="captions" />
                      </audio>
                    );
                  }
                  return (
                    <p className={styles.notice}>
                      Non-browser-inline file ({selectedArtifact.mime}). Use Open in Native App to edit directly.
                    </p>
                  );
                })()}
                <span className={styles.meta}>sha256: {selectedArtifact.sha256 || 'unhashed'}</span>
              </div>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === 'goals' ? (
        <div className={styles.columns}>
          <Panel title="Add Project Goal / Intent" meta="Persistent Intent Stack">
            <div className={styles.list}>
              <Field label="Goal / intent title">
                {(control) => (
                  <TextInput
                    {...control}
                    value={intentTitle}
                    placeholder="Ship release video and launch post"
                    onChange={(event) => setIntentTitle(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Natural language specification">
                {(control) => (
                  <TextInput
                    {...control}
                    value={intentSpec}
                    placeholder="Coordinate storyboard, 4K render, QA pass, and draft social dispatch"
                    onChange={(event) => setIntentSpec(event.target.value)}
                  />
                )}
              </Field>
              <Button
                size="sm"
                variant="primary"
                disabled={!intentTitle.trim() || !intentSpec.trim()}
                onClick={() => createIntent.mutate()}
              >
                Add Project Intent
              </Button>
            </div>
          </Panel>

          <Panel title="Project Goals & Intents" meta={`${projectIntents.length} linked`}>
            {projectIntents.length === 0 ? (
              <EmptyState title="No intents scoped to this project yet." />
            ) : (
              <>
                <ul className={styles.list}>
                  {intentsPagination.pageItems.map((intent) => (
                    <li key={intent.id} className={styles.card}>
                      <div className={styles.cardHeader}>
                        <strong>{intent.title}</strong>
                        <StatusBadge tone={intent.status === 'active' ? 'ok' : 'idle'} label={intent.status} />
                      </div>
                      <p className={styles.notice}>{intent.natural_language_spec}</p>
                      <span className={styles.meta}>
                        priority:{intent.priority} · scope:{intent.scope}
                      </span>
                    </li>
                  ))}
                </ul>
                <Pagination
                  pagination={intentsPagination}
                  label="Project goals"
                  itemName="intent"
                  itemNamePlural="intents"
                  compact
                />
              </>
            )}
          </Panel>
        </div>
      ) : null}

      {tab === 'access' ? <ProjectSharingPanel projectId={projectId} /> : null}

      <Dialog
        open={registerArtifactOpen}
        onClose={() => setRegisterArtifactOpen(false)}
        title="Register Artifact"
        description="Index a workspace-contained artifact file under this project."
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setRegisterArtifactOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!newArtTitle.trim() || !newArtPath.trim()}
              busy={createArtifact.isPending}
              onClick={() => createArtifact.mutate()}
            >
              Register Artifact
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Title">
              {(control) => (
                <TextInput
                  {...control}
                  value={newArtTitle}
                  placeholder="Launch teaser cut"
                  onChange={(event) => setNewArtTitle(event.target.value)}
                />
              )}
            </Field>
            <Field label="Kind">
              {(control) => (
                <Select
                  {...control}
                  value={newArtKind}
                  onChange={(event) => setNewArtKind(event.target.value as ArtifactKind)}
                >
                  {ARTIFACT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {k}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          <Field label="Relative or workspace-contained path">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newArtPath}
                placeholder="exports/teaser.mp4"
                onChange={(event) => setNewArtPath(event.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>

      <Dialog
        open={pushConfirmOpen}
        onClose={() => setPushConfirmOpen(false)}
        title="Confirm git push"
        description={pushWarningText || 'Confirm pushing to protected or default branch.'}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setPushConfirmOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" variant="primary" busy={pushMutation.isPending} onClick={() => pushMutation.mutate(true)}>
              Confirm Push
            </Button>
          </ButtonRow>
        }
      />

      <Dialog
        open={prDialogOpen}
        onClose={() => setPrDialogOpen(false)}
        title="Create Pull Request"
        description={`Open a PR for ${selectedRepo || project.name}`}
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setPrDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!prTitle.trim()}
              busy={createPrMutation.isPending}
              onClick={() => createPrMutation.mutate()}
            >
              Create PR
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <Field label="PR Title">
            {(control) => (
              <TextInput {...control} value={prTitle} onChange={(e) => setPrTitle(e.target.value)} required />
            )}
          </Field>
          <Field label="Base branch">
            {(control) => <TextInput {...control} mono value={prBase} onChange={(e) => setPrBase(e.target.value)} />}
          </Field>
          <Field label="PR Description">
            {(control) => <TextArea {...control} rows={3} value={prBody} onChange={(e) => setPrBody(e.target.value)} />}
          </Field>
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={prDraft} onChange={(e) => setPrDraft(e.target.checked)} />
            <span>Create as draft PR</span>
          </label>
        </div>
      </Dialog>
    </div>
  );
}
