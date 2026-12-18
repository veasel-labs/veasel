import { useState } from 'react';
import { Link } from 'react-router';
import {
  useAssistantManifestSummary,
  useAssistantSession,
  useAssistantState,
  useResetAssistantSession,
  useSyncAssistantManifest,
} from '../../data/assistant';
import { useUniversalProjects } from '../../data/unified';
import { errorMessage } from '../../lib/api';
import { useSessionContext } from '../../shell/useSessionContext';
import { Button, ButtonRow, KeyValue, PageHeader, Panel, StatusBadge } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { AssistantWorkspace } from './GlobalAssistantDrawer';
import styles from './assistant.module.css';

export default function AssistantView() {
  const { href } = useSessionContext();
  const sessionQuery = useAssistantSession();
  const stateQuery = useAssistantState();
  const manifestQuery = useAssistantManifestSummary();
  const projectsQuery = useUniversalProjects('');
  const resetSession = useResetAssistantSession();
  const syncManifest = useSyncAssistantManifest();

  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);

  const state = stateQuery.data?.state ?? sessionQuery.data?.state;
  const groups = manifestQuery.data?.project_groups ?? [];
  const projects = projectsQuery.data?.projects ?? [];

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
        lede="Inspect live Veasel state and manage projects, repositories, groups, sessions, presets, automations, studios, and configuration."
        actions={
          <ButtonRow>
            <Button
              size="sm"
              variant="secondary"
              busy={syncManifest.isPending}
              busyLabel="Syncing"
              onClick={() => void handleSyncManifest()}
            >
              Sync Manifest
            </Button>
            <Button
              size="sm"
              variant="ghost"
              busy={resetSession.isPending}
              busyLabel="Resetting"
              onClick={() => void handleReset()}
            >
              Reset Session
            </Button>
          </ButtonRow>
        }
      />

      <div className={styles.fullGrid}>
        <section className={styles.fullConversationPane} aria-label="Assistant conversation workspace">
          <AssistantWorkspace
            draft={draft}
            onDraftChange={setDraft}
            externalNotice={notice}
            onClearExternalNotice={() => setNotice(null)}
          />
        </section>

        <aside className={styles.fullSidePane} aria-label="Live Veasel state summary">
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
                  { label: 'Provider', value: state.active_provider || 'none', mono: true },
                  { label: 'Model', value: state.active_model || 'default', mono: true },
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

          <Panel title="Project Groups" meta={`${groups.length} group(s)`}>
            {groups.length > 0 ? (
              <ul className={styles.sideList}>
                {groups.map((grp) => (
                  <li key={grp.id} className={styles.sideItem}>
                    <span>{grp.name}</span>
                    <span className={styles.sideItemMono}>{grp.id}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.emptyHint}>No project groups recorded yet.</p>
            )}
          </Panel>

          <Panel title="Projects" meta={`${projects.length} project(s)`}>
            {projects.length > 0 ? (
              <ul className={styles.sideList}>
                {projects.map((proj) => {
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
            ) : (
              <p className={styles.emptyHint}>No projects loaded.</p>
            )}
          </Panel>
        </aside>
      </div>
    </div>
  );
}
