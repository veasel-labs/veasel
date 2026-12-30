import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createAgentPreset,
  deleteAgentPreset,
  fetchCliProviders,
  getModelSettings,
  isReadyLocalCli,
  listAgentPresets,
  listProviderModels,
  PERSON_HARNESS_CATALOG,
  seedDefaultAgentPresets,
  updateAgentPreset,
} from '../../data/workspace-capabilities';
import { effortLabel, getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import type { Preset, PresetInput } from '../../lib/api/contracts';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Mono,
  Pagination,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextArea,
  TextInput,
  usePagination,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './providers.module.css';

export default function PresetsManagerPanel() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [policyFilter, setPolicyFilter] = useState('all');
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState('implementer');
  const [goal, setGoal] = useState('');
  const [harness, setHarness] = useState('veasel');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [customModelMode, setCustomModelMode] = useState(false);
  const [reasoningEffort, setReasoningEffort] = useState('');
  const [policy, setPolicy] = useState('ask');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const presetsQuery = useQuery({
    queryKey: ['veasel', 'presets'],
    queryFn: () => listAgentPresets(),
    retry: false,
  });

  const cliProvidersQuery = useQuery({
    queryKey: ['veasel', 'presets-cli-providers'],
    queryFn: () => fetchCliProviders(),
    enabled: formOpen,
    staleTime: 30_000,
    retry: false,
  });

  const modelSettingsQuery = useQuery({
    queryKey: ['veasel', 'model-settings'],
    queryFn: () => getModelSettings(),
    enabled: formOpen,
    staleTime: 30_000,
    retry: false,
  });

  const cliProviders = useMemo(
    () => (Array.isArray(cliProvidersQuery.data) ? cliProvidersQuery.data : []),
    [cliProvidersQuery.data],
  );
  const httpProviders = useMemo(
    () => (Array.isArray(modelSettingsQuery.data?.providers) ? modelSettingsQuery.data.providers : []),
    [modelSettingsQuery.data],
  );
  const configuredProviders = useMemo(() => {
    const set = new Set<string>(
      Array.isArray(modelSettingsQuery.data?.configured_providers) ? modelSettingsQuery.data.configured_providers : [],
    );
    if (modelSettingsQuery.data?.active_provider) set.add(modelSettingsQuery.data.active_provider);
    return set;
  }, [modelSettingsQuery.data]);

  const effectiveModelLookupProvider = useMemo(() => {
    if (provider.trim()) return provider.trim();
    if (harness && harness !== 'veasel' && harness !== 'custom') return harness;
    return modelSettingsQuery.data?.active_provider || 'veasel';
  }, [harness, modelSettingsQuery.data?.active_provider, provider]);

  const providerModelsQuery = useQuery({
    queryKey: ['veasel', 'preset-models', effectiveModelLookupProvider],
    queryFn: () => listProviderModels(effectiveModelLookupProvider),
    enabled: formOpen && Boolean(effectiveModelLookupProvider) && harness !== 'custom',
    staleTime: 30_000,
    retry: false,
  });

  const matchedCli = useMemo(
    () => cliProviders.find((item) => item.id === effectiveModelLookupProvider || item.id === harness),
    [cliProviders, effectiveModelLookupProvider, harness],
  );

  const presetModels = useMemo(() => {
    const apiModels = Array.isArray(providerModelsQuery.data?.models) ? providerModelsQuery.data.models : [];
    const cliDefaults = Array.isArray(matchedCli?.default_models) ? matchedCli.default_models : [];
    return mergeHarnessModels(effectiveModelLookupProvider, [...apiModels, ...cliDefaults]);
  }, [effectiveModelLookupProvider, matchedCli?.default_models, providerModelsQuery.data]);

  const selectedModelEntry = presetModels.find((entry) => entry.id === model);
  const effortOptions = useMemo(
    () =>
      getEffortOptionsForHarness(
        effectiveModelLookupProvider,
        selectedModelEntry?.supportedEfforts ?? matchedCli?.supported_efforts,
        reasoningEffort,
      ),
    [
      effectiveModelLookupProvider,
      matchedCli?.supported_efforts,
      reasoningEffort,
      selectedModelEntry?.supportedEfforts,
    ],
  );

  const providerChoices = useMemo(() => {
    const seen = new Set<string>();
    const ready: Array<{ id: string; label: string }> = [];
    const cliOther: Array<{ id: string; label: string }> = [];
    const httpOther: Array<{ id: string; label: string }> = [];

    for (const cli of cliProviders) {
      if (!cli || typeof cli !== 'object' || !cli.id || seen.has(cli.id)) continue;
      seen.add(cli.id);
      const isReady = isReadyLocalCli(cli);
      const label = `${cli.name || cli.id} (${cli.id}) · ${isReady ? 'CLI ready' : cli.installed ? cli.auth_state : 'not installed'}`;
      if (isReady) ready.push({ id: cli.id, label });
      else cliOther.push({ id: cli.id, label });
    }
    for (const item of PERSON_HARNESS_CATALOG) {
      if (item.id === 'veasel' || item.id === 'custom' || seen.has(item.id)) continue;
      seen.add(item.id);
      cliOther.push({ id: item.id, label: `${item.name} (${item.id})` });
    }
    for (const http of httpProviders) {
      if (!http || typeof http !== 'object' || !http.id || seen.has(http.id)) continue;
      seen.add(http.id);
      const isConfigured = configuredProviders.has(http.id) || !http.requires_api_key;
      const label = `${http.name || http.id} (${http.id})${isConfigured ? ' · configured' : ''}`;
      if (isConfigured) ready.push({ id: http.id, label });
      else httpOther.push({ id: http.id, label });
    }
    const extraCustom = provider.trim() && !seen.has(provider.trim()) ? provider.trim() : '';
    return { ready, cliOther, httpOther, extraCustom };
  }, [cliProviders, configuredProviders, httpProviders, provider]);

  const presets = Array.isArray(presetsQuery.data?.presets) ? presetsQuery.data.presets : [];
  const roleOptions = [...new Set(presets.map((preset) => preset.role).filter(Boolean))].sort();
  const policyOptions = [...new Set(presets.map((preset) => preset.execution_policy || 'ask').filter(Boolean))].sort();
  const normalizedSearch = search.trim().toLowerCase();
  const matchingPresets = presets.filter((preset) => {
    if (roleFilter !== 'all' && preset.role !== roleFilter) return false;
    if (policyFilter !== 'all' && (preset.execution_policy || 'ask') !== policyFilter) return false;
    if (!normalizedSearch) return true;
    return [
      preset.name,
      preset.id,
      preset.role,
      preset.harness,
      preset.preferred_provider,
      preset.preferred_model,
    ].some((value) => value?.toLowerCase().includes(normalizedSearch));
  });
  const pagination = usePagination(matchingPresets, 8, JSON.stringify([normalizedSearch, roleFilter, policyFilter]));

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setRole('implementer');
    setGoal('');
    setHarness('veasel');
    setProvider('');
    setModel('');
    setCustomModelMode(false);
    setReasoningEffort('');
    setPolicy('ask');
    setSystemPrompt('');
  };

  const loadPresetForEdit = (preset: Preset) => {
    saveMutation.reset();
    setFormOpen(true);
    setEditingId(preset.id);
    setName(preset.name);
    setRole(preset.role || 'implementer');
    setGoal(preset.goal || '');
    setHarness(preset.harness || 'veasel');
    setProvider(preset.preferred_provider || '');
    setModel(preset.preferred_model || '');
    setCustomModelMode(false);
    setReasoningEffort(preset.reasoning_effort || '');
    setPolicy(preset.execution_policy || 'ask');
    setSystemPrompt(preset.system_prompt || '');
  };

  const seedMutation = useMutation({
    mutationFn: () => seedDefaultAgentPresets(),
    onSuccess: async (res) => {
      setNotice(`Seeded ${res.seeded} default preset(s).`);
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'presets'] });
    },
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload: PresetInput = {
        name: name.trim(),
        role: role.trim() || 'implementer',
        goal: goal.trim(),
        harness: harness.trim() || 'veasel',
        preferred_provider: provider.trim(),
        preferred_model: model.trim(),
        reasoning_effort: reasoningEffort.trim(),
        execution_policy: policy,
        system_prompt: systemPrompt.trim(),
      };
      return editingId ? updateAgentPreset(editingId, payload) : createAgentPreset(payload);
    },
    onSuccess: async (res) => {
      setNotice(`${editingId ? 'Updated' : 'Created'} preset "${res.preset.name}".`);
      resetForm();
      setFormOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'presets'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteAgentPreset(id),
    onSuccess: async (res) => {
      setNotice(`Deleted preset "${res.deleted ?? ''}".`);
      if (editingId && editingId === res.deleted) resetForm();
      await queryClient.invalidateQueries({ queryKey: ['veasel', 'presets'] });
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    saveMutation.mutate();
  };

  return (
    <Panel
      title="Agent Presets"
      meta="Reusable specialists for Ops Board, Autopilots, and Shared Fleets"
      actions={
        <ButtonRow>
          <Button size="sm" variant="secondary" busy={seedMutation.isPending} onClick={() => seedMutation.mutate()}>
            Seed Defaults
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              resetForm();
              saveMutation.reset();
              setFormOpen(true);
            }}
          >
            New Preset
          </Button>
        </ButtonRow>
      }
    >
      <Stack>
        {notice ? (
          <p className={styles.summary} role="status">
            {notice}
          </p>
        ) : null}

        {presetsQuery.isPending ? (
          <Skeleton variant="row" label="Loading agent presets..." />
        ) : presetsQuery.isError ? (
          <ErrorState
            title="Agent presets unavailable"
            error={presetsQuery.error}
            onRetry={() => void presetsQuery.refetch()}
          />
        ) : presets.length === 0 ? (
          <EmptyState icon="providers" title="No agent presets configured yet.">
            Click Seed Defaults to install standard architect, implementer, reviewer, and security presets, or create a
            custom preset.
          </EmptyState>
        ) : (
          <Stack>
            <div className={styles.filterRow}>
              <TextInput
                type="search"
                aria-label="Search agent presets"
                placeholder="Search by name, role, or model"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <Select
                aria-label="Filter presets by role"
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
              >
                <option value="all">All roles</option>
                {roleOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
              <Select
                aria-label="Filter presets by execution policy"
                value={policyFilter}
                onChange={(event) => setPolicyFilter(event.target.value)}
              >
                <option value="all">All policies</option>
                {policyOptions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </div>
            {matchingPresets.length === 0 ? <EmptyState title="No presets match your search." /> : null}
            <div className={styles.policyCards}>
              {pagination.pageItems.map((preset) => (
                <article key={preset.id} className={styles.policyCard}>
                  <header className={styles.policyCardHeader}>
                    <div>
                      <h3>{preset.name}</h3>
                      <span className={styles.description}>
                        <Mono>{preset.id}</Mono> · {preset.role}
                      </span>
                    </div>
                    <StatusBadge tone="info" label={preset.execution_policy || 'ask'} />
                  </header>
                  {preset.goal ? <p className={styles.summary}>{preset.goal}</p> : null}
                  <div className={styles.policyCardActions}>
                    <span className={styles.description}>
                      {preset.harness || 'veasel'}
                      {preset.preferred_provider ? ` · ${preset.preferred_provider}` : ''}
                      {preset.preferred_model ? ` (${preset.preferred_model})` : ''}
                      {preset.reasoning_effort ? ` · Effort: ${effortLabel(preset.reasoning_effort)}` : ''}
                    </span>
                    <ButtonRow>
                      <Button size="sm" variant="secondary" onClick={() => loadPresetForEdit(preset)}>
                        Edit
                      </Button>
                      <ConfirmAction
                        label="Delete"
                        size="sm"
                        variant="danger"
                        title={`Delete preset ${preset.name}?`}
                        description="Removes this agent preset from the SQLite catalog."
                        confirmLabel="Delete preset"
                        onConfirm={() => deleteMutation.mutate(preset.id)}
                      />
                    </ButtonRow>
                  </div>
                </article>
              ))}
            </div>
            <Pagination pagination={pagination} label="Agent presets pages" itemName="preset" />
          </Stack>
        )}

        <Dialog
          open={formOpen}
          onClose={() => setFormOpen(false)}
          title={editingId ? 'Edit Agent Preset' : 'New Agent Preset'}
          footer={
            <ButtonRow>
              <Button size="sm" variant="ghost" onClick={() => setFormOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="agent-preset-form"
                size="sm"
                variant="primary"
                disabled={!name.trim()}
                busy={saveMutation.isPending}
              >
                {editingId ? 'Save Preset Changes' : 'Create Preset'}
              </Button>
            </ButtonRow>
          }
        >
          <form id="agent-preset-form" className={styles.policyLayout} onSubmit={handleSubmit}>
            <div className={styles.runtimeBudgetGrid}>
              <Field label={editingId ? `Edit preset (${editingId})` : 'New preset name'}>
                {(control) => (
                  <TextInput
                    {...control}
                    required
                    value={name}
                    placeholder="Security Auditor"
                    onChange={(event) => setName(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Role">
                {(control) => (
                  <TextInput
                    {...control}
                    value={role}
                    placeholder="security"
                    onChange={(event) => setRole(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Execution policy">
                {(control) => (
                  <Select {...control} value={policy} onChange={(event) => setPolicy(event.target.value)}>
                    <option value="ask">ask</option>
                    <option value="auto-edit">auto-edit</option>
                    <option value="sandbox-auto">sandbox-auto</option>
                  </Select>
                )}
              </Field>
              <Field label="Harness">
                {(control) => {
                  const hasHarness = PERSON_HARNESS_CATALOG.some((item) => item.id === harness);
                  return (
                    <Select
                      {...control}
                      value={harness}
                      onChange={(event) => {
                        setHarness(event.target.value);
                        setModel('');
                        setCustomModelMode(false);
                      }}
                    >
                      {PERSON_HARNESS_CATALOG.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                          {item.experimental ? ' (experimental)' : ''}
                        </option>
                      ))}
                      {!hasHarness && harness ? <option value={harness}>{harness}</option> : null}
                    </Select>
                  );
                }}
              </Field>
              <Field label="Preferred provider (optional)">
                {(control) => (
                  <Select
                    {...control}
                    value={provider}
                    onChange={(event) => {
                      setProvider(event.target.value);
                      setModel('');
                      setCustomModelMode(false);
                    }}
                  >
                    <option value="">Use harness / workspace default</option>
                    {providerChoices.extraCustom ? (
                      <option value={providerChoices.extraCustom}>{providerChoices.extraCustom}</option>
                    ) : null}
                    {providerChoices.ready.length > 0 ? (
                      <optgroup label="Configured & Ready">
                        {providerChoices.ready.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {providerChoices.cliOther.length > 0 ? (
                      <optgroup label="CLI Harnesses">
                        {providerChoices.cliOther.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {providerChoices.httpOther.length > 0 ? (
                      <optgroup label="HTTP AI Providers">
                        {providerChoices.httpOther.map((item) => (
                          <option key={item.id} value={item.id}>
                            {item.label}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </Select>
                )}
              </Field>
              <Field label="Preferred model (optional)">
                {(control) => {
                  const matchesOption = presetModels.some((entry) => entry.id === model);
                  const isCustomActive = customModelMode || (Boolean(model) && !matchesOption);
                  return (
                    <Stack>
                      <Select
                        {...control}
                        value={isCustomActive ? '__custom__' : matchesOption ? model : ''}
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
                        {presetModels.map((entry) => (
                          <option key={entry.id} value={entry.id}>
                            {entry.label !== entry.id ? `${entry.label} (${entry.id})` : entry.id}
                          </option>
                        ))}
                        <option value="__custom__">Custom model...</option>
                      </Select>
                      {isCustomActive ? (
                        <TextInput
                          aria-label="Custom preferred model"
                          mono
                          value={model}
                          placeholder="Enter custom model ID"
                          onChange={(event) => setModel(event.target.value)}
                        />
                      ) : null}
                    </Stack>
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
            <Field label="Goal">
              {(control) => (
                <TextInput
                  {...control}
                  value={goal}
                  placeholder="Audit changes for auth, SSRF, and path traversal issues"
                  onChange={(event) => setGoal(event.target.value)}
                />
              )}
            </Field>
            <Field label="System prompt">
              {(control) => (
                <TextArea
                  {...control}
                  rows={2}
                  value={systemPrompt}
                  placeholder="Always verify file confinement and auth checks."
                  onChange={(event) => setSystemPrompt(event.target.value)}
                />
              )}
            </Field>
            {saveMutation.isError ? (
              <p className={styles.notice} role="alert">
                {saveMutation.error instanceof Error ? saveMutation.error.message : 'Unable to save preset.'}
              </p>
            ) : null}
          </form>
        </Dialog>
      </Stack>
    </Panel>
  );
}
