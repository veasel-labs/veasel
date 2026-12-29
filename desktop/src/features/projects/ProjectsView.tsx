import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { openAssistantDrawer } from '../../data/assistant';
import { requireClient, useBackend } from '../../data/backend';
import { useUniversalProjects } from '../../data/unified';
import type { ProjectKind, UniversalProject } from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  PageHeader,
  Pagination,
  Panel,
  Select,
  StatusBadge,
  TextInput,
  usePagination,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './projects.module.css';

const KIND_FILTERS = ['all', 'engineering', 'creative', 'research', 'product', 'multidisciplinary'] as const;

function visibilityTone(vis: string): Tone {
  if (vis === 'public') return 'ok';
  if (vis === 'internal') return 'info';
  return 'idle';
}

export default function ProjectsView() {
  const { backend, client } = useBackend();
  const { context, setContext, href } = useSessionContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { push: pushReceipt } = useReceipts();
  const workspace = context.workspace || backend?.harness?.path || '';

  const projectsQuery = useUniversalProjects(workspace);
  const allProjects = useMemo(
    () => (Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []),
    [projectsQuery.data],
  );

  const [kindFilter, setKindFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allProjects.filter((proj) => {
      if (kindFilter !== 'all' && (proj.kind || 'engineering') !== kindFilter) return false;
      if (!q) return true;
      return (
        proj.name.toLowerCase().includes(q) ||
        proj.id.toLowerCase().includes(q) ||
        (proj.target || '').toLowerCase().includes(q)
      );
    });
  }, [allProjects, kindFilter, search]);
  const projectsPagination = usePagination(filtered, 9, JSON.stringify([kindFilter, search.trim().toLowerCase()]));

  // --- Create Project dialog ---
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newKind, setNewKind] = useState<ProjectKind>('creative');
  const [newVisibility, setNewVisibility] = useState<'private' | 'internal' | 'public'>('private');
  const [newSocialEnabled, setNewSocialEnabled] = useState(false);
  const [newDir, setNewDir] = useState('');
  const [newRepoPath, setNewRepoPath] = useState('');
  const [newBrandId, setNewBrandId] = useState('ulises');

  const createMutation = useMutation({
    mutationFn: () => {
      const cleanName = newName.trim();
      const repoPath = newRepoPath.trim();
      const dir = newDir.trim();
      const dirs = dir ? [dir] : workspace ? [workspace] : [];
      return requireClient(client).createProject({
        name: cleanName,
        kind: newKind,
        workspace: workspace || undefined,
        target: repoPath || dirs[0] || '',
        status: 'ok',
        repositories: repoPath
          ? [{ id: 'primary', name: cleanName, path: repoPath, default_branch: 'main', vcs: 'git' }]
          : [],
        directories: dirs,
        public_visibility: newVisibility,
        social_enabled: newSocialEnabled,
        brand_id: newBrandId.trim() || undefined,
      });
    },
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('projects') });
      setCreateOpen(false);
      setNewName('');
      setNewRepoPath('');
      setNewDir('');
      const createdId = res.project.id || res.project.name;
      setContext({ project: createdId });
      const repos = Array.isArray(res.project?.repositories) ? res.project.repositories : [];
      pushReceipt({
        tone: 'ok',
        title: `Created project ${res.project.name}`,
        detail: `${res.project.kind} · ${repos.length} repo(s)`,
      });
      navigate(href(`/projects/${encodeURIComponent(createdId)}`, { project: createdId }));
    },
  });

  const syncMutation = useMutation({
    mutationFn: () => requireClient(client).syncProjects(workspace),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('projects') });
      const syncedProjects = Array.isArray(res.projects) ? res.projects : [];
      pushReceipt({
        tone: 'info',
        title: 'Synchronized workspace projects',
        detail: `${syncedProjects.length} project(s) indexed`,
      });
    },
  });

  const openWorkbench = (proj: UniversalProject) => {
    const id = proj.id || proj.name;
    setContext({ project: id });
    navigate(href(`/projects/${encodeURIComponent(id)}`, { project: id }));
  };

  return (
    <div className={styles.projects}>
      <PageHeader
        eyebrow="Unified Projects"
        title="Projects Hub"
        lede="First-class projects spanning multi-repo engineering, 0-repo creative productions, research knowledge, social distribution, community feedback triage, and unified FTS5 artifacts."
        actions={
          <ButtonRow>
            <Button size="sm" variant="secondary" onClick={() => openAssistantDrawer()}>
              Manage with Assistant
            </Button>
            <Button
              size="sm"
              disabled={!client || !workspace}
              busy={syncMutation.isPending}
              onClick={() => syncMutation.mutate()}
            >
              Sync Workspace
            </Button>
            <Button size="sm" variant="primary" disabled={!client} onClick={() => setCreateOpen(true)}>
              New Project
            </Button>
          </ButtonRow>
        }
      />

      <Panel title="Project Catalog" meta={`${filtered.length} of ${allProjects.length} projects`}>
        <div className={styles.filterRow}>
          {KIND_FILTERS.map((kind) => (
            <Button
              key={kind}
              size="sm"
              variant={kindFilter === kind ? 'primary' : 'ghost'}
              onClick={() => setKindFilter(kind)}
            >
              {kind}
            </Button>
          ))}
          <Field label="Filter">
            {(control) => (
              <TextInput
                {...control}
                value={search}
                placeholder="Search projects..."
                onChange={(event) => setSearch(event.target.value)}
              />
            )}
          </Field>
        </div>

        {projectsQuery.isPending ? (
          <div className={styles.grid} role="status" aria-label="Loading projects">
            <Skeleton variant="card" height={110} />
            <Skeleton variant="card" height={110} />
            <Skeleton variant="card" height={110} />
          </div>
        ) : null}
        {projectsQuery.isError ? (
          <ErrorState
            title="Could not load projects"
            error={projectsQuery.error}
            onRetry={() => void projectsQuery.refetch()}
          />
        ) : null}

        {!projectsQuery.isPending && filtered.length === 0 ? (
          <EmptyState
            title="No projects match this filter."
            action={
              <ButtonRow>
                <Button size="sm" variant="primary" disabled={!client} onClick={() => setCreateOpen(true)}>
                  New Project
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    openAssistantDrawer({
                      prompt:
                        'Discover local git repositories on my machine and help me create or organize Veasel projects.',
                    })
                  }
                >
                  Ask Assistant
                </Button>
              </ButtonRow>
            }
          >
            Create a project (including 0-repository creative or research projects) to start tracking work, artifacts,
            and feedback in one workbench.
          </EmptyState>
        ) : (
          <>
            <div className={styles.grid}>
              {projectsPagination.pageItems.map((proj) => {
                const id = proj.id || proj.name;
                const repoCount = Array.isArray(proj.repositories) ? proj.repositories.length : 0;
                return (
                  <article key={id} className={styles.card}>
                    <div className={styles.cardHeader}>
                      <strong>{proj.name}</strong>
                      <StatusBadge
                        tone={visibilityTone(proj.public_visibility || 'private')}
                        label={proj.public_visibility || 'private'}
                      />
                    </div>
                    <div className={styles.badgeRow}>
                      <span className={styles.chip}>{proj.kind || 'engineering'}</span>
                      <span className={styles.chip}>
                        {repoCount === 0 ? '0 repos · Non-Git' : `${repoCount} repo${repoCount === 1 ? '' : 's'}`}
                      </span>
                      <span className={styles.chip}>{proj.social_enabled ? 'social:on' : 'social:off'}</span>
                    </div>
                    {proj.target || proj.directories?.[0] ? (
                      <span className={styles.meta}>{proj.target || proj.directories?.[0]}</span>
                    ) : null}
                    <ButtonRow>
                      <Button size="sm" variant="primary" onClick={() => openWorkbench(proj)}>
                        Open Workbench
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setContext({ project: id });
                          navigate(href('/focus', { project: id }));
                        }}
                      >
                        Focus Session
                      </Button>
                    </ButtonRow>
                  </article>
                );
              })}
            </div>
            <Pagination pagination={projectsPagination} label="Project catalog" itemName="project" />
          </>
        )}
      </Panel>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Universal Project"
        footer={
          <ButtonRow>
            <Button size="sm" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={createMutation.isPending}
              disabled={!newName.trim()}
              onClick={() => createMutation.mutate()}
            >
              Create Project
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Project name">
              {(control) => (
                <TextInput
                  {...control}
                  required
                  value={newName}
                  placeholder="hornero-launch-film"
                  onChange={(event) => setNewName(event.target.value)}
                />
              )}
            </Field>
            <Field label="Project kind">
              {(control) => (
                <Select
                  {...control}
                  value={newKind}
                  onChange={(event) => setNewKind(event.target.value as ProjectKind)}
                >
                  <option value="engineering">Engineering</option>
                  <option value="creative">Creative (0-repo supported)</option>
                  <option value="research">Research (0-repo supported)</option>
                  <option value="product">Product</option>
                  <option value="multidisciplinary">Multidisciplinary</option>
                </Select>
              )}
            </Field>
            <Field label="Visibility">
              {(control) => (
                <Select
                  {...control}
                  value={newVisibility}
                  onChange={(event) => setNewVisibility(event.target.value as 'private' | 'internal' | 'public')}
                >
                  <option value="private">Private (social hard-off by default)</option>
                  <option value="internal">Internal</option>
                  <option value="public">Public</option>
                </Select>
              )}
            </Field>
            <Field label="Brand ID (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={newBrandId}
                  onChange={(event) => setNewBrandId(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Authorized directory (optional, supports 0-repo projects)">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newDir}
                placeholder="/home/ulises/creative/hornero-launch"
                onChange={(event) => setNewDir(event.target.value)}
              />
            )}
          </Field>
          <Field label="Git repository path (leave empty for 0-repo creative/research project)">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={newRepoPath}
                placeholder="(optional) ../repos/my-repo"
                onChange={(event) => setNewRepoPath(event.target.value)}
              />
            )}
          </Field>
          <label className={styles.notice}>
            <input
              type="checkbox"
              checked={newSocialEnabled}
              onChange={(event) => setNewSocialEnabled(event.target.checked)}
            />{' '}
            Allow social distribution (public / authorized brand projects only)
          </label>
          {createMutation.isError ? <ErrorState title="Could not create project" error={createMutation.error} /> : null}
        </div>
      </Dialog>
    </div>
  );
}
