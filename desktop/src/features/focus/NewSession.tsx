import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useBackend } from '../../data/backend';
import type { RunnerNodeRecord } from '../../data/enterprise';
import { useFocusBridge, useOptionalFocusStore } from '../../data/focus';
import {
  createTeamworkRun,
  listTeamworkRunnerNodes,
  loadPreferredRunnerTarget,
  mapPermissionModeToExecutionPolicy,
  parseTeamworkCommand,
  savePreferredRunnerTarget,
} from '../../data/teamwork';
import { getExecutionPolicy } from '../../data/workspace-capabilities';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import type { PluginAgentCatalog, PluginAgentView, Preset, PresetListResponse } from '../../lib/api';
import type { FocusPermissionMode, FocusProviderId, FocusProviderStatus } from '../../types/focus';
import { BrandMark, Button, Pagination, PixelIcon, TextInput, usePagination } from '../../ui';
import {
  AUTO_CONTEXT_VALUE,
  isStartProjectAvailable,
  matchesStartProject,
  resolveAutoContext,
  type StartProject,
} from './autoContext';
import { MODE_OPTIONS, permissionModeSupported, providerBlocker } from './labels';
import { usePermissionModeGuard } from './PermissionModeGuard';
import styles from './focus.module.css';

export type { StartProject };

export interface NewSessionDefaults {
  project?: string;
}

