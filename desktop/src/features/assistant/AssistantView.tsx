import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  openGuidedSetup,
  useAssistantManifestSummary,
  useAssistantSession,
  useAssistantState,
  useCreateAssistantSession,
  useDeleteAssistantSession,
  useRenameAssistantSession,
  useResetAssistantSession,
  useSyncAssistantManifest,
} from '../../data/assistant';
import { useBackend } from '../../data/backend';
import { useUniversalProjects } from '../../data/unified';
import { effortLabel } from '../../data/harnessCatalog';
import { errorMessage } from '../../lib/api';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  KeyValue,
  PageHeader,
  Pagination,
  Panel,
  StatusBadge,
  TextInput,
  usePagination,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { AssistantSessionsPanel } from './AssistantSessionsPanel';
import { AssistantWorkspace, useResolvedAssistantSessions } from './GlobalAssistantDrawer';
import styles from './assistant.module.css';

type SidePaneTab = 'status' | 'catalog';

export default function AssistantView() {
  const { client } = useBackend();
  const { href } = useSessionContext();
  const { sessions, activeSessionId, setActiveSessionId } = useResolvedAssistantSessions();
  const sessionQuery = useAssistantSession(activeSessionId);
  const stateQuery = useAssistantState();
  const manifestQuery = useAssistantManifestSummary();
  const projectsQuery = useUniversalProjects('');
  const createSession = useCreateAssistantSession();
  const renameSession = useRenameAssistantSession();
  const deleteSession = useDeleteAssistantSession();
  const resetSession = useResetAssistantSession();
  const syncManifest = useSyncAssistantManifest();

  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [sideTab, setSideTab] = useState<SidePaneTab>('status');
  const [sideSearch, setSideSearch] = useState('');

  const state = stateQuery.data?.state ?? sessionQuery.data?.state;
  const groups = useMemo(() => manifestQuery.data?.project_groups ?? [], [manifestQuery.data?.project_groups]);
  const projects = useMemo(() => projectsQuery.data?.projects ?? [], [projectsQuery.data?.projects]);

  const filteredGroups = useMemo(() => {
    const q = sideSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((grp) => grp.name.toLowerCase().includes(q) || grp.id.toLowerCase().includes(q));
  }, [groups, sideSearch]);

  const filteredProjects = useMemo(() => {
    const q = sideSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((proj) => proj.name.toLowerCase().includes(q) || (proj.id || '').toLowerCase().includes(q));
  }, [projects, sideSearch]);

  const groupsPagination = usePagination(filteredGroups, 6, `groups:${sideSearch}`);
  const projectsPagination = usePagination(filteredProjects, 6, `projects:${sideSearch}`);

  const handleNewChat = async () => {
    setNotice(null);
    try {
      const created = await createSession.mutateAsync({});
      setActiveSessionId(created.session.id);
      setNotice({ tone: 'ok', text: `Started new chat: ${created.session.title || 'New Chat'}.` });
    } catch (err) {
      setNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  const handleRename = async (id: string, title: string) => {
    setNotice(null);
    try {
      await renameSession.mutateAsync({ id, title });
      setNotice({ tone: 'ok', text: `Renamed chat to "${title}".` });
    } catch (err) {
      setNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  const handleDelete = async (id: string) => {
    setNotice(null);
    try {
      await deleteSession.mutateAsync(id);
      if (id === activeSessionId) {
        const next = sessions.find((item) => item.id !== id);
        setActiveSessionId(next?.id);
      }
      setNotice({ tone: 'ok', text: 'Deleted assistant chat.' });
    } catch (err) {
      setNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  const handleSyncManifest = async () => {
    setNotice(null);
    try {
      const res = await syncManifest.mutateAsync();
      setNotice({
        tone: 'ok',
        text: `Synced manifest to ${res.path} (${res.projects} projects, ${res.project_groups} groups).`,
      });
    } catch (err) {
      setNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  const handleReset = async () => {
    setNotice(null);
    try {
      await resetSession.mutateAsync();
      setNotice({ tone: 'ok', text: 'Started a fresh assistant session.' });
    } catch (err) {
      setNotice({ tone: 'err', text: errorMessage(err) });
    }
  };

  return (
    <div className={styles.fullView}>
      <PageHeader
        eyebrow="Global Control Plane"
        title="Veasel Management Assistant"
        lede="Inspect live Veasel state and manage projects, repositories, groups, sessions, presets, automations, studios, and configuration across persistent assistant chats."
        actions={
          <ButtonRow>
            <Button
              size="sm"
              variant="primary"
              busy={createSession.isPending}
              busyLabel="Creating"
              onClick={() => void handleNewChat()}
            >
              + New Chat
            </Button>
            <Button size="sm" variant="ghost" onClick={openGuidedSetup}>
              Setup Guide
            </Button>
            <Button
              size="sm"
              variant="secondary"
              busy={syncManifest.isPending}
              busyLabel="Syncing"
              onClick={() => void handleSyncManifest()}
            >
              Sync Manifest
            </Button>
            <ConfirmAction
              size="sm"
              label="Reset Session"
              title="Reset assistant session?"
              description="This starts a fresh management assistant session and clears the current conversation timeline."
              confirmLabel="Reset session"
              triggerVariant="ghost"
              busy={resetSession.isPending}
              onConfirm={() => void handleReset()}
            />
          </ButtonRow>
        }
      />

      <div className={styles.fullGrid}>
        <section className={styles.fullConversationPane} aria-label="Assistant conversation workspace">
          <AssistantWorkspace
            sessionId={activeSessionId}
            draft={draft}
            onDraftChange={setDraft}
            externalNotice={notice}
            onClearExternalNotice={() => setNotice(null)}
          />
        </section>

        <aside className={styles.fullSidePane} aria-label="Live Veasel state summary">
          <AssistantSessionsPanel
            sessions={sessions}
            activeSessionId={activeSessionId}
            onSelectSession={setActiveSessionId}
            onNewChat={handleNewChat}
            onRenameSession={handleRename}
            onDeleteSession={handleDelete}
            creating={createSession.isPending}
            renaming={renameSession.isPending}
            deleting={deleteSession.isPending}
            canRename={typeof client?.renameAssistantSession === 'function'}
            canDelete={typeof client?.deleteAssistantSession === 'function'}
          />

          <div className={styles.sideTabs} role="tablist" aria-label="Assistant sidebar sections">
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'status'}
              className={styles.sideTabBtn}
              data-active={sideTab === 'status' || undefined}
              onClick={() => setSideTab('status')}
            >
              Status
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sideTab === 'catalog'}
              className={styles.sideTabBtn}
              data-active={sideTab === 'catalog' || undefined}
              onClick={() => setSideTab('catalog')}
            >
              Projects &amp; Groups ({projects.length + groups.length})
            </button>
          </div>

          {sideTab === 'status' ? (
            <>
              <Panel
                title="Provider & Execution Policy"
                actions={
                  state ? (
                    <StatusBadge
                      tone={state.model_ready ? 'ok' : 'warn'}
                      label={state.model_ready ? 'Ready' : 'Not Ready'}
                    />
                  ) : null
                }
              >
                {state ? (
                  <KeyValue
                    items={[
                      {
                        label: 'Provider',
                        value: sessionQuery.data?.session.preferred_provider || state.active_provider || 'none',
                        mono: true,
                      },
                      {
                        label: 'Model',
                        value: sessionQuery.data?.session.preferred_model || state.active_model || 'default',
                        mono: true,
                      },
                      {
                        label: 'Reasoning effort',
                        value: effortLabel(sessionQuery.data?.session.reasoning_effort ?? ''),
                        mono: true,
                      },
                      { label: 'Policy', value: state.execution_policy.default_policy, mono: true },
                      {
                        label: 'Auto-edit',
                        value: state.execution_policy.effective_allow_auto_edit ? 'enabled' : 'disabled',
                      },
                      {
                        label: 'Autonomous',
                        value: state.execution_policy.effective_allow_autonomous ? 'enabled' : 'disabled',
                      },
                      { label: 'Version', value: state.version, mono: true },
                    ]}
                  />
                ) : (
                  <Skeleton variant="row" label="Loading provider & policy state" />
                )}
              </Panel>

              <Panel
                title="Manifest Sync"
                actions={
                  state ? (
                    <StatusBadge
                      tone={state.manifest_in_sync ? 'ok' : 'warn'}
                      label={state.manifest_in_sync ? 'Synced' : state.manifest_exists ? 'Out of sync' : 'Missing'}
                    />
                  ) : null
                }
              >
                {state ? (
                  <KeyValue
                    items={[
                      { label: 'Path', value: state.manifest_path, mono: true },
                      { label: 'Projects', value: String(state.project_count) },
                      { label: 'Groups', value: String(state.group_count) },
                      { label: 'Repos', value: String(state.repo_count) },
                      { label: 'Presets / Auto', value: `${state.preset_count} / ${state.automation_count}` },
                      { label: 'Pending Attention', value: String(state.attention_count) },
                    ]}
                  />
                ) : (
                  <Skeleton variant="row" label="Loading manifest sync status" />
                )}
              </Panel>
            </>
          ) : (
            <>
              <TextInput
                value={sideSearch}
                onChange={(event) => setSideSearch(event.target.value)}
                placeholder="Filter groups & projects..."
                aria-label="Filter groups and projects"
              />

              <Panel title="Project Groups" meta={`${filteredGroups.length} of ${groups.length} group(s)`}>
                {filteredGroups.length > 0 ? (
                  <>
                    <ul className={styles.sideList}>
                      {groupsPagination.pageItems.map((grp) => (
                        <li key={grp.id} className={styles.sideItem}>
                          <span>{grp.name}</span>
                          <span className={styles.sideItemMono}>{grp.id}</span>
                        </li>
                      ))}
                    </ul>
                    <Pagination
                      pagination={groupsPagination}
                      label="Project groups"
                      itemName="group"
                      itemNamePlural="groups"
                      compact
                    />
                  </>
                ) : (
                  <p className={styles.emptyHint}>
                    {groups.length === 0 ? 'No project groups recorded yet.' : 'No project groups match your filter.'}
                  </p>
                )}
              </Panel>

              <Panel title="Projects" meta={`${filteredProjects.length} of ${projects.length} project(s)`}>
                {filteredProjects.length > 0 ? (
                  <>
                    <ul className={styles.sideList}>
                      {projectsPagination.pageItems.map((proj) => {
                        const id = proj.id || proj.name;
                        return (
                          <li key={id} className={styles.sideItem}>
                            <Link to={href(`/projects/${encodeURIComponent(id)}`, { project: id })}>{proj.name}</Link>
                            <span className={styles.sideItemMono}>
                              {proj.repositories?.length ?? 0} repo{(proj.repositories?.length ?? 0) === 1 ? '' : 's'}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <Pagination
                      pagination={projectsPagination}
                      label="Projects"
                      itemName="project"
                      itemNamePlural="projects"
                      compact
                    />
                  </>
                ) : (
                  <p className={styles.emptyHint}>
                    {projects.length === 0 ? 'No projects loaded.' : 'No projects match your filter.'}
                  </p>
                )}
              </Panel>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
