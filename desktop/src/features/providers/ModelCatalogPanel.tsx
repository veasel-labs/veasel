import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BrandMark,
  Button,
  ErrorState,
  Field,
  Mono,
  Pagination,
  Panel,
  Select,
  StatusBadge,
  TextInput,
  usePagination,
} from '../../ui';
import { Skeleton, Stack } from '../../ui/primitives';
import {
  discoverProviderModels,
  filterModelProviders,
  formatModelCatalogContextBadge,
  formatModelCatalogCostBadge,
  getModelSettings,
  listProviderModels,
  mergeProvidersWithLocalCli,
  PROVIDER_PICKER_SCOPES,
  providerConnectionGuidance,
  providerPickerScopeLabel,
  updateModelSettings,
  type CatalogModelProvider,
  type CliProviderStatus,
  type ModelCatalogEntry,
  type ModelSettingsInput,
  type ModelSettingsView,
  type ProviderPickerScope,
} from '../../data/workspace-capabilities';
import { qk } from '../../lib/query/keys';
import { getEffortOptionsForHarness, mergeHarnessModels } from '../../data/harnessCatalog';
import styles from './providers.module.css';

export default function ModelCatalogPanel({ cliProviders }: { cliProviders?: readonly CliProviderStatus[] }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [scope, setScope] = useState<ProviderPickerScope>('all');
  const [selectedId, setSelectedId] = useState('');
  const [modelDraft, setModelDraft] = useState('');
  const [baseUrlDraft, setBaseUrlDraft] = useState('');
  const [apiKeyDraft, setApiKeyDraft] = useState('');
  const [maxTokensDraft, setMaxTokensDraft] = useState('0');
  const [effortDraft, setEffortDraft] = useState('');
  const [clearApiKey, setClearApiKey] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<ModelCatalogEntry[]>([]);
  const [catalogMessage, setCatalogMessage] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ['veasel', 'model-settings'],
    queryFn: () => getModelSettings(),
    retry: false,
  });

  const data: ModelSettingsView | null =
    settingsQuery.data && Array.isArray(settingsQuery.data.providers) ? settingsQuery.data : null;

  const merged = useMemo(() => {
    if (!data) return { providers: [] as CatalogModelProvider[], configuredProviders: [] as string[] };
    const effectiveCli = Array.isArray(cliProviders) && cliProviders.length > 0 ? cliProviders : data.cli_providers;
    return mergeProvidersWithLocalCli(
      data.providers,
      effectiveCli,
      data.active_provider,
      Array.isArray(data.configured_providers) ? data.configured_providers : [],
    );
  }, [cliProviders, data]);

  const configuredSet = useMemo(() => new Set(merged.configuredProviders), [merged.configuredProviders]);

  const filteredProviders = useMemo(
    () => filterModelProviders(merged.providers, search, scope, configuredSet, data?.profiles ?? {}),
    [merged.providers, search, scope, configuredSet, data?.profiles],
  );

  const providerPagination = usePagination(filteredProviders, 10, JSON.stringify([search.trim().toLowerCase(), scope]));

  const selectedProvider = useMemo(() => {
    const safeProviders = merged.providers.filter((p): p is CatalogModelProvider =>
      Boolean(p && typeof p === 'object' && typeof p.id === 'string'),
    );
    return (
      safeProviders.find((p) => p.id === selectedId) ??
      filteredProviders[0] ??
      safeProviders.find((p) => p.id === data?.active_provider) ??
      safeProviders[0] ??
      null
    );
  }, [data?.active_provider, filteredProviders, merged.providers, selectedId]);

  useEffect(() => {
    if (!data || !selectedProvider) return;
    if (!selectedId) {
      setSelectedId(data.active_provider || selectedProvider.id);
      return;
    }
    const profile = data.profiles?.[selectedProvider.id];
    setModelDraft(
      profile?.model ||
        (selectedProvider.id === data.active_provider ? data.active_model || '' : '') ||
        (selectedProvider.protocol === 'installed-cli' ? 'default' : ''),
    );
    setBaseUrlDraft(profile?.base_url || selectedProvider.base_url || '');
    setApiKeyDraft('');
    setMaxTokensDraft(String(profile?.max_output_tokens ?? 0));
    setEffortDraft(profile?.reasoning_effort || '');
    setClearApiKey(false);
    setDiscoveredModels([]);
    setCatalogMessage(null);
  }, [data, selectedId, selectedProvider]);

  const saveMutation = useMutation({
    mutationFn: (input: ModelSettingsInput) => updateModelSettings(input),
    onMutate: () => {
      setSavedNotice(false);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['veasel', 'model-settings'], updated);
      setSavedNotice(true);
      setApiKeyDraft('');
      setClearApiKey(false);
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'model-settings'] });
      void queryClient.invalidateQueries({ queryKey: ['veasel', 'capabilities'] });
      void queryClient.invalidateQueries({ queryKey: ['focus', 'providers'] });
      void queryClient.invalidateQueries({ queryKey: qk.catalog.modelSettings() });
      void queryClient.invalidateQueries({ queryKey: qk.catalog.providers() });
    },
  });

  const fetchModelsMutation = useMutation({
    mutationFn: async () => {
      if (!selectedProvider) throw new Error('Select a provider first.');
      if (selectedProvider.protocol === 'installed-cli') {
        return listProviderModels(selectedProvider.id);
      }
      if (apiKeyDraft.trim() || (baseUrlDraft.trim() && baseUrlDraft.trim() !== selectedProvider.base_url)) {
        return discoverProviderModels({
          provider: selectedProvider.id,
          ...(baseUrlDraft.trim() ? { base_url: baseUrlDraft.trim() } : {}),
          ...(apiKeyDraft.trim() ? { api_key: apiKeyDraft.trim() } : {}),
          ...(clearApiKey ? { clear_api_key: true } : {}),
        });
      }
      return listProviderModels(selectedProvider.id);
    },
    onSuccess: (result) => {
      const models = Array.isArray(result?.models) ? result.models : [];
      setDiscoveredModels(models);
      setCatalogMessage(
        models.length > 0
          ? `Loaded ${models.length} models from ${result.provider || selectedProvider?.id || 'provider'}.`
          : 'No models returned by endpoint; enter a model ID manually.',
      );
      if (!modelDraft && models[0]?.id) {
        setModelDraft(models[0].id);
      }
    },
    onError: (err) => {
      setCatalogMessage(err instanceof Error ? err.message : String(err));
    },
  });

  const handleSave = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedProvider) return;
    const isCli = selectedProvider.protocol === 'installed-cli';
    const parsedMaxTokens = Number.parseInt(maxTokensDraft.trim() || '0', 10);
    const maxOutputTokens = Number.isFinite(parsedMaxTokens) && parsedMaxTokens >= 0 ? parsedMaxTokens : 0;
    saveMutation.mutate({
      provider: selectedProvider.id,
      model: modelDraft.trim() || (isCli ? 'default' : ''),
      base_url: isCli ? '' : baseUrlDraft.trim() || selectedProvider.base_url,
      ...(apiKeyDraft.trim() ? { api_key: apiKeyDraft.trim() } : {}),
      ...(clearApiKey ? { clear_api_key: true } : {}),
      max_output_tokens: maxOutputTokens,
      reasoning_effort: effortDraft.trim(),
    });
  };

  const selectedProfile = selectedProvider ? data?.profiles?.[selectedProvider.id] : undefined;
  const guidance = selectedProvider ? providerConnectionGuidance(selectedProvider) : undefined;
  const isCliSelected = selectedProvider?.protocol === 'installed-cli';
  const catalogModels = useMemo(() => {
    if (!selectedProvider)
      return [] as Array<{
        id: string;
        label: string;
        supportedEfforts?: string[];
        raw?: ModelCatalogEntry;
      }>;
    const rawById = new Map<string, ModelCatalogEntry>();
    for (const entry of discoveredModels) {
      if (entry?.id) rawById.set(entry.id, entry);
    }
    const cliDefaults = Array.isArray(selectedProvider.cli_status?.default_models)
      ? selectedProvider.cli_status.default_models
      : [];
    const mergedModels = mergeHarnessModels(selectedProvider.id, [...discoveredModels, ...cliDefaults]);
    return mergedModels.map((entry) => ({
      ...entry,
      raw: rawById.get(entry.id),
    }));
  }, [discoveredModels, selectedProvider]);
  const selectedModelEntry = catalogModels.find((entry) => entry.id === modelDraft);
  const effortOptions = useMemo(
    () =>
      selectedProvider
        ? getEffortOptionsForHarness(
            selectedProvider.id,
            selectedModelEntry?.supportedEfforts ?? selectedProvider.cli_status?.supported_efforts,
            effortDraft,
          )
        : [],
    [effortDraft, selectedModelEntry?.supportedEfforts, selectedProvider],
  );
  const selectedFilteredIndex = selectedProvider
    ? filteredProviders.findIndex((p) => p.id === selectedProvider.id)
    : -1;
  const selectedProviderPage = selectedFilteredIndex >= 0 ? Math.floor(selectedFilteredIndex / 10) + 1 : null;
  const showJumpToSelected =
    selectedProvider !== null && selectedProviderPage !== null && selectedProviderPage !== providerPagination.page;

  return (
    <Panel
      title="AI Providers & Models"
      meta="1:1 TUI /connect parity: 200+ HTTP AI providers and local CLI harnesses, persisted live without restarts"
      actions={
        data ? (
          <div className={styles.runtimeHeaderActions}>
            {savedNotice ? <StatusBadge tone="ok" label="Connected" live /> : null}
            <StatusBadge
              tone={data.model_ready ? 'ok' : 'idle'}
              label={
                data.active_provider
                  ? `Active: ${data.active_provider}${data.active_model ? ` · ${data.active_model}` : ''}`
                  : 'No active provider'
              }
            />
          </div>
        ) : undefined
      }
    >
      {settingsQuery.isPending ? (
        <Stack>
          <Skeleton variant="row" label="Loading full AI provider catalog…" />
          <div className={styles.catalogSplit}>
            <Skeleton variant="card" />
            <Skeleton variant="card" />
          </div>
        </Stack>
      ) : null}
      {settingsQuery.isError ? (
        <div className={styles.connectionState}>
          <ErrorState
            title="AI provider catalog is unavailable"
            error={settingsQuery.error}
            guidance="The Veasel backend is not responding, so /v1/config/model could not be loaded."
            onRetry={() => void settingsQuery.refetch()}
            retryLabel="Retry connection"
          />
        </div>
      ) : null}
      {data ? (
        <div className={styles.catalogLayout}>
          <div className={styles.catalogToolbar}>
            <div className={styles.catalogSearchRow}>
              <TextInput
                type="search"
                aria-label="Search AI providers and CLI harnesses"
                placeholder={`Search ${merged.providers.length} providers and CLIs (e.g. anthropic, openai, agy, openrouter)…`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
              <span className={styles.description}>
                Key store: <Mono>{data.secret_store || 'keychain'}</Mono> · {filteredProviders.length} shown
              </span>
            </div>
            <div className={styles.catalogScopes} role="group" aria-label="Provider scope filter">
              {PROVIDER_PICKER_SCOPES.map((item) => (
                <Button
                  key={item}
                  size="sm"
                  variant={scope === item ? 'primary' : 'ghost'}
                  aria-pressed={scope === item}
                  onClick={() => setScope(item)}
                >
                  {providerPickerScopeLabel(item)}
                </Button>
              ))}
            </div>
          </div>

          {data.secret_store_error ? (
            <p className={styles.notice} role="alert">
              Credential store warning: {data.secret_store_error}
            </p>
          ) : null}

          <div className={styles.catalogSplit}>
            <div>
              {showJumpToSelected && selectedProvider && selectedProviderPage ? (
                <div className={styles.catalogJumpBar}>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => providerPagination.setPage(selectedProviderPage)}
                  >
                    Jump to selected: {selectedProvider.name} (Page {selectedProviderPage})
                  </Button>
                </div>
              ) : null}
              <div className={styles.catalogList} role="listbox" aria-label="Available AI providers">
                {providerPagination.pageItems.map((provider) => {
                  const isActive = provider.id === data.active_provider;
                  const isConfigured = configuredSet.has(provider.id);
                  const selected = provider.id === selectedProvider?.id;
                  return (
                    <button
                      key={provider.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={styles.catalogItem}
                      data-selected={selected ? 'true' : 'false'}
                      onClick={() => setSelectedId(provider.id)}
                    >
                      <div className={styles.catalogItemTop}>
                        <span className={styles.providerTitleRow}>
                          <BrandMark brand={provider.id} size={14} tinted />
                          <strong>{provider.name}</strong>
                        </span>
                        <div className={styles.catalogItemBadges}>
                          {isActive ? <StatusBadge tone="ok" label="Active" /> : null}
                          {!isActive && isConfigured ? <StatusBadge tone="info" label="Configured" /> : null}
                          {provider.protocol === 'installed-cli' ? <StatusBadge tone="idle" label="CLI" /> : null}
                        </div>
                      </div>
                      <small className={styles.description}>
                        <Mono>{provider.id}</Mono> · {provider.protocol}
                      </small>
                    </button>
                  );
                })}
                {filteredProviders.length === 0 ? (
                  <p className={styles.description}>No providers match &ldquo;{search}&rdquo;.</p>
                ) : null}
              </div>
              <Pagination pagination={providerPagination} label="AI providers" itemName="provider" />
            </div>

            {selectedProvider ? (
              <form className={styles.catalogDetail} onSubmit={handleSave}>
                <header className={styles.providerHeader}>
                  <div>
                    <div className={styles.providerTitleRow}>
                      <BrandMark brand={selectedProvider.id} size={18} tinted />
                      <h3>{selectedProvider.name}</h3>
                    </div>
                    <span className={styles.description}>
                      ID: <Mono>{selectedProvider.id}</Mono> · Protocol: {selectedProvider.protocol}
                      {selectedProvider.environment_key ? ` · Env: ${selectedProvider.environment_key}` : ''}
                    </span>
                  </div>
                  {selectedProfile?.api_key_saved ? <StatusBadge tone="ok" label="Key saved" /> : null}
                </header>

                <p className={styles.summary}>{selectedProvider.description}</p>
                {guidance ? <p className={styles.notice}>{guidance}</p> : null}

                {!isCliSelected ? (
                  <>
                    <Field
                      label="API Key"
                      hint={
                        selectedProfile?.api_key_saved
                          ? 'Saved securely. Leave blank to keep the existing key, or enter a new key to replace it.'
                          : selectedProvider.requires_api_key
                            ? `Stored in ${data.secret_store || 'keychain'}; never echoed back.`
                            : 'Optional for local/unauthenticated endpoints.'
                      }
                    >
                      {(control) => (
                        <TextInput
                          {...control}
                          type="password"
                          autoComplete="off"
                          value={apiKeyDraft}
                          disabled={clearApiKey}
                          placeholder={selectedProfile?.api_key_saved ? 'Saved — leave blank to keep' : 'Enter API key'}
                          onChange={(event) => setApiKeyDraft(event.target.value)}
                        />
                      )}
                    </Field>

                    {selectedProfile?.api_key_saved ? (
                      <label className={styles.catalogCheckbox}>
                        <input
                          type="checkbox"
                          checked={clearApiKey}
                          onChange={(event) => setClearApiKey(event.target.checked)}
                        />
                        <span>Clear saved API key on save</span>
                      </label>
                    ) : null}

                    <Field label="Base URL override" hint="Default endpoint is used when unchanged.">
                      {(control) => (
                        <TextInput
                          {...control}
                          mono
                          value={baseUrlDraft}
                          placeholder={selectedProvider.base_url}
                          onChange={(event) => setBaseUrlDraft(event.target.value)}
                        />
                      )}
                    </Field>

                    <Field label="Max output tokens" hint="0 uses Veasel's 4,096 default.">
                      {(control) => (
                        <TextInput
                          {...control}
                          type="number"
                          min={0}
                          max={131072}
                          value={maxTokensDraft}
                          onChange={(event) => setMaxTokensDraft(event.target.value)}
                        />
                      )}
                    </Field>
                  </>
                ) : null}

                <Field label="Model" hint="Fetch live models from /v1/config/models or type any valid model ID.">
                  {(control) => (
                    <div className={styles.runtimeInputRow}>
                      <TextInput
                        {...control}
                        mono
                        value={modelDraft}
                        placeholder={isCliSelected ? 'default' : 'Model ID (e.g. claude-sonnet-4-5)'}
                        onChange={(event) => setModelDraft(event.target.value)}
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        busy={fetchModelsMutation.isPending}
                        busyLabel="Loading…"
                        onClick={() => fetchModelsMutation.mutate()}
                      >
                        Fetch models
                      </Button>
                    </div>
                  )}
                </Field>

                {catalogModels.length > 0 ? (
                  <Field label="Discovered models">
                    {(control) => (
                      <Select
                        {...control}
                        value={catalogModels.some((m) => m.id === modelDraft) ? modelDraft : ''}
                        onChange={(event) => {
                          if (event.target.value) setModelDraft(event.target.value);
                          else if (isCliSelected) setModelDraft('default');
                        }}
                      >
                        <option value="">{isCliSelected ? 'Provider default' : 'Choose a model…'}</option>
                        {catalogModels.map((entry) => {
                          const badges = entry.raw
                            ? [formatModelCatalogContextBadge(entry.raw), formatModelCatalogCostBadge(entry.raw)]
                                .filter(Boolean)
                                .join(' · ')
                            : '';
                          return (
                            <option key={entry.id} value={entry.id}>
                              {entry.label && entry.label !== entry.id ? `${entry.label} (${entry.id})` : entry.id}
                              {badges ? ` · ${badges}` : ''}
                            </option>
                          );
                        })}
                      </Select>
                    )}
                  </Field>
                ) : null}

                <Field
                  label="Default reasoning effort"
                  hint="Saved on this provider profile and used unless overridden per session."
                >
                  {(control) => (
                    <Select {...control} value={effortDraft} onChange={(event) => setEffortDraft(event.target.value)}>
                      {effortOptions.map((option) => (
                        <option key={option.value || '__default__'} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>

                {catalogMessage ? (
                  <p className={styles.description} role="status">
                    {catalogMessage}
                  </p>
                ) : null}

                {saveMutation.isError ? (
                  <p className={styles.notice} role="alert">
                    {saveMutation.error.message}
                  </p>
                ) : null}

                <div className={styles.catalogActions}>
                  <Button
                    type="submit"
                    variant="primary"
                    busy={saveMutation.isPending}
                    busyLabel="Connecting…"
                    disabled={!isCliSelected && !modelDraft.trim()}
                  >
                    Connect &amp; Activate
                  </Button>
                </div>
              </form>
            ) : null}
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
