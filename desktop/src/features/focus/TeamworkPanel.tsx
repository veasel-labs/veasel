import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { RunnerNodeRecord } from '../../data/enterprise';
import { useFocusBridge, useOptionalFocusStore } from '../../data/focus';
import { getExecutionPolicy, updateExecutionPolicy } from '../../data/workspace-capabilities';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import {
  cancelTeamworkRun,
  createTeamworkRun,
  holdTeamworkTask,
  integrateTeamworkRun,
  isTeamworkActive,
  isTeamworkTerminal,
  listTeamworkRunnerNodes,
  loadPreferredRunnerTarget,
  mapPermissionModeToExecutionPolicy,
  releaseTeamworkTask,
  savePreferredRunnerTarget,
  submitTeamworkInterview,
  type TeamworkIntegrateResponse,
  type TeamworkInterviewAnswer,
  type TeamworkRunSnapshot,
} from '../../data/teamwork';
import type { FocusPermissionMode, FocusProviderId, FocusProviderStatus, FocusThread } from '../../types/focus';
import { Button, ConfirmAction, Dialog, Pagination, PixelIcon, usePagination } from '../../ui';
import { MODE_OPTIONS, permissionModeSupported, providerBlocker } from './labels';
import { Markdown } from './Markdown';
import { AUTO_CONTEXT_VALUE, resolveAutoContext } from './autoContext';
import { selectStartProject, titleFromTask, type StartProject } from './NewSession';
import { usePermissionModeGuard } from './PermissionModeGuard';
import styles from './focus.module.css';

const TEAMWORK_PHASES = [
  { index: 1, key: 'interviewing', label: '1. Interview' },
  { index: 2, key: 'planning', label: '2. Plan' },
  { index: 3, key: 'running', label: '3. Execute' },
  { index: 4, key: 'verifying', label: '4. Verify' },
] as const;

const STATUS_BADGE_LABELS: Record<string, string> = {
  interviewing: 'Interviewing',
  planning: 'Planning',
  running: 'Running',
  verifying: 'Verifying',
  completed: 'Completed',
  failed: 'Failed',
  cancelled: 'Cancelled',
  queued: 'Queued',
  working: 'Working',
  waiting: 'Waiting',
  uncertain: 'Uncertain',
  skipped: 'Skipped',
};

function statusLabel(status: string): string {
  return STATUS_BADGE_LABELS[status] ?? status;
}

function phaseStepState(
  stepIndex: number,
  snapshot: TeamworkRunSnapshot,
): 'done' | 'active' | 'upcoming' | 'failed' | 'cancelled' {
  const { status, phase_index: phaseIndex } = snapshot.run;
  const activeStep =
    status === 'interviewing'
      ? 1
      : status === 'planning'
        ? 2
        : status === 'running'
          ? 3
          : status === 'verifying'
            ? 4
            : Math.max(1, phaseIndex || 4);

  if (status === 'completed') return 'done';
  if (status === 'failed') {
    if (stepIndex < activeStep) return 'done';
    if (stepIndex === activeStep) return 'failed';
    return 'upcoming';
  }
  if (status === 'cancelled') {
    if (stepIndex < activeStep) return 'done';
    if (stepIndex === activeStep) return 'cancelled';
    return 'upcoming';
  }
  if (stepIndex < activeStep) return 'done';
  if (stepIndex === activeStep) return 'active';
  return 'upcoming';
}

function classifyExecutionPolicyError(message: string | null): 'auto-edit' | 'autonomous' | null {
  if (!message) return null;
  if (message.includes('VEASEL_ALLOW_AUTONOMOUS_EXECUTION') || message.includes('Sandbox-auto / autonomous')) {
    return 'autonomous';
  }
  if (message.includes('VEASEL_ALLOW_AUTO_EDIT') || message.includes('Auto-edit execution policy is disabled')) {
    return 'auto-edit';
  }
  return null;
}

export interface TeamworkModalDefaults {
  initialPrompt?: string;
  skipInterview?: boolean;
  project?: string;
  providerId?: FocusProviderId | '';
  model?: string;
  reasoningEffort?: string;
  mode?: FocusPermissionMode;
  runnerTarget?: string;
}

