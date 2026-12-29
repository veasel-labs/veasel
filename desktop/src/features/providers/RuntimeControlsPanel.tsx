import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ConfirmAction, ErrorState, Field, Panel, Select, StatusBadge, TextInput } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import {
  getRuntimeSettings,
  updateRuntimeSettings,
  type ExthostRuntimeChoice,
  type McpStdioSandboxChoice,
  type RuntimeSettingKey,
  type RuntimeSettingsInput,
  type RuntimeSettingsView,
  type SandboxProviderChoice,
  type ShellSandboxNetwork,
} from '../../data/workspace-capabilities';
import styles from './providers.module.css';

const VALID_LEGACY_SKILL_SOURCES = new Set([
  'agents',
  'claude',
  'codex',
  'cursor',
  'opencode',
  'gemini',
  'pi',
  'qwen',
  'copilot',
]);

function parseLegacySkillSources(raw: string): { sources: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const sources: string[] = [];
  const invalid: string[] = [];
  for (const token of raw.split(',')) {
    const clean = token.trim().toLowerCase();
    if (!clean) continue;
    if (!VALID_LEGACY_SKILL_SOURCES.has(clean)) {
      invalid.push(clean);
      continue;
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      sources.push(clean);
    }
  }
  return { sources, invalid };
}

function isPinnedByEnv(data: RuntimeSettingsView | undefined, key: RuntimeSettingKey): boolean {
  return Array.isArray(data?.env_overrides) && data.env_overrides.includes(key);
}

function SwitchRow({
  label,
  description,
  checked,
  pinned,
  busy,
  onToggle,
}: {
  label: string;
  description: string;
  checked: boolean;
  pinned: boolean;
  busy: boolean;
  onToggle: () => void;
}) {
  return (
    <div className={styles.runtimeSwitchRow}>
      <div className={styles.runtimeSwitchCopy}>
        <span className={styles.runtimeSwitchTitle}>
          <span>{label}</span>
          {pinned ? <StatusBadge tone="info" label="Pinned by environment" /> : null}
        </span>
        <span className={styles.description}>{description}</span>
      </div>
      <Button
        role="switch"
        aria-checked={checked}
        aria-label={label}
        size="sm"
        variant={checked ? 'secondary' : 'ghost'}
        disabled={busy || pinned}
        onClick={onToggle}
      >
        {checked ? 'On' : 'Off'}
      </Button>
    </div>
  );
}

