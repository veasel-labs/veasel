import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useBackend } from '../../data/backend';
import { projectIdMatches, resolveScopedProject } from '../../data/projectScope';
import { useUniversalProjects } from '../../data/unified';
import type { BotGatewayConfig } from '../../lib/api/contracts';
import { useSessionContext } from '../../shell/useSessionContext';
import {
  Button,
  ButtonRow,
  ConfirmAction,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  KeyValue,
  Mono,
  Pagination,
  Panel,
  Select,
  StatusBadge,
  TextInput,
  usePagination,
  useReceipts,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { createBotGateway, deleteBotGateway, getBotGateway, listBotGateways } from './missionControlApi';
import styles from './missionControl.module.css';

export function BotGatewaysTab() {
  const { client } = useBackend();
  const { context, setContext } = useSessionContext();
  const qc = useQueryClient();
  const { push: pushReceipt } = useReceipts();

  const scopedProjectId = context.project?.trim() ?? '';
  const projectsQuery = useUniversalProjects(context.workspace, {
    enabled: typeof client?.projects === 'function',
  });
  const scopedProject = useMemo(
    () => resolveScopedProject(projectsQuery.data?.projects ?? [], scopedProjectId),
    [projectsQuery.data?.projects, scopedProjectId],
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [providerFilter, setProviderFilter] = useState<'all' | 'slack' | 'discord' | 'telegram'>('all');

  const [createOpen, setCreateOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>('');
  const [provider, setProvider] = useState<'slack' | 'discord' | 'telegram'>('slack');
  const [name, setName] = useState('');
  const [projectId, setProjectId] = useState(() => scopedProjectId);
  const [personId, setPersonId] = useState('');
  const [permissionMode, setPermissionMode] = useState('ask');
  const [allowedSenders, setAllowedSenders] = useState('');
  const [allowedChannels, setAllowedChannels] = useState('');
  const [localDevAllowAll, setLocalDevAllowAll] = useState(false);
  const [botToken, setBotToken] = useState('');
  const [signingSecret, setSigningSecret] = useState('');

  const listQuery = useQuery({
    queryKey: ['mission-control', 'bots', 'gateways'],
    queryFn: () => listBotGateways(),
    retry: false,
  });

  const allGateways = useMemo(
    () => (Array.isArray(listQuery.data?.gateways) ? listQuery.data.gateways : []),
    [listQuery.data],
  );
  const scopedGateways = useMemo(() => {
    if (!scopedProjectId) return allGateways;
    return allGateways.filter((gw) => projectIdMatches(gw.project_id, scopedProjectId, scopedProject));
  }, [allGateways, scopedProject, scopedProjectId]);

  const gateways = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedGateways.filter((gw) => {
      if (providerFilter !== 'all' && gw.provider !== providerFilter) return false;
      if (!q) return true;
      return `${gw.id} ${gw.name} ${gw.provider} ${gw.permission_mode} ${gw.project_id ?? ''}`
        .toLowerCase()
        .includes(q);
    });
  }, [providerFilter, scopedGateways, searchQuery]);

  const gatewaysPagination = usePagination(
    gateways,
    8,
    `${scopedProjectId}:${providerFilter}:${searchQuery.trim().toLowerCase()}`,
  );

  const activeId = selectedId && gateways.some((g) => g.id === selectedId) ? selectedId : (gateways[0]?.id ?? '');

  const detailQuery = useQuery({
    queryKey: ['mission-control', 'bots', 'gateways', activeId],
    queryFn: () => getBotGateway(activeId),
    enabled: Boolean(activeId),
    retry: false,
  });

  const createMutation = useMutation({
    mutationFn: () =>
      createBotGateway({
        provider,
        name: name.trim(),
        enabled: true,
        ...(projectId.trim() ? { project_id: projectId.trim() } : {}),
        ...(personId.trim() ? { person_id: personId.trim() } : {}),
        permission_mode: permissionMode,
        allowed_sender_ids: allowedSenders
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        allowed_channel_ids: allowedChannels
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        local_dev_allow_all: localDevAllowAll,
        ...(botToken.trim() ? { bot_token: botToken.trim() } : {}),
        ...(signingSecret.trim() ? { signing_secret: signingSecret.trim() } : {}),
      }),
    onSuccess: async (res) => {
      setCreateOpen(false);
      setName('');
      setBotToken('');
      setSigningSecret('');
      setSelectedId(res.gateway.id);
      await qc.invalidateQueries({ queryKey: ['mission-control', 'bots', 'gateways'] });
      pushReceipt({ tone: 'ok', title: `Saved ${res.gateway.provider} gateway "${res.gateway.name}"` });
    },
  });

  const toggleMutation = useMutation({
    mutationFn: (gw: BotGatewayConfig) =>
      createBotGateway({
        id: gw.id,
        provider: gw.provider,
        name: gw.name,
        enabled: !gw.enabled,
        ...(gw.project_id ? { project_id: gw.project_id } : {}),
        ...(gw.person_id ? { person_id: gw.person_id } : {}),
        permission_mode: gw.permission_mode,
        allowed_sender_ids: Array.isArray(gw.allowed_sender_ids) ? gw.allowed_sender_ids : [],
        allowed_channel_ids: Array.isArray(gw.allowed_channel_ids) ? gw.allowed_channel_ids : [],
        local_dev_allow_all: Boolean(gw.local_dev_allow_all),
      }),
    onSuccess: async (res) => {
      await qc.invalidateQueries({ queryKey: ['mission-control', 'bots', 'gateways'] });
      pushReceipt({
        tone: res.gateway.enabled ? 'ok' : 'warn',
        title: `${res.gateway.enabled ? 'Enabled' : 'Paused'} gateway "${res.gateway.name}"`,
      });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteBotGateway(id),
    onSuccess: async (res) => {
      if (selectedId === res.id) setSelectedId('');
      await qc.invalidateQueries({ queryKey: ['mission-control', 'bots', 'gateways'] });
      pushReceipt({ tone: 'warn', title: `Removed bot gateway ${res.id}` });
    },
  });

  const activeGateway = detailQuery.data?.gateway ?? gateways.find((g) => g.id === activeId);
  const webhookOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4097';
  const activeWebhookUrl = activeGateway
    ? `${webhookOrigin}/api/v1/bots/inbound/${activeGateway.provider}?gateway_id=${activeGateway.id}`
    : '';

  const handleCopyWebhookUrl = async () => {
    if (!activeWebhookUrl) return;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(activeWebhookUrl).catch(() => undefined);
      pushReceipt({ tone: 'ok', title: 'Copied inbound webhook URL' });
    }
  };

  const openCreateDialog = () => {
    setProjectId(scopedProject?.id ?? scopedProjectId);
    setCreateOpen(true);
  };

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <StatusBadge tone="info" label={`${gateways.length} gateway${gateways.length === 1 ? '' : 's'}`} />
          <input
            type="search"
            aria-label="Search bot gateways"
            className={styles.searchInput}
            placeholder="Search gateways..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <select
            aria-label="Filter gateways by provider"
            className={styles.compactSelect}
            value={providerFilter}
            onChange={(e) => setProviderFilter(e.target.value as 'all' | 'slack' | 'discord' | 'telegram')}
          >
            <option value="all">All providers</option>
            <option value="slack">Slack</option>
            <option value="discord">Discord</option>
            <option value="telegram">Telegram</option>
          </select>
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="primary" onClick={openCreateDialog}>
            + New Bot Gateway
          </Button>
        </div>
      </div>

      <div className={styles.columns}>
        <div className={styles.column}>
          <Panel title="Bot Gateways (Slack / Discord / Telegram)" meta="GET /api/v1/bots/gateways">
            {listQuery.isLoading ? (
              <div className={styles.list}>
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </div>
            ) : listQuery.isError ? (
              <ErrorState title="Unable to load bot gateways" error={listQuery.error} />
            ) : gateways.length === 0 ? (
              <EmptyState
                title={
                  scopedProjectId && scopedGateways.length === 0
                    ? `No bot gateways for ${scopedProject?.name ?? scopedProjectId}.`
                    : scopedGateways.length === 0
                      ? 'No bot gateways configured yet.'
                      : 'No bot gateways match these filters.'
                }
                action={
                  <ButtonRow>
                    {scopedProjectId ? (
                      <Button size="sm" variant="secondary" onClick={() => setContext({ project: '' })}>
                        Show all projects
                      </Button>
                    ) : null}
                    <Button size="sm" variant="primary" onClick={openCreateDialog}>
                      + New Bot Gateway
                    </Button>
                  </ButtonRow>
                }
              >
                {scopedProjectId
                  ? `Showing bot gateways scoped to ${scopedProject?.name ?? scopedProjectId} (${allGateways.length} total across all projects).`
                  : 'Connect Slack, Discord, or Telegram inbound webhooks with signature verification and sender allowlists.'}
              </EmptyState>
            ) : (
              <div className={styles.list}>
                {gatewaysPagination.pageItems.map((gw) => (
                  <div key={gw.id} className={styles.rowCard} data-selected={gw.id === activeId ? 'true' : undefined}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone={gw.enabled ? 'ok' : 'idle'} label={gw.provider} />
                        <StatusBadge tone={gw.enabled ? 'ok' : 'warn'} label={gw.enabled ? 'enabled' : 'paused'} />
                        <button type="button" className={styles.inlineLinkBtn} onClick={() => setSelectedId(gw.id)}>
                          {gw.name}
                        </button>
                      </div>
                      <span className={styles.rowDetail}>
                        <Mono>{gw.id}</Mono> · policy: {gw.permission_mode}
                      </span>
                    </div>
                    <div className={styles.rowActions}>
                      <Button
                        size="sm"
                        variant="secondary"
                        busy={toggleMutation.isPending && toggleMutation.variables?.id === gw.id}
                        onClick={() => toggleMutation.mutate(gw)}
                      >
                        {gw.enabled ? 'Pause' : 'Enable'}
                      </Button>
                      <ConfirmAction
                        label="Remove"
                        size="sm"
                        variant="danger"
                        title={`Remove gateway ${gw.name}?`}
                        description="Deletes this bot gateway configuration and its stored webhook secrets."
                        confirmLabel="Remove gateway"
                        onConfirm={() => deleteMutation.mutate(gw.id)}
                      />
                    </div>
                  </div>
                ))}
                <Pagination pagination={gatewaysPagination} label="Bot gateways" itemName="gateway" compact />
              </div>
            )}
          </Panel>
        </div>

        <div className={styles.column}>
          <Panel
            title="Gateway Detail & Webhook URL"
            meta="/api/v1/bots/gateways/:id"
            actions={
              activeGateway ? (
                <ButtonRow>
                  <Button size="sm" variant="secondary" onClick={() => void handleCopyWebhookUrl()}>
                    Copy Webhook URL
                  </Button>
                  <Button
                    size="sm"
                    variant={activeGateway.enabled ? 'ghost' : 'primary'}
                    busy={toggleMutation.isPending && toggleMutation.variables?.id === activeGateway.id}
                    onClick={() => toggleMutation.mutate(activeGateway)}
                  >
                    {activeGateway.enabled ? 'Pause' : 'Enable'}
                  </Button>
                </ButtonRow>
              ) : undefined
            }
          >
            {detailQuery.isLoading && !activeGateway ? (
              <div className={styles.list}>
                <Skeleton variant="row" />
                <Skeleton variant="row" />
              </div>
            ) : !activeGateway ? (
              <p className={styles.emptyNote}>Select a gateway to inspect its webhook endpoint and allowlist.</p>
            ) : (
              <div className={styles.list}>
                <KeyValue
                  items={[
                    { label: 'ID', value: <Mono>{activeGateway.id}</Mono> },
                    { label: 'Provider', value: activeGateway.provider },
                    {
                      label: 'Status',
                      value: (
                        <StatusBadge
                          tone={activeGateway.enabled ? 'ok' : 'warn'}
                          label={activeGateway.enabled ? 'enabled' : 'paused'}
                        />
                      ),
                    },
                    { label: 'Permission mode', value: activeGateway.permission_mode },
                    { label: 'Bot token stored', value: activeGateway.has_bot_token ? 'Yes (masked)' : 'No' },
                    { label: 'Signing secret stored', value: activeGateway.has_signing_secret ? 'Yes (masked)' : 'No' },
                    {
                      label: 'Allowed senders',
                      value:
                        Array.isArray(activeGateway.allowed_sender_ids) && activeGateway.allowed_sender_ids.length > 0
                          ? activeGateway.allowed_sender_ids.join(', ')
                          : activeGateway.local_dev_allow_all
                            ? 'All senders (local dev loopback)'
                            : 'None configured',
                    },
                    {
                      label: 'Allowed channels',
                      value:
                        Array.isArray(activeGateway.allowed_channel_ids) && activeGateway.allowed_channel_ids.length > 0
                          ? activeGateway.allowed_channel_ids.join(', ')
                          : 'All channels',
                    },
                    {
                      label: 'Inbound webhook URL',
                      value: <Mono>{activeWebhookUrl}</Mono>,
                    },
                  ]}
                />
              </div>
            )}
          </Panel>
        </div>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Bot Gateway"
        description="Write-only bot token and signing secret are stored without ever returning plaintext over the API."
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!name.trim()}
              busy={createMutation.isPending}
              onClick={() => createMutation.mutate()}
            >
              Create Gateway
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Provider">
              {(control) => (
                <Select
                  {...control}
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as 'slack' | 'discord' | 'telegram')}
                >
                  <option value="slack">Slack</option>
                  <option value="discord">Discord</option>
                  <option value="telegram">Telegram</option>
                </Select>
              )}
            </Field>
            <Field label="Gateway name">
              {(control) => (
                <TextInput
                  {...control}
                  value={name}
                  placeholder="Eng Ops Slack"
                  onChange={(e) => setName(e.target.value)}
                />
              )}
            </Field>
            <Field label="Project ID (optional)">
              {(control) => (
                <TextInput {...control} mono value={projectId} onChange={(e) => setProjectId(e.target.value)} />
              )}
            </Field>
            <Field label="Person ID (optional)">
              {(control) => (
                <TextInput {...control} mono value={personId} onChange={(e) => setPersonId(e.target.value)} />
              )}
            </Field>
            <Field label="Permission mode">
              {(control) => (
                <Select {...control} value={permissionMode} onChange={(e) => setPermissionMode(e.target.value)}>
                  <option value="ask">ask</option>
                  <option value="accept-edits">accept-edits</option>
                  <option value="plan">plan</option>
                </Select>
              )}
            </Field>
            <Field label="Allowed sender IDs (csv)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={allowedSenders}
                  onChange={(e) => setAllowedSenders(e.target.value)}
                />
              )}
            </Field>
            <Field label="Allowed channel IDs (csv)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={allowedChannels}
                  onChange={(e) => setAllowedChannels(e.target.value)}
                />
              )}
            </Field>
            <Field label="Bot token (write-only)">
              {(control) => (
                <TextInput
                  {...control}
                  type="password"
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                />
              )}
            </Field>
            <Field label="Signing secret / public key (write-only)">
              {(control) => (
                <TextInput
                  {...control}
                  type="password"
                  value={signingSecret}
                  onChange={(e) => setSigningSecret(e.target.value)}
                />
              )}
            </Field>
          </div>
          <label className={styles.checkboxLabel}>
            <input type="checkbox" checked={localDevAllowAll} onChange={(e) => setLocalDevAllowAll(e.target.checked)} />
            <span>Allow all senders in local loopback dev mode</span>
          </label>
          {createMutation.isError ? (
            <ErrorState title="Unable to create bot gateway" error={createMutation.error} />
          ) : null}
        </div>
      </Dialog>
    </div>
  );
}