export function TeamworkModal({
  open,
  onClose,
  thread,
  snapshot,
  baseUrl,
  projects = [],
  workspaceFallback,
  onChooseFolder,
  providers = [],
  onRefreshProviders,
  defaults,
  forceGoalEntry = false,
  onThreadCreated,
  onLaunched,
}: {
  open: boolean;
  onClose: () => void;
  thread: FocusThread | null;
  snapshot: TeamworkRunSnapshot | null;
  baseUrl: string | null;
  projects?: readonly StartProject[];
  workspaceFallback?: StartProject;
  onChooseFolder?: () => Promise<StartProject | null>;
  providers?: readonly FocusProviderStatus[];
  onRefreshProviders?: () => void;
  defaults?: TeamworkModalDefaults | null;
  forceGoalEntry?: boolean;
  onThreadCreated?: (threadId: string) => void;
  onLaunched?: (snapshot: TeamworkRunSnapshot) => void;
}) {
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const queryClient = useQueryClient();

  const usableProjects = useMemo(
    () => projects.filter((entry) => entry.status === 'ok' || entry.status === 'active'),
    [projects],
  );
  const readyProviders = useMemo(() => providers.filter((entry) => providerBlocker(entry) === null), [providers]);

  const [goal, setGoal] = useState('');
  const [project, setProject] = useState('');
  const [providerId, setProviderId] = useState<FocusProviderId | ''>('');
  const [model, setModel] = useState('');
  const [customModelMode, setCustomModelMode] = useState(false);
  const [effort, setEffort] = useState('');
  const [mode, setMode] = useState<FocusPermissionMode>('ask');
  const [runnerTarget, setRunnerTarget] = useState<string>(() => loadPreferredRunnerTarget());
  const [enableAutoEditOnLaunch, setEnableAutoEditOnLaunch] = useState(true);
  const [lastSkipInterview, setLastSkipInterview] = useState(false);
  const [enablingPolicy, setEnablingPolicy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);

  // Optimistic interview snapshot returned directly by POST /teamwork or POST /interview
  const [localSnapshot, setLocalSnapshot] = useState<TeamworkRunSnapshot | null>(null);
  const [radioValues, setRadioValues] = useState<Record<string, string>>({});
  const [textValues, setTextValues] = useState<Record<string, string>>({});
  const [additionalNotes, setAdditionalNotes] = useState('');

  const goalRef = useRef<HTMLTextAreaElement>(null);
  const interviewSubmittingRef = useRef(false);

  useEffect(() => {
    if (!open) {
      setLocalSnapshot(null);
      setError(null);
      setEnablingPolicy(false);
      interviewSubmittingRef.current = false;
      return;
    }
    setGoal(defaults?.initialPrompt ?? '');
    setProject(defaults?.project ?? AUTO_CONTEXT_VALUE);
    setProviderId(defaults?.providerId ?? '');
    setModel(defaults?.model ?? '');
    setCustomModelMode(false);
    setEffort(defaults?.reasoningEffort ?? '');
    setMode(defaults?.mode ?? 'ask');
    setRunnerTarget(defaults?.runnerTarget ?? loadPreferredRunnerTarget());
    setEnableAutoEditOnLaunch(true);
    setLastSkipInterview(Boolean(defaults?.skipInterview));
    setEnablingPolicy(false);
    setRadioValues({});
    setTextValues({});
    setAdditionalNotes('');
    setError(null);
    interviewSubmittingRef.current = false;
  }, [open, defaults]);

  const effectiveSnapshot = useMemo(() => {
    if (forceGoalEntry && !localSnapshot) return null;
    if (localSnapshot && snapshot && localSnapshot.run.id === snapshot.run.id) {
      // Prefer server `snapshot` only when it has clearly advanced past `localSnapshot`.
      if (snapshot.run.status !== 'interviewing' && localSnapshot.run.status === 'interviewing') return snapshot;
      if (snapshot.interview.round > localSnapshot.interview.round) return snapshot;
      if (snapshot.interview.answers.length > localSnapshot.interview.answers.length) return snapshot;
      if (snapshot.interview.answers.length < localSnapshot.interview.answers.length) return localSnapshot;
      if (
        snapshot.interview.round === localSnapshot.interview.round &&
        localSnapshot.interview.generating &&
        !snapshot.interview.generating &&
        (snapshot.interview.questions.length > 0 ||
          Boolean(snapshot.interview.error) ||
          snapshot.interview.ready_to_launch)
      ) {
        return snapshot;
      }
      if (
        snapshot.interview.round === localSnapshot.interview.round &&
        snapshot.interview.ready_to_launch &&
        !localSnapshot.interview.ready_to_launch
      ) {
        return snapshot;
      }
      if (snapshot.run.updated_at > localSnapshot.run.updated_at) return snapshot;
      return localSnapshot;
    }
    return localSnapshot ?? snapshot;
  }, [forceGoalEntry, localSnapshot, snapshot]);

  const isInterviewing = effectiveSnapshot?.run.status === 'interviewing';
  const showGoalForm = !isInterviewing && (!effectiveSnapshot || forceGoalEntry);
  const executionPolicyQuery = useQuery({
    queryKey: ['veasel', 'execution-policy'],
    queryFn: () => getExecutionPolicy({ baseUrl }),
    enabled: open && showGoalForm && !localSnapshot && Boolean(baseUrl),
    retry: false,
  });
  const executionPolicyData =
    executionPolicyQuery.data &&
    typeof executionPolicyQuery.data === 'object' &&
    !Array.isArray(executionPolicyQuery.data) &&
    typeof executionPolicyQuery.data.effective_allow_auto_edit === 'boolean'
      ? executionPolicyQuery.data
      : null;

  const runnerNodesQuery = useQuery({
    queryKey: ['veasel', 'runner-nodes', baseUrl],
    queryFn: () => listTeamworkRunnerNodes({ baseUrl }),
    enabled: open && showGoalForm && Boolean(baseUrl),
    staleTime: 15_000,
    retry: false,
  });
  const runnerNodes: RunnerNodeRecord[] = Array.isArray(runnerNodesQuery.data?.nodes)
    ? runnerNodesQuery.data.nodes
    : [];
  const onlineRunnerNodes = runnerNodes.filter((n) => n.status === 'online');

  const isAutoMode = project === AUTO_CONTEXT_VALUE || project === '';
  const pinnedProject = isAutoMode ? undefined : selectStartProject(usableProjects, project);
  const autoResolution = useMemo(
    () =>
      resolveAutoContext({
        task: goal,
        projects: usableProjects,
        scopedProject: pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1 ? pinnedProject : undefined,
        workspaceFallback,
      }),
    [goal, pinnedProject, usableProjects, workspaceFallback],
  );
  const activeProject = isAutoMode
    ? autoResolution.targetProject
    : pinnedProject && (pinnedProject.repositories?.length ?? 0) > 1
      ? autoResolution.targetProject
      : pinnedProject;
  const activeProvider = readyProviders.find((entry) => entry.id === providerId) ?? readyProviders[0];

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

  const newSessionBlocker =
    thread !== null
      ? null
      : !bridge
        ? 'Veasel backend is not connected.'
        : !activeProject
          ? project
            ? 'The selected repository is unavailable. Choose an available project.'
            : 'Choose a repository folder to start.'
          : !activeProvider
            ? providers.length > 0
              ? 'Sign in to an agent to start.'
              : 'Install a supported coding agent to start.'
            : null;

  const canStartGoal = Boolean(goal.trim()) && newSessionBlocker === null && !launching && !enablingPolicy;
  const policyErrorKind = classifyExecutionPolicyError(error);

  const handleLaunchGoal = async (skipInterview: boolean, forceEnablePolicy?: 'auto-edit' | 'autonomous') => {
    const trimmed = goal.trim();
    if (!trimmed || launching) return;
    setError(null);
    setLastSkipInterview(skipInterview);
    setLaunching(true);
    if (forceEnablePolicy) {
      setEnablingPolicy(true);
    }
    try {
      if (forceEnablePolicy === 'autonomous') {
        const updatedPolicy = await updateExecutionPolicy(
          { allow_autonomous: true, allow_auto_edit: true },
          { baseUrl },
        );
        queryClient.setQueryData(['veasel', 'execution-policy'], updatedPolicy);
        void queryClient.invalidateQueries({ queryKey: ['veasel', 'execution-policy'], refetchType: 'inactive' });
      } else if (
        forceEnablePolicy === 'auto-edit' ||
        (executionPolicyData && !executionPolicyData.effective_allow_auto_edit && enableAutoEditOnLaunch)
      ) {
        const updatedPolicy = await updateExecutionPolicy({ allow_auto_edit: true }, { baseUrl });
        queryClient.setQueryData(['veasel', 'execution-policy'], updatedPolicy);
        void queryClient.invalidateQueries({ queryKey: ['veasel', 'execution-policy'], refetchType: 'inactive' });
      }

      let targetThreadId = thread?.id ?? null;
      let policyMode: FocusPermissionMode | string = thread?.permissionMode ?? mode;

      if (!targetThreadId) {
        if (!bridge || !activeProject || !activeProvider) {
          throw new Error(newSessionBlocker ?? 'Select a project and agent to start.');
        }
        const created = await bridge.createThread({
          cwd: activeProject.target,
          projectName: activeProject.name,
          provider: activeProvider.id,
          model: model || null,
          ...(effort ? { reasoningEffort: effort } : {}),
          permissionMode: mode,
          title: titleFromTask(trimmed),
        });
        if (!created.ok) {
          throw new Error(created.error);
        }
        focusStore?.apply({ kind: 'thread', thread: created.value });
        targetThreadId = created.value.id;
        policyMode = created.value.permissionMode;
        onThreadCreated?.(created.value.id);
      }

      const effectiveAllowAutonomous =
        forceEnablePolicy === 'autonomous' || Boolean(executionPolicyData?.effective_allow_autonomous);
      const effectiveRunner = runnerTarget.trim() || 'local';
      savePreferredRunnerTarget(effectiveRunner);

      const createdRun = await createTeamworkRun(
        targetThreadId,
        {
          prompt: trimmed,
          skip_interview: skipInterview,
          execution_policy: mapPermissionModeToExecutionPolicy(policyMode, {
            allowAutonomous: effectiveAllowAutonomous,
          }),
          ...(effectiveRunner && effectiveRunner !== 'local' ? { runner_target: effectiveRunner } : {}),
        },
        { baseUrl },
      );

      queryClient.setQueryData(['teamwork', targetThreadId], createdRun);
      await queryClient.invalidateQueries({ queryKey: ['teamwork', targetThreadId] });
      if (createdRun.run.status === 'interviewing') {
        setLocalSnapshot(createdRun);
        setRadioValues({});
        setTextValues({});
        setAdditionalNotes('');
      } else {
        onLaunched?.(createdRun);
        onClose();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLaunching(false);
      setEnablingPolicy(false);
    }
  };

  const interviewMutation = useMutation({
    mutationFn: async ({
      action,
      answers,
      notes,
    }: {
      action: 'answer' | 'launch' | 'skip';
      answers?: TeamworkInterviewAnswer[];
      notes?: string;
    }) => {
      if (!effectiveSnapshot) throw new Error('No active teamwork run.');
      return submitTeamworkInterview(
        effectiveSnapshot.run.session_id,
        effectiveSnapshot.run.id,
        {
          action,
          ...(answers && answers.length > 0 ? { answers } : {}),
          ...(notes && notes.trim() ? { additional_notes: notes.trim() } : {}),
        },
        { baseUrl },
      );
    },
    onSuccess: async (nextSnapshot, variables) => {
      setError(null);
      setLocalSnapshot(nextSnapshot);
      queryClient.setQueryData(['teamwork', nextSnapshot.run.session_id], nextSnapshot);
      await queryClient.invalidateQueries({ queryKey: ['teamwork', nextSnapshot.run.session_id] });
      if (variables.action === 'skip' || variables.action === 'launch' || nextSnapshot.run.status !== 'interviewing') {
        onLaunched?.(nextSnapshot);
        onClose();
      } else {
        setRadioValues({});
        setTextValues({});
        setAdditionalNotes('');
      }
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    },
    onSettled: () => {
      interviewSubmittingRef.current = false;
    },
  });

  const cancelInterviewMutation = useMutation({
    mutationFn: async () => {
      if (!effectiveSnapshot) throw new Error('No active teamwork run.');
      return cancelTeamworkRun(effectiveSnapshot.run.session_id, effectiveSnapshot.run.id, { baseUrl });
    },
    onSuccess: async (nextSnapshot) => {
      setError(null);
      setLocalSnapshot(null);
      await queryClient.invalidateQueries({ queryKey: ['teamwork', nextSnapshot.run.session_id] });
      onClose();
    },
    onError: (cause) => {
      setError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  const collectAnswers = (snap: TeamworkRunSnapshot): TeamworkInterviewAnswer[] => {
    const answers: TeamworkInterviewAnswer[] = [];
    for (const q of snap.interview.questions) {
      const selected = radioValues[q.id] ?? '';
      const typed = (textValues[q.id] ?? '').trim();
      const chosen = selected === '__other__' ? 'Other' : selected;
      const combined = chosen && typed ? `${chosen} - ${typed}` : chosen || typed;
      if (combined) {
        answers.push({ question_id: q.id, answer: combined });
      }
    }
    return answers;
  };

  const triggerInterview = (
    action: 'answer' | 'launch' | 'skip',
    answers?: TeamworkInterviewAnswer[],
    notes?: string,
  ) => {
    if (interviewSubmittingRef.current || interviewMutation.isPending) return;
    interviewSubmittingRef.current = true;
    interviewMutation.mutate({ action, answers, notes });
  };

  const handleInterviewSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!effectiveSnapshot || effectiveSnapshot.interview.generating) return;
    const answers = collectAnswers(effectiveSnapshot);
    if (effectiveSnapshot.interview.ready_to_launch) {
      triggerInterview('launch', answers, additionalNotes);
      return;
    }
    triggerInterview('answer', answers, additionalNotes);
  };

  const interview = effectiveSnapshot?.interview;
  const collectedAnswers = effectiveSnapshot ? collectAnswers(effectiveSnapshot) : [];
  const hasAnyInterviewInput = collectedAnswers.length > 0 || Boolean(additionalNotes.trim());

  const title = isInterviewing ? 'Teamwork Scoping Interview' : thread ? 'Start Teamwork' : 'New Teamwork Session';

  const description = isInterviewing
    ? `Round ${interview?.round ?? 1} of ${interview?.max_rounds ?? 2} - clarify scope before the team begins, or skip directly to launch.`
    : 'Coordinate explorer, implementer, and reviewer agents in isolated worktrees with live progress tracking.';

  return (
    <Dialog open={open} onClose={onClose} title={title} description={description} size="wide" initialFocus={goalRef}>
      {isInterviewing && effectiveSnapshot && interview ? (
        <form className={styles.teamworkModalForm} onSubmit={handleInterviewSubmit}>
          <div className={styles.teamworkGoalCard}>
            <span className={styles.teamworkFieldLabel}>Goal</span>
            <p className={styles.teamworkGoalText}>{effectiveSnapshot.run.goal}</p>
          </div>

          {error ? (
            <p className={styles.startError} role="alert">
              {error}
            </p>
          ) : null}

          {interview.error ? (
            <p className={styles.startError} role="alert">
              {interview.error}
            </p>
          ) : null}

          {interview.generating ? (
            <div className={styles.working} role="status" aria-live="polite">
              <span className={styles.spinner} aria-hidden="true" />
              <span>Preparing scoping questions…</span>
            </div>
          ) : (
            <>
              {interview.questions.map((question) => (
                <fieldset className={styles.userInputQuestion} key={question.id}>
                  <legend>{question.header}</legend>
                  <p>{question.question}</p>
                  {question.options && question.options.length > 0 ? (
                    <div className={styles.userInputOptions}>
                      {question.options.map((option, index) => (
                        <div key={option.label}>
                          <input
                            id={`teamwork-opt-${question.id}-${index}`}
                            type="radio"
                            name={`teamwork-question-${question.id}`}
                            aria-label={option.label}
                            value={option.label}
                            checked={radioValues[question.id] === option.label}
                            onChange={() => setRadioValues((current) => ({ ...current, [question.id]: option.label }))}
                          />
                          <span>
                            <strong>{option.label}</strong>
                            {option.description ? <small>{option.description}</small> : null}
                          </span>
                        </div>
                      ))}
                      {question.allow_other ? (
                        <div>
                          <input
                            id={`teamwork-opt-${question.id}-other`}
                            type="radio"
                            name={`teamwork-question-${question.id}`}
                            aria-label="Other"
                            value="__other__"
                            checked={radioValues[question.id] === '__other__'}
                            onChange={() => setRadioValues((current) => ({ ...current, [question.id]: '__other__' }))}
                          />
                          <span>
                            <strong>Other</strong>
                            <small>Add details below.</small>
                          </span>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  <label className={styles.userInputAnswer}>
                    <span>
                      {question.options && question.options.length > 0
                        ? 'Additional details (optional)'
                        : 'Your answer'}
                    </span>
                    <input
                      type="text"
                      autoComplete="off"
                      value={textValues[question.id] ?? ''}
                      onChange={(event) =>
                        setTextValues((current) => ({ ...current, [question.id]: event.target.value }))
                      }
                    />
                  </label>
                </fieldset>
              ))}

              <label className={styles.teamworkNotesField}>
                <span>Additional notes (optional)</span>
                <textarea
                  rows={2}
                  value={additionalNotes}
                  onChange={(event) => setAdditionalNotes(event.target.value)}
                  placeholder="Constraints, files to focus on, or acceptance checks…"
                />
              </label>
            </>
          )}

          <div className={styles.teamworkModalActions}>
            <Button
              variant="ghost"
              disabled={cancelInterviewMutation.isPending}
              onClick={() => cancelInterviewMutation.mutate()}
            >
              Stop Team
            </Button>
            <Button
              variant="secondary"
              disabled={interviewMutation.isPending || cancelInterviewMutation.isPending}
              busy={interviewMutation.isPending && interviewMutation.variables?.action === 'skip'}
              busyLabel="Launching…"
              onClick={() => triggerInterview('skip', undefined, additionalNotes)}
            >
              {interview.generating ? 'Skip Interview & Launch' : 'Skip & Launch'}
            </Button>
            {!interview.generating && !interview.ready_to_launch && interview.questions.length > 0 ? (
              <Button
                type="submit"
                variant="secondary"
                disabled={!hasAnyInterviewInput || interviewMutation.isPending}
                busy={interviewMutation.isPending && interviewMutation.variables?.action === 'answer'}
                busyLabel="Submitting…"
              >
                Submit Answers
              </Button>
            ) : null}
            {!interview.generating ? (
              <Button
                type="button"
                variant="primary"
                disabled={interviewMutation.isPending}
                busy={interviewMutation.isPending && interviewMutation.variables?.action === 'launch'}
                busyLabel="Launching…"
                onClick={() => triggerInterview('launch', collectedAnswers, additionalNotes)}
              >
                Launch Team
              </Button>
            ) : null}
          </div>
        </form>
      ) : (
        <form
          className={styles.teamworkModalForm}
          onSubmit={(event) => {
            event.preventDefault();
            void handleLaunchGoal(Boolean(defaults?.skipInterview));
          }}
        >
          {thread === null ? (
            <div className={styles.teamworkSessionSetup}>
              <div className={styles.startRow}>
                <div className={styles.startField}>
                  <label htmlFor="teamwork-start-project">Project</label>
                  <select
                    id="teamwork-start-project"
                    value={isAutoMode ? AUTO_CONTEXT_VALUE : (pinnedProject?.name ?? '')}
                    onChange={(event) => setProject(event.target.value || AUTO_CONTEXT_VALUE)}
                  >
                    <option value={AUTO_CONTEXT_VALUE}>✦ Auto - Veasel decides</option>
                    {usableProjects
                      .filter((entry) => !entry.isWorkspaceFallback)
                      .map((entry) => (
                        <option key={entry.id ?? entry.name} value={entry.name}>
                          {entry.name}
                        </option>
                      ))}
                  </select>
                  {activeProject ? (
                    <p className={styles.startHint}>
                      {isAutoMode ? autoResolution.label : `Pinned · ${activeProject.name}`}
                    </p>
                  ) : null}
                  {onChooseFolder ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void onChooseFolder().then((chosen) => {
                          if (chosen) setProject(chosen.name);
                        });
                      }}
                    >
                      <PixelIcon name="projects" size={12} />
                      Pin folder…
                    </Button>
                  ) : null}
                </div>

                <div className={styles.startField}>
                  <label htmlFor="teamwork-start-mode">Permissions</label>
                  <select
                    id="teamwork-start-mode"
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
                </div>
              </div>

              <div className={styles.startRow}>
                <div className={styles.startField}>
                  <label htmlFor="teamwork-start-provider">
                    Agent{' '}
                    {onRefreshProviders ? (
                      <button type="button" className={styles.linkButton} onClick={onRefreshProviders}>
                        Check again
                      </button>
                    ) : null}
                  </label>
                  {readyProviders.length > 0 ? (
                    <select
                      id="teamwork-start-provider"
                      value={activeProvider?.id ?? ''}
                      onChange={(event) => {
                        setProviderId(event.target.value as FocusProviderId);
                        setModel('');
                        setCustomModelMode(false);
                        setEffort('');
                      }}
                    >
                      {readyProviders.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.label}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className={styles.startError} role="status">
                      {newSessionBlocker ?? 'No signed-in agent available.'}
                    </p>
                  )}
                </div>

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
                        <>
                          <div className={styles.startField}>
                            <label htmlFor="teamwork-start-model">Model</label>
                            <select
                              id="teamwork-start-model"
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
                                  {option.label}
                                </option>
                              ))}
                              <option value="__custom__">Custom model...</option>
                            </select>
                            {isCustomActive ? (
                              <input
                                aria-label="Custom teamwork model ID"
                                type="text"
                                value={model}
                                placeholder="Enter custom model ID"
                                onChange={(event) => setModel(event.target.value)}
                              />
                            ) : null}
                          </div>
                          <div className={styles.startField}>
                            <label htmlFor="teamwork-start-effort">Reasoning effort</label>
                            <select
                              id="teamwork-start-effort"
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
                        </>
                      );
                    })()
                  : null}
              </div>
              {permissionGuard.dialog}
            </div>
          ) : null}

          <div className={styles.startField}>
            <label htmlFor="teamwork-start-runner">Runner</label>
            <select
              id="teamwork-start-runner"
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
                ? 'Workers run locally on this Veasel host.'
                : runnerTarget === 'auto'
                  ? 'Tasks dispatch automatically to the least-busy online runner node.'
                  : `Tasks dispatch directly to runner node "${runnerTarget}".`}
            </p>
          </div>

          <label className={styles.teamworkNotesField} htmlFor="teamwork-goal-input">
            <span>Teamwork goal</span>
            <textarea
              id="teamwork-goal-input"
              ref={goalRef}
              rows={4}
              value={goal}
              onChange={(event) => setGoal(event.target.value)}
              placeholder="Describe the project or feature you want the multi-agent team to build and verify…"
            />
          </label>

          {executionPolicyData ? (
            <div
              className={styles.teamworkPolicyBox}
              data-state={executionPolicyData.effective_allow_auto_edit ? 'ready' : 'needs-auto-edit'}
            >
              <div className={styles.teamworkPolicyHeader}>
                <strong>Execution Policy</strong>
                <span
                  className={styles.teamworkStatusPill}
                  data-status={executionPolicyData.effective_allow_auto_edit ? 'completed' : 'waiting'}
                >
                  {executionPolicyData.effective_allow_autonomous
                    ? 'Autonomous enabled'
                    : executionPolicyData.effective_allow_auto_edit
                      ? 'Auto-Edit enabled'
                      : 'Ask before edits'}
                </span>
              </div>
              {!executionPolicyData.effective_allow_auto_edit ? (
                <>
                  <label className={styles.teamworkPolicyToggle}>
                    <input
                      type="checkbox"
                      checked={enableAutoEditOnLaunch}
                      onChange={(event) => setEnableAutoEditOnLaunch(event.target.checked)}
                    />
                    <span>Teamwork edits files in isolated Git worktrees (requires Auto-Edit)</span>
                  </label>
                  <p className={styles.teamworkPolicyHint}>
                    {enableAutoEditOnLaunch
                      ? 'Auto-Edit will be enabled and saved automatically when you launch Teamwork.'
                      : 'Enable Auto-Edit so Teamwork workers can edit isolated worktree files.'}
                  </p>
                </>
              ) : (
                <p className={styles.teamworkPolicyHint}>
                  Workers can edit files inside isolated Git worktrees without restarting Veasel.
                </p>
              )}
            </div>
          ) : null}

          {newSessionBlocker ? (
            <p className={styles.startHint} role="status">
              {newSessionBlocker}
            </p>
          ) : null}

          {error ? (
            <div className={styles.teamworkErrorBox} role="alert">
              <p className={styles.startError}>{error}</p>
              {policyErrorKind ? (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={launching || enablingPolicy}
                  busy={enablingPolicy}
                  busyLabel="Enabling…"
                  onClick={() => void handleLaunchGoal(lastSkipInterview, policyErrorKind)}
                >
                  {policyErrorKind === 'autonomous' ? 'Enable Autonomous & Retry' : 'Enable Auto-Edit & Retry'}
                </Button>
              ) : null}
            </div>
          ) : null}

          <div className={styles.teamworkModalActions}>
            <Button variant="ghost" onClick={onClose} disabled={launching}>
              Cancel
            </Button>
            <Button
              variant={defaults?.skipInterview ? 'primary' : 'secondary'}
              disabled={!canStartGoal}
              busy={launching}
              busyLabel="Launching…"
              onClick={() => void handleLaunchGoal(true)}
            >
              Skip Interview &amp; Launch
            </Button>
            <Button
              type="submit"
              variant={defaults?.skipInterview ? 'secondary' : 'primary'}
              disabled={!canStartGoal}
              busy={launching}
              busyLabel="Starting…"
              onClick={(event) => {
                event.preventDefault();
                void handleLaunchGoal(false);
              }}
            >
              Start with Scoping Interview
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}

