import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useCliProviders, useModelSettings, useProviderModels } from '../../data/catalog';
import { requireClient, useBackend } from '../../data/backend';
import { useProjects } from '../../data/projects';
import { PERSON_HARNESS_CATALOG, isReadyLocalCli } from '../../data/workspace-capabilities';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import {
  errorMessage,
  type Person,
  type PersonHarnessId,
  type PersonPermissionMode,
  type PersonSession,
  type ProviderInfo,
} from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useTerminalSessions } from '../../data/terminal';
import { useSessionContext } from '../../shell/useSessionContext';
import { Button, ButtonRow, Dialog, Field, Panel, Select, TextInput } from '../../ui';
import { initialPromptMode, isInteractiveCliRunner, personInitialPrompt, personSessionOptions } from './personRunner';
import styles from './people.module.css';

const ESCALATION_FLAGS = new Set([
  '--dangerously-skip-permissions',
  '--yolo',
  '--allow-all-tools',
  '--allow-all',
  '--trust-all-tools',
  '--force',
  '-f',
]);

function hasEscalationFlags(flags?: readonly string[]): boolean {
  return (flags ?? []).some((flag) => ESCALATION_FLAGS.has(flag.split('=')[0]!.trim().toLowerCase()));
}

export function PersonStartDialog({
  person,
  previousSession,
  workspace: workspaceOverride,
  onClose,
}: {
  person: Person | null;
  previousSession: PersonSession | null;
  workspace?: string;
  onClose: () => void;
}) {
  const { backend, client } = useBackend();
  const { context, href } = useSessionContext();
  const navigate = useNavigate();
  const terminals = useTerminalSessions();
  const queryClient = useQueryClient();
  const workspace = workspaceOverride || context.workspace || backend?.harness?.path || '';
  const [projectName, setProjectName] = useState('');
  const [harness, setHarness] = useState<PersonHarnessId>('veasel');
  const [providerId, setProviderId] = useState('');
  const [providerFilter, setProviderFilter] = useState('');
  const [modelName, setModelName] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [customModelMode, setCustomModelMode] = useState(false);
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [permissionMode, setPermissionMode] = useState<PersonPermissionMode>('ask');
  const [confirmBypass, setConfirmBypass] = useState(false);
  const [task, setTask] = useState('');
  const [taskCopied, setTaskCopied] = useState(false);
  const [taskCopyError, setTaskCopyError] = useState<string | null>(null);
  const [acknowledgeUnenforcedPolicy, setAcknowledgeUnenforcedPolicy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const projectsQuery = useProjects(workspace);
  const cliProvidersQuery = useCliProviders();
  const modelSettingsQuery = useModelSettings();

  const projects = useMemo(
    () => (Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []),
    [projectsQuery.data],
  );
  const cliProviders = useMemo(
    () => (Array.isArray(cliProvidersQuery.data) ? cliProvidersQuery.data : []),
    [cliProvidersQuery.data],
  );
  const modelSettings = modelSettingsQuery.data;

  // Determine which provider to query models for
  const modelLookupProvider = useMemo(() => {
    if (providerId.trim()) return providerId.trim();
    if (harness !== 'veasel' && harness !== 'custom') return harness;
    return modelSettings?.active_provider || '';
  }, [harness, modelSettings?.active_provider, providerId]);

  const providerModelsQuery = useProviderModels(modelLookupProvider, {
    enabled: person !== null && Boolean(modelLookupProvider) && harness !== 'custom',
  });

  const runnerOptions = useMemo(() => {
    const items: Array<ProviderInfo & { group: 'cli' | 'http'; detail?: string }> = [];
    const seen = new Set<string>();
    for (const cli of cliProviders) {
      seen.add(cli.id);
      const launchable = cli.id === 'cursor-agent' ? cli.launchable === true : cli.launchable !== false;
      items.push({
        id: cli.id,
        display_name: cli.name,
        bin: cli.exec || undefined,
        available: cli.installed && launchable,
        group: 'cli',
        detail: !cli.installed
          ? 'not installed'
          : !launchable
            ? cli.launch_reason || 'blocked'
            : isReadyLocalCli(cli)
              ? 'CLI ready'
              : cli.auth_state,
      });
    }
    const configured = new Set(
      Array.isArray(modelSettings?.configured_providers) ? modelSettings.configured_providers : [],
    );
    if (modelSettings?.active_provider) configured.add(modelSettings.active_provider);
    for (const preset of Array.isArray(modelSettings?.providers) ? modelSettings.providers : []) {
      if (seen.has(preset.id)) continue;
      seen.add(preset.id);
      const isConfigured = configured.has(preset.id) || !preset.requires_api_key;
      items.push({
        id: preset.id,
        display_name: preset.name,
        available: isConfigured,
        group: 'http',
        detail:
          preset.id === modelSettings?.active_provider
            ? 'active HTTP'
            : isConfigured
              ? 'configured HTTP'
              : 'HTTP (needs key)',
      });
    }
    return items;
  }, [cliProviders, modelSettings]);

  const effectiveRunnerId = providerId || (harness !== 'veasel' && harness !== 'custom' ? harness : '');
  const chosenProvider = runnerOptions.find((provider) => provider.id === effectiveRunnerId);
  const filteredRunnerOptions = useMemo(() => {
    const q = providerFilter.trim().toLowerCase();
    const list = runnerOptions.filter((option) => {
      if (option.id === providerId) return true;
      if (!q) return true;
      return `${option.display_name || ''} ${option.id} ${option.detail || ''}`.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (a.available !== b.available) return a.available ? -1 : 1;
      return (a.display_name || a.id).localeCompare(b.display_name || b.id);
    });
  }, [providerFilter, providerId, runnerOptions]);
  const readyRunners = useMemo(() => filteredRunnerOptions.filter((p) => p.available), [filteredRunnerOptions]);
  const otherCliRunners = useMemo(
    () => filteredRunnerOptions.filter((p) => !p.available && p.group === 'cli'),
    [filteredRunnerOptions],
  );
  const otherHttpRunners = useMemo(
    () => filteredRunnerOptions.filter((p) => !p.available && p.group === 'http'),
    [filteredRunnerOptions],
  );

  const discoveredModels = useMemo(
    () => (Array.isArray(providerModelsQuery.data?.models) ? providerModelsQuery.data.models : []),
    [providerModelsQuery.data],
  );
  const effectiveCatalogProvider = modelLookupProvider || 'veasel';
  const matchedCli = useMemo(
    () => cliProviders.find((cli) => cli.id === effectiveCatalogProvider || cli.id === harness),
    [cliProviders, effectiveCatalogProvider, harness],
  );
  const catalogModels = useMemo(() => {
    const cliDefaults = Array.isArray(matchedCli?.default_models) ? matchedCli.default_models : [];
    return mergeHarnessModels(effectiveCatalogProvider, [...discoveredModels, ...cliDefaults]);
  }, [discoveredModels, effectiveCatalogProvider, matchedCli?.default_models]);
  const selectedModelEntry = catalogModels.find((entry) => entry.id === modelName);
  const effortOptions = useMemo(
    () =>
      getEffortOptionsForHarness(
        effectiveCatalogProvider,
        selectedModelEntry?.supportedEfforts ?? matchedCli?.supported_efforts,
        reasoningEffort,
      ),
    [effectiveCatalogProvider, matchedCli?.supported_efforts, reasoningEffort, selectedModelEntry?.supportedEfforts],
  );
  const filteredDiscoveredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return catalogModels;
    return catalogModels.filter(
      (entry) => entry.id === modelName || `${entry.label ?? ''} ${entry.id}`.toLowerCase().includes(q),
    );
  }, [catalogModels, modelFilter, modelName]);
  const chosenProject = projects.find((project) => project.name === projectName || project.id === projectName);
  const initialPrompt = person ? personInitialPrompt(person, task) : null;
  const canSendInitialPrompt = chosenProvider ? initialPromptMode(chosenProvider.id) !== 'unsupported' : false;
  const isCustomOrHttp =
    harness === 'custom' ||
    (chosenProvider ? chosenProvider.group === 'http' : false) ||
    !isInteractiveCliRunner(effectiveRunnerId, harness);

  const needsBypassConfirmation = permissionMode === 'bypass' || hasEscalationFlags(person?.cli_flags);

  const unenforcedPersonPolicy = person
    ? [
        person.isolation && person.isolation !== 'inherited' ? `Isolation: ${person.isolation}` : null,
        person.budget?.max_tokens ? `Token limit: ${person.budget.max_tokens.toLocaleString()}` : null,
        person.budget?.max_cost_usd ? `Cost limit: $${person.budget.max_cost_usd.toFixed(2)}` : null,
      ].filter((item): item is string => item !== null)
    : [];
  const needsPolicyAcknowledgement = Boolean(
    !isCustomOrHttp && chosenProvider && chosenProject && unenforcedPersonPolicy.length > 0,
  );

  useEffect(() => {
    if (!person) return;
    setProjectName(previousSession?.project_id || context.project?.trim() || person.project_bindings?.[0] || '');
    setHarness(person.harness ?? 'veasel');
    setProviderId(previousSession?.provider || person.preferred_provider || '');
    setProviderFilter('');
    setModelName(previousSession?.model || person.preferred_model || '');
    setModelFilter('');
    setCustomModelMode(false);
    setReasoningEffort(person.reasoning_effort || '');
    setPermissionMode(person.permission_mode ?? 'ask');
    setConfirmBypass(false);
    setTask(person.goal);
    setTaskCopied(false);
    setTaskCopyError(null);
    setAcknowledgeUnenforcedPolicy(false);
    setError(null);
  }, [context.project, person, previousSession]);

  useEffect(() => {
    if (!person || !projectsQuery.isSuccess) return;
    setProjectName((current) => {
      if (!current) return '';
      const matched = projects.find(
        (project) =>
          (project.name === current || project.id === current) &&
          (project.status === 'ok' || project.status === 'active'),
      );
      return matched ? matched.name : '';
    });
  }, [person, projects, projectsQuery.isSuccess]);

  const beginCanonicalSession = async () => {
    if (!person || busy) return;
    if (needsBypassConfirmation && !confirmBypass) {
      setError('Confirm unrestricted bypass execution before starting.');
      return;
    }
    setError(null);
    setBusy(true);
    try {
      const api = requireClient(client);
      const started = await api.startPersonSession(person.id, {
        workspace,
        ...(chosenProject ? { project_id: chosenProject.name } : projectName ? { project_id: projectName } : {}),
        harness,
        ...(person.custom_command ? { custom_command: person.custom_command } : {}),
        ...(person.cli_flags?.length ? { cli_flags: person.cli_flags } : {}),
        ...(person.system_prompt ? { system_prompt: person.system_prompt } : {}),
        ...(providerId ? { provider: providerId } : {}),
        ...(modelName.trim() ? { model: modelName.trim() } : {}),
        ...(reasoningEffort.trim() ? { reasoning_effort: reasoningEffort.trim() } : {}),
        permission_mode: permissionMode,
        ...(person.permissions ? { permissions: person.permissions } : {}),
        ...(person.skills?.length ? { skills: person.skills } : {}),
        ...(person.mcp_servers?.length ? { mcp_servers: person.mcp_servers } : {}),
        ...(person.budget ? { budget: person.budget } : {}),
        ...(needsBypassConfirmation ? { confirm_bypass: true } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: qk.people.sessions(workspace) });
      onClose();
      if (started.veasel_session?.id) {
        navigate(href('/focus', { thread: started.veasel_session.id }));
      }
    } catch (startError) {
      setError(errorMessage(startError));
    } finally {
      setBusy(false);
    }
  };

  const beginPtySession = async () => {
    if (!person || !chosenProvider || !chosenProject || busy || isCustomOrHttp) return;
    if (unenforcedPersonPolicy.length > 0 && !acknowledgeUnenforcedPolicy) return;
    setError(null);
    const modelObj = modelName.trim()
      ? { runner: chosenProvider.id, profile: 'selected', model: modelName.trim() }
      : undefined;
    const options = personSessionOptions(
      person,
      chosenProvider,
      modelObj,
      chosenProject.target,
      chosenProject.name,
      task,
    );
    if (!options) {
      setError(
        'This runner is not available for a local PTY session. Starting a canonical Focus session instead is recommended.',
      );
      return;
    }
    setBusy(true);
    try {
      const api = requireClient(client);
      const record = await api.createPersonSession({
        workspace,
        person_id: person.id,
        project_id: chosenProject.name,
        provider: chosenProvider.id,
        model: modelName.trim(),
      });
      let session = null;
      try {
        session = await terminals.create({
          ...options,
          cwd: record.session.cwd,
          agentSessionId: record.session.id,
          sessionWorkspace: workspace,
        });
        if (!session) throw new Error('Desktop could not start the local PTY process.');
        try {
          await api.updatePersonSession(workspace, record.session.id, 'running', -1, session.id);
        } catch (updateError) {
          const current = await api.personSessions(workspace).catch(() => null);
          const sessions = Array.isArray(current?.sessions) ? current.sessions : [];
          const saved = sessions.find((candidate) => candidate.id === record.session.id);
          if (!saved || !['completed', 'failed', 'stopped', 'timed_out', 'interrupted'].includes(saved.status))
            throw updateError;
        }
      } catch (launchError) {
        if (session) await terminals.close(session.id);
        await api.updatePersonSession(workspace, record.session.id, 'failed').catch(() => null);
        throw launchError;
      }
      await queryClient.invalidateQueries({ queryKey: qk.people.sessions(workspace) });
      onClose();
      navigate(href('/terminal', { pty: session.id }));
    } catch (startError) {
      setError(errorMessage(startError));
    } finally {
      setBusy(false);
    }
  };

  const copyPrompt = async () => {
    if (!initialPrompt) return;
    if (!navigator.clipboard?.writeText) {
      setTaskCopyError('Clipboard access is unavailable. Select the prompt above to copy it.');
      return;
    }
    try {
      await navigator.clipboard.writeText(initialPrompt);
      setTaskCopied(true);
      setTaskCopyError(null);
    } catch {
      setTaskCopied(false);
      setTaskCopyError('Could not copy the prompt. Select the text above and copy it manually.');
    }
  };

  const canStartPty = Boolean(
    terminals.available &&
    !isCustomOrHttp &&
    chosenProject &&
    chosenProvider &&
    chosenProvider.available &&
    (!needsPolicyAcknowledgement || acknowledgeUnenforcedPolicy),
  );

  return (
    <Dialog
      open={person !== null}
      onClose={onClose}
      title={person ? `Start ${person.name}${previousSession ? ' again' : ''}` : 'Start Person'}
      description="Starts a real PersonSession bound to a canonical Veasel session (/v1/people/:id/start) with full harness, system prompt, permission, skill, MCP, and budget enforcement."
      size="wide"
      footer={
        <div className={styles.startFooter}>
          {needsBypassConfirmation ? (
            <label className={styles.policyAcknowledgement}>
              <input
                type="checkbox"
                checked={confirmBypass}
                onChange={(event) => setConfirmBypass(event.target.checked)}
              />
              <span>
                Confirm bypass / unrestricted permission mode for {person?.name}. Commands and edits may execute without
                asking.
              </span>
            </label>
          ) : null}
          {needsPolicyAcknowledgement ? (
            <label className={styles.policyAcknowledgement}>
              <input
                type="checkbox"
                checked={acknowledgeUnenforcedPolicy}
                onChange={(event) => setAcknowledgeUnenforcedPolicy(event.target.checked)}
              />
              <span>
                Start PTY without enforcing {unenforcedPersonPolicy.join(', ')}. Canonical Start Session enforces all
                Person limits.
              </span>
            </label>
          ) : null}
          <ButtonRow>
            <Button onClick={onClose}>Cancel</Button>
            {terminals.available && !isCustomOrHttp ? (
              <Button
                variant="secondary"
                busy={busy}
                disabled={!canStartPty || busy}
                onClick={() => void beginPtySession()}
              >
                Start local PTY
              </Button>
            ) : null}
            <Button
              variant="primary"
              busy={busy}
              busyLabel="Starting…"
              disabled={!person || busy || (needsBypassConfirmation && !confirmBypass)}
              onClick={() => void beginCanonicalSession()}
            >
              Start Session
            </Button>
          </ButtonRow>
        </div>
      }
    >
      {person ? (
        <div className={styles.form}>
          <div className={styles.formGrid}>
            <Field label="Project (optional for canonical session)">
              {(control) => (
                <Select {...control} value={projectName} onChange={(event) => setProjectName(event.target.value)}>
                  <option value="">Workspace root</option>
                  {projects
                    .filter((project) => project.status === 'ok' || project.status === 'active')
                    .map((project) => (
                      <option key={project.name} value={project.name}>
                        {project.name} · {project.target}
                      </option>
                    ))}
                </Select>
              )}
            </Field>
            <Field label="Harness">
              {(control) => (
                <Select
                  {...control}
                  value={harness}
                  onChange={(event) => setHarness(event.target.value as PersonHarnessId)}
                >
                  {PERSON_HARNESS_CATALOG.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                      {item.experimental ? ' (experimental)' : ''}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Provider / Runner">
              {(control) => (
                <div className={styles.modelCombo}>
                  <TextInput
                    type="search"
                    aria-label="Filter providers"
                    placeholder={`Filter ${runnerOptions.length} providers...`}
                    value={providerFilter}
                    onChange={(event) => setProviderFilter(event.target.value)}
                  />
                  <Select
                    {...control}
                    value={providerId}
                    onChange={(event) => {
                      setProviderId(event.target.value);
                      setModelName('');
                      setModelFilter('');
                    }}
                  >
                    <option value="">
                      {person.preferred_provider ||
                        (harness !== 'veasel' && harness !== 'custom'
                          ? `Harness (${harness})`
                          : 'Backend active default')}
                    </option>
                    {readyRunners.length > 0 ? (
                      <optgroup label="Configured & Ready">
                        {readyRunners.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.display_name || provider.id}
                            {provider.detail ? ` · ${provider.detail}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {otherCliRunners.length > 0 ? (
                      <optgroup label="Other CLI Harnesses">
                        {otherCliRunners.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.display_name || provider.id}
                            {provider.detail ? ` · ${provider.detail}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {otherHttpRunners.length > 0 ? (
                      <optgroup label="Other AI HTTP Providers">
                        {otherHttpRunners.map((provider) => (
                          <option key={provider.id} value={provider.id}>
                            {provider.display_name || provider.id}
                            {provider.detail ? ` · ${provider.detail}` : ''}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </Select>
                </div>
              )}
            </Field>
            <Field label="Permission mode">
              {(control) => (
                <Select
                  {...control}
                  value={permissionMode}
                  onChange={(event) => {
                    setPermissionMode(event.target.value as PersonPermissionMode);
                    setConfirmBypass(false);
                  }}
                >
                  <option value="ask">Ask before edits</option>
                  <option value="accept-edits">Accept edits</option>
                  <option value="plan">Plan only</option>
                  <option value="bypass">Bypass (unrestricted)</option>
                </Select>
              )}
            </Field>
            <Field label="Model" hint="Select a harness/provider model or choose Custom model to enter any ID.">
              {(control) => {
                if (harness === 'custom') {
                  return (
                    <TextInput
                      {...control}
                      mono
                      value={modelName}
                      placeholder={person.preferred_model || 'Model ID (optional)'}
                      onChange={(event) => setModelName(event.target.value)}
                    />
                  );
                }
                const matchesSelectOption = catalogModels.some((m) => m.id === modelName);
                const isCustomActive = customModelMode || (Boolean(modelName) && !matchesSelectOption);
                return (
                  <div className={styles.modelCombo}>
                    {catalogModels.length > 6 ? (
                      <TextInput
                        type="search"
                        aria-label="Filter models"
                        placeholder={`Filter ${catalogModels.length} models...`}
                        value={modelFilter}
                        onChange={(event) => setModelFilter(event.target.value)}
                      />
                    ) : null}
                    <Select
                      {...control}
                      value={isCustomActive ? '__custom__' : matchesSelectOption ? modelName : ''}
                      onChange={(event) => {
                        const next = event.target.value;
                        if (next === '__custom__') {
                          setCustomModelMode(true);
                        } else {
                          setCustomModelMode(false);
                          setModelName(next);
                        }
                      }}
                    >
                      <option value="">{person.preferred_model || 'Runner default'}</option>
                      {filteredDiscoveredModels.map((entry) => (
                        <option key={entry.id} value={entry.id}>
                          {entry.label && entry.label !== entry.id ? `${entry.label} (${entry.id})` : entry.id}
                        </option>
                      ))}
                      <option value="__custom__">Custom model...</option>
                    </Select>
                    {isCustomActive ? (
                      <TextInput
                        aria-label="Custom model ID"
                        mono
                        value={modelName}
                        placeholder={person.preferred_model || 'Model ID (optional)'}
                        onChange={(event) => setModelName(event.target.value)}
                      />
                    ) : null}
                  </div>
                );
              }}
            </Field>
            <Field label="Reasoning effort">
              {(control) => (
                <Select
                  {...control}
                  value={reasoningEffort}
                  onChange={(event) => setReasoningEffort(event.target.value)}
                >
                  {effortOptions.map((option) => (
                    <option key={option.value || '__default__'} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
          {isCustomOrHttp && terminals.available ? (
            <p className={styles.recoveryNote} role="status">
              {harness === 'custom'
                ? 'Custom commands run safely via Veasel canonical sessions (argv-only); local interactive shell PTY is disabled for custom runners.'
                : 'HTTP AI providers run inside Veasel’s built-in canonical session runtime rather than a local CLI PTY.'}
            </p>
          ) : null}
          <Field
            label="Task for this session"
            hint="Prefilled from this Person’s goal. Edit it for this run only; the saved Person stays unchanged."
          >
            {(control) => (
              <textarea
                {...control}
                className={styles.textarea}
                maxLength={4096}
                rows={4}
                value={task}
                onChange={(event) => {
                  setTask(event.target.value);
                  setTaskCopied(false);
                  setTaskCopyError(null);
                }}
              />
            )}
          </Field>
          <Panel title="Start preview" meta={person.role}>
            <p>
              <strong>Configured goal:</strong> {person.goal}
            </p>
            <p>
              <strong>Harness:</strong> {harness}
              {harness === 'custom' && person.custom_command ? ` (${person.custom_command})` : ''}
              {person.cli_flags?.length ? ` · flags: ${person.cli_flags.join(' ')}` : ''}
            </p>
            <p>
              <strong>Skills:</strong> {person.skills?.join(', ') || 'None'}
            </p>
            <p>
              <strong>MCP servers:</strong> {person.mcp_servers?.join(', ') || 'None'}
            </p>
            {initialPrompt ? <pre className={styles.promptPreview}>{initialPrompt}</pre> : null}
            {chosenProvider && !isCustomOrHttp && !canSendInitialPrompt && initialPrompt ? (
              <div className={styles.copyTaskRow}>
                <Button onClick={() => void copyPrompt()}>{taskCopied ? 'Copied task' : 'Copy task'}</Button>
                {taskCopied ? <span role="status">Task copied to clipboard.</span> : null}
                {taskCopyError ? <span role="alert">{taskCopyError}</span> : null}
              </div>
            ) : null}
          </Panel>
          {error ? (
            <p role="alert" className={styles.error}>
              {error}
            </p>
          ) : null}
        </div>
      ) : null}
    </Dialog>
  );
}
