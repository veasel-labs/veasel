import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useFocusBridge, useOptionalFocusStore } from '../../data/focus';
import type { FocusPermissionMode, FocusProviderId, FocusProviderStatus } from '../../types/focus';
import { Button, PixelIcon } from '../../ui';
import { MODE_OPTIONS, permissionModeSupported, providerBlocker } from './labels';
import { usePermissionModeGuard } from './PermissionModeGuard';
import styles from './focus.module.css';

/** A folder a session can run in: sessions carry their own directory, so no registry is involved. */
export interface StartProject {
  name: string;
  target: string;
  status: 'ok' | string;
}

export interface NewSessionDefaults {
  project?: string;
}

/** Never silently substitute a different repository for an explicit project selection. */
export function selectStartProject(projects: readonly StartProject[], selected: string): StartProject | undefined {
  const usable = projects.filter((entry) => entry.status === 'ok');
  return selected ? usable.find((entry) => entry.name === selected) : usable[0];
}

/** The backend requires a non-empty printable title; the task's first line is the natural one. */
export function titleFromTask(task: string): string {
  const first = task.split('\n').find((entry) => entry.trim().length > 0) ?? '';
  const printable = [...first]
    .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char))
    .join('');
  const line = printable.trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || 'New session';
}

/** The start of every session: where, with whom, how careful, and the task itself. */
export function NewSession({
  projects,
  projectsLoading,
  onChooseFolder,
  providers,
  providersLoading,
  onRefreshProviders,
  defaults,
  onStarted,
  onStartTeamwork,
}: {
  projects: readonly StartProject[];
  projectsLoading: boolean;
  /** Opens the native folder picker; resolves to the chosen folder, or null when cancelled. */
  onChooseFolder?: () => Promise<StartProject | null>;
  providers: readonly FocusProviderStatus[];
  providersLoading: boolean;
  onRefreshProviders: () => void;
  defaults?: NewSessionDefaults;
  onStarted: (threadId: string) => void;
  onStartTeamwork?: (defaults: {
    initialPrompt?: string;
    project?: string;
    providerId?: FocusProviderId | '';
    model?: string;
    mode?: FocusPermissionMode;
  }) => void;
}) {
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const usable = useMemo(() => projects.filter((project) => project.status === 'ok'), [projects]);
  const ready = useMemo(() => providers.filter((provider) => providerBlocker(provider) === null), [providers]);
  const [project, setProject] = useState(defaults?.project ?? '');
  const [providerId, setProviderId] = useState<FocusProviderId | ''>('');
  const [model, setModel] = useState('');
  const [mode, setMode] = useState<FocusPermissionMode>('ask');
  const [task, setTask] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const startingRef = useRef(false);

  const activeProject = selectStartProject(usable, project);
  const activeProvider = ready.find((entry) => entry.id === providerId) ?? ready[0];

  // Starting a session in bypass needs explicit confirmation (#1799 port);
  // consent is scoped to this provider and project.
  const permissionGuard = usePermissionModeGuard(
    mode,
    activeProvider?.label ?? 'This provider',
    activeProject?.target ?? '',
    `${activeProvider?.id ?? ''}:${activeProject?.target ?? ''}`,
    setMode,
  );

  useEffect(() => {
    if (activeProvider && !permissionModeSupported(activeProvider, mode)) setMode('ask');
  }, [activeProvider, mode]);

  useEffect(() => {
    if (defaults?.project) setProject(defaults.project);
  }, [defaults?.project]);

  // The task is the reason this form exists: typing starts there.
  const taskRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    taskRef.current?.focus();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (startingRef.current || !bridge || !activeProject || !activeProvider || !task.trim()) return;
    // State updates paint later. Keyboard and pointer submissions can land in
    // the same turn, so guard the async boundary synchronously as well.
    startingRef.current = true;
    setError(null);
    setStarting(true);
    try {
      const created = await bridge.createThread({
        cwd: activeProject.target,
        projectName: activeProject.name,
        provider: activeProvider.id,
        model: model || null,
        permissionMode: mode,
        title: titleFromTask(task),
      });
      if (!created.ok) {
        setError(created.error);
        return;
      }
      const sent = await bridge.send(created.value.id, task.trim());
      if (!sent.ok) {
        setError(sent.error);
        return;
      }
      // The thread list loads at startup; add the new session now so selecting it does not look like a missing one.
      focusStore?.apply({ kind: 'thread', thread: created.value });
      onStarted(created.value.id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start the session. Please try again.');
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  };

  const linkFolder = () => {
    if (!onChooseFolder || linking) return;
    setLinking(true);
    setLinkError(null);
    onChooseFolder()
      .then((chosen) => {
        if (chosen) setProject(chosen.name);
      })
      .catch((cause: unknown) =>
        setLinkError(cause instanceof Error ? cause.message : 'The folder could not be opened.'),
      )
      .finally(() => setLinking(false));
  };

  const startBlocker = starting
    ? 'Starting session…'
    : !bridge
      ? 'Veasel backend is not connected.'
      : !activeProject
        ? project
          ? 'The selected repository is unavailable. Choose an available project.'
          : 'Choose a repository folder to start.'
        : !activeProvider
          ? providersLoading
            ? 'Checking installed agents…'
            : providers.length > 0
              ? 'Sign in to an agent to start.'
              : 'Install a supported coding agent to start.'
          : !task.trim()
            ? 'Enter a task to start.'
            : null;
  const canStart = startBlocker === null;

  return (
    <form className={styles.start} onSubmit={(event) => void submit(event)} aria-labelledby="focus-start-title">
      <h1 id="focus-start-title" className={styles.startTitle}>
        What should we work on?
      </h1>

      <label className={styles.srOnly} htmlFor="focus-start-task">
        Task
      </label>
      <textarea
        id="focus-start-task"
        className={styles.startTask}
        rows={3}
        value={task}
        ref={taskRef}
        placeholder="Describe the task you want Veasel to work on…"
        onChange={(event) => setTask(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit(event);
        }}
      />

      <div className={styles.startRow}>
        <div className={styles.startField}>
          <label htmlFor="focus-start-project">Project</label>
          {usable.length > 0 ? (
            <select
              id="focus-start-project"
              value={activeProject?.name ?? ''}
              onChange={(event) => setProject(event.target.value)}
            >
              {usable.map((entry) => (
                <option key={entry.name} value={entry.name}>
                  {entry.name}
                </option>
              ))}
            </select>
          ) : (
            <p className={styles.startEmpty}>{projectsLoading ? 'Looking for projects…' : 'No project linked yet.'}</p>
          )}
          <Button variant={usable.length === 0 ? 'primary' : 'ghost'} size="sm" onClick={linkFolder} busy={linking}>
            <PixelIcon name="projects" size={12} />
            {usable.length === 0 ? 'Choose a repository folder' : 'Link another folder'}
          </Button>
          {project && !activeProject ? (
            <p className={styles.startError} role="alert">
              The selected repository is unavailable. Choose an available project before starting.
            </p>
          ) : null}
          {activeProject ? <p className={styles.startPath}>{activeProject.target}</p> : null}
          {linkError ? (
            <p className={styles.startError} role="alert">
              {linkError}
            </p>
          ) : null}
        </div>

        <div className={styles.startField}>
          <label htmlFor="focus-start-mode">Permissions</label>
          <select
            id="focus-start-mode"
            value={mode}
            onChange={(event) => permissionGuard.choose(event.target.value as FocusPermissionMode)}
          >
            {MODE_OPTIONS.map((option) => (
              <option
                key={option.id}
                value={option.id}
                disabled={activeProvider ? !permissionModeSupported(activeProvider, option.id) : false}
              >
                {option.label}
              </option>
            ))}
          </select>
          <p className={styles.startHint} data-danger={mode === 'bypass' || undefined}>
            {activeProvider?.id === 'opencode'
              ? 'OpenCode applies its own project and global policies. Focus shows approval requests that OpenCode sends.'
              : MODE_OPTIONS.find((option) => option.id === mode)?.hint}
          </p>
        </div>
      </div>

      <fieldset className={styles.providers}>
        <legend>
          Agent
          <button type="button" className={styles.linkButton} onClick={onRefreshProviders}>
            Check again
          </button>
        </legend>
        {!providersLoading && ready.length === 0 && providers.length > 0 ? (
          <p className={styles.startProviderNotice} role="status" aria-live="polite">
            No coding agent is signed in. Run the login command shown beside an installed agent, then choose Check
            again.
          </p>
        ) : null}
        {providersLoading && providers.length === 0 ? (
          <p className={styles.startEmpty} role="status" aria-live="polite">
            Checking installed agents…
          </p>
        ) : null}
        {providers.map((provider) => {
          const blocker = providerBlocker(provider);
          const selected = activeProvider?.id === provider.id;
          return (
            <label
              key={provider.id}
              className={styles.provider}
              data-selected={selected || undefined}
              data-blocked={blocker ? true : undefined}
            >
              <input
                type="radio"
                name="focus-provider"
                value={provider.id}
                checked={selected}
                disabled={blocker !== null}
                onChange={() => {
                  setProviderId(provider.id);
                  setModel('');
                }}
              />
              <span className={styles.providerName}>
                {provider.label}
                {provider.version ? (
                  <span className={styles.providerVersion}>{provider.version}</span>
                ) : provider.category === 'http' ? (
                  <span className={styles.providerVersion}>HTTP API</span>
                ) : null}
              </span>
              <span className={styles.providerState}>{blocker ?? provider.authDetail}</span>
            </label>
          );
        })}
      </fieldset>

      {activeProvider
        ? (() => {
            const selectableModels = activeProvider.models.filter((option) => option.id !== 'default');
            const matchesSelectOption = selectableModels.some((option) => option.id === model);
            return (
              <div className={styles.startField}>
                <label htmlFor="focus-start-model">Model</label>
                {selectableModels.length > 0 ? (
                  <>
                    <select
                      id="focus-start-model"
                      value={matchesSelectOption ? model : ''}
                      onChange={(event) => setModel(event.target.value)}
                    >
                      <option value="">Provider default</option>
                      {selectableModels.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.description ? `${option.label} (${option.description})` : option.label}
                        </option>
                      ))}
                    </select>
                    <input
                      aria-label="Custom model ID (optional)"
                      type="text"
                      value={model}
                      placeholder="Or type any custom model ID"
                      onChange={(event) => setModel(event.target.value)}
                    />
                  </>
                ) : (
                  <input
                    id="focus-start-model"
                    type="text"
                    value={model}
                    placeholder="Provider default model"
                    onChange={(event) => setModel(event.target.value)}
                  />
                )}
              </div>
            );
          })()
        : null}

      {error ? (
        <p className={styles.startError} role="alert">
          {error}
        </p>
      ) : null}

      <div className={styles.startActions}>
        <Button
          type="submit"
          variant="primary"
          disabled={!canStart}
          busy={starting}
          busyLabel="Starting…"
          aria-describedby="focus-start-hint"
        >
          Start session
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!bridge || starting}
          onClick={() =>
            onStartTeamwork?.({
              initialPrompt: task.trim() || undefined,
              project: activeProject?.name,
              providerId: activeProvider?.id ?? '',
              model,
              mode,
            })
          }
        >
          <PixelIcon name="people" size={12} />
          Start Teamwork
        </Button>
        <span
          id="focus-start-hint"
          className={styles.startHint}
          data-danger={!bridge || (!activeProvider && !providersLoading) || undefined}
          role="status"
          aria-live="polite"
        >
          {startBlocker ?? 'Ctrl + Enter'}
        </span>
      </div>
      {permissionGuard.dialog}
    </form>
  );
}
