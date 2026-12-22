import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createAgentPreset,
  deleteAgentPreset,
  listAgentPresets,
  seedDefaultAgentPresets,
  updateAgentPreset,
} from '../../data/workspace-capabilities';
import type { Preset, PresetInput } from '../../lib/api/contracts';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  EmptyState,
  ErrorState,
  Field,
  Mono,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextArea,
  TextInput,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './providers.module.css';

export default function PresetsManagerPanel() {
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState('implementer');
  const [goal, setGoal] = useState('');
  const [harness, setHarness] = useState('veasel');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [policy, setPolicy] = useState('ask');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const presetsQuery = useQuery({
    queryKey: ['veasel', 'presets'],
    queryFn: () => listAgentPresets(),
    retry: false,
  });

  const presets = Array.isArray(presetsQuery.data?.presets) ? presetsQuery.data.presets : [];

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setRole('implementer');
    setGoal('');
    setHarness('veasel');
    setProvider('');
    setModel('');
    setPolicy('ask');
    setSystemPrompt('');
  };

  const loadPresetForEdit = (preset: Preset) => {
    setEditingId(preset.id);
    setName(preset.name);
    setRole(preset.role || 'implementer');
    setGoal(preset.goal || '');
    setHarness(preset.harness || 'veasel');
    setProvider(preset.preferred_provider || '');
    setModel(preset.preferred_model || '');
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
        execution_policy: policy,
        system_prompt: systemPrompt.trim(),
      };
      return editingId ? updateAgentPreset(editingId, payload) : createAgentPreset(payload);
    },
    onSuccess: async (res) => {
      setNotice(`${editingId ? 'Updated' : 'Created'} preset "${res.preset.name}".`);
      resetForm();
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
      meta="Reusable specialist roles for Ops Board @mentions, Autopilots, and Shared Fleets (/v1/presets)"
      actions={
        <Button size="sm" variant="secondary" busy={seedMutation.isPending} onClick={() => seedMutation.mutate()}>
          Seed Defaults
        </Button>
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
            custom preset below.
          </EmptyState>
        ) : (
          <div className={styles.policyCards}>
            {presets.map((preset) => (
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
        )}

        <form className={styles.policyLayout} onSubmit={handleSubmit}>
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
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={harness}
                  placeholder="veasel"
                  onChange={(event) => setHarness(event.target.value)}
                />
              )}
            </Field>
            <Field label="Preferred provider (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={provider}
                  placeholder="anthropic"
                  onChange={(event) => setProvider(event.target.value)}
                />
              )}
            </Field>
            <Field label="Preferred model (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={model}
                  placeholder="claude-sonnet-4-5"
                  onChange={(event) => setModel(event.target.value)}
                />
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
          <ButtonRow>
            <Button type="submit" size="sm" variant="primary" disabled={!name.trim()} busy={saveMutation.isPending}>
              {editingId ? 'Save Preset Changes' : 'Create Preset'}
            </Button>
            {editingId ? (
              <Button size="sm" variant="ghost" onClick={resetForm}>
                Cancel edit
              </Button>
            ) : null}
          </ButtonRow>
        </form>
      </Stack>
    </Panel>
  );
}
