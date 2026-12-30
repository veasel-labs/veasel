import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useAgents,
  useCliProviders,
  useConfiguredMcpServers,
  useDiscoveredSkills,
  useModelSettings,
  useProviderModels,
} from '../../data/catalog';
import { useProjects } from '../../data/projects';
import { useStudios } from '../../data/studios';
import { useUniversalProjects } from '../../data/unified';
import { personMatchesProject, resolveScopedProject } from '../../data/projectScope';
import { requireClient, useBackend } from '../../data/backend';
import { PERSON_HARNESS_CATALOG, isReadyLocalCli } from '../../data/workspace-capabilities';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import {
  errorMessage,
  type CompanyBlueprint,
  type CompanyBlueprintImportResult,
  type Person,
  type PersonHarnessId,
  type PersonPermissionMode,
  type PersonSession,
} from '../../lib/api';
import { qk } from '../../lib/query/keys';
import { useTerminalSessions } from '../../data/terminal';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  BrandMark,
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Mono,
  PageHeader,
  Pagination,
  Panel,
  Select,
  Stack,
  StatusBadge,
  TextArea,
  TextInput,
  usePagination,
  useReceipts,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './people.module.css';
import {
  exportCompanyBlueprint,
  fetchCompanyBlueprintTemplates,
  fetchPeopleOrgChart,
  importCompanyBlueprint,
} from './peopleApi';
import { reviewMunderHire, type MunderReview } from './importMunder';
import { PersonStartDialog } from './PersonStartDialog';
import {
  PERSON_ACCESSORIES,
  PERSON_CHARACTERS,
  PERSON_HATS,
  PERSON_OUTFITS,
  PERSON_SPRITES,
  personCritterUrl,
  personPortraitUrl,
} from './avatar';
import { personSessionStatusLabel } from '../../data/personSessionStatus';
import { activePersonSessionsForWorkspace, selectActivePersonSession } from '../../data/personSessionScope';
import { ReferenceMultiSelect, type ReferenceOption } from './ReferenceMultiSelect';
import { CREATIVE_SOCIAL_TEAM_TEMPLATE } from './creativeTeamTemplates';

const blank: Person = {
  spec: 'agent-toolkit/person@1',
  id: '',
  name: '',
  role: '',
  goal: '',
  archived: false,
  harness: 'veasel',
  permission_mode: 'ask',
  isolation: 'inherited',
};

const ESCALATION_FLAGS = new Set([
  '--dangerously-skip-permissions',
  '--yolo',
  '--allow-all-tools',
  '--allow-all',
  '--trust-all-tools',
  '--force',
  '-f',
]);

const STANDARD_STUDIO_OPTIONS: ReferenceOption[] = [
  { value: 'engineering-village', label: 'Engineering Village', detail: 'village · main overview & patrol' },
  { value: 'guild-studio', label: 'Guild Studio', detail: 'studio · focus sessions & workbenches' },
  { value: 'refinery-forge', label: 'Refinery Forge', detail: 'forge · CI, worktrees & merge queue' },
  { value: 'creative-studio', label: 'Creative & Social Studio', detail: 'creative-studio · media, brand & social' },
];

function optionalText(value: string): string | undefined {
  return value.trim() || undefined;
}

