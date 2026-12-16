import { QueryClientContext } from '@tanstack/react-query';
import { useContext, useState, type FormEvent, type KeyboardEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useBackend } from '../data/backend';
import { useProjects } from '../data/projects';
import { Kbd } from '../ui';
import { openCommandPalette } from './CommandPalette';
import { displayWorkspacePath } from './sessionContext';
import { useSessionContext } from './useSessionContext';
import styles from './shell.module.css';

function Field({
  label,
  value,
  displayValue,
  placeholder,
  mono,
  title,
  onCommit,
}: {
  label: string;
  value: string;
  displayValue?: string;
  placeholder: string;
  mono?: boolean;
  title?: string;
  onCommit: (next: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? displayValue ?? value;
  const commit = () => {
    if (draft === null) return;
    onCommit(draft);
    setDraft(null);
  };
  return (
    <label className={styles.contextField} title={(title ?? value) || undefined}>
      <span className={styles.contextLabel}>{label}</span>
      <input
        className={styles.contextInput}
        data-mono={mono || undefined}
        value={shown}
        placeholder={placeholder}
        spellCheck={false}
        onFocus={() => setDraft(value)}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.currentTarget.blur();
          }
          if (event.key === 'Escape') {
            setDraft(null);
            event.currentTarget.blur();
          }
        }}
      />
    </label>
  );
}

function ContextProjectSelect({
  workspace,
  value,
  onSelect,
}: {
  workspace: string;
  value: string;
  onSelect: (projectId: string) => void;
}) {
  const { client } = useBackend();
  const hasProjectsClient = Boolean(client && typeof client.projects === 'function');
  const projectsQuery = useProjects(workspace, { enabled: hasProjectsClient && workspace.trim().length > 0 });
  const projects = projectsQuery.data?.projects ?? [];

  return (
    <label className={styles.contextField} title="Active project context">
      <span className={styles.contextLabel}>Project</span>
      <select
        className={styles.contextSelect}
        aria-label="Active project"
        value={value}
        onChange={(event) => onSelect(event.target.value)}
      >
        <option value="">All projects</option>
        {projects.map((proj) => {
          const id = proj.id || proj.name;
          return (
            <option key={id} value={id}>
              {proj.name}
            </option>
          );
        })}
      </select>
    </label>
  );
}

/** Persistent context strip; World keeps workspace and commands, values stay in the URL. */
export function ContextBar() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const queryClient = useContext(QueryClientContext);
  const isWorld = pathname === '/world';
  const { backend } = useBackend();
  const { context, setContext, href } = useSessionContext();
  const harness = backend?.harness ?? null;
  const effectiveWorkspace = context.workspace || harness?.path || '';

  const onWorkspace = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };

  const handleProjectChange = (projectId: string) => {
    setContext({ project: projectId });
    if (pathname.startsWith('/projects/') && projectId) {
      navigate(href(`/projects/${encodeURIComponent(projectId)}`, { project: projectId }));
    }
  };

  return (
    <form className={styles.contextBar} aria-label="Session context" onSubmit={onWorkspace}>
      <Field
        label="Workspace"
        value={context.workspace}
        displayValue={displayWorkspacePath(context.workspace, harness?.path ?? '', harness?.source === 'default')}
        placeholder={harness?.path || 'No workspace'}
        mono
        title={
          harness
            ? `${context.workspace || harness.path} (${harness.source}${harness.overrideVar ? ` via ${harness.overrideVar}` : ''})`
            : context.workspace || undefined
        }
        onCommit={(workspace) => setContext({ workspace })}
      />
      {harness ? (
        <span className={styles.contextMeta} data-tone={harness.notice ? 'warn' : undefined}>
          <span>{harness.source}</span>
          {harness.notice ? (
            <Link to={href('/providers')} title={harness.notice}>
              notice
            </Link>
          ) : null}
        </span>
      ) : null}
      {queryClient ? (
        <ContextProjectSelect
          workspace={effectiveWorkspace}
          value={context.project ?? ''}
          onSelect={handleProjectChange}
        />
      ) : null}
      {!isWorld ? (
        <Field
          label="Agent"
          value={context.agent}
          placeholder="Any agent"
          onCommit={(agent) => setContext({ agent })}
        />
      ) : null}
      {!isWorld ? (
        <Field label="Run" value={context.run} placeholder="No run" mono onCommit={(run) => setContext({ run })} />
      ) : null}
      <button type="button" className={styles.contextHint} onClick={openCommandPalette} aria-haspopup="dialog">
        <Kbd keys={['Ctrl', 'K']} />
        <span>Commands</span>
      </button>
    </form>
  );
}