export default function RuntimeControlsPanel() {
  const queryClient = useQueryClient();
  const [savedNotice, setSavedNotice] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const runtimeSettings = useQuery({
    queryKey: ['veasel', 'runtime-settings'],
    queryFn: () => getRuntimeSettings(),
    retry: false,
  });

  const updateRuntime = useMutation({
    mutationFn: (input: RuntimeSettingsInput) => updateRuntimeSettings(input),
    onMutate: () => {
      setLocalError(null);
      setSavedNotice(false);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['veasel', 'runtime-settings'], updated);
      setSavedNotice(true);
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'runtime-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'capabilities'] });
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'sandbox-providers'] });
      void queryClient.invalidateQueries({ queryKey: ['skills'] });
    },
  });

  const data = runtimeSettings.data;
  const [architectDraft, setArchitectDraft] = useState('');
  const [editorDraft, setEditorDraft] = useState('');
  const [parentTokenDraft, setParentTokenDraft] = useState('0');
  const [childTokenDraft, setChildTokenDraft] = useState('0');
  const [parentUsdDraft, setParentUsdDraft] = useState('0');
  const [childUsdDraft, setChildUsdDraft] = useState('0');
  const [lazyThresholdDraft, setLazyThresholdDraft] = useState('0');
  const [legacySourcesDraft, setLegacySourcesDraft] = useState('');

  useEffect(() => {
    if (!data) return;
    setArchitectDraft(data.effective_architect_model ?? data.architect_model ?? '');
    setEditorDraft(data.effective_editor_model ?? data.editor_model ?? '');
    setParentTokenDraft(
      String(
        isPinnedByEnv(data, 'parent_token_budget')
          ? data.effective_parent_token_budget
          : (data.parent_token_budget ?? 0),
      ),
    );
    setChildTokenDraft(
      String(
        isPinnedByEnv(data, 'child_token_budget') ? data.effective_child_token_budget : (data.child_token_budget ?? 0),
      ),
    );
    setParentUsdDraft(
      String(
        isPinnedByEnv(data, 'parent_cost_budget_usd')
          ? data.effective_parent_cost_budget_usd
          : (data.parent_cost_budget_usd ?? 0),
      ),
    );
    setChildUsdDraft(
      String(
        isPinnedByEnv(data, 'child_cost_budget_usd')
          ? data.effective_child_cost_budget_usd
          : (data.child_cost_budget_usd ?? 0),
      ),
    );
    setLazyThresholdDraft(
      String(
        isPinnedByEnv(data, 'mcp_lazy_threshold') ? data.effective_mcp_lazy_threshold : (data.mcp_lazy_threshold ?? 0),
      ),
    );
    const sources = isPinnedByEnv(data, 'legacy_skill_sources')
      ? (data.effective_legacy_skill_sources ?? [])
      : (data.legacy_skill_sources ?? data.effective_legacy_skill_sources ?? []);
    setLegacySourcesDraft(sources.join(', '));
  }, [data]);

  const applyField = (input: RuntimeSettingsInput) => {
    updateRuntime.mutate(input);
  };

  const submitIntField = (
    event: FormEvent,
    raw: string,
    key: 'parent_token_budget' | 'child_token_budget' | 'mcp_lazy_threshold',
    max: number,
    label: string,
  ) => {
    event.preventDefault();
    const parsed = Number.parseInt(raw.trim() || '0', 10);
    if (
      !Number.isFinite(parsed) ||
      parsed < 0 ||
      parsed > max ||
      String(parsed) !== (raw.trim() || '0').replace(/^0+(?=\d)/, '')
    ) {
      setLocalError(`${label} must be a whole number between 0 and ${max.toLocaleString()}.`);
      return;
    }
    applyField({ [key]: parsed });
  };

  const submitUsdField = (
    event: FormEvent,
    raw: string,
    key: 'parent_cost_budget_usd' | 'child_cost_budget_usd',
    label: string,
  ) => {
    event.preventDefault();
    const parsed = Number.parseFloat(raw.trim() || '0');
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000) {
      setLocalError(`${label} must be between 0 and 1000 USD.`);
      return;
    }
    applyField({ [key]: parsed });
  };

  const handleResetDefaults = () => {
    applyField({
      shell_sandbox_network: 'deny',
      sandbox_provider: 'os',
      mcp_stdio_sandbox: 'auto',
      architect_model: '',
      editor_model: '',
      prompt_caching: true,
      session_compaction_summarizer: true,
      parent_token_budget: 0,
      child_token_budget: 0,
      parent_cost_budget_usd: 0,
      child_cost_budget_usd: 0,
      allow_unpriced_models: true,
      mcp_lazy_discovery: true,
      mcp_lazy_threshold: 0,
      exthost_runtime: 'auto',
      include_legacy_user_skill_roots: true,
      legacy_skill_sources: [],
    });
  };

  const submitLegacySources = (event: FormEvent) => {
    event.preventDefault();
    const { sources, invalid } = parseLegacySkillSources(legacySourcesDraft);
    if (invalid.length > 0) {
      setLocalError(
        `Unknown legacy skill source (${invalid.join(', ')}). Allowed: agents, claude, codex, cursor, opencode, gemini, pi, qwen, copilot.`,
      );
      return;
    }
    applyField({ legacy_skill_sources: sources });
  };

  const effectiveNetwork = data?.effective_shell_sandbox_network ?? data?.shell_sandbox_network ?? 'deny';
  const effectiveSandboxProvider = data?.effective_sandbox_provider ?? data?.sandbox_provider ?? 'os';
  const effectiveMcpSandbox = data?.effective_mcp_stdio_sandbox ?? data?.mcp_stdio_sandbox ?? 'auto';
  const effectivePromptCaching = data?.effective_prompt_caching ?? data?.prompt_caching ?? true;
  const effectiveCompaction =
    data?.effective_session_compaction_summarizer ?? data?.session_compaction_summarizer ?? true;
  const effectiveAllowUnpriced = data?.effective_allow_unpriced_models ?? data?.allow_unpriced_models ?? true;
  const effectiveLazyMcp = data?.effective_mcp_lazy_discovery ?? data?.mcp_lazy_discovery ?? true;
  const effectiveExthost = data?.effective_exthost_runtime ?? data?.exthost_runtime ?? 'auto';
  const effectiveIncludeLegacyRoots =
    data?.effective_include_legacy_user_skill_roots ?? data?.include_legacy_user_skill_roots ?? true;

  return (
    <Panel
      title="Runtime & Workspace Controls"
      meta="Configured live without restarting Veasel; changes take effect immediately"
      actions={
        data ? (
          <div className={styles.runtimeHeaderActions}>
            {savedNotice ? <StatusBadge tone="ok" label="Saved" live /> : null}
            <ConfirmAction
              label="Reset defaults"
              triggerVariant="ghost"
              size="sm"
              variant="danger"
              title="Reset runtime settings to defaults?"
              description="Restores all non-environment-locked runtime, budget, model, and sandbox controls back to Veasel defaults."
              confirmLabel="Reset defaults"
              disabled={updateRuntime.isPending}
              onConfirm={handleResetDefaults}
            />
          </div>
        ) : undefined
      }
    >
      {runtimeSettings.isPending ? (
        <div className={styles.runtimeGrid}>
          <Skeleton variant="card" label="Loading runtime settings…" />
          <Skeleton variant="card" />
        </div>
      ) : null}
      {runtimeSettings.isError ? (
        <div className={styles.connectionState}>
          <ErrorState
            title="Runtime settings are unavailable"
            error={runtimeSettings.error}
            guidance="The Veasel backend is not responding, so runtime settings could not be loaded."
            onRetry={() => void runtimeSettings.refetch()}
            retryLabel="Retry connection"
          />
        </div>
      ) : null}
      {data ? (
        <div className={styles.runtimeLayout}>
          <div className={styles.runtimeGrid}>
            <section className={styles.runtimeGroup} aria-label="Sandbox & Network">
              <header className={styles.runtimeGroupHeader}>
                <h3>Sandbox &amp; Network</h3>
                <span className={styles.description}>Isolation boundary for shell commands and MCP tools</span>
              </header>
              <div className={styles.runtimeFields}>
                <Field
                  label="Shell sandbox network"
                  hint={
                    isPinnedByEnv(data, 'shell_sandbox_network') ? (
                      <StatusBadge tone="info" label="Pinned by environment" />
                    ) : (
                      'Controls outbound network access inside approved sandboxed shell runs.'
                    )
                  }
                >
                  {(control) => (
                    <Select
                      {...control}
                      value={effectiveNetwork}
                      disabled={updateRuntime.isPending || isPinnedByEnv(data, 'shell_sandbox_network')}
                      onChange={(event) =>
                        applyField({ shell_sandbox_network: event.target.value as ShellSandboxNetwork })
                      }
                    >
                      <option value="deny">Denied</option>
                      <option value="allow">Allowed</option>
                    </Select>
                  )}
                </Field>

                <Field
                  label="Sandbox provider"
                  hint={
                    isPinnedByEnv(data, 'sandbox_provider') ? (
                      <StatusBadge tone="info" label="Pinned by environment" />
                    ) : (
                      'Preferred isolation backend when multiple runtimes are installed.'
                    )
                  }
                >
                  {(control) => (
                    <Select
                      {...control}
                      value={effectiveSandboxProvider}
                      disabled={updateRuntime.isPending || isPinnedByEnv(data, 'sandbox_provider')}
                      onChange={(event) =>
                        applyField({ sandbox_provider: event.target.value as SandboxProviderChoice })
                      }
                    >
                      <option value="os">Native OS</option>
                      <option value="docker">Docker</option>
                      <option value="podman">Podman</option>
                      <option value="apple-container">Apple Container</option>
                    </Select>
                  )}
                </Field>

                <Field
                  label="MCP stdio sandbox"
                  hint={
                    isPinnedByEnv(data, 'mcp_stdio_sandbox') ? (
                      <StatusBadge tone="info" label="Pinned by environment" />
                    ) : (
                      'Wraps local stdio MCP servers inside the platform sandbox when available.'
                    )
                  }
                >
                  {(control) => (
                    <Select
                      {...control}
                      value={effectiveMcpSandbox}
                      disabled={updateRuntime.isPending || isPinnedByEnv(data, 'mcp_stdio_sandbox')}
                      onChange={(event) =>
                        applyField({ mcp_stdio_sandbox: event.target.value as McpStdioSandboxChoice })
                      }
                    >
                      <option value="auto">Auto</option>
                      <option value="off">Off</option>
                    </Select>
                  )}
                </Field>
              </div>
            </section>

            <section className={styles.runtimeGroup} aria-label="Models & Context">
              <header className={styles.runtimeGroupHeader}>
                <h3>Models &amp; Context</h3>
                <span className={styles.description}>Role routing overrides, prompt caching, and compaction</span>
              </header>
              <div className={styles.runtimeFields}>
                <form
                  className={styles.runtimeInlineForm}
                  onSubmit={(event) => {
                    event.preventDefault();
                    applyField({ architect_model: architectDraft.trim() });
                  }}
                >
                  <Field
                    label="Architect model override"
                    hint={
                      isPinnedByEnv(data, 'architect_model') ? (
                        <StatusBadge tone="info" label="Pinned by environment" />
                      ) : (
                        'Optional model for planning and review turns (leave blank for primary model).'
                      )
                    }
                  >
                    {(control) => (
                      <div className={styles.runtimeInputRow}>
                        <TextInput
                          {...control}
                          mono
                          value={architectDraft}
                          placeholder="Primary session model"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'architect_model')}
                          onChange={(event) => setArchitectDraft(event.target.value)}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'architect_model')}
                        >
                          Apply
                        </Button>
                      </div>
                    )}
                  </Field>
                </form>

                <form
                  className={styles.runtimeInlineForm}
                  onSubmit={(event) => {
                    event.preventDefault();
                    applyField({ editor_model: editorDraft.trim() });
                  }}
                >
                  <Field
                    label="Editor model override"
                    hint={
                      isPinnedByEnv(data, 'editor_model') ? (
                        <StatusBadge tone="info" label="Pinned by environment" />
                      ) : (
                        'Optional fast model for edit and tool-followup turns.'
                      )
                    }
                  >
                    {(control) => (
                      <div className={styles.runtimeInputRow}>
                        <TextInput
                          {...control}
                          mono
                          value={editorDraft}
                          placeholder="Primary session model"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'editor_model')}
                          onChange={(event) => setEditorDraft(event.target.value)}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'editor_model')}
                        >
                          Apply
                        </Button>
                      </div>
                    )}
                  </Field>
                </form>

                <SwitchRow
                  label="Prompt caching"
                  description="Reuse provider prompt caches on supported Anthropic, OpenAI, and Gemini turns."
                  checked={effectivePromptCaching}
                  pinned={isPinnedByEnv(data, 'prompt_caching')}
                  busy={updateRuntime.isPending}
                  onToggle={() => applyField({ prompt_caching: !data.prompt_caching })}
                />

                <SwitchRow
                  label="Compaction summarizer"
                  description="Use structured summarization when long sessions approach context limits."
                  checked={effectiveCompaction}
                  pinned={isPinnedByEnv(data, 'session_compaction_summarizer')}
                  busy={updateRuntime.isPending}
                  onToggle={() => applyField({ session_compaction_summarizer: !data.session_compaction_summarizer })}
                />
              </div>
            </section>

            <section className={styles.runtimeGroup} aria-label="Budgets & Guardrails">
              <header className={styles.runtimeGroupHeader}>
                <h3>Budgets &amp; Guardrails</h3>
                <span className={styles.description}>Per-session token and cost ceilings (0 uses defaults)</span>
              </header>
              <div className={styles.runtimeFields}>
                <div className={styles.runtimeBudgetGrid}>
                  <form
                    className={styles.runtimeInlineForm}
                    onSubmit={(event) =>
                      submitIntField(event, parentTokenDraft, 'parent_token_budget', 10_000_000, 'Parent token budget')
                    }
                  >
                    <Field
                      label="Parent token budget"
                      hint={
                        isPinnedByEnv(data, 'parent_token_budget') ? (
                          <StatusBadge tone="info" label="Pinned by environment" />
                        ) : (
                          '0 = default (1,048,576)'
                        )
                      }
                    >
                      {(control) => (
                        <div className={styles.runtimeInputRow}>
                          <TextInput
                            {...control}
                            type="number"
                            min={0}
                            max={10000000}
                            value={parentTokenDraft}
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'parent_token_budget')}
                            onChange={(event) => setParentTokenDraft(event.target.value)}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'parent_token_budget')}
                          >
                            Apply
                          </Button>
                        </div>
                      )}
                    </Field>
                  </form>

                  <form
                    className={styles.runtimeInlineForm}
                    onSubmit={(event) =>
                      submitIntField(event, childTokenDraft, 'child_token_budget', 10_000_000, 'Child token budget')
                    }
                  >
                    <Field
                      label="Child token budget"
                      hint={
                        isPinnedByEnv(data, 'child_token_budget') ? (
                          <StatusBadge tone="info" label="Pinned by environment" />
                        ) : (
                          '0 = default (262,144)'
                        )
                      }
                    >
                      {(control) => (
                        <div className={styles.runtimeInputRow}>
                          <TextInput
                            {...control}
                            type="number"
                            min={0}
                            max={10000000}
                            value={childTokenDraft}
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'child_token_budget')}
                            onChange={(event) => setChildTokenDraft(event.target.value)}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'child_token_budget')}
                          >
                            Apply
                          </Button>
                        </div>
                      )}
                    </Field>
                  </form>

                  <form
                    className={styles.runtimeInlineForm}
                    onSubmit={(event) =>
                      submitUsdField(event, parentUsdDraft, 'parent_cost_budget_usd', 'Parent USD budget')
                    }
                  >
                    <Field
                      label="Parent USD budget"
                      hint={
                        isPinnedByEnv(data, 'parent_cost_budget_usd') ? (
                          <StatusBadge tone="info" label="Pinned by environment" />
                        ) : (
                          '0 = unlimited (up to $1,000)'
                        )
                      }
                    >
                      {(control) => (
                        <div className={styles.runtimeInputRow}>
                          <TextInput
                            {...control}
                            type="number"
                            min={0}
                            max={1000}
                            step="0.01"
                            value={parentUsdDraft}
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'parent_cost_budget_usd')}
                            onChange={(event) => setParentUsdDraft(event.target.value)}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'parent_cost_budget_usd')}
                          >
                            Apply
                          </Button>
                        </div>
                      )}
                    </Field>
                  </form>

                  <form
                    className={styles.runtimeInlineForm}
                    onSubmit={(event) =>
                      submitUsdField(event, childUsdDraft, 'child_cost_budget_usd', 'Child USD budget')
                    }
                  >
                    <Field
                      label="Child USD budget"
                      hint={
                        isPinnedByEnv(data, 'child_cost_budget_usd') ? (
                          <StatusBadge tone="info" label="Pinned by environment" />
                        ) : (
                          '0 = unlimited (up to $1,000)'
                        )
                      }
                    >
                      {(control) => (
                        <div className={styles.runtimeInputRow}>
                          <TextInput
                            {...control}
                            type="number"
                            min={0}
                            max={1000}
                            step="0.01"
                            value={childUsdDraft}
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'child_cost_budget_usd')}
                            onChange={(event) => setChildUsdDraft(event.target.value)}
                          />
                          <Button
                            type="submit"
                            size="sm"
                            disabled={updateRuntime.isPending || isPinnedByEnv(data, 'child_cost_budget_usd')}
                          >
                            Apply
                          </Button>
                        </div>
                      )}
                    </Field>
                  </form>
                </div>

                <SwitchRow
                  label="Allow unpriced models"
                  description="Allow models without pinned cost schedules when a dollar ceiling is active."
                  checked={effectiveAllowUnpriced}
                  pinned={isPinnedByEnv(data, 'allow_unpriced_models')}
                  busy={updateRuntime.isPending}
                  onToggle={() => applyField({ allow_unpriced_models: !data.allow_unpriced_models })}
                />
              </div>
            </section>

            <section className={styles.runtimeGroup} aria-label="MCP & Extensions">
              <header className={styles.runtimeGroupHeader}>
                <h3>MCP &amp; Extensions</h3>
                <span className={styles.description}>Tool discovery projection and VS Code extension host runtime</span>
              </header>
              <div className={styles.runtimeFields}>
                <SwitchRow
                  label="Lazy MCP tool discovery"
                  description="Project compact MCP tool directories and hydrate full schemas on demand."
                  checked={effectiveLazyMcp}
                  pinned={isPinnedByEnv(data, 'mcp_lazy_discovery')}
                  busy={updateRuntime.isPending}
                  onToggle={() => applyField({ mcp_lazy_discovery: !data.mcp_lazy_discovery })}
                />

                <form
                  className={styles.runtimeInlineForm}
                  onSubmit={(event) =>
                    submitIntField(event, lazyThresholdDraft, 'mcp_lazy_threshold', 500, 'Lazy discovery threshold')
                  }
                >
                  <Field
                    label="Lazy discovery threshold"
                    hint={
                      isPinnedByEnv(data, 'mcp_lazy_threshold') ? (
                        <StatusBadge tone="info" label="Pinned by environment" />
                      ) : (
                        '0 = default (24 tools), up to 500'
                      )
                    }
                  >
                    {(control) => (
                      <div className={styles.runtimeInputRow}>
                        <TextInput
                          {...control}
                          type="number"
                          min={0}
                          max={500}
                          value={lazyThresholdDraft}
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'mcp_lazy_threshold')}
                          onChange={(event) => setLazyThresholdDraft(event.target.value)}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'mcp_lazy_threshold')}
                        >
                          Apply
                        </Button>
                      </div>
                    )}
                  </Field>
                </form>

                <Field
                  label="Extension host runtime"
                  hint={
                    isPinnedByEnv(data, 'exthost_runtime') ? (
                      <StatusBadge tone="info" label="Pinned by environment" />
                    ) : (
                      'Runtime used to execute VS Code-compatible extensions.'
                    )
                  }
                >
                  {(control) => (
                    <Select
                      {...control}
                      value={effectiveExthost}
                      disabled={updateRuntime.isPending || isPinnedByEnv(data, 'exthost_runtime')}
                      onChange={(event) => applyField({ exthost_runtime: event.target.value as ExthostRuntimeChoice })}
                    >
                      <option value="auto">Auto</option>
                      <option value="bun">Bun</option>
                      <option value="node">Node</option>
                      <option value="disabled">Disabled</option>
                    </Select>
                  )}
                </Field>
              </div>
            </section>

            <section className={styles.runtimeGroup} aria-label="Skills Discovery">
              <header className={styles.runtimeGroupHeader}>
                <h3>Skills Discovery</h3>
                <span className={styles.description}>
                  Legacy user skill root scanning and per-source allowlist filtering
                </span>
              </header>
              <div className={styles.runtimeFields}>
                <SwitchRow
                  label="Include legacy user skill roots"
                  description="Include standalone user skill folders (~/.agents, ~/.claude, ~/.codex, ~/.cursor, etc.) after scoped plugins."
                  checked={effectiveIncludeLegacyRoots}
                  pinned={isPinnedByEnv(data, 'include_legacy_user_skill_roots')}
                  busy={updateRuntime.isPending}
                  onToggle={() =>
                    applyField({
                      include_legacy_user_skill_roots: !(data.include_legacy_user_skill_roots ?? true),
                    })
                  }
                />

                <form className={styles.runtimeInlineForm} onSubmit={submitLegacySources}>
                  <Field
                    label="Legacy skill sources"
                    hint={
                      isPinnedByEnv(data, 'legacy_skill_sources') ? (
                        <StatusBadge tone="info" label="Pinned by environment" />
                      ) : (
                        'Optional comma-separated allowlist (agents, claude, codex, cursor, opencode, gemini, pi, qwen, copilot). Leave blank for all.'
                      )
                    }
                  >
                    {(control) => (
                      <div className={styles.runtimeInputRow}>
                        <TextInput
                          {...control}
                          mono
                          value={legacySourcesDraft}
                          placeholder="All legacy sources"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'legacy_skill_sources')}
                          onChange={(event) => setLegacySourcesDraft(event.target.value)}
                        />
                        <Button
                          type="submit"
                          size="sm"
                          disabled={updateRuntime.isPending || isPinnedByEnv(data, 'legacy_skill_sources')}
                        >
                          Apply
                        </Button>
                      </div>
                    )}
                  </Field>
                </form>
              </div>
            </section>
          </div>

          {localError || updateRuntime.isError ? (
            <p className={styles.notice} role="alert">
              {localError ?? updateRuntime.error?.message}
            </p>
          ) : null}
        </div>
      ) : null}
    </Panel>
  );
}