function parseCliFlagsInput(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const args: string[] = [];
  const matcher = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^\s,]+)/g;
  for (const match of trimmed.matchAll(matcher)) {
    const token = (match[1] ?? match[2] ?? match[3] ?? '').replace(/\\(["'\\])/g, '$1').trim();
    if (token) args.push(token);
    if (args.length >= 32) break;
  }
  return args;
}

function parseCsvList(raw: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of raw.split(/[\n,]+/)) {
    const trimmed = part.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    items.push(trimmed);
    if (items.length >= 32) break;
  }
  return items;
}

function hasEscalationFlags(flags?: readonly string[]): boolean {
  return (flags ?? []).some((flag) => ESCALATION_FLAGS.has(flag.split('=')[0]!.trim().toLowerCase()));
}

function isLivePersonSessionStatus(status: string): boolean {
  return status === 'running' || status === 'launching';
}

function isFallbackHarnessWorkspace(workspace: string, harness?: { path?: string; source?: string } | null): boolean {
  const trimmed = workspace.trim();
  if (!trimmed) return true;
  if (harness?.source === 'fallback' && harness.path && trimmed === harness.path) return true;
  return /(?:^|[/\\])fallback-harness(?:[/\\]|$)/.test(trimmed);
}

function projectTargetPath(project: { target?: string; directories?: readonly string[] }): string {
  const target = project.target?.trim();
  if (target) return target;
  return project.directories?.find((dir) => dir.trim().length > 0)?.trim() ?? '';
}

function BoundedChipList({
  items,
  maxVisible = 6,
  emptyText = 'None configured',
}: {
  items?: readonly string[];
  maxVisible?: number;
  emptyText?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const list = Array.isArray(items) ? items.filter(Boolean) : [];
  if (list.length === 0) return <>{emptyText}</>;
  const visible = expanded ? list : list.slice(0, maxVisible);
  const hiddenCount = Math.max(0, list.length - maxVisible);
  return (
    <div className={styles.chipList}>
      {visible.map((item) => (
        <span key={item} className={styles.chip}>
          {item}
        </span>
      ))}
      {hiddenCount > 0 ? (
        <button type="button" className={styles.chipToggleBtn} onClick={() => setExpanded((prev) => !prev)}>
          {expanded ? 'Show fewer' : `+${hiddenCount} more`}
        </button>
      ) : null}
    </div>
  );
}

function PersonForm({
  formId,
  workspace,
  initial,
  existing,
  onSave,
  onSubmitBlockedChange,
  error,
}: {
  formId: string;
  workspace: string;
  initial: Person;
  existing: boolean;
  onSave: (person: Person, confirmBypass: boolean) => void;
  onSubmitBlockedChange?: (blocked: boolean) => void;
  error: unknown;
}) {
  const [draft, setDraft] = useState<Person>(initial);
  const [cliFlagsText, setCliFlagsText] = useState((initial.cli_flags ?? []).join(' '));
  const [allowToolsText, setAllowToolsText] = useState((initial.permissions?.allow_tools ?? []).join(', '));
  const [denyToolsText, setDenyToolsText] = useState((initial.permissions?.deny_tools ?? []).join(', '));
  const [confirmBypass, setConfirmBypass] = useState(initial.permission_mode === 'bypass');
  const [providerFilter, setProviderFilter] = useState('');
  const [modelFilter, setModelFilter] = useState('');
  const [customModelMode, setCustomModelMode] = useState(false);

  const agents = useAgents(workspace);
  const skillsQuery = useDiscoveredSkills(workspace);
  const mcpQuery = useConfiguredMcpServers(workspace);
  const cliProvidersQuery = useCliProviders();
  const modelSettingsQuery = useModelSettings();
  const studiosQuery = useStudios(workspace);
  const projectsQuery = useProjects(workspace);

  const modelLookupProvider =
    draft.preferred_provider?.trim() ||
    (draft.harness && draft.harness !== 'veasel' && draft.harness !== 'custom' ? draft.harness : '') ||
    modelSettingsQuery.data?.active_provider ||
    '';
  const modelsQuery = useProviderModels(modelLookupProvider, {
    enabled: Boolean(modelLookupProvider) && draft.harness !== 'custom',
  });

  const skillOptions: ReferenceOption[] = (Array.isArray(skillsQuery.data?.skills) ? skillsQuery.data.skills : []).map(
    (skill) => ({
      value: skill.key || skill.name,
      label: skill.name,
      detail: `${skill.source} · ${skill.scope}`,
      searchText: skill.description,
    }),
  );
  const mcpOptions: ReferenceOption[] = (Array.isArray(mcpQuery.data?.servers) ? mcpQuery.data.servers : []).map(
    (server) => ({
      value: server.name,
      label: server.name,
      detail: `${server.transport} · ${server.scope}${server.enabled ? '' : ' · disabled'}`,
    }),
  );
  const studioOptions: ReferenceOption[] = useMemo(() => {
    const map = new Map<string, ReferenceOption>();
    for (const std of STANDARD_STUDIO_OPTIONS) map.set(std.value, std);
    for (const studio of Array.isArray(studiosQuery.data?.studios) ? studiosQuery.data.studios : []) {
      map.set(studio.id, {
        value: studio.id,
        label: studio.name,
        detail: `${studio.id}${studio.enabled ? '' : ' · disabled'}`,
      });
    }
    return [...map.values()];
  }, [studiosQuery.data]);
  const projectOptions: ReferenceOption[] = (
    Array.isArray(projectsQuery.data?.projects) ? projectsQuery.data.projects : []
  ).map((proj) => ({
    value: proj.name || proj.id || proj.target,
    label: proj.name || proj.id || proj.target,
    detail: proj.target,
  }));

  const cliProviders = useMemo(
    () => (Array.isArray(cliProvidersQuery.data) ? cliProvidersQuery.data : []),
    [cliProvidersQuery.data],
  );
  const httpProviders = useMemo(
    () => (Array.isArray(modelSettingsQuery.data?.providers) ? modelSettingsQuery.data.providers : []),
    [modelSettingsQuery.data],
  );
  const configuredSet = useMemo(() => {
    const s = new Set(
      Array.isArray(modelSettingsQuery.data?.configured_providers) ? modelSettingsQuery.data.configured_providers : [],
    );
    if (modelSettingsQuery.data?.active_provider) s.add(modelSettingsQuery.data.active_provider);
    return s;
  }, [modelSettingsQuery.data]);
  const discoveredModels = useMemo(
    () => (Array.isArray(modelsQuery.data?.models) ? modelsQuery.data.models : []),
    [modelsQuery.data],
  );
  const effectiveEffortProvider =
    draft.preferred_provider?.trim() ||
    (draft.harness && draft.harness !== 'veasel' && draft.harness !== 'custom' ? draft.harness : '') ||
    modelSettingsQuery.data?.active_provider ||
    'veasel';
  const matchedCli = useMemo(
    () => cliProviders.find((cli) => cli.id === effectiveEffortProvider || cli.id === draft.harness),
    [cliProviders, draft.harness, effectiveEffortProvider],
  );
  const catalogModels = useMemo(() => {
    const cliDefaults = Array.isArray(matchedCli?.default_models) ? matchedCli.default_models : [];
    return mergeHarnessModels(effectiveEffortProvider, [...discoveredModels, ...cliDefaults]);
  }, [discoveredModels, effectiveEffortProvider, matchedCli?.default_models]);
  const selectedModelEntry = catalogModels.find((m) => m.id === (draft.preferred_model ?? ''));
  const effortOptions = useMemo(
    () =>
      getEffortOptionsForHarness(
        effectiveEffortProvider,
        selectedModelEntry?.supportedEfforts ?? matchedCli?.supported_efforts,
        draft.reasoning_effort,
      ),
    [
      draft.reasoning_effort,
      effectiveEffortProvider,
      matchedCli?.supported_efforts,
      selectedModelEntry?.supportedEfforts,
    ],
  );
  const providerChoices = useMemo(() => {
    const selectedProvider = draft.preferred_provider ?? '';
    const q = providerFilter.trim().toLowerCase();
    const seen = new Set<string>();
    const ready: Array<{ id: string; label: string }> = [];
    const otherCli: Array<{ id: string; label: string }> = [];
    const otherHttp: Array<{ id: string; label: string }> = [];

    for (const cli of cliProviders) {
      seen.add(cli.id);
      const isReady = isReadyLocalCli(cli);
      const label = `${cli.name} (${cli.id}) · ${isReady ? 'ready' : cli.installed ? cli.auth_state : 'missing'}`;
      if (cli.id !== selectedProvider && q && !label.toLowerCase().includes(q)) continue;
      if (isReady) ready.push({ id: cli.id, label });
      else otherCli.push({ id: cli.id, label });
    }
    for (const p of httpProviders) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const isConfigured = configuredSet.has(p.id) || !p.requires_api_key;
      const label = `${p.name} (${p.id})${isConfigured ? ' · configured' : ''}`;
      if (p.id !== selectedProvider && q && !label.toLowerCase().includes(q)) continue;
      if (isConfigured) ready.push({ id: p.id, label });
      else otherHttp.push({ id: p.id, label });
    }
    ready.sort((a, b) => a.label.localeCompare(b.label));
    otherCli.sort((a, b) => a.label.localeCompare(b.label));
    otherHttp.sort((a, b) => a.label.localeCompare(b.label));
    return { ready, otherCli, otherHttp, total: cliProviders.length + httpProviders.length };
  }, [cliProviders, configuredSet, draft.preferred_provider, httpProviders, providerFilter]);

  const filteredDiscoveredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return catalogModels;
    const current = draft.preferred_model ?? '';
    return catalogModels.filter((m) => m.id === current || `${m.label ?? ''} ${m.id}`.toLowerCase().includes(q));
  }, [catalogModels, draft.preferred_model, modelFilter]);

  const editing = existing;
  const parsedFlags = useMemo(() => parseCliFlagsInput(cliFlagsText), [cliFlagsText]);
  const needsBypassConfirm = draft.permission_mode === 'bypass' || hasEscalationFlags(parsedFlags);

  useEffect(() => {
    onSubmitBlockedChange?.(needsBypassConfirm && !confirmBypass);
  }, [confirmBypass, needsBypassConfirm, onSubmitBlockedChange]);

  const update = (patch: Partial<Person>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const allowTools = parseCsvList(allowToolsText);
    const denyTools = parseCsvList(denyToolsText);
    const permissions =
      allowTools.length > 0 ||
      denyTools.length > 0 ||
      draft.permissions?.allow_auto_edit !== undefined ||
      draft.permissions?.allow_autonomous !== undefined
        ? {
            ...(allowTools.length > 0 ? { allow_tools: allowTools } : {}),
            ...(denyTools.length > 0 ? { deny_tools: denyTools } : {}),
            ...(draft.permissions?.allow_auto_edit !== undefined
              ? { allow_auto_edit: draft.permissions.allow_auto_edit }
              : {}),
            ...(draft.permissions?.allow_autonomous !== undefined
              ? { allow_autonomous: draft.permissions.allow_autonomous }
              : {}),
          }
        : undefined;
    const nextPerson: Person = {
      ...draft,
      notes: optionalText(draft.notes ?? ''),
      preferred_model: optionalText(draft.preferred_model ?? ''),
      reasoning_effort: optionalText(draft.reasoning_effort ?? ''),
      system_prompt: optionalText(draft.system_prompt ?? ''),
      cli_flags: parsedFlags,
      custom_command: optionalText(draft.custom_command ?? ''),
      permissions,
    };
    onSave(nextPerson, confirmBypass);
  };

  return (
    <form id={formId} className={styles.form} onSubmit={submit}>
      <div className={styles.formGrid}>
        <Field label="Name">
          {(control) => (
            <TextInput
              {...control}
              required
              maxLength={128}
              value={draft.name}
              onChange={(event) => update({ name: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="ID"
          hint={editing ? 'Identity stays stable after creation.' : 'Lowercase letters, numbers, hyphen or underscore.'}
        >
          {(control) => (
            <TextInput
              {...control}
              mono
              required
              maxLength={64}
              readOnly={editing}
              pattern="[a-z0-9][a-z0-9_-]*"
              value={draft.id}
              onChange={(event) => update({ id: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="Role"
          hint="A durable description such as architect, implementer, creative-director, or reviewer."
        >
          {(control) => (
            <TextInput
              {...control}
              required
              maxLength={64}
              pattern="[a-z0-9][a-z0-9_-]*"
              value={draft.role}
              onChange={(event) => update({ role: event.target.value })}
            />
          )}
        </Field>
        <Field label="Agent definition" hint="Reusable toolkit template; this Person remains a separate identity.">
          {(control) => (
            <Select
              {...control}
              value={draft.definition_id ?? ''}
              onChange={(event) => update({ definition_id: optionalText(event.target.value) })}
            >
              <option value="">Choose later</option>
              {(Array.isArray(agents.data?.agents) ? agents.data.agents : []).map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.plugin_name ? `${agent.name} (${agent.plugin_name})` : agent.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
      <Field label="Goal" hint="What this collaborator is configured to help with.">
        {(control) => (
          <textarea
            {...control}
            className={styles.textarea}
            required
            maxLength={2048}
            rows={3}
            value={draft.goal}
            onChange={(event) => update({ goal: event.target.value })}
          />
        )}
      </Field>
      <Field label="Notes" hint="Optional collaborator notes (up to 8,192 chars, never secrets).">
        {(control) => (
          <textarea
            {...control}
            className={styles.textarea}
            maxLength={8192}
            rows={2}
            value={draft.notes ?? ''}
            onChange={(event) => update({ notes: event.target.value })}
          />
        )}
      </Field>

      <details className={styles.details} open>
        <summary>Harness, provider &amp; system prompt</summary>
        <div className={styles.formGrid}>
          <Field label="Harness" hint="Execution runtime used for sessions.">
            {(control) => (
              <Select
                {...control}
                value={draft.harness ?? 'veasel'}
                onChange={(event) => update({ harness: event.target.value as PersonHarnessId })}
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
          <Field label="Preferred provider" hint="Any installed CLI harness or 200+ HTTP AI providers.">
            {(control) => (
              <div className={styles.modelCombo}>
                <TextInput
                  type="search"
                  aria-label="Filter preferred providers"
                  placeholder={`Filter ${providerChoices.total} providers...`}
                  value={providerFilter}
                  onChange={(event) => setProviderFilter(event.target.value)}
                />
                <Select
                  {...control}
                  value={draft.preferred_provider ?? ''}
                  onChange={(event) => {
                    update({ preferred_provider: optionalText(event.target.value) });
                    setModelFilter('');
                  }}
                >
                  <option value="">Use harness / workspace default</option>
                  {providerChoices.ready.length > 0 ? (
                    <optgroup label="Configured & Ready">
                      {providerChoices.ready.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {providerChoices.otherCli.length > 0 ? (
                    <optgroup label="Other CLI Harnesses">
                      {providerChoices.otherCli.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {providerChoices.otherHttp.length > 0 ? (
                    <optgroup label="Other AI HTTP Providers">
                      {providerChoices.otherHttp.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                </Select>
              </div>
            )}
          </Field>
          <Field label="Preferred model" hint="Select a harness/provider model or choose Custom model to enter any ID.">
            {(control) => {
              if (draft.harness === 'custom') {
                return (
                  <TextInput
                    {...control}
                    mono
                    value={draft.preferred_model ?? ''}
                    onChange={(event) => update({ preferred_model: event.target.value })}
                    placeholder="Model ID (e.g. claude-sonnet-4-5 or default)"
                  />
                );
              }
              const currentModel = draft.preferred_model ?? '';
              const matchesSelectOption = catalogModels.some((m) => m.id === currentModel);
              const isCustomActive = customModelMode || (Boolean(currentModel) && !matchesSelectOption);
              return (
                <div className={styles.modelCombo}>
                  {catalogModels.length > 6 ? (
                    <TextInput
                      type="search"
                      aria-label="Filter discovered models"
                      placeholder={`Filter ${catalogModels.length} models...`}
                      value={modelFilter}
                      onChange={(event) => setModelFilter(event.target.value)}
                    />
                  ) : null}
                  <Select
                    {...control}
                    value={isCustomActive ? '__custom__' : matchesSelectOption ? currentModel : ''}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (next === '__custom__') {
                        setCustomModelMode(true);
                      } else {
                        setCustomModelMode(false);
                        update({ preferred_model: optionalText(next) });
                      }
                    }}
                  >
                    <option value="">Provider default</option>
                    {filteredDiscoveredModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label && m.label !== m.id ? `${m.label} (${m.id})` : m.id}
                      </option>
                    ))}
                    <option value="__custom__">Custom model...</option>
                  </Select>
                  {isCustomActive ? (
                    <TextInput
                      aria-label="Custom preferred model"
                      mono
                      value={currentModel}
                      onChange={(event) => update({ preferred_model: event.target.value })}
                      placeholder="Model ID (e.g. claude-sonnet-4-5)"
                    />
                  ) : null}
                </div>
              );
            }}
          </Field>
          <Field label="Reasoning effort" hint="Default inherits the provider or harness default effort.">
            {(control) => (
              <Select
                {...control}
                value={draft.reasoning_effort ?? ''}
                onChange={(event) => update({ reasoning_effort: optionalText(event.target.value) })}
              >
                {effortOptions.map((option) => (
                  <option key={option.value || '__default__'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field
            label="Custom command"
            hint={
              draft.harness === 'custom'
                ? 'Required single executable token (argv-only, no shell).'
                : 'Used when harness is custom.'
            }
          >
            {(control) => (
              <TextInput
                {...control}
                mono
                required={draft.harness === 'custom'}
                maxLength={256}
                value={draft.custom_command ?? ''}
                placeholder="e.g. /usr/local/bin/my-agent"
                onChange={(event) => update({ custom_command: event.target.value })}
              />
            )}
          </Field>
          <Field label="CLI flags" hint="Space-separated discrete argv flags (max 32). Protocol flags are protected.">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={cliFlagsText}
                placeholder="e.g. --verbose --max-turns 10"
                onChange={(event) => setCliFlagsText(event.target.value)}
              />
            )}
          </Field>
        </div>
        <Field label="System prompt" hint="Prepended to every session turn for this Person (up to 16,384 chars).">
          {(control) => (
            <textarea
              {...control}
              className={styles.textarea}
              maxLength={16384}
              rows={3}
              value={draft.system_prompt ?? ''}
              placeholder="Custom instructions, persona rules, and verification discipline…"
              onChange={(event) => update({ system_prompt: event.target.value })}
            />
          )}
        </Field>
      </details>

      <details className={styles.details}>
        <summary>Permissions, isolation &amp; budget</summary>
        <div className={styles.formGrid}>
          <Field label="Permission mode">
            {(control) => (
              <Select
                {...control}
                value={draft.permission_mode ?? 'ask'}
                onChange={(event) => {
                  const nextMode = event.target.value as PersonPermissionMode;
                  update({ permission_mode: nextMode });
                  if (nextMode !== 'bypass') setConfirmBypass(false);
                }}
              >
                <option value="ask">Ask before edits</option>
                <option value="accept-edits">Accept edits</option>
                <option value="plan">Plan only</option>
                <option value="bypass">Bypass (unrestricted)</option>
              </Select>
            )}
          </Field>
          <Field label="Isolation">
            {(control) => (
              <Select
                {...control}
                value={draft.isolation ?? 'inherited'}
                onChange={(event) => update({ isolation: event.target.value as Person['isolation'] })}
              >
                <option value="inherited">Inherited</option>
                <option value="worktree">Worktree</option>
                <option value="session">Session</option>
              </Select>
            )}
          </Field>
          <Field label="Allow tools" hint="Comma-separated tool allow patterns (max 32).">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={allowToolsText}
                placeholder="e.g. Read, Edit, Bash(git status)"
                onChange={(event) => setAllowToolsText(event.target.value)}
              />
            )}
          </Field>
          <Field label="Deny tools" hint="Comma-separated fail-closed tool deny patterns (max 32).">
            {(control) => (
              <TextInput
                {...control}
                mono
                value={denyToolsText}
                placeholder="e.g. Bash(rm *)"
                onChange={(event) => setDenyToolsText(event.target.value)}
              />
            )}
          </Field>
          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={Boolean(draft.permissions?.allow_auto_edit)}
              onChange={(event) =>
                update({ permissions: { ...draft.permissions, allow_auto_edit: event.target.checked } })
              }
            />
            <span>Allow auto-edit for this Person</span>
          </label>
          <label className={styles.checkboxRow}>
            <input
              type="checkbox"
              checked={Boolean(draft.permissions?.allow_autonomous)}
              onChange={(event) =>
                update({ permissions: { ...draft.permissions, allow_autonomous: event.target.checked } })
              }
            />
            <span>Allow autonomous sandboxed execution</span>
          </label>
          <Field label="Max tokens" hint="Empty inherits the workspace limit.">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={0}
                max={1000000000}
                value={draft.budget?.max_tokens ?? ''}
                onChange={(event) =>
                  update({
                    budget: {
                      ...draft.budget,
                      max_tokens: event.target.value ? Number(event.target.value) : undefined,
                    },
                  })
                }
              />
            )}
          </Field>
          <Field label="Max cost (USD)">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={0}
                max={1000000}
                step="0.01"
                value={draft.budget?.max_cost_usd ?? ''}
                onChange={(event) =>
                  update({
                    budget: {
                      ...draft.budget,
                      max_cost_usd: event.target.value ? Number(event.target.value) : undefined,
                    },
                  })
                }
              />
            )}
          </Field>
          <Field label="Max seconds">
            {(control) => (
              <TextInput
                {...control}
                type="number"
                min={0}
                max={31536000}
                value={draft.budget?.max_seconds ?? ''}
                onChange={(event) =>
                  update({
                    budget: {
                      ...draft.budget,
                      max_seconds: event.target.value ? Number(event.target.value) : undefined,
                    },
                  })
                }
              />
            )}
          </Field>
        </div>
        {needsBypassConfirm ? (
          <label className={styles.policyAcknowledgement}>
            <input
              type="checkbox"
              checked={confirmBypass}
              onChange={(event) => setConfirmBypass(event.target.checked)}
            />
            <span>Confirm unrestricted bypass mode / escalation CLI flags. Required by backend safety validation.</span>
          </label>
        ) : null}
      </details>

      <details className={styles.details}>
        <summary>Skills, MCP servers &amp; capabilities</summary>
        <div className={styles.formGrid}>
          <div className={styles.fullWidthField}>
            <Field
              label="Capability references"
              hint="Adding a reference does not grant permissions or install anything."
            >
              {(control) => (
                <ReferenceMultiSelect
                  control={control}
                  values={draft.capabilities ?? []}
                  options={[]}
                  allowCustom
                  emptyLabel="Add capability tags if needed."
                  onChange={(capabilities) => update({ capabilities })}
                />
              )}
            </Field>
          </div>
          <div className={styles.fullWidthField}>
            <Field label="Skills" hint="Discovered from /v1/skills.">
              {(control) => (
                <ReferenceMultiSelect
                  control={control}
                  values={draft.skills ?? []}
                  options={skillOptions}
                  allowCustom
                  groupLabel="Available Skills"
                  searchPlaceholder="Search skills by name, description, or source"
                  itemName="skill"
                  loading={skillsQuery.isLoading}
                  error={skillsQuery.isError ? errorMessage(skillsQuery.error) : undefined}
                  emptyLabel="No discovered skills in this workspace."
                  onChange={(selectedSkills) => update({ skills: selectedSkills })}
                />
              )}
            </Field>
          </div>
          <div className={styles.fullWidthField}>
            <Field label="MCP servers" hint="Discovered from /v1/mcp-servers.">
              {(control) => (
                <ReferenceMultiSelect
                  control={control}
                  values={draft.mcp_servers ?? []}
                  options={mcpOptions}
                  allowCustom
                  groupLabel="Configured MCP servers"
                  loading={mcpQuery.isLoading}
                  error={mcpQuery.isError ? errorMessage(mcpQuery.error) : undefined}
                  emptyLabel="No MCP servers are configured."
                  onChange={(mcp_servers) => update({ mcp_servers })}
                />
              )}
            </Field>
          </div>
        </div>
      </details>

      <details className={styles.details}>
        <summary>World NPC appearance &amp; studio/project bindings</summary>
        <div className={styles.formGrid}>
          <Field label="Character">
            {(control) => (
              <Select
                {...control}
                value={draft.avatar?.character ?? ''}
                onChange={(event) =>
                  update({ avatar: { ...draft.avatar, character: optionalText(event.target.value) } })
                }
              >
                <option value="">Default</option>
                {PERSON_CHARACTERS.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Accent color">
            {(control) => (
              <TextInput
                {...control}
                type="color"
                value={draft.avatar?.accent ?? '#56a6a0'}
                onChange={(event) => update({ avatar: { ...draft.avatar, accent: event.target.value } })}
              />
            )}
          </Field>
          <Field label="NPC sprite">
            {(control) => (
              <Select
                {...control}
                value={draft.avatar?.sprite ?? ''}
                onChange={(event) => update({ avatar: { ...draft.avatar, sprite: optionalText(event.target.value) } })}
              >
                <option value="">Role default</option>
                {PERSON_SPRITES.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Outfit">
            {(control) => (
              <Select
                {...control}
                value={draft.avatar?.outfit ?? ''}
                onChange={(event) => update({ avatar: { ...draft.avatar, outfit: optionalText(event.target.value) } })}
              >
                <option value="">Default</option>
                {PERSON_OUTFITS.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Hat">
            {(control) => (
              <Select
                {...control}
                value={draft.avatar?.hat ?? ''}
                onChange={(event) => update({ avatar: { ...draft.avatar, hat: optionalText(event.target.value) } })}
              >
                <option value="">Default</option>
                {PERSON_HATS.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Accessory">
            {(control) => (
              <Select
                {...control}
                value={draft.avatar?.accessory ?? ''}
                onChange={(event) =>
                  update({ avatar: { ...draft.avatar, accessory: optionalText(event.target.value) } })
                }
              >
                <option value="">Default</option>
                {PERSON_ACCESSORIES.map((choice) => (
                  <option key={choice} value={choice}>
                    {choice}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <div className={styles.fullWidthField}>
            <Field label="Studio bindings" hint="Rooms in /world where this Person appears.">
              {(control) => (
                <ReferenceMultiSelect
                  control={control}
                  values={draft.studio_bindings ?? []}
                  options={studioOptions}
                  allowCustom
                  groupLabel="Available Studios"
                  loading={studiosQuery.isLoading}
                  emptyLabel="No studios configured."
                  onChange={(studio_bindings) => update({ studio_bindings })}
                />
              )}
            </Field>
          </div>
          <div className={styles.fullWidthField}>
            <Field label="Project bindings" hint="Projects associated with this Person.">
              {(control) => (
                <ReferenceMultiSelect
                  control={control}
                  values={draft.project_bindings ?? []}
                  options={projectOptions}
                  allowCustom
                  groupLabel="Workspace Projects"
                  loading={projectsQuery.isLoading}
                  emptyLabel="No projects linked in this workspace."
                  onChange={(project_bindings) => update({ project_bindings })}
                />
              )}
            </Field>
          </div>
        </div>
      </details>

      {error ? (
        <p role="alert" className={styles.error}>
          {errorMessage(error)}. Review the highlighted fields and try again.
        </p>
      ) : null}
    </form>
  );
}

export default function People() {
  const { backend, client } = useBackend();
  const { context, setContext, href } = useSessionContext();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const terminals = useTerminalSessions();
  const { push: pushReceipt } = useReceipts();
  const rawWorkspace = context.workspace || backend?.harness?.path || '';
  const shouldFallbackToProject = isFallbackHarnessWorkspace(rawWorkspace, backend?.harness);
  const scopedProjectId = context.project?.trim() ?? '';
  const fallbackProjectsQuery = useUniversalProjects(rawWorkspace, {
    enabled:
      (shouldFallbackToProject || Boolean(scopedProjectId)) && client !== null && typeof client.projects === 'function',
  });
  const scopedProject = useMemo(
    () => resolveScopedProject(fallbackProjectsQuery.data?.projects ?? [], scopedProjectId),
    [fallbackProjectsQuery.data?.projects, scopedProjectId],
  );
  const scopedProjectLabel = scopedProject?.name ?? scopedProjectId;
  const workspace = useMemo(() => {
    if (!shouldFallbackToProject) return rawWorkspace;
    const projects = Array.isArray(fallbackProjectsQuery.data?.projects) ? fallbackProjectsQuery.data.projects : [];
    if (projects.length === 0) return rawWorkspace;
    const selectedTarget = scopedProject ? projectTargetPath(scopedProject) : '';
    if (selectedTarget) return selectedTarget;
    const activeProject =
      projects.find(
        (proj) => proj.status !== 'missing' && proj.status !== 'error' && Boolean(projectTargetPath(proj)),
      ) ?? projects.find((proj) => Boolean(projectTargetPath(proj)));
    return (activeProject ? projectTargetPath(activeProject) : '') || rawWorkspace;
  }, [fallbackProjectsQuery.data, rawWorkspace, scopedProject, shouldFallbackToProject]);
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Person | null>(null);
  const [importDraft, setImportDraft] = useState<Person | null>(null);
  const [creating, setCreating] = useState(false);
  const [personFormSubmitBlocked, setPersonFormSubmitBlocked] = useState(false);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteName, setPromoteName] = useState('');
  const [promoteId, setPromoteId] = useState('');
  const [promoteRole, setPromoteRole] = useState('implementer');
  const [promoteGoal, setPromoteGoal] = useState('');
  const [promoteProvider, setPromoteProvider] = useState('');
  const [promoteModel, setPromoteModel] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [importReview, setImportReview] = useState<MunderReview | null>(null);
  const [importPromptOpen, setImportPromptOpen] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [starting, setStarting] = useState<Person | null>(null);
  const [startingFrom, setStartingFrom] = useState<PersonSession | null>(null);
  const [stoppingSessionId, setStoppingSessionId] = useState<string | null>(null);
  const [sessionActionError, setSessionActionError] = useState<string | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const rawView = (params.get('panel') ?? params.get('tab') ?? '').trim().toLowerCase();
  const activeSubView: 'roster' | 'org-chart' | 'bindings' =
    rawView === 'org-chart' ? 'org-chart' : rawView === 'bindings' ? 'bindings' : 'roster';
  const setActiveSubView = useCallback(
    (next: 'roster' | 'org-chart' | 'bindings') => {
      const updated = new URLSearchParams(params);
      updated.delete('tab');
      if (next === 'roster') updated.delete('panel');
      else updated.set('panel', next);
      setParams(updated, { replace: true });
    },
    [params, setParams],
  );

  const [orgDeptFilter, setOrgDeptFilter] = useState('');
  const [orgSearch, setOrgSearch] = useState('');
  const [bindingsSearch, setBindingsSearch] = useState('');
  const [blueprintSearch, setBlueprintSearch] = useState('');
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterStatus, setRosterStatus] = useState('all');
  const [blueprintsOpen, setBlueprintsOpen] = useState(() => params.get('modal') === 'blueprints');
  const [blueprintTab, setBlueprintTab] = useState<'templates' | 'export' | 'import'>('templates');
  const [exportedBlueprintJson, setExportedBlueprintJson] = useState('');
  const [importBlueprintJson, setImportBlueprintJson] = useState('');
  const [blueprintImportResult, setBlueprintImportResult] = useState<CompanyBlueprintImportResult | null>(null);

  useEffect(() => {
    if (params.get('modal') === 'blueprints') {
      setBlueprintsOpen(true);
    }
  }, [params]);

  const chooseImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error('Import file is too large');
      const raw = await file.text();
      if (client) {
        try {
          const preview = await client.previewMunderImport({ raw });
          setImportReview({ person: preview.person, ignored: preview.ignored });
        } catch {
          setImportReview(reviewMunderHire(raw));
        }
      } else {
        setImportReview(reviewMunderHire(raw));
      }
      setImportError(null);
      save.reset();
    } catch (error) {
      setImportReview(null);
      setImportError(errorMessage(error));
    }
  };

  const list = useQuery({
    queryKey: qk.people.list(workspace),
    queryFn: () => requireClient(client).people(workspace),
    enabled: client !== null && Boolean(workspace),
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    placeholderData: (previous) => previous,
    retry: 1,
  });
  const sessionHistory = useQuery({
    queryKey: qk.people.sessions(workspace),
    queryFn: () => requireClient(client).personSessions(workspace),
    enabled: client !== null && Boolean(workspace),
    staleTime: 10_000,
    placeholderData: (previous) => previous,
    refetchInterval: 10_000,
    retry: 1,
  });
  const bindingsQuery = useQuery({
    queryKey: qk.people.bindings(workspace),
    queryFn: () => requireClient(client).personBindings(workspace),
    enabled: client !== null && Boolean(workspace),
    staleTime: 60_000,
    placeholderData: (previous) => previous,
    retry: false,
  });
  const orgChartQuery = useQuery({
    queryKey: ['people', 'org-chart', workspace, orgDeptFilter, selectedId ?? ''],
    queryFn: () =>
      typeof client?.peopleOrgChart === 'function'
        ? client.peopleOrgChart({
            workspace,
            ...(orgDeptFilter.trim() ? { department: orgDeptFilter.trim() } : {}),
            ...(selectedId ? { person_id: selectedId } : {}),
          })
        : fetchPeopleOrgChart({
            workspace,
            ...(orgDeptFilter.trim() ? { department: orgDeptFilter.trim() } : {}),
            ...(selectedId ? { person_id: selectedId } : {}),
          }),
    enabled: activeSubView === 'org-chart' && Boolean(workspace),
    retry: false,
  });
  const blueprintTemplatesQuery = useQuery({
    queryKey: ['company', 'blueprint', 'templates'],
    queryFn: async () => {
      const res =
        typeof client?.listCompanyBlueprintTemplates === 'function'
          ? await client.listCompanyBlueprintTemplates()
          : await fetchCompanyBlueprintTemplates();
      if ('templates' in res && Array.isArray(res.templates)) return res.templates;
      if ('template' in res && res.template) return [res.template];
      return [] as CompanyBlueprint[];
    },
    enabled: blueprintsOpen,
    retry: false,
  });
  const exportBlueprintMutation = useMutation({
    mutationFn: () =>
      typeof client?.exportCompanyBlueprint === 'function'
        ? client.exportCompanyBlueprint({ workspace })
        : exportCompanyBlueprint({ workspace }),
    onSuccess: (bp) => {
      const json = JSON.stringify(bp, null, 2);
      setExportedBlueprintJson(json);
      pushReceipt({ tone: 'ok', title: 'Exported Company Blueprint JSON' });
    },
  });
  const importBlueprintMutation = useMutation({
    mutationFn: (opts: { templateId?: string; dryRun?: boolean }) => {
      if (opts.templateId) {
        return typeof client?.importCompanyBlueprint === 'function'
          ? client.importCompanyBlueprint({ workspace, template_id: opts.templateId, dry_run: Boolean(opts.dryRun) })
          : importCompanyBlueprint({ workspace, template_id: opts.templateId, dry_run: Boolean(opts.dryRun) });
      }
      const parsed = JSON.parse(importBlueprintJson) as CompanyBlueprint;
      return typeof client?.importCompanyBlueprint === 'function'
        ? client.importCompanyBlueprint({ workspace, blueprint: parsed, dry_run: Boolean(opts.dryRun) })
        : importCompanyBlueprint({ workspace, blueprint: parsed, dry_run: Boolean(opts.dryRun) });
    },
    onSuccess: async (res) => {
      setBlueprintImportResult(res);
      if (!res.dry_run && res.applied) {
        await queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
        await queryClient.invalidateQueries({ queryKey: ['people', 'org-chart', workspace] });
        pushReceipt({
          tone: 'ok',
          title: `Imported Company Blueprint (${res.created_count} created, ${res.updated_count} updated)`,
        });
      }
    },
  });

  const save = useMutation({
    mutationFn: ({ person, confirmBypass }: { person: Person; confirmBypass?: boolean }) =>
      editing
        ? requireClient(client).updatePerson(workspace, person, { confirm_bypass: confirmBypass })
        : requireClient(client).createPerson(workspace, person, { confirm_bypass: confirmBypass }),
    onSuccess: (response) => {
      void queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
      setSelectedId(response.person.id);
      setCreating(false);
      setEditing(null);
      setImportDraft(null);
      setImportReview(null);
    },
  });

  const addCreativeTeam = useMutation({
    mutationFn: async () => {
      const api = requireClient(client);
      const existingIds = new Set((Array.isArray(list.data?.people) ? list.data.people : []).map((p) => p.id));
      const added: string[] = [];
      for (const member of CREATIVE_SOCIAL_TEAM_TEMPLATE) {
        if (existingIds.has(member.id)) continue;
        await api.createPerson(workspace, member);
        added.push(member.name);
      }
      return added;
    },
    onSuccess: async (added) => {
      await queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
      pushReceipt({
        tone: 'ok',
        title:
          added.length > 0
            ? `Added ${added.length} Creative & Social team roles`
            : 'Creative & Social team already present',
        detail: added.join(', ') || 'All template members already exist in this workspace.',
      });
    },
  });

  const promoteMutation = useMutation({
    mutationFn: () =>
      requireClient(client).promoteEphemeralPerson({
        workspace,
        ...(promoteId.trim() ? { id: promoteId.trim() } : {}),
        name: promoteName.trim(),
        role: promoteRole.trim() || 'implementer',
        ...(promoteGoal.trim() ? { goal: promoteGoal.trim() } : {}),
        ...(promoteProvider.trim() ? { preferred_provider: promoteProvider.trim() } : {}),
        ...(promoteModel.trim() ? { preferred_model: promoteModel.trim() } : {}),
      }),
    onSuccess: async (res) => {
      await queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) });
      setPromoteOpen(false);
      setPromoteName('');
      setPromoteId('');
      setPromoteGoal('');
      if (scopedProjectId && !personMatchesProject(res.person, scopedProjectId, scopedProject)) {
        setContext({ project: '' });
      }
      setSelectedId(res.person.id);
      pushReceipt({
        tone: 'ok',
        title: `Promoted ${res.person.name} to Persistent Person`,
        detail: res.person.id,
      });
    },
  });

  const stopBackendSession = useMutation({
    mutationFn: async (session: PersonSession) => {
      const api = requireClient(client);
      if (session.pty_id && terminals.available) {
        await terminals.stop(session.pty_id).catch(() => false);
      }
      return api.stopPersonSession(session.id);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.people.sessions(workspace) });
      setStoppingSessionId(null);
    },
    onError: (err) => {
      setSessionActionError(errorMessage(err));
      setStoppingSessionId(null);
    },
  });

  const resetSave = save.reset;
  const archive = useMutation({
    mutationFn: (person: Person) =>
      person.archived
        ? requireClient(client).restorePerson(workspace, person.id)
        : requireClient(client).archivePerson(workspace, person.id),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.people.list(workspace) }),
  });

  const people = useMemo(() => (Array.isArray(list.data?.people) ? list.data.people : []), [list.data]);
  const visiblePeople = useMemo(() => {
    if (!scopedProjectId) return people;
    return people.filter((person) => personMatchesProject(person, scopedProjectId, scopedProject));
  }, [people, scopedProject, scopedProjectId]);
  const selected = visiblePeople.find((person) => person.id === selectedId) ?? visiblePeople[0];
  const requestedSessionId = params.get('session');
  const workspacePersonSessions = useMemo(
    () => activePersonSessionsForWorkspace(terminals.sessions, workspace),
    [terminals.sessions, workspace],
  );
  const backendSessions = useMemo(
    () => (Array.isArray(sessionHistory.data?.sessions) ? sessionHistory.data.sessions : []),
    [sessionHistory.data],
  );
  const backendActiveSessions = useMemo(
    () => backendSessions.filter((s) => isLivePersonSessionStatus(s.status)),
    [backendSessions],
  );
  const selectedPtySession = selected
    ? selectActivePersonSession(workspacePersonSessions, selected.id, requestedSessionId)
    : undefined;
  const selectedBackendActiveSession = selected
    ? backendActiveSessions.find((s) => s.person_id === selected.id)
    : undefined;
  const selectedRecentSession = selected
    ? terminals.sessions
        .filter((session) => session.personId === selected.id && session.sessionWorkspace === workspace)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
    : undefined;
  const selectedAllSessionHistory = useMemo(
    () => (selected ? backendSessions.filter((session) => session.person_id === selected.id) : []),
    [backendSessions, selected],
  );
  const selectedSessionHistoryPagination = usePagination(selectedAllSessionHistory, 5, selected?.id ?? '');

  const orgNodes = useMemo(
    () => (Array.isArray(orgChartQuery.data?.nodes) ? orgChartQuery.data.nodes : []),
    [orgChartQuery.data],
  );
  const filteredOrgNodes = useMemo(() => {
    const q = orgSearch.trim().toLowerCase();
    if (!q) return orgNodes;
    return orgNodes.filter((node) =>
      `${node.person.name} ${node.person.id} ${node.person.role} ${node.title ?? ''} ${node.department ?? ''} ${node.reports_to ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [orgNodes, orgSearch]);
  const orgChartPagination = usePagination(filteredOrgNodes, 10, `${orgDeptFilter}|${orgSearch.trim().toLowerCase()}`);

  const roleBindings = useMemo(
    () => (Array.isArray(bindingsQuery.data?.roles) ? bindingsQuery.data.roles : []),
    [bindingsQuery.data],
  );
  const filteredRoleBindings = useMemo(() => {
    const q = bindingsSearch.trim().toLowerCase();
    if (!q) return roleBindings;
    return roleBindings.filter((b) => {
      const preferred = Array.isArray(b.preferred_people) ? b.preferred_people.join(' ') : '';
      return `${b.role} ${b.person_id ?? ''} ${preferred}`.toLowerCase().includes(q);
    });
  }, [bindingsSearch, roleBindings]);
  const roleBindingsPagination = usePagination(filteredRoleBindings, 10, bindingsSearch.trim().toLowerCase());

  const blueprintTemplates = useMemo(
    () => (Array.isArray(blueprintTemplatesQuery.data) ? blueprintTemplatesQuery.data : []),
    [blueprintTemplatesQuery.data],
  );
  const filteredBlueprintTemplates = useMemo(() => {
    const q = blueprintSearch.trim().toLowerCase();
    if (!q) return blueprintTemplates;
    return blueprintTemplates.filter((tpl) =>
      `${tpl.template_id ?? ''} ${tpl.org?.name ?? ''} ${tpl.org?.slug ?? ''} ${tpl.org?.description ?? ''} ${tpl.org?.mission ?? ''}`
        .toLowerCase()
        .includes(q),
    );
  }, [blueprintSearch, blueprintTemplates]);
  const blueprintTemplatesPagination = usePagination(
    filteredBlueprintTemplates,
    6,
    blueprintSearch.trim().toLowerCase(),
  );
  const activePersonIds = useMemo(() => {
    const ids = new Set<string>();
    for (const s of workspacePersonSessions) {
      if (s.personId) ids.add(s.personId);
    }
    for (const s of backendActiveSessions) {
      if (s.person_id) ids.add(s.person_id);
    }
    return ids;
  }, [backendActiveSessions, workspacePersonSessions]);
  const normalizedRosterSearch = rosterSearch.trim().toLowerCase();
  const matchingPeople = visiblePeople.filter((person) => {
    const matchesSearch = [
      person.name,
      person.id,
      person.role,
      person.department,
      person.harness,
      person.preferred_provider,
      person.preferred_model,
    ].some((value) => value?.toLowerCase().includes(normalizedRosterSearch));
    const active = activePersonIds.has(person.id);
    const matchesStatus =
      rosterStatus === 'all' ||
      (rosterStatus === 'active' && active) ||
      (rosterStatus === 'idle' && !active && !person.archived) ||
      (rosterStatus === 'archived' && person.archived);
    return matchesSearch && matchesStatus;
  });
  const rosterPagination = usePagination(
    matchingPeople,
    8,
    JSON.stringify([workspace, scopedProjectId, normalizedRosterSearch, rosterStatus]),
  );
  const formOpen = creating || editing !== null || importDraft !== null;

  useEffect(() => {
    const personId = params.get('person');
    if (personId) setSelectedId(personId);
  }, [params]);

  useEffect(() => {
    const action = params.get('action');
    if (action !== 'create' && action !== 'import') return;
    if (!workspace && (backend?.harness?.path || (window.atk && !backend))) return;
    if (!workspace) {
      setCreating(false);
      setImportPromptOpen(false);
    } else if (action === 'create') {
      resetSave();
      setCreating(true);
    } else {
      setImportPromptOpen(true);
    }
    const next = new URLSearchParams(params);
    next.delete('action');
    setParams(next, { replace: true });
  }, [backend, params, resetSave, setParams, workspace]);

  useEffect(() => {
    if (params.get('start') !== '1' || !list.isSuccess) return;
    const personId = params.get('person');
    const person = people.find((candidate) => candidate.id === personId);
    if (person && !person.archived) {
      setStartingFrom(null);
      setStarting(person);
    }
    const next = new URLSearchParams(params);
    next.delete('start');
    setParams(next, { replace: true });
  }, [list.isSuccess, params, people, setParams]);

  const isSelectedActive = Boolean(selectedPtySession || selectedBackendActiveSession);

  return (
    <>
      <PageHeader
        eyebrow="Roster"
        title="People"
        lede="Configure workspace collaborators and open their live or recent sessions."
        actions={
          <ButtonRow>
            {scopedProjectId ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setContext({ project: '' })}
                title="Clear active project filter and show all people"
              >
                Project: {scopedProjectLabel} ×
              </Button>
            ) : null}
            <input
              ref={importInput}
              className={styles.fileInput}
              type="file"
              accept="application/json,.json"
              aria-label="Choose Munder hire JSON"
              onChange={(event) => void chooseImport(event)}
            />
            <Button
              disabled={!workspace || addCreativeTeam.isPending}
              busy={addCreativeTeam.isPending}
              busyLabel="Adding team…"
              onClick={() => addCreativeTeam.mutate()}
            >
              Add Creative & Social Team
            </Button>
            <Button disabled={!workspace} onClick={() => importInput.current?.click()}>
              Import from Munder
            </Button>
            <Button
              disabled={!workspace}
              onClick={() => {
                promoteMutation.reset();
                setPromoteOpen(true);
              }}
            >
              Promote Ephemeral Specialist
            </Button>
            <Button
              disabled={!workspace}
              onClick={() => {
                setBlueprintImportResult(null);
                setBlueprintsOpen(true);
              }}
            >
              Company Blueprints
            </Button>
            <Button
              variant="primary"
              disabled={!workspace}
              onClick={() => {
                save.reset();
                setCreating(true);
              }}
            >
              Create Person
            </Button>
          </ButtonRow>
        }
      />
      <Dialog
        open={importPromptOpen}
        onClose={() => setImportPromptOpen(false)}
        title="Import a Munder Difflin hire"
        description="Choose a hire JSON file to review its mapped fields before saving a Person. Import never starts a session, runs embedded commands, installs code, or enables live sync."
        footer={
          <ButtonRow>
            <Button onClick={() => setImportPromptOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!workspace}
              onClick={() => {
                setImportPromptOpen(false);
                importInput.current?.click();
              }}
            >
              Choose hire file
            </Button>
          </ButtonRow>
        }
      >
        <p>
          The file is read locally. You can inspect supported fields and ignored source data before creating a
          collaborator.
        </p>
      </Dialog>
      {!workspace ? (
        <EmptyState icon="people" title="Choose a workspace first.">
          People belong to a workspace. Select or configure a workspace, then return here.
        </EmptyState>
      ) : (
        <Stack>
          <nav className={styles.subNav} aria-label="People views">
            <button
              type="button"
              className={styles.subNavBtn}
              aria-pressed={activeSubView === 'roster'}
              onClick={() => setActiveSubView('roster')}
            >
              Roster{visiblePeople.length > 0 ? ` (${visiblePeople.length})` : ''}
            </button>
            <button
              type="button"
              className={styles.subNavBtn}
              aria-pressed={activeSubView === 'org-chart'}
              onClick={() => setActiveSubView('org-chart')}
            >
              Org Chart
            </button>
            <button
              type="button"
              className={styles.subNavBtn}
              aria-pressed={activeSubView === 'bindings'}
              onClick={() => setActiveSubView('bindings')}
            >
              Role Bindings{roleBindings.length > 0 ? ` (${roleBindings.length})` : ''}
            </button>
          </nav>
          {importError ? <ErrorState title="Could not review import" error={new Error(importError)} /> : null}
          {addCreativeTeam.error ? (
            <ErrorState title="Could not add team template" error={addCreativeTeam.error} />
          ) : null}
          {activeSubView === 'org-chart' ? (
            <Panel
              title="Organization Chart & Escalation Chain"
              meta={
                orgChartQuery.data
                  ? `${orgChartQuery.data.total} position(s) · GET /api/v1/people/org-chart`
                  : 'GET /api/v1/people/org-chart'
              }
              actions={
                <div className={styles.panelFilterRow}>
                  <TextInput
                    type="search"
                    aria-label="Search org chart by name or role"
                    value={orgSearch}
                    placeholder="Search name or role..."
                    onChange={(e) => setOrgSearch(e.target.value)}
                  />
                  <TextInput
                    aria-label="Filter org chart by department"
                    value={orgDeptFilter}
                    placeholder="Filter department..."
                    onChange={(e) => setOrgDeptFilter(e.target.value)}
                  />
                </div>
              }
            >
              {orgChartQuery.isPending ? (
                <Skeleton variant="row" label="Loading organization chart..." />
              ) : orgChartQuery.isError ? (
                <ErrorState
                  title="Org Chart unavailable"
                  error={orgChartQuery.error}
                  onRetry={() => void orgChartQuery.refetch()}
                />
              ) : orgNodes.length === 0 ? (
                <EmptyState icon="people" title="No positions in the organization chart yet.">
                  Create People or import a Company Blueprint to populate reporting hierarchies.
                </EmptyState>
              ) : filteredOrgNodes.length === 0 ? (
                <EmptyState icon="search" title="No positions match your search." />
              ) : (
                <Stack>
                  <ul className={styles.orgChartList} aria-label="Organization hierarchy">
                    {orgChartPagination.pageItems.map((node) => (
                      <li
                        key={node.person.id}
                        className={styles.orgChartNode}
                        style={{ '--org-depth': Math.min(node.depth ?? 0, 6) } as React.CSSProperties}
                      >
                        <div className={styles.orgChartNodeMain}>
                          <strong>
                            {node.person.name} ({node.title || node.person.role})
                          </strong>
                          <small>
                            <Mono>{node.person.id}</Mono>
                            {node.department ? ` · ${node.department}` : ''}
                            {node.reports_to ? ` · reports to ${node.reports_to}` : ' · root'}
                            {` · ${node.direct_reports_count} direct report(s)`}
                          </small>
                        </div>
                        <ButtonRow>
                          {node.manager_missing ? <StatusBadge tone="warn" label="Manager missing" /> : null}
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setSelectedId(node.person.id);
                              setRosterSearch('');
                              setRosterStatus('all');
                              setActiveSubView('roster');
                            }}
                          >
                            Inspect
                          </Button>
                        </ButtonRow>
                      </li>
                    ))}
                  </ul>
                  <Pagination pagination={orgChartPagination} label="Organization chart" itemName="position" />
                  {Array.isArray(orgChartQuery.data?.escalation_chain) &&
                  orgChartQuery.data.escalation_chain.length > 0 ? (
                    <p className={styles.recoveryNote}>
                      Escalation chain: {orgChartQuery.data.escalation_chain.map((p) => p.name).join(' -> ')}
                    </p>
                  ) : null}
                </Stack>
              )}
            </Panel>
          ) : activeSubView === 'bindings' ? (
            <Panel
              title="Role Bindings (`people/bindings.yaml`)"
              meta={`${roleBindings.length} roles`}
              actions={
                roleBindings.length > 0 ? (
                  <TextInput
                    type="search"
                    aria-label="Search role bindings"
                    placeholder="Search roles or assigned people..."
                    value={bindingsSearch}
                    onChange={(event) => setBindingsSearch(event.target.value)}
                  />
                ) : undefined
              }
            >
              {bindingsQuery.isPending ? (
                <Skeleton variant="row" label="Loading role bindings..." />
              ) : bindingsQuery.isError ? (
                <ErrorState
                  title="Role bindings unavailable"
                  error={bindingsQuery.error}
                  onRetry={() => void bindingsQuery.refetch()}
                />
              ) : roleBindings.length === 0 ? (
                <EmptyState icon="people" title="No role bindings configured in people/bindings.yaml." />
              ) : filteredRoleBindings.length === 0 ? (
                <EmptyState icon="search" title="No role bindings match your search." />
              ) : (
                <Stack>
                  <ul className={styles.sessionHistory}>
                    {roleBindingsPagination.pageItems.map((b) => {
                      const preferredPeople = Array.isArray(b.preferred_people) ? b.preferred_people : [];
                      return (
                        <li key={b.role}>
                          <span>{b.role}</span>
                          <StatusBadge tone="info" label={b.person_id || 'Unassigned'} />
                          {preferredPeople.length > 0 ? <small>Priority: {preferredPeople.join(' -> ')}</small> : null}
                        </li>
                      );
                    })}
                  </ul>
                  <Pagination pagination={roleBindingsPagination} label="Role bindings" itemName="role" />
                </Stack>
              )}
            </Panel>
          ) : (
            <div className={styles.layout}>
              <Panel
                title="Roster"
                meta={
                  list.isSuccess
                    ? scopedProjectId
                      ? `${visiblePeople.length} of ${people.length} in ${scopedProjectLabel} · ${activePersonIds.size} active`
                      : `${people.length} configured · ${activePersonIds.size} active`
                    : undefined
                }
              >
                {visiblePeople.length > 0 ? (
                  <div className={styles.rosterFilters}>
                    <TextInput
                      type="search"
                      aria-label="Search People"
                      placeholder="Search People"
                      value={rosterSearch}
                      onChange={(event) => setRosterSearch(event.target.value)}
                    />
                    <Select
                      aria-label="People status"
                      value={rosterStatus}
                      onChange={(event) => setRosterStatus(event.target.value)}
                    >
                      <option value="all">All statuses</option>
                      <option value="active">Active</option>
                      <option value="idle">Idle</option>
                      <option value="archived">Archived</option>
                    </Select>
                  </div>
                ) : null}
                {list.isPending ? (
                  <div className={styles.roster}>
                    <Skeleton variant="row" label="Loading People…" />
                    <Skeleton variant="row" />
                    <Skeleton variant="row" />
                  </div>
                ) : list.isError ? (
                  <ErrorState title="Could not load People" error={list.error} onRetry={() => void list.refetch()} />
                ) : visiblePeople.length === 0 ? (
                  <EmptyState
                    icon="people"
                    title={scopedProjectId ? `No People bound to ${scopedProjectLabel}.` : 'No People yet.'}
                    action={
                      scopedProjectId ? (
                        <Button size="sm" variant="secondary" onClick={() => setContext({ project: '' })}>
                          Show all projects
                        </Button>
                      ) : undefined
                    }
                  >
                    {scopedProjectId
                      ? `${people.length} total People configured across all projects. Bind a person to ${scopedProjectLabel} or switch to All projects.`
                      : 'Create a reusable collaborator or add the Creative & Social Team template. Idle People do not appear as active workers in the World.'}
                  </EmptyState>
                ) : matchingPeople.length === 0 ? (
                  <EmptyState title="No People match these filters.">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setRosterSearch('');
                        setRosterStatus('all');
                      }}
                    >
                      Clear filters
                    </Button>
                  </EmptyState>
                ) : (
                  <div className={styles.roster}>
                    {rosterPagination.pageItems.map((person) => {
                      const isActive = activePersonIds.has(person.id);
                      return (
                        <button
                          key={person.id}
                          type="button"
                          className={styles.personCard}
                          data-selected={person.id === selected?.id}
                          aria-pressed={person.id === selected?.id}
                          onClick={() => setSelectedId(person.id)}
                        >
                          <span
                            className={styles.avatar}
                            style={
                              {
                                '--person-accent': person.avatar?.accent ?? '#f5a623',
                              } as React.CSSProperties
                            }
                            aria-hidden="true"
                          >
                            <img
                              className={styles.avatarImg}
                              src={personPortraitUrl(person)}
                              alt=""
                              width={42}
                              height={42}
                              loading="eager"
                              decoding="async"
                            />
                            <img
                              className={styles.critterBadgeImg}
                              src={personCritterUrl(person)}
                              alt=""
                              width={16}
                              height={16}
                              loading="eager"
                              decoding="async"
                            />
                          </span>
                          <span className={styles.cardText}>
                            <strong>{person.name}</strong>
                            <small className={styles.cardMetaRow}>
                              <span>{person.role}</span>
                              {person.harness || person.preferred_provider || person.preferred_model ? (
                                <span className={styles.harnessBadge}>
                                  <BrandMark brand={person.harness || person.preferred_provider} size={14} tinted />
                                  <span>
                                    {person.preferred_model ||
                                      (person.preferred_provider && person.preferred_provider !== person.harness
                                        ? person.preferred_provider
                                        : person.harness)}
                                  </span>
                                </span>
                              ) : null}
                            </small>
                          </span>
                          <StatusBadge
                            tone={isActive ? 'ok' : person.archived ? 'idle' : 'idle'}
                            label={
                              isActive
                                ? person.archived
                                  ? 'Archived · active'
                                  : 'Active session'
                                : person.archived
                                  ? 'Archived'
                                  : 'Idle'
                            }
                          />
                        </button>
                      );
                    })}
                    <Pagination
                      pagination={rosterPagination}
                      label="People roster pages"
                      itemName="person"
                      itemNamePlural="people"
                    />
                  </div>
                )}
              </Panel>
              {selected ? (
                <Panel
                  title={selected.name}
                  meta={selected.role}
                  actions={
                    <StatusBadge
                      tone={isSelectedActive ? 'ok' : selected.archived ? 'idle' : 'idle'}
                      label={
                        isSelectedActive
                          ? selected.archived
                            ? 'Archived · active'
                            : 'Running'
                          : selected.archived
                            ? 'Archived'
                            : 'Idle'
                      }
                    />
                  }
                >
                  <div className={styles.profile}>
                    <div className={styles.profileHero}>
                      <span
                        className={styles.profilePortrait}
                        style={{ '--person-accent': selected.avatar?.accent ?? '#f5a623' } as React.CSSProperties}
                        aria-hidden="true"
                      >
                        <img
                          className={styles.avatarImg}
                          src={personPortraitUrl(selected)}
                          alt=""
                          width={56}
                          height={56}
                          loading="eager"
                          decoding="async"
                        />
                        <img
                          className={styles.profileCritterImg}
                          src={personCritterUrl(selected)}
                          alt=""
                          width={22}
                          height={22}
                          loading="eager"
                          decoding="async"
                        />
                      </span>
                      <p className={styles.profileGoal}>{selected.goal}</p>
                    </div>
                    {selectedBackendActiveSession ? (
                      <p role="status">
                        Active runtime session{' '}
                        <code data-testid="active-person-session-id">{selectedBackendActiveSession.id}</code> (
                        {personSessionStatusLabel(selectedBackendActiveSession.status)})
                        {selectedBackendActiveSession.project_id
                          ? ` in ${selectedBackendActiveSession.project_id}`
                          : ''}
                        . Presence disappears immediately when stopped.
                      </p>
                    ) : selectedPtySession ? (
                      <p role="status">
                        A local PTY session is open in project {selectedPtySession.projectId || 'unassigned'} at{' '}
                        {selectedPtySession.cwd}. It leaves the World after its process exits.
                      </p>
                    ) : selectedRecentSession ? (
                      <p role="status">
                        {selectedRecentSession.exitReason === 'time-budget'
                          ? `Last local PTY stopped at its ${selectedRecentSession.maxSeconds}s runtime limit.`
                          : `Last local PTY exited with code ${selectedRecentSession.exitCode ?? 'unknown'}.`}
                      </p>
                    ) : null}

                    {selectedAllSessionHistory.length > 0 ? (
                      <section aria-label={`${selected.name} session history`}>
                        <h3>Sessions</h3>
                        <ul className={styles.sessionHistory}>
                          {selectedSessionHistoryPagination.pageItems.map((session) => (
                            <li key={session.id}>
                              <span>{session.project_id || 'workspace'}</span>
                              <StatusBadge
                                tone={
                                  session.status === 'running'
                                    ? 'ok'
                                    : session.status === 'failed'
                                      ? 'err'
                                      : session.status === 'timed_out' || session.status === 'interrupted'
                                        ? 'warn'
                                        : 'idle'
                                }
                                label={personSessionStatusLabel(session.status)}
                              />
                              <small className={styles.inlineBrandRow}>
                                <BrandMark brand={session.provider} size={14} tinted />
                                <span>
                                  {session.provider || 'default'}
                                  {session.model ? ` · ${session.model}` : ''}
                                  {session.session_id ? ` · Focus ${session.session_id}` : ''}
                                </span>
                              </small>
                              {isLivePersonSessionStatus(session.status) ? (
                                <ButtonRow>
                                  {session.session_id ? (
                                    <Button
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => navigate(href('/focus', { thread: session.session_id! }))}
                                    >
                                      Open Focus
                                    </Button>
                                  ) : null}
                                  <Button
                                    size="sm"
                                    variant="danger"
                                    busy={stoppingSessionId === session.id}
                                    onClick={() => {
                                      setSessionActionError(null);
                                      setStoppingSessionId(session.id);
                                      stopBackendSession.mutate(session);
                                    }}
                                  >
                                    Stop Session
                                  </Button>
                                </ButtonRow>
                              ) : (
                                <Button
                                  variant="secondary"
                                  disabled={isSelectedActive || selected.archived}
                                  onClick={() => {
                                    setStartingFrom(session);
                                    setStarting(selected);
                                  }}
                                >
                                  Start again
                                </Button>
                              )}
                            </li>
                          ))}
                        </ul>
                        <Pagination
                          pagination={selectedSessionHistoryPagination}
                          label={`${selected.name} sessions`}
                          itemName="session"
                          compact
                        />
                      </section>
                    ) : sessionHistory.isError ? (
                      <ErrorState title="Session history is unavailable" error={sessionHistory.error} />
                    ) : null}

                    <dl>
                      <dt>Definition</dt>
                      <dd>{selected.definition_id || 'Choose when starting'}</dd>
                      <dt>Harness</dt>
                      <dd className={styles.inlineBrandRow}>
                        <BrandMark
                          brand={selected.harness || selected.preferred_provider || 'veasel'}
                          size={14}
                          tinted
                        />
                        <span>
                          {selected.harness || 'veasel'}
                          {selected.harness === 'custom' && selected.custom_command
                            ? ` · ${selected.custom_command}`
                            : ''}
                        </span>
                      </dd>
                      {selected.cli_flags?.length ? (
                        <>
                          <dt>CLI flags</dt>
                          <dd>{selected.cli_flags.join(' ')}</dd>
                        </>
                      ) : null}
                      <dt>Runner</dt>
                      <dd className={styles.inlineBrandRow}>
                        <BrandMark
                          brand={
                            selectedBackendActiveSession?.provider || selected.preferred_provider || selected.harness
                          }
                          size={14}
                          tinted
                        />
                        <span>
                          {selectedBackendActiveSession?.provider || selected.preferred_provider || 'Default runner'}
                        </span>
                      </dd>
                      <dt>Model</dt>
                      <dd>{selectedBackendActiveSession?.model || selected.preferred_model || 'Runner default'}</dd>
                      <dt>Permission mode</dt>
                      <dd>{selected.permission_mode || 'ask'}</dd>
                      {selected.system_prompt ? (
                        <>
                          <dt>System prompt</dt>
                          <dd>
                            {selected.system_prompt.slice(0, 160)}
                            {selected.system_prompt.length > 160 ? '…' : ''}
                          </dd>
                        </>
                      ) : null}
                      {selected.notes ? (
                        <>
                          <dt>Notes</dt>
                          <dd>{selected.notes}</dd>
                        </>
                      ) : null}
                      <dt>Isolation</dt>
                      <dd>{selected.isolation || 'Inherited'}</dd>
                      <dt>Capabilities</dt>
                      <dd>
                        <BoundedChipList key={`${selected.id}:cap`} items={selected.capabilities} />
                      </dd>
                      <dt>Skills</dt>
                      <dd>
                        <BoundedChipList key={`${selected.id}:skills`} items={selected.skills} />
                      </dd>
                      <dt>MCP</dt>
                      <dd>
                        <BoundedChipList key={`${selected.id}:mcp`} items={selected.mcp_servers} />
                      </dd>
                      <dt>Studio bindings</dt>
                      <dd>
                        <BoundedChipList key={`${selected.id}:studios`} items={selected.studio_bindings} />
                      </dd>
                      <dt>Project bindings</dt>
                      <dd>
                        <BoundedChipList key={`${selected.id}:projects`} items={selected.project_bindings} />
                      </dd>
                      <dt>NPC appearance</dt>
                      <dd>
                        {[
                          selected.avatar?.sprite,
                          selected.avatar?.outfit,
                          selected.avatar?.hat && selected.avatar.hat !== 'none' ? selected.avatar.hat : null,
                          selected.avatar?.accessory && selected.avatar.accessory !== 'none'
                            ? selected.avatar.accessory
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ') ||
                          selected.avatar?.character ||
                          'Default'}
                      </dd>
                      <dt>Budget</dt>
                      <dd>
                        {selected.budget
                          ? [
                              selected.budget.max_seconds ? `max ${selected.budget.max_seconds}s runtime` : null,
                              selected.budget.max_tokens
                                ? `max ${selected.budget.max_tokens.toLocaleString()} tokens`
                                : null,
                              selected.budget.max_cost_usd ? `max $${selected.budget.max_cost_usd.toFixed(2)}` : null,
                            ]
                              .filter(Boolean)
                              .join(' · ') || 'No limits configured'
                          : 'No limits configured'}
                      </dd>
                    </dl>
                    <ButtonRow>
                      {selectedBackendActiveSession ? (
                        <>
                          {selectedBackendActiveSession.session_id ? (
                            <Button
                              variant="primary"
                              onClick={() =>
                                navigate(href('/focus', { thread: selectedBackendActiveSession.session_id! }))
                              }
                            >
                              Open Focus Session
                            </Button>
                          ) : null}
                          <ConfirmAction
                            label="Stop session"
                            title={`Stop ${selected.name}'s session?`}
                            description="Marks the PersonSession stopped and signals any attached PTY so World presence clears immediately."
                            confirmLabel="Stop session"
                            busy={stoppingSessionId === selectedBackendActiveSession.id}
                            onConfirm={() => {
                              setSessionActionError(null);
                              setStoppingSessionId(selectedBackendActiveSession.id);
                              stopBackendSession.mutate(selectedBackendActiveSession);
                            }}
                          />
                        </>
                      ) : selectedPtySession ? (
                        <>
                          <Button
                            variant="primary"
                            onClick={() => navigate(href('/terminal', { pty: selectedPtySession.id }))}
                          >
                            Open session
                          </Button>
                          <ConfirmAction
                            label="Stop session"
                            title={`Stop ${selected.name}'s session?`}
                            description="Desktop sends a termination signal and keeps the real session visible until the process exits."
                            confirmLabel="Stop session"
                            disabled={stoppingSessionId === selectedPtySession.id}
                            onConfirm={() => {
                              setSessionActionError(null);
                              void terminals.stop(selectedPtySession.id).then((stopped) => {
                                if (stopped) setStoppingSessionId(selectedPtySession.id);
                                else
                                  setSessionActionError(
                                    'Desktop could not signal this session. It may have already exited.',
                                  );
                              });
                            }}
                          />
                        </>
                      ) : !selected.archived ? (
                        <Button
                          variant="primary"
                          onClick={() => {
                            setStartingFrom(null);
                            setStarting(selected);
                          }}
                        >
                          Start {selected.name}
                        </Button>
                      ) : null}
                      <Button
                        onClick={() => {
                          save.reset();
                          setEditing(selected);
                        }}
                      >
                        Edit Person
                      </Button>
                      <ConfirmAction
                        label={selected.archived ? 'Restore' : 'Archive'}
                        title={selected.archived ? `Restore ${selected.name}?` : `Archive ${selected.name}?`}
                        description={
                          selected.archived
                            ? 'Returns the Person to the active roster without starting a session.'
                            : 'Archives this Person while preserving configuration on disk.'
                        }
                        confirmLabel={selected.archived ? 'Restore' : 'Archive'}
                        onConfirm={() => archive.mutate(selected)}
                        busy={archive.isPending}
                      />
                    </ButtonRow>
                    {sessionActionError ? (
                      <ErrorState title="Could not stop session" error={sessionActionError} />
                    ) : null}
                    {archive.error ? <ErrorState title="Could not change archive state" error={archive.error} /> : null}
                  </div>
                </Panel>
              ) : null}
            </div>
          )}
        </Stack>
      )}
      <Dialog
        open={formOpen}
        onClose={() => {
          setCreating(false);
          setEditing(null);
          setImportDraft(null);
          setPersonFormSubmitBlocked(false);
        }}
        title={editing ? `Edit ${editing.name}` : 'Create Person'}
        description="A Person is a saved collaborator. Saving this form does not start a process."
        size="xl"
        footer={
          <ButtonRow>
            <Button
              onClick={() => {
                setCreating(false);
                setEditing(null);
                setImportDraft(null);
                setPersonFormSubmitBlocked(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              form="person-editor-form"
              variant="primary"
              disabled={personFormSubmitBlocked}
              busy={save.isPending}
              busyLabel="Saving…"
            >
              {editing ? 'Save changes' : 'Create Person'}
            </Button>
          </ButtonRow>
        }
      >
        <PersonForm
          key={editing?.id ?? importDraft?.id ?? 'new'}
          formId="person-editor-form"
          workspace={workspace}
          initial={editing ?? importDraft ?? blank}
          existing={editing !== null}
          onSave={(person, confirmBypass) => save.mutate({ person, confirmBypass })}
          onSubmitBlockedChange={setPersonFormSubmitBlocked}
          error={save.error}
        />
      </Dialog>
      <PersonStartDialog
        person={starting}
        previousSession={startingFrom}
        workspace={workspace}
        onClose={() => {
          setStarting(null);
          setStartingFrom(null);
        }}
      />
      <Dialog
        open={importReview !== null}
        onClose={() => setImportReview(null)}
        title="Review Munder import"
        description="Review the mapped identity before saving. Import never starts a session, installs code, or enables live sync."
        size="wide"
        footer={
          importReview ? (
            <ButtonRow>
              <Button onClick={() => setImportReview(null)}>Cancel</Button>
              <Button
                onClick={() => {
                  save.reset();
                  setImportReview(null);
                  setImportDraft(importReview.person);
                }}
              >
                Edit before saving
              </Button>
              <Button
                variant="primary"
                busy={save.isPending}
                busyLabel="Saving…"
                onClick={() => save.mutate({ person: importReview.person })}
              >
                Save Person
              </Button>
            </ButtonRow>
          ) : undefined
        }
      >
        {importReview ? (
          <div className={styles.importReview}>
            <dl>
              <dt>Name</dt>
              <dd>{importReview.person.name}</dd>
              <dt>Toolkit ID</dt>
              <dd>{importReview.person.id}</dd>
              <dt>Role</dt>
              <dd>{importReview.person.role}</dd>
              <dt>Goal</dt>
              <dd>{importReview.person.goal}</dd>
              <dt>Provider</dt>
              <dd>{importReview.person.preferred_provider || 'Choose later'}</dd>
              <dt>Model</dt>
              <dd>{importReview.person.preferred_model || 'Choose later'}</dd>
              <dt>Skills</dt>
              <dd>{importReview.person.skills?.join(', ') || 'None'}</dd>
              <dt>MCP references</dt>
              <dd>{importReview.person.mcp_servers?.join(', ') || 'None; never auto-enabled'}</dd>
              <dt>Ignored fields</dt>
              <dd>{importReview.ignored.join(', ') || 'None'}</dd>
            </dl>
            {save.error ? <ErrorState title="Could not save imported Person" error={save.error} /> : null}
          </div>
        ) : null}
      </Dialog>
      <Dialog
        open={promoteOpen}
        onClose={() => setPromoteOpen(false)}
        title="Promote Ephemeral Specialist to Persistent Person"
        description="Promotes an ad-hoc /teamwork specialist into a durable agent-toolkit/person@1 definition while stripping transient runtime/secret fields."
        footer={
          <ButtonRow>
            <Button onClick={() => setPromoteOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={!promoteName.trim() || !promoteRole.trim()}
              busy={promoteMutation.isPending}
              busyLabel="Promoting…"
              onClick={() => promoteMutation.mutate()}
            >
              Promote to Person
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.form}>
          <div className={styles.formGrid}>
            <Field label="Specialist name">
              {(control) => (
                <TextInput
                  {...control}
                  required
                  value={promoteName}
                  placeholder="Audio Mastering Specialist"
                  onChange={(event) => setPromoteName(event.target.value)}
                />
              )}
            </Field>
            <Field label="Person ID (optional slug)">
              {(control) => (
                <TextInput
                  {...control}
                  value={promoteId}
                  placeholder="audio-mastering-specialist"
                  onChange={(event) => setPromoteId(event.target.value)}
                />
              )}
            </Field>
            <Field label="Role">
              {(control) => (
                <TextInput
                  {...control}
                  required
                  value={promoteRole}
                  placeholder="implementer"
                  onChange={(event) => setPromoteRole(event.target.value)}
                />
              )}
            </Field>
            <Field label="Preferred provider (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  value={promoteProvider}
                  placeholder="claude"
                  onChange={(event) => setPromoteProvider(event.target.value)}
                />
              )}
            </Field>
            <Field label="Preferred model (optional)">
              {(control) => (
                <TextInput
                  {...control}
                  value={promoteModel}
                  placeholder="claude-sonnet"
                  onChange={(event) => setPromoteModel(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Goal (optional)">
            {(control) => (
              <TextInput
                {...control}
                value={promoteGoal}
                placeholder="Produce calibrated -14 LUFS video exports and QA artifacts"
                onChange={(event) => setPromoteGoal(event.target.value)}
              />
            )}
          </Field>
          {promoteMutation.error ? (
            <ErrorState title="Could not promote specialist" error={promoteMutation.error} />
          ) : null}
        </div>
      </Dialog>
      <Dialog
        open={blueprintsOpen}
        onClose={() => {
          setBlueprintsOpen(false);
          if (params.get('modal') === 'blueprints') {
            const next = new URLSearchParams(params);
            next.delete('modal');
            setParams(next, { replace: true });
          }
        }}
        title="Company Blueprints (Templates, Export & Import)"
        description="Bootstrap or export portable veasel.company.json org, team, fleet, budget, and starter goal blueprints."
        size="wide"
        footer={
          <Button
            onClick={() => {
              setBlueprintsOpen(false);
              if (params.get('modal') === 'blueprints') {
                const next = new URLSearchParams(params);
                next.delete('modal');
                setParams(next, { replace: true });
              }
            }}
          >
            Close
          </Button>
        }
      >
        <Stack>
          <div className={styles.subNav} role="tablist" aria-label="Blueprint actions">
            <button
              type="button"
              role="tab"
              className={styles.subNavBtn}
              aria-selected={blueprintTab === 'templates'}
              onClick={() => setBlueprintTab('templates')}
            >
              Templates
            </button>
            <button
              type="button"
              role="tab"
              className={styles.subNavBtn}
              aria-selected={blueprintTab === 'export'}
              onClick={() => setBlueprintTab('export')}
            >
              Export JSON
            </button>
            <button
              type="button"
              role="tab"
              className={styles.subNavBtn}
              aria-selected={blueprintTab === 'import'}
              onClick={() => setBlueprintTab('import')}
            >
              Import Blueprint
            </button>
          </div>

          {blueprintTab === 'templates' ? (
            blueprintTemplatesQuery.isPending ? (
              <Skeleton variant="row" label="Loading starter templates..." />
            ) : blueprintTemplatesQuery.isError ? (
              <ErrorState title="Templates unavailable" error={blueprintTemplatesQuery.error} />
            ) : (
              <Stack>
                {blueprintTemplates.length > 0 ? (
                  <TextInput
                    type="search"
                    aria-label="Search blueprint templates"
                    placeholder="Search templates..."
                    value={blueprintSearch}
                    onChange={(event) => setBlueprintSearch(event.target.value)}
                  />
                ) : null}
                {filteredBlueprintTemplates.length === 0 ? (
                  <EmptyState icon="search" title="No blueprint templates match your search." />
                ) : (
                  <>
                    {blueprintTemplatesPagination.pageItems.map((tpl, idx) => {
                      const tplId = tpl.template_id || tpl.org?.slug || `template-${idx}`;
                      return (
                        <div key={tplId} className={styles.orgChartNode}>
                          <div className={styles.orgChartNodeMain}>
                            <strong>{tpl.org?.name || tplId}</strong>
                            <small>
                              {tpl.org?.description || tpl.org?.mission || 'Starter company blueprint'} ·{' '}
                              {Array.isArray(tpl.people) ? tpl.people.length : 0} people ·{' '}
                              {Array.isArray(tpl.teams) ? tpl.teams.length : 0} teams ·{' '}
                              {Array.isArray(tpl.fleets) ? tpl.fleets.length : 0} fleets
                            </small>
                          </div>
                          <ButtonRow>
                            <Button
                              size="sm"
                              variant="secondary"
                              busy={importBlueprintMutation.isPending}
                              onClick={() => importBlueprintMutation.mutate({ templateId: tplId, dryRun: true })}
                            >
                              Dry-Run Preview
                            </Button>
                            <Button
                              size="sm"
                              variant="primary"
                              busy={importBlueprintMutation.isPending}
                              onClick={() => importBlueprintMutation.mutate({ templateId: tplId, dryRun: false })}
                            >
                              Apply Template
                            </Button>
                          </ButtonRow>
                        </div>
                      );
                    })}
                    <Pagination
                      pagination={blueprintTemplatesPagination}
                      label="Company blueprint templates"
                      itemName="template"
                      compact
                    />
                  </>
                )}
              </Stack>
            )
          ) : null}

          {blueprintTab === 'export' ? (
            <Stack>
              <ButtonRow>
                <Button
                  size="sm"
                  variant="primary"
                  busy={exportBlueprintMutation.isPending}
                  onClick={() => exportBlueprintMutation.mutate()}
                >
                  Export Current Workspace Blueprint
                </Button>
                {exportedBlueprintJson ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
                        void navigator.clipboard.writeText(exportedBlueprintJson);
                      }
                    }}
                  >
                    Copy JSON
                  </Button>
                ) : null}
              </ButtonRow>
              {exportBlueprintMutation.isError ? (
                <ErrorState title="Blueprint export failed" error={exportBlueprintMutation.error} />
              ) : null}
              {exportedBlueprintJson ? <pre className={styles.blueprintPre}>{exportedBlueprintJson}</pre> : null}
            </Stack>
          ) : null}

          {blueprintTab === 'import' ? (
            <Stack>
              <Field label="Company Blueprint JSON (veasel.company.json)">
                {(control) => (
                  <TextArea
                    {...control}
                    rows={8}
                    value={importBlueprintJson}
                    placeholder='{"schema_version":"1.0","kind":"veasel.company.json","org":{"name":"Acme","slug":"acme"},"people":[]}'
                    onChange={(e) => setImportBlueprintJson(e.target.value)}
                  />
                )}
              </Field>
              <ButtonRow>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!importBlueprintJson.trim()}
                  busy={importBlueprintMutation.isPending}
                  onClick={() => importBlueprintMutation.mutate({ dryRun: true })}
                >
                  Dry-Run Validate
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!importBlueprintJson.trim()}
                  busy={importBlueprintMutation.isPending}
                  onClick={() => importBlueprintMutation.mutate({ dryRun: false })}
                >
                  Import Blueprint
                </Button>
              </ButtonRow>
            </Stack>
          ) : null}

          {importBlueprintMutation.isError ? (
            <ErrorState title="Blueprint import failed" error={importBlueprintMutation.error} />
          ) : null}
          {blueprintImportResult ? (
            <div className={styles.importReview} role="status">
              <p className={styles.recoveryNote}>
                {blueprintImportResult.dry_run ? 'Dry-run preview' : 'Applied'} ({blueprintImportResult.org_slug}):{' '}
                {blueprintImportResult.created_count} created, {blueprintImportResult.updated_count} updated,{' '}
                {blueprintImportResult.unchanged_count} unchanged.
              </p>
            </div>
          ) : null}
        </Stack>
      </Dialog>
    </>
  );
}