export function TeamworkPanel({
  threadId,
  snapshot,
  isLoading,
  error,
  baseUrl,
  onStartNew,
  onResumeInterview,
  onIntegrated,
}: {
  threadId: string;
  snapshot: TeamworkRunSnapshot | null;
  isLoading: boolean;
  error: Error | null;
  baseUrl: string | null;
  onStartNew: () => void;
  onResumeInterview: () => void;
  onIntegrated: (response: TeamworkIntegrateResponse) => void;
}) {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<string | null>(null);
  const [integrateNotice, setIntegrateNotice] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<'roster' | 'tasks' | 'board'>('roster');
  const [taskStatusFilter, setTaskStatusFilter] = useState<'all' | 'active' | 'queued' | 'completed' | 'failed'>('all');
  const [boardKindFilter, setBoardKindFilter] = useState<string>('all');
  const runId = snapshot?.run.id ?? null;

  useEffect(() => {
    setActionError(null);
    setIntegrateNotice(null);
    setTaskStatusFilter('all');
    setBoardKindFilter('all');
  }, [threadId, runId]);

  const stopMutation = useMutation({
    mutationFn: (teamId: string) => cancelTeamworkRun(threadId, teamId, { baseUrl }),
    onSuccess: async () => {
      setActionError(null);
      await queryClient.invalidateQueries({ queryKey: ['teamwork', threadId] });
    },
    onError: (cause) => {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  const integrateMutation = useMutation({
    mutationFn: (teamId: string) => integrateTeamworkRun(threadId, teamId, { baseUrl }),
    onSuccess: async (response) => {
      setActionError(null);
      setIntegrateNotice(
        response.total_conflicts > 0
          ? `Proposed ${response.total_proposals} change(s) with ${response.total_conflicts} conflict(s).`
          : response.total_proposals === 0
            ? 'No isolated worktree changes to integrate (changes in multi-repo workspaces apply directly in place).'
            : `Proposed ${response.total_proposals} change(s) for review.`,
      );
      await queryClient.invalidateQueries({ queryKey: ['workspace-edits', threadId] });
      onIntegrated(response);
    },
    onError: (cause) => {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  const taskHoldMutation = useMutation({
    mutationFn: ({ teamId, taskId, hold }: { teamId: string; taskId: string; hold: boolean }) =>
      hold
        ? holdTeamworkTask(threadId, teamId, taskId, undefined, { baseUrl })
        : releaseTeamworkTask(threadId, teamId, taskId, { baseUrl }),
    onSuccess: async (nextSnapshot, vars) => {
      setActionError(null);
      setIntegrateNotice(vars.hold ? 'Task subtree placed on hold.' : 'Task subtree released.');
      queryClient.setQueryData(['teamwork', threadId], nextSnapshot);
      await queryClient.invalidateQueries({ queryKey: ['teamwork', threadId] });
    },
    onError: (cause) => {
      setActionError(cause instanceof Error ? cause.message : String(cause));
    },
  });

  const sortedTasks = useMemo(() => (snapshot ? [...snapshot.tasks].sort((a, b) => a.seq - b.seq) : []), [snapshot]);
  const sortedBoard = useMemo(() => (snapshot ? [...snapshot.board].sort((a, b) => a.seq - b.seq) : []), [snapshot]);

  const taskCounts = useMemo(() => {
    let active = 0;
    let queued = 0;
    let completed = 0;
    let failed = 0;
    for (const task of sortedTasks) {
      if (task.status === 'running' || task.status === 'working' || task.status === 'verifying') active += 1;
      else if (task.status === 'queued' || task.status === 'waiting') queued += 1;
      else if (task.status === 'completed') completed += 1;
      else if (task.status === 'failed' || task.status === 'cancelled') failed += 1;
    }
    return { all: sortedTasks.length, active, queued, completed, failed };
  }, [sortedTasks]);

  const filteredTasks = useMemo(() => {
    if (taskStatusFilter === 'all') return sortedTasks;
    if (taskStatusFilter === 'active') {
      return sortedTasks.filter(
        (task) => task.status === 'running' || task.status === 'working' || task.status === 'verifying',
      );
    }
    if (taskStatusFilter === 'queued') {
      return sortedTasks.filter((task) => task.status === 'queued' || task.status === 'waiting');
    }
    if (taskStatusFilter === 'completed') {
      return sortedTasks.filter((task) => task.status === 'completed');
    }
    return sortedTasks.filter((task) => task.status === 'failed' || task.status === 'cancelled');
  }, [sortedTasks, taskStatusFilter]);

  const boardKinds = useMemo(() => {
    const counts = new Map<string, number>();
    for (const post of sortedBoard) {
      const kind = post.kind || 'update';
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [sortedBoard]);

  const filteredBoard = useMemo(() => {
    if (boardKindFilter === 'all') return sortedBoard;
    return sortedBoard.filter((post) => (post.kind || 'update') === boardKindFilter);
  }, [boardKindFilter, sortedBoard]);

  const boardPagination = usePagination(filteredBoard, 10, `${runId ?? ''}:${boardKindFilter}`);

  if (isLoading && !snapshot) {
    return (
      <p className={styles.quiet} role="status">
        Loading teamwork status…
      </p>
    );
  }

  if (error && !snapshot) {
    return (
      <p className={styles.quiet} role="alert">
        {error.message}
      </p>
    );
  }

  if (!snapshot) {
    return (
      <section className={styles.teamworkEmpty} aria-label="Teamwork">
        <h2 className={styles.threadGroup}>Teamwork</h2>
        <p className={styles.quiet}>
          Launch a coordinated multi-agent team (explorer, implementers in isolated worktrees, and reviewer) or type{' '}
          <code>/teamwork</code> in the composer.
        </p>
        <Button variant="primary" size="sm" onClick={onStartNew}>
          <PixelIcon name="people" size={12} />
          Start Teamwork
        </Button>
      </section>
    );
  }

  const { run, members, tasks } = snapshot;
  const active = isTeamworkActive(run.status);
  const terminal = isTeamworkTerminal(run.status);
  const hasIntegratableImplementer = members.some(
    (member) => member.role === 'implementer' && Boolean(member.subagent_run_id),
  );
  const taskTitleById = new Map(tasks.map((task) => [task.id, `#${task.seq}`]));

  return (
    <div className={styles.teamworkPanel}>
      <section className={styles.teamworkHeader} aria-label="Teamwork run summary">
        <div className={styles.teamworkTitleRow}>
          <h2 className={styles.teamworkGoalHeading}>{run.goal}</h2>
          <span className={styles.teamworkStatusPill} data-status={run.status}>
            {statusLabel(run.status)}
          </span>
        </div>
        {run.runner_target || run.topology ? (
          <p className={styles.quiet}>
            {run.runner_target ? `Runner: ${run.runner_target}` : 'Runner: local'}
            {run.topology ? ` · Topology: ${run.topology}` : ''}
          </p>
        ) : null}

        <ol className={styles.teamworkStepper} aria-label="Teamwork phases">
          {TEAMWORK_PHASES.map((phase) => {
            const state = phaseStepState(phase.index, snapshot);
            return (
              <li
                key={phase.key}
                className={styles.teamworkStep}
                data-state={state}
                aria-current={state === 'active' ? 'step' : undefined}
              >
                {phase.label}
              </li>
            );
          })}
        </ol>

        {terminal ? (
          <div className={styles.teamworkTerminalBanner} data-status={run.status} role="status">
            <strong>{statusLabel(run.status)}</strong>
            {run.summary ? <Markdown source={run.summary} /> : null}
            {run.error ? <p>{run.error}</p> : null}
          </div>
        ) : null}

        <details className={styles.teamworkDetails}>
          <summary>Refined brief</summary>
          <p className={styles.teamworkBriefText}>{run.refined_brief || run.goal}</p>
        </details>

        {actionError ? (
          <p className={styles.proposalError} role="alert">
            {actionError}
          </p>
        ) : null}

        {integrateNotice ? (
          <p className={styles.quiet} role="status">
            {integrateNotice}
          </p>
        ) : null}

        <div className={styles.teamworkActions}>
          {run.status === 'interviewing' ? (
            <Button variant="primary" size="sm" onClick={onResumeInterview}>
              Resume Interview
            </Button>
          ) : null}
          {active ? (
            <ConfirmAction
              size="sm"
              label="Stop Team"
              title="Stop active teamwork run?"
              description="Running workers will be cancelled and unintegrated worktree changes may be incomplete."
              confirmLabel="Stop team"
              triggerVariant="secondary"
              disabled={stopMutation.isPending}
              busy={stopMutation.isPending}
              onConfirm={() => stopMutation.mutate(run.id)}
            />
          ) : null}
          {terminal && hasIntegratableImplementer ? (
            <Button
              variant="primary"
              size="sm"
              disabled={integrateMutation.isPending}
              busy={integrateMutation.isPending}
              busyLabel="Integrating…"
              onClick={() => integrateMutation.mutate(run.id)}
            >
              Integrate Changes
            </Button>
          ) : null}
          {terminal ? (
            <Button variant="secondary" size="sm" onClick={onStartNew}>
              New Teamwork Run
            </Button>
          ) : null}
        </div>
      </section>

      <div className={styles.teamworkSubTabs} role="tablist" aria-label="Teamwork sections">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'roster'}
          className={styles.teamworkSubTab}
          data-active={subTab === 'roster' || undefined}
          onClick={() => setSubTab('roster')}
        >
          Roster ({members.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'tasks'}
          className={styles.teamworkSubTab}
          data-active={subTab === 'tasks' || undefined}
          onClick={() => setSubTab('tasks')}
        >
          Tasks ({sortedTasks.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'board'}
          className={styles.teamworkSubTab}
          data-active={subTab === 'board' || undefined}
          onClick={() => setSubTab('board')}
        >
          Board ({sortedBoard.length})
        </button>
      </div>

      {subTab === 'roster' ? (
        <section className={styles.teamworkSection} aria-label="Team roster">
          <h3 className={styles.threadGroup}>Team roster ({members.length})</h3>
          {members.length === 0 ? (
            <p className={styles.quiet}>Coordinator is assembling the team…</p>
          ) : (
            <ul className={styles.teamworkList}>
              {members.map((member) => (
                <li key={member.id} className={styles.teamworkCard} data-status={member.status}>
                  <div className={styles.teamworkCardHead}>
                    <strong>{member.name}</strong>
                    <span className={styles.teamworkRoleBadge}>{member.role}</span>
                    <span className={styles.teamworkStatusPill} data-status={member.status}>
                      {statusLabel(member.status)}
                    </span>
                  </div>
                  {member.model ? <p className={styles.teamworkMeta}>{member.model}</p> : null}
                  {member.owned_paths.length > 0 ? (
                    <p className={styles.teamworkPaths}>{member.owned_paths.join(', ')}</p>
                  ) : null}
                  {member.error ? (
                    <p className={styles.teamworkNote}>{member.error}</p>
                  ) : member.result_summary ? (
                    <details className={styles.teamworkDetails}>
                      <summary>{member.activity || 'View worker output'}</summary>
                      <Markdown source={member.result_summary} />
                    </details>
                  ) : member.activity ? (
                    <p className={styles.teamworkNote}>{member.activity}</p>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}

      {subTab === 'tasks' ? (
        <section className={styles.teamworkSection} aria-label="Milestones and tasks">
          <h3 className={styles.threadGroup}>Milestones / Tasks ({sortedTasks.length})</h3>
          {sortedTasks.length === 0 ? (
            <p className={styles.quiet}>No tasks planned yet.</p>
          ) : (
            <>
              <div className={styles.filterPillsRow} role="group" aria-label="Filter tasks by status">
                {(
                  [
                    ['all', `All (${taskCounts.all})`],
                    ['active', `Active (${taskCounts.active})`],
                    ['queued', `Queued (${taskCounts.queued})`],
                    ['completed', `Completed (${taskCounts.completed})`],
                    ['failed', `Failed (${taskCounts.failed})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={styles.filterPill}
                    aria-pressed={taskStatusFilter === key}
                    onClick={() => setTaskStatusFilter(key)}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {filteredTasks.length === 0 ? (
                <p className={styles.quiet}>No {taskStatusFilter} tasks.</p>
              ) : (
                <ul className={styles.teamworkList}>
                  {filteredTasks.map((task) => {
                    const canToggleHold =
                      Boolean(task.held) ||
                      task.status === 'queued' ||
                      task.status === 'running' ||
                      task.status === 'verifying';
                    return (
                      <li key={task.id} className={styles.teamworkCard} data-status={task.status}>
                        <div className={styles.teamworkCardHead}>
                          <strong>
                            #{task.seq} {task.title}
                          </strong>
                          <span className={styles.teamworkRoleBadge}>{task.role}</span>
                          {task.held ? (
                            <span
                              className={styles.teamworkStatusPill}
                              data-status="waiting"
                              title={task.hold_reason || 'Held'}
                            >
                              Held
                            </span>
                          ) : null}
                          <span className={styles.teamworkStatusPill} data-status={task.status}>
                            {statusLabel(task.status)}
                          </span>
                        </div>
                        <p className={styles.teamworkMeta}>
                          {task.assigned_member ? `Assignee: ${task.assigned_member}` : 'Unassigned'}
                          {task.depends_on.length > 0
                            ? ` · Depends on ${task.depends_on.map((dep) => taskTitleById.get(dep) ?? dep).join(', ')}`
                            : ''}
                        </p>
                        {task.owned_paths.length > 0 ? (
                          <p className={styles.teamworkPaths}>{task.owned_paths.join(', ')}</p>
                        ) : null}
                        {task.hold_reason ? <p className={styles.teamworkNote}>Hold: {task.hold_reason}</p> : null}
                        {task.note ? <p className={styles.teamworkNote}>{task.note}</p> : null}
                        {canToggleHold ? (
                          <div className={styles.teamworkActions}>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={taskHoldMutation.isPending}
                              onClick={() =>
                                taskHoldMutation.mutate({
                                  teamId: run.id,
                                  taskId: task.id,
                                  hold: !task.held,
                                })
                              }
                            >
                              {task.held ? 'Release' : 'Hold'}
                            </Button>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </section>
      ) : null}

      {subTab === 'board' ? (
        <section className={styles.teamworkSection} aria-label="Live board feed">
          <h3 className={styles.threadGroup}>Live board ({sortedBoard.length})</h3>
          {sortedBoard.length === 0 ? (
            <p className={styles.quiet}>Board posts will appear here as the team progresses.</p>
          ) : (
            <>
              <div className={styles.filterPillsRow} role="group" aria-label="Filter board posts by kind">
                <button
                  type="button"
                  className={styles.filterPill}
                  aria-pressed={boardKindFilter === 'all'}
                  onClick={() => setBoardKindFilter('all')}
                >
                  All ({sortedBoard.length})
                </button>
                {boardKinds.map(([kind, count]) => (
                  <button
                    key={kind}
                    type="button"
                    className={styles.filterPill}
                    aria-pressed={boardKindFilter === kind}
                    onClick={() => setBoardKindFilter(kind)}
                  >
                    {kind} ({count})
                  </button>
                ))}
              </div>
              {filteredBoard.length === 0 ? (
                <p className={styles.quiet}>No {boardKindFilter} posts on the board.</p>
              ) : (
                <>
                  <ul className={styles.teamworkBoard}>
                    {boardPagination.pageItems.map((post) => (
                      <li key={post.id || post.seq} className={styles.teamworkBoardPost}>
                        <div className={styles.teamworkBoardMeta}>
                          <span className={styles.teamworkSeq}>#{post.seq}</span>
                          <span className={styles.teamworkBoardKind}>[{post.kind}]</span>
                          <strong>{post.author}</strong>
                        </div>
                        <p className={styles.teamworkBoardBody}>{post.body}</p>
                        {post.refs && post.refs.length > 0 ? (
                          <p className={styles.teamworkPaths}>Refs: {post.refs.join(', ')}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  <Pagination
                    pagination={boardPagination}
                    label="Live board"
                    itemName="post"
                    itemNamePlural="posts"
                    compact
                  />
                </>
              )}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