/** Never silently substitute a different repository for an explicit project selection. */
export function selectStartProject(projects: readonly StartProject[], selected: string): StartProject | undefined {
  const usable = projects.filter((entry) => isStartProjectAvailable(entry.status));
  if (!selected || selected === AUTO_CONTEXT_VALUE) return usable[0];
  return usable.find((entry) => matchesStartProject(entry, selected));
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

const STARTER_CHIPS: ReadonlyArray<{ label: string; prompt: string }> = [
  { label: 'Fix failing tests', prompt: 'Find and fix the failing tests, then re-run the test suite.' },
  {
    label: 'Review working tree changes',
    prompt: 'Review the current git diff for bugs, edge cases, and regressions.',
  },
  {
    label: 'Plan a multi-file refactor',
    prompt: 'Inspect the architecture and propose a clean multi-file refactor plan.',
  },
];

const SHORT_MODE_LABEL: Record<FocusPermissionMode, string> = {
  ask: 'Ask',
  'accept-edits': 'Auto-edit',
  plan: 'Plan',
  bypass: 'Bypass',
};

/** The start of every session: where, with whom, how careful, and the task itself. */
export function NewSession({
  projects,
  projectsLoading,
  workspaceFallback,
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
  /** Default workspace root used by Auto mode when no individual repository is pinned. */
  workspaceFallback?: StartProject;
  /** Opens the native folder picker; resolves to the chosen folder, or null when cancelled. */
  onChooseFolder?: () => Promise<StartProject | null>;
  providers: readonly FocusProviderStatus[];
  providersLoading: boolean;
  onRefreshProviders: () => void;
  defaults?: NewSessionDefaults;
  onStarted: (threadId: string) => void;
  onStartTeamwork?: (defaults: {
    initialPrompt?: string;
    skipInterview?: boolean;
    project?: string;
    providerId?: FocusProviderId | '';
    model?: string;
    reasoningEffort?: string;
    mode?: FocusPermissionMode;
    runnerTarget?: string;
  }) => void;
}) {
  const { client, backendUrl } = useBackend();
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const [linking, setLinking] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const usable = useMemo(() => projects.filter((project) => isStartProjectAvailable(project.status)), [projects]);
  const ready = useMemo(() => providers.filter((provider) => providerBlocker(provider) === null), [providers]);
  // Default to Auto (Veasel decides) unless a specific project was deep-linked.
  const [project, setProject] = useState(defaults?.project ?? AUTO_CONTEXT_VALUE);
  const [pinnedRepoPath, setPinnedRepoPath] = useState<string | null>(null);
  const [repoFilter, setRepoFilter] = useState('');
  const [providerId, setProviderId] = useState<FocusProviderId | ''>('');
  const [model, setModel] = useState('');
  const [effort, setEffort] = useState('');
  const [customModelMode, setCustomModelMode] = useState(false);
  const [mode, setMode] = useState<FocusPermissionMode>('ask');
  const [runnerTarget, setRunnerTarget] = useState<string>(() => loadPreferredRunnerTarget());
  const [runnerNodes, setRunnerNodes] = useState<RunnerNodeRecord[]>([]);
  const [allowAutonomous, setAllowAutonomous] = useState(false);
  const [task, setTask] = useState('');

  useEffect(() => {
    if (!backendUrl) {
      setRunnerNodes([]);
      setAllowAutonomous(false);
      return;
    }
    let cancelled = false;
    void listTeamworkRunnerNodes({ baseUrl: backendUrl })
      .then((res) => {
        if (!cancelled) {
          setRunnerNodes(Array.isArray(res?.nodes) ? res.nodes : []);
        }
      })
      .catch(() => {
        if (!cancelled) setRunnerNodes([]);
      });
    void getExecutionPolicy({ baseUrl: backendUrl })
      .then((res) => {
        if (!cancelled) {
          setAllowAutonomous(Boolean(res?.effective_allow_autonomous));
        }
      })
      .catch(() => {
        if (!cancelled) setAllowAutonomous(false);
      });
    return () => {
      cancelled = true;
    };
  }, [backendUrl]);

  const onlineRunnerNodes = runnerNodes.filter((n) => n.status === 'online');
  const [presets, setPresets] = useState<Preset[]>([]);
  const [pluginAgents, setPluginAgents] = useState<PluginAgentView[]>([]);
  const [loadedAgentsDir, setLoadedAgentsDir] = useState<string | null>(null);
  const [specialistKey, setSpecialistKey] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [fanoutOpen, setFanoutOpen] = useState(false);
  const [fanoutTargets, setFanoutTargets] = useState<Array<{ providerId: FocusProviderId; model: string }>>([]);
  const startingRef = useRef(false);

  const isAutoMode = project === AUTO_CONTEXT_VALUE || project === '';
  const pinnedProject = isAutoMode ? undefined : selectStartProject(usable, project);
  const pinnedRepo = useMemo(() => {
    if (!pinnedRepoPath || !pinnedProject?.repositories?.length) return undefined;
    return pinnedProject.repositories.find((repo) => repo.path === pinnedRepoPath);
  }, [pinnedProject, pinnedRepoPath]);
  const projectRepos = useMemo(() => pinnedProject?.repositories ?? [], [pinnedProject]);
  const filteredProjectRepos = useMemo(() => {
    const q = repoFilter.trim().toLowerCase();
    if (!q) return projectRepos;
    return projectRepos.filter((repo) => repo.name.toLowerCase().includes(q) || repo.path.toLowerCase().includes(q));
  }, [projectRepos, repoFilter]);
  const repoPagination = usePagination(
    filteredProjectRepos,
    8,
    JSON.stringify([pinnedProject?.id ?? pinnedProject?.name ?? '', repoFilter.trim().toLowerCase()]),
  );
  const autoResolution = useMemo(
    () =>
      resolveAutoContext({
        task,
        projects: usable,
        // If the user came from a multi-repo Universal Project, still allow
        // smart repo-level routing or workspace-root scoping inside that project.
        scopedProject: pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1 ? pinnedProject : undefined,
        workspaceFallback,
      }),
    [pinnedProject, task, usable, workspaceFallback],
  );
  const activeProject = isAutoMode
    ? autoResolution.targetProject
    : pinnedRepo
      ? {
          id: pinnedRepo.id ?? pinnedRepo.name,
          name: pinnedRepo.name,
          target: pinnedRepo.path,
          status: 'ok',
        }
      : pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1
        ? autoResolution.targetProject
        : pinnedProject;
  const activeDirectory = activeProject?.target?.trim() ?? '';
  const activeProvider = ready.find((entry) => entry.id === providerId) ?? ready[0];

  useEffect(() => {
    if (!client && !bridge) {
      setPresets([]);
      return;
    }
    let cancelled = false;
    const loadPresets = async () => {
      try {
        const response: PresetListResponse | null = client
          ? await client.listPresets()
          : await fetch('/api/v1/presets', {
              credentials: 'same-origin',
              headers: { Accept: 'application/json', 'x-atk-desktop': '1' },
            }).then((res) => (res.ok ? (res.json() as Promise<PresetListResponse>) : null));
        if (!cancelled && response && Array.isArray(response.presets)) {
          setPresets(response.presets.filter((entry) => !entry.archived));
        }
      } catch {
        if (!cancelled) setPresets([]);
      }
    };
    void loadPresets();
    return () => {
      cancelled = true;
    };
  }, [bridge, client]);

  useEffect(() => {
    setPluginAgents([]);
    setLoadedAgentsDir(null);
    setSpecialistKey((current) => (current.startsWith('plugin:') ? '' : current));
    if (!client && !bridge) {
      return;
    }
    let cancelled = false;
    const loadAgents = async () => {
      try {
        const response: PluginAgentCatalog | null = client
          ? await client.listPluginAgents(activeDirectory || undefined)
          : await fetch(
              activeDirectory
                ? `/api/v1/plugins/agents?directory=${encodeURIComponent(activeDirectory)}`
                : '/api/v1/plugins/agents',
              {
                credentials: 'same-origin',
                headers: { Accept: 'application/json', 'x-atk-desktop': '1' },
              },
            ).then((res) => (res.ok ? (res.json() as Promise<PluginAgentCatalog>) : null));
        if (!cancelled) {
          const items = response && Array.isArray(response.agents) ? response.agents : [];
          setPluginAgents(items.filter((entry) => entry.enabled !== false));
          setLoadedAgentsDir(activeDirectory);
        }
      } catch {
        if (!cancelled) {
          setPluginAgents([]);
          setLoadedAgentsDir(activeDirectory);
        }
      }
    };
    void loadAgents();
    return () => {
      cancelled = true;
    };
  }, [activeDirectory, bridge, client]);

  useEffect(() => {
    if (!specialistKey) return;
    if (specialistKey.startsWith('plugin:')) {
      if (loadedAgentsDir !== activeDirectory) return;
      const stillPresent = pluginAgents.some((agent) => `plugin:${agent.id}` === specialistKey);
      if (!stillPresent) setSpecialistKey('');
      return;
    }
    if (specialistKey.startsWith('preset:')) {
      const stillPresent = presets.some((preset) => `preset:${preset.id}` === specialistKey);
      if (!stillPresent) setSpecialistKey('');
    }
  }, [activeDirectory, loadedAgentsDir, pluginAgents, presets, specialistKey]);

  const visiblePluginAgents = useMemo(
    () => (loadedAgentsDir === activeDirectory ? pluginAgents : []),
    [activeDirectory, loadedAgentsDir, pluginAgents],
  );
  const selectedPluginAgent = useMemo(
    () =>
      specialistKey.startsWith('plugin:')
        ? visiblePluginAgents.find((agent) => `plugin:${agent.id}` === specialistKey)
        : undefined,
    [specialistKey, visiblePluginAgents],
  );
  const selectedPreset = useMemo(
    () =>
      specialistKey.startsWith('preset:')
        ? presets.find((preset) => `preset:${preset.id}` === specialistKey)
        : undefined,
    [presets, specialistKey],
  );
  const specialistCreateFields = useMemo(() => {
    if (selectedPluginAgent && loadedAgentsDir === activeDirectory) {
      return { pluginAgent: selectedPluginAgent.id };
    }
    if (selectedPreset) {
      return {
        ...(selectedPreset.system_prompt?.trim() ? { systemPrompt: selectedPreset.system_prompt.trim() } : {}),
        ...(selectedPreset.skills?.length ? { skills: selectedPreset.skills } : {}),
      };
    }
    return {};
  }, [activeDirectory, loadedAgentsDir, selectedPluginAgent, selectedPreset]);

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

  const prevDefaultProjectRef = useRef<string | undefined>(defaults?.project);
  useEffect(() => {
    if (defaults?.project === prevDefaultProjectRef.current) return;
    prevDefaultProjectRef.current = defaults?.project;
    setProject(defaults?.project || AUTO_CONTEXT_VALUE);
    setPinnedRepoPath(null);
  }, [defaults?.project]);

  // The task is the reason this form exists: typing starts there.
  const taskRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    taskRef.current?.focus();
  }, []);

  const toggleFanoutTarget = (targetProviderId: FocusProviderId, targetModel: string) => {
    setFanoutTargets((prev) => {
      const exists = prev.some((item) => item.providerId === targetProviderId && item.model === targetModel);
      if (exists) {
        return prev.filter((item) => !(item.providerId === targetProviderId && item.model === targetModel));
      }
      return [...prev, { providerId: targetProviderId, model: targetModel }];
    });
  };

  const launchFanout = async (targets: readonly { providerId: FocusProviderId; model: string }[]) => {
    if (parseTeamworkCommand(task.trim())) {
      setError(
        'Multi-model fan-out cannot be combined with /teamwork. Deselect fan-out targets or use a single model.',
      );
      return;
    }
    if (startingRef.current || !bridge || !activeProject || !task.trim() || targets.length === 0) return;
    startingRef.current = true;
    setError(null);
    setStarting(true);
    try {
      let firstCreatedId: string | null = null;
      const slugBase =
        titleFromTask(task)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 24) || 'fanout';

      for (let idx = 0; idx < targets.length; idx += 1) {
        const target = targets[idx]!;
        let targetCwd = activeProject.target;
        if (typeof bridge.createWorktree === 'function' && firstCreatedId) {
          const wtBranch = `fanout/${slugBase}-${target.providerId}-${idx + 1}`;
          const wtPath = `${activeProject.target.replace(/\/$/, '')}/.worktrees/${wtBranch.replace(/\//g, '-')}`;
          const wt = await bridge.createWorktree(firstCreatedId, {
            path: wtPath,
            new_branch: wtBranch,
          });
          if (wt.ok && wt.value.path) {
            targetCwd = wt.value.path;
          }
        }
        const created = await bridge.createThread({
          cwd: targetCwd,
          projectName: activeProject.name,
          provider: target.providerId,
          model: target.model || null,
          ...(effort ? { reasoningEffort: effort } : {}),
          permissionMode: mode,
          title: `${titleFromTask(task)} (${target.model || target.providerId})`,
          ...specialistCreateFields,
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
        focusStore?.apply({ kind: 'thread', thread: created.value });
        if (!firstCreatedId) firstCreatedId = created.value.id;
      }
      if (firstCreatedId) onStarted(firstCreatedId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not launch multi-model fan-out.');
    } finally {
      startingRef.current = false;
      setStarting(false);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmedTask = task.trim();
    const parsedTeamwork = parseTeamworkCommand(trimmedTask);
    if (parsedTeamwork) {
      if (parsedTeamwork.kind === 'status') {
        setError('No active session yet. Start a session or launch /teamwork <goal> first.');
        return;
      }
      if (parsedTeamwork.kind === 'cancel') {
        setError('No active session or teamwork run to cancel.');
        return;
      }
      if (fanoutTargets.length > 1) {
        setError(
          'Multi-model fan-out cannot be combined with /teamwork. Deselect fan-out targets or use a single model.',
        );
        return;
      }
      if (!parsedTeamwork.skipInterview || !parsedTeamwork.prompt) {
        onStartTeamwork?.({
          initialPrompt: parsedTeamwork.prompt || undefined,
          skipInterview: parsedTeamwork.skipInterview,
          project: isAutoMode ? AUTO_CONTEXT_VALUE : (pinnedProject?.name ?? activeProject?.name),
          providerId: activeProvider?.id ?? '',
          model,
          reasoningEffort: effort,
          mode,
          runnerTarget: parsedTeamwork.runnerTarget ?? runnerTarget,
        });
        return;
      }
    }
    if (fanoutTargets.length > 1) {
      await launchFanout(fanoutTargets);
      return;
    }
    if (startingRef.current || !bridge || !activeProject || !activeProvider || !trimmedTask) return;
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
        ...(effort ? { reasoningEffort: effort } : {}),
        permissionMode: mode,
        title: titleFromTask(parsedTeamwork ? parsedTeamwork.prompt : task),
        ...specialistCreateFields,
      });
      if (!created.ok) {
        setError(created.error);
        return;
      }
      if (parsedTeamwork && parsedTeamwork.kind === 'launch' && parsedTeamwork.skipInterview && parsedTeamwork.prompt) {
        try {
          const effectiveRunner = (parsedTeamwork.runnerTarget ?? runnerTarget).trim() || 'local';
          await createTeamworkRun(
            created.value.id,
            {
              prompt: parsedTeamwork.prompt,
              skip_interview: true,
              execution_policy: mapPermissionModeToExecutionPolicy(mode, { allowAutonomous }),
              ...(effectiveRunner !== 'local' ? { runner_target: effectiveRunner } : {}),
            },
            backendUrl ? { baseUrl: backendUrl } : undefined,
          );
        } catch (teamworkError) {
          if (typeof bridge.deleteThread === 'function') {
            await bridge.deleteThread(created.value.id).catch(() => undefined);
          }
          throw teamworkError;
        }
        focusStore?.apply({ kind: 'thread', thread: created.value });
        onStarted(created.value.id);
        return;
      }
      const sent = await bridge.send(created.value.id, trimmedTask);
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
        ? !isAutoMode && project
          ? 'The selected repository is unavailable. Choose an available project or switch to Auto.'
          : 'Choose a workspace or pin a folder to start.'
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

  const selectableProjects = useMemo(() => usable.filter((entry) => !entry.isWorkspaceFallback), [usable]);
  const selectValue = isAutoMode ? AUTO_CONTEXT_VALUE : pinnedProject ? pinnedProject.name : '';

  return (
    <form className={styles.start} onSubmit={(event) => void submit(event)} aria-labelledby="focus-start-title">
      <div className={styles.startGuildBanner}>
        <img
          src="/world-art/guild-lantern.webp"
          alt=""
          aria-hidden="true"
          width={36}
          height={42}
          className={styles.startBannerLantern}
        />
        <div className={styles.startHeroHeader}>
          <span className={styles.startGuildRibbon} aria-hidden="true">
            ✦ GUILD QUEST BOARD ✦
          </span>
          <h1 id="focus-start-title" className={styles.startTitle}>
            <span>What should we work on?</span>
          </h1>
          <p className={styles.startSubtitle}>
            Describe a task or choose a starter. Veasel works across all repositories in your Universal Project
            automatically.
          </p>
        </div>
        <div className={styles.startBannerCrew} aria-hidden="true">
          <img src="/veasel-companion.png" alt="" width={56} height={56} className={styles.startBannerMascot} />
          <img src="/world-art/critter-owl.webp" alt="" width={34} height={34} className={styles.startBannerCritter} />
        </div>
      </div>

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

      <div className={styles.starterChips} role="group" aria-label="Task starters">
        {STARTER_CHIPS.map((chip) => (
          <button
            key={chip.label}
            type="button"
            className={styles.starterChip}
            onClick={() => {
              setTask(chip.prompt);
              taskRef.current?.focus();
            }}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <div className={styles.startRow}>
        <div className={styles.startField}>
          <div className={styles.contextHeader}>
            <label htmlFor="focus-start-project">Project</label>
            <span
              className={styles.contextModePill}
              data-matched={
                autoResolution.mode === 'auto-matched-repo' ||
                autoResolution.mode === 'auto-matched-project' ||
                undefined
              }
            >
              {isAutoMode
                ? '✦ Auto'
                : pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1
                  ? '✦ Project Auto'
                  : 'Pinned'}
            </span>
          </div>
          <div className={styles.contextControls}>
            <select
              id="focus-start-project"
              value={selectValue}
              onChange={(event) => {
                setProject(event.target.value || AUTO_CONTEXT_VALUE);
                setPinnedRepoPath(null);
                setRepoFilter('');
              }}
            >
              <option value={AUTO_CONTEXT_VALUE}>✦ Auto - Veasel decides</option>
              {selectableProjects.map((entry) => {
                const repoCount = entry.repositories?.length ?? 0;
                const suffix = repoCount > 1 ? ` (${repoCount} repos)` : '';
                return (
                  <option key={entry.id ?? entry.name} value={entry.name}>
                    {entry.name}
                    {suffix}
                  </option>
                );
              })}
            </select>
            {onChooseFolder ? (
              <Button variant="ghost" size="sm" onClick={linkFolder} busy={linking}>
                <PixelIcon name="projects" size={12} />
                Pin folder…
              </Button>
            ) : null}
          </div>
          {!isAutoMode && project && !activeProject ? (
            <div className={styles.unavailableBox} role="alert">
              <p className={styles.startError}>
                The selected repository is unavailable. Choose an available project before starting.
              </p>
              <Button type="button" variant="secondary" size="sm" onClick={() => setProject(AUTO_CONTEXT_VALUE)}>
                Let Veasel decide (Auto)
              </Button>
            </div>
          ) : null}
          {activeProject ? (
            <div
              className={styles.autoContextCard}
              data-matched={
                autoResolution.mode === 'auto-matched-repo' || autoResolution.mode === 'auto-matched-project'
                  ? true
                  : undefined
              }
            >
              <p className={styles.autoContextLabel}>
                {pinnedRepo
                  ? `Pinned repo · ${pinnedRepo.name}`
                  : isAutoMode || (pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1)
                    ? autoResolution.label
                    : `Pinned · ${activeProject.name}`}
              </p>
              <p className={styles.autoContextDetail}>
                {pinnedRepo
                  ? `Scoped to ${pinnedRepo.name} inside ${pinnedProject?.name}. Click "All ${pinnedProject?.repositories?.length} repos" to return to the full project workspace.`
                  : isAutoMode || (pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1)
                    ? autoResolution.detail
                    : 'Veasel will start directly inside this folder.'}
              </p>
              {pinnedProject && projectRepos.length > 1 ? (
                <>
                  {projectRepos.length > 6 ? (
                    <TextInput
                      type="search"
                      aria-label="Filter linked repositories"
                      placeholder={`Filter ${projectRepos.length} repositories…`}
                      value={repoFilter}
                      onChange={(event) => setRepoFilter(event.target.value)}
                    />
                  ) : null}
                  <div className={styles.startRepoPills} role="group" aria-label="Linked project repositories">
                    <button
                      type="button"
                      className={styles.startRepoPill}
                      data-active={pinnedRepoPath === null || undefined}
                      aria-pressed={pinnedRepoPath === null}
                      title={pinnedProject.workspaceRoot ?? pinnedProject.target}
                      onClick={() => setPinnedRepoPath(null)}
                    >
                      All {projectRepos.length} repos
                    </button>
                    {repoPagination.pageItems.map((repo) => {
                      const isPinned = pinnedRepoPath === repo.path;
                      const isHighlighted =
                        isPinned || (!pinnedRepoPath && autoResolution.matchedRepoName === repo.name);
                      return (
                        <button
                          key={repo.path}
                          type="button"
                          className={styles.startRepoPill}
                          data-active={isHighlighted || undefined}
                          aria-pressed={isPinned}
                          title={`Pin session to ${repo.name} (${repo.path})`}
                          onClick={() => setPinnedRepoPath((current) => (current === repo.path ? null : repo.path))}
                        >
                          {repo.name}
                        </button>
                      );
                    })}
                    {filteredProjectRepos.length === 0 ? (
                      <span className={styles.startRepoPill}>No matching repos</span>
                    ) : null}
                  </div>
                  {filteredProjectRepos.length > 8 ? (
                    <Pagination pagination={repoPagination} label="Project repositories" itemName="repo" />
                  ) : null}
                </>
              ) : null}
              <p className={styles.startPath}>{activeProject.target}</p>
            </div>
          ) : projectsLoading ? (
            <p className={styles.startEmpty}>Discovering workspace context…</p>
          ) : null}
          {linkError ? (
            <p className={styles.startError} role="alert">
              {linkError}
            </p>
          ) : null}
        </div>

        <div className={styles.startField}>
          <label htmlFor="focus-start-mode">Permissions</label>
          <div className={styles.segmentedPills} role="group" aria-label="Permission presets">
            {MODE_OPTIONS.map((option) => {
              const disabled = activeProvider ? !permissionModeSupported(activeProvider, option.id) : false;
              const active = mode === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  className={styles.segmentedPill}
                  data-active={active || undefined}
                  data-danger={option.id === 'bypass' || undefined}
                  aria-pressed={active}
                  disabled={disabled}
                  title={option.hint}
                  onClick={() => permissionGuard.choose(option.id)}
                >
                  {SHORT_MODE_LABEL[option.id]}
                </button>
              );
            })}
          </div>
          <select
            id="focus-start-mode"
            className={styles.srOnlySelect}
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

      <div className={styles.startRow}>
        <div className={styles.startField}>
          <label htmlFor="focus-start-specialist">Specialist / Preset</label>
          <select
            id="focus-start-specialist"
            value={specialistKey}
            onChange={(event) => setSpecialistKey(event.target.value)}
          >
            <option value="">Default general agent</option>
            {visiblePluginAgents.length > 0 ? (
              <optgroup label="Plugin Specialist Agents">
                {visiblePluginAgents.map((agent) => {
                  const scopeTag =
                    agent.scope?.scope && agent.scope.scope !== 'global' ? ` · ${agent.scope.scope}` : '';
                  return (
                    <option key={agent.id} value={`plugin:${agent.id}`}>
                      {agent.name} ({agent.plugin_name}
                      {scopeTag})
                    </option>
                  );
                })}
              </optgroup>
            ) : null}
            {presets.length > 0 ? (
              <optgroup label="Presets">
                {presets.map((preset) => (
                  <option key={preset.id} value={`preset:${preset.id}`}>
                    {preset.role ? `${preset.name} (${preset.role})` : preset.name}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
          {selectedPluginAgent?.description ? (
            <p className={styles.startHint}>{selectedPluginAgent.description}</p>
          ) : selectedPreset?.goal ? (
            <p className={styles.startHint}>{selectedPreset.goal}</p>
          ) : null}
        </div>

        <div className={styles.startField}>
          <label htmlFor="focus-start-runner">Runner</label>
          <select
            id="focus-start-runner"
            value={runnerTarget}
            onChange={(event) => {
              const next = event.target.value || 'local';
              setRunnerTarget(next);
              savePreferredRunnerTarget(next);
            }}
          >
            <option value="local">Local (this host)</option>
            {onlineRunnerNodes.length > 0 ? (
              <option value="auto">Auto (best online runner · {onlineRunnerNodes.length} online)</option>
            ) : null}
            {runnerNodes.map((node) => {
              const isOnline = node.status === 'online';
              const labelSuffix = node.labels?.length ? ` · ${node.labels.slice(0, 3).join(', ')}` : '';
              return (
                <option key={node.id} value={node.name} disabled={!isOnline}>
                  {node.name} ({node.status} · {node.active_runs}/{node.max_concurrent_runs}
                  {labelSuffix})
                </option>
              );
            })}
          </select>
          <p className={styles.startHint}>
            {runnerTarget === 'local'
              ? 'Runs locally on this Veasel host.'
              : runnerTarget === 'auto'
                ? 'Dispatches Teamwork tasks to the least-busy online runner.'
                : `Targets runner node "${runnerTarget}" for Teamwork execution.`}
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
        {providers.length > 0 ? (
          <div className={styles.providerChipGrid}>
            {providers.map((provider) => {
              const blocker = providerBlocker(provider);
              const selected = activeProvider?.id === provider.id;
              const dotTone = blocker ? 'blocked' : provider.auth;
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
                      setCustomModelMode(false);
                      setEffort('');
                    }}
                  />
                  <span className={styles.providerName}>
                    <span className={styles.providerStatusDot} data-auth={dotTone} aria-hidden="true" />
                    <BrandMark brand={provider.id} size={14} tinted />
                    <span>{provider.label}</span>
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
          </div>
        ) : null}
      </fieldset>

      {activeProvider
        ? (() => {
            const selectableModels = mergeHarnessModels(activeProvider.id, activeProvider.models);
            const matchesSelectOption = selectableModels.some((option) => option.id === model);
            const isCustomActive = customModelMode || (Boolean(model) && !matchesSelectOption);
            const selectedModelEntry = selectableModels.find((option) => option.id === model);
            const effortOptions = getEffortOptionsForHarness(
              activeProvider.id,
              selectedModelEntry?.supportedEfforts ?? activeProvider.supportedEfforts,
              effort,
            );
            return (
              <div className={styles.startRow}>
                <div className={styles.startField}>
                  <label htmlFor="focus-start-model">Model</label>
                  <select
                    id="focus-start-model"
                    aria-label="Model"
                    value={isCustomActive ? '__custom__' : matchesSelectOption ? model : ''}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (next === '__custom__') {
                        setCustomModelMode(true);
                      } else {
                        setCustomModelMode(false);
                        setModel(next);
                      }
                    }}
                  >
                    <option value="">Provider default</option>
                    {selectableModels.map((option) => (
                      <option key={option.id} value={option.id}>
                        {option.description ? `${option.label} (${option.description})` : option.label}
                      </option>
                    ))}
                    <option value="__custom__">Custom model...</option>
                  </select>
                  {isCustomActive ? (
                    <input
                      aria-label="Custom model ID (optional)"
                      type="text"
                      value={model}
                      placeholder="Enter custom model ID"
                      onChange={(event) => setModel(event.target.value)}
                    />
                  ) : null}
                </div>
                <div className={styles.startField}>
                  <label htmlFor="focus-start-effort">Reasoning effort</label>
                  <select
                    id="focus-start-effort"
                    aria-label="Reasoning effort"
                    value={effort}
                    onChange={(event) => setEffort(event.target.value)}
                  >
                    {effortOptions.map((option) => (
                      <option key={option.value || '__default__'} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            );
          })()
        : null}

      {ready.length > 1 || (activeProvider?.models?.length ?? 0) > 1 ? (
        <div className={styles.fanoutPanel}>
          <button
            type="button"
            className={styles.composerFooterPill}
            aria-expanded={fanoutOpen}
            onClick={() => setFanoutOpen((open) => !open)}
          >
            Multi-model fan-out{' '}
            {fanoutTargets.length > 0 ? `(${fanoutTargets.length} selected)` : '(Shift+click Start)'}
          </button>
          {fanoutOpen ? (
            <div className={styles.fanoutList} role="group" aria-label="Multi-model fan-out targets">
              {ready.flatMap((prov) => {
                const provModels = (prov.models ?? []).filter((m) => m.id !== 'default');
                const entries = provModels.length > 0 ? provModels : [{ id: '', label: 'Default' }];
                return entries.map((m) => {
                  const checked = fanoutTargets.some((item) => item.providerId === prov.id && item.model === m.id);
                  return (
                    <label key={`${prov.id}:${m.id}`} className={styles.fanoutChoice}>
                      <input type="checkbox" checked={checked} onChange={() => toggleFanoutTarget(prov.id, m.id)} />
                      <span>
                        {prov.label}: {m.label}
                      </span>
                    </label>
                  );
                });
              })}
            </div>
          ) : null}
        </div>
      ) : null}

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
          onClick={(event) => {
            if (event.shiftKey) {
              event.preventDefault();
              if (fanoutTargets.length >= 2) {
                void launchFanout(fanoutTargets);
              } else if (ready.length >= 2) {
                const defaultTargets = ready.slice(0, 3).map((p) => ({
                  providerId: p.id,
                  model: (p.models ?? []).find((m) => m.id !== 'default')?.id ?? '',
                }));
                setFanoutOpen(true);
                setFanoutTargets(defaultTargets);
                void launchFanout(defaultTargets);
              } else {
                setFanoutOpen(true);
              }
            }
          }}
        >
          {fanoutTargets.length > 1 ? `Fan out (${fanoutTargets.length} worktrees)` : 'Start session'}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={!bridge || starting}
          onClick={() =>
            onStartTeamwork?.({
              initialPrompt: task.trim() || undefined,
              project: isAutoMode ? AUTO_CONTEXT_VALUE : (pinnedProject?.name ?? activeProject?.name),
              providerId: activeProvider?.id ?? '',
              model,
              reasoningEffort: effort,
              mode,
              runnerTarget,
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
