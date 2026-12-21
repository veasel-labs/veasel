import { useMemo, useState } from 'react';
import { useBackend } from '../../data/backend';
import {
  useCreateGovernanceBudget,
  useDeleteGovernanceBudget,
  useGovernanceBreakers,
  useGovernanceBudgets,
  useResolveGovernanceBreaker,
  useUpdateGovernanceBudget,
} from '../../data/governance';
import { errorMessage, type BreakerActionOnTrip, type BudgetPolicy, type BudgetScopeKind } from '../../lib/api';
import {
  Button,
  ButtonRow,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Panel,
  Select,
  StatusBadge,
  TextInput,
  useReceipts,
  type Tone,
} from '../../ui';
import { Skeleton } from '../../ui/primitives';
import styles from './missionControl.module.css';

const SCOPE_KINDS: readonly BudgetScopeKind[] = ['global', 'project', 'preset', 'session'];
const BREAKER_ACTIONS: readonly BreakerActionOnTrip[] = ['escalate_ask', 'pause', 'abort'];

function actionTone(action: string): Tone {
  if (action === 'abort') return 'err';
  if (action === 'pause') return 'warn';
  return 'info';
}

function formatCents(cents: number): string {
  if (!cents || cents <= 0) return 'Unlimited';
  return `$${(cents / 100).toFixed(2)}`;
}

function formatIsoShort(iso: string): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function GovernanceTab() {
  const { client } = useBackend();
  const { push: pushReceipt } = useReceipts();

  const [includeResolved, setIncludeResolved] = useState(false);

  const budgetsQuery = useGovernanceBudgets();
  const policies = useMemo(
    () => (Array.isArray(budgetsQuery.data?.policies) ? budgetsQuery.data.policies : []),
    [budgetsQuery.data],
  );

  const breakersQuery = useGovernanceBreakers({ include_resolved: includeResolved });
  const events = useMemo(
    () => (Array.isArray(breakersQuery.data?.events) ? breakersQuery.data.events : []),
    [breakersQuery.data],
  );

  const createBudget = useCreateGovernanceBudget();
  const updateBudget = useUpdateGovernanceBudget();
  const deleteBudget = useDeleteGovernanceBudget();
  const resolveBreaker = useResolveGovernanceBreaker();

  const [createOpen, setCreateOpen] = useState(false);
  const [scopeKind, setScopeKind] = useState<BudgetScopeKind>('project');
  const [scopeId, setScopeId] = useState('');
  const [maxTokens, setMaxTokens] = useState('250000');
  const [maxUsdCents, setMaxUsdCents] = useState('500');
  const [maxErrors, setMaxErrors] = useState('4');
  const [maxIdenticalCalls, setMaxIdenticalCalls] = useState('6');
  const [actionOnTrip, setActionOnTrip] = useState<BreakerActionOnTrip>('escalate_ask');
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleCreatePolicy = async () => {
    if (scopeKind !== 'global' && !scopeId.trim()) return;
    try {
      const res = await createBudget.mutateAsync({
        scope_kind: scopeKind,
        scope_id: scopeKind === 'global' ? '' : scopeId.trim(),
        max_tokens: Number.parseInt(maxTokens, 10) || 0,
        max_usd_cents: Number.parseInt(maxUsdCents, 10) || 0,
        max_consecutive_errors: Number.parseInt(maxErrors, 10) || 0,
        max_identical_tool_calls: Number.parseInt(maxIdenticalCalls, 10) || 0,
        action_on_trip: actionOnTrip,
        enabled: true,
      });
      setCreateOpen(false);
      setScopeId('');
      pushReceipt({
        tone: 'ok',
        title: `Created ${res.policy.scope_kind} budget policy`,
        detail: res.policy.scope_id || 'global',
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to create budget policy', detail: errorMessage(err) });
    }
  };

  const handleTogglePolicy = async (policy: BudgetPolicy) => {
    setBusyId(policy.id);
    try {
      const res = await updateBudget.mutateAsync({
        id: policy.id,
        scope_kind: policy.scope_kind,
        scope_id: policy.scope_id,
        max_tokens: policy.max_tokens,
        max_usd_cents: policy.max_usd_cents,
        max_consecutive_errors: policy.max_consecutive_errors,
        max_identical_tool_calls: policy.max_identical_tool_calls,
        action_on_trip: policy.action_on_trip,
        enabled: !policy.enabled,
      });
      pushReceipt({
        tone: res.policy.enabled ? 'ok' : 'warn',
        title: `${res.policy.enabled ? 'Enabled' : 'Disabled'} ${policy.scope_kind} policy`,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to update budget policy', detail: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleDeletePolicy = async (policy: BudgetPolicy) => {
    setBusyId(policy.id);
    try {
      await deleteBudget.mutateAsync(policy.id);
      pushReceipt({
        tone: 'warn',
        title: `Deleted ${policy.scope_kind} budget policy`,
        detail: policy.scope_id || 'global',
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to delete budget policy', detail: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveBreaker = async (id: string) => {
    setBusyId(id);
    try {
      const res = await resolveBreaker.mutateAsync(id);
      pushReceipt({
        tone: 'ok',
        title: `Resolved circuit breaker`,
        detail: res.event.reason,
      });
    } catch (err) {
      pushReceipt({ tone: 'err', title: 'Failed to resolve circuit breaker', detail: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const openBreakersCount = events.filter((e) => !e.resolved).length;

  return (
    <div className={styles.subView}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <StatusBadge tone="idle" label={`${policies.length} budget polic${policies.length === 1 ? 'y' : 'ies'}`} />
          <StatusBadge
            tone={openBreakersCount > 0 ? 'err' : 'ok'}
            label={`${openBreakersCount} active breaker${openBreakersCount === 1 ? '' : 's'}`}
          />
          <button
            type="button"
            className={styles.filterBtn}
            data-active={includeResolved}
            aria-pressed={includeResolved}
            onClick={() => setIncludeResolved((prev) => !prev)}
          >
            {includeResolved ? 'Hide Resolved Breakers' : 'Include Resolved Breakers'}
          </button>
        </div>
        <div className={styles.toolbarRight}>
          <Button size="sm" variant="primary" disabled={!client} onClick={() => setCreateOpen(true)}>
            + New Budget Policy
          </Button>
        </div>
      </div>

      <div className={styles.columns}>
        <Panel title="Hierarchical Token & USD Budgets" meta="Org -> Team -> Project -> Preset -> Session ceilings">
          {budgetsQuery.isLoading ? (
            <div className={styles.list}>
              <Skeleton variant="row" />
              <Skeleton variant="row" />
            </div>
          ) : budgetsQuery.isError ? (
            <ErrorState
              title="Could not load budget policies"
              error={budgetsQuery.error}
              onRetry={() => void budgetsQuery.refetch()}
            />
          ) : policies.length === 0 ? (
            <EmptyState
              title="No governance budget policies configured."
              action={
                <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
                  + New Budget Policy
                </Button>
              }
            >
              Enforce token caps, USD spending limits, consecutive error thresholds, and loop breakers.
            </EmptyState>
          ) : (
            <div className={styles.list}>
              {policies.map((policy) => {
                const isBusy = busyId === policy.id;
                return (
                  <div key={policy.id} className={styles.rowCard}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge
                          tone={policy.enabled ? 'ok' : 'idle'}
                          label={policy.enabled ? 'active' : 'disabled'}
                        />
                        <StatusBadge tone="info" label={policy.scope_kind} />
                        <span className={styles.rowTitle}>{policy.scope_id || 'Global workspace'}</span>
                        <StatusBadge tone={actionTone(policy.action_on_trip)} label={policy.action_on_trip} />
                      </div>
                      <span className={styles.rowDetail}>
                        {policy.max_tokens > 0 ? `${policy.max_tokens.toLocaleString()} tok` : 'Unlimited tok'} ·{' '}
                        {formatCents(policy.max_usd_cents)} · err&lt;{policy.max_consecutive_errors || '∞'} · loop&lt;
                        {policy.max_identical_tool_calls || '∞'}
                      </span>
                    </div>
                    <div className={styles.rowActions}>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isBusy}
                        onClick={() => void handleTogglePolicy(policy)}
                      >
                        {policy.enabled ? 'Disable' : 'Enable'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={isBusy}
                        onClick={() => void handleDeletePolicy(policy)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>

        <Panel
          title="Behavioral Circuit Breakers"
          tone={openBreakersCount > 0 ? 'notice' : 'menu'}
          meta="Tripped token, cost, error-storm, and identical-tool-loop safeguards"
        >
          {breakersQuery.isLoading ? (
            <div className={styles.list}>
              <Skeleton variant="row" />
              <Skeleton variant="row" />
            </div>
          ) : breakersQuery.isError ? (
            <ErrorState
              title="Could not load circuit breakers"
              error={breakersQuery.error}
              onRetry={() => void breakersQuery.refetch()}
            />
          ) : events.length === 0 ? (
            <EmptyState title="No tripped circuit breakers.">
              All running sessions are operating within token, USD, error, and loop budgets.
            </EmptyState>
          ) : (
            <div className={styles.list}>
              {events.map((evt) => {
                const isBusy = busyId === evt.id;
                return (
                  <div key={evt.id} className={styles.rowCard} data-kind={evt.resolved ? undefined : 'approval'}>
                    <div className={styles.rowMain}>
                      <div className={styles.rowTitleLine}>
                        <StatusBadge tone={evt.resolved ? 'ok' : 'err'} label={evt.resolved ? 'resolved' : 'tripped'} />
                        <StatusBadge tone={actionTone(evt.action_taken)} label={evt.action_taken} />
                        <StatusBadge
                          tone="idle"
                          label={
                            evt.reason.includes('identical')
                              ? 'hash-loop'
                              : evt.reason.includes('stagnation')
                                ? 'stagnation'
                                : 'guardrail'
                          }
                        />
                        <span className={styles.rowTitle}>{evt.reason}</span>
                      </div>
                      <span className={styles.rowDetail}>
                        {evt.detail}
                        {evt.project_id ? ` · project:${evt.project_id}` : ''}
                        {evt.session_id ? ` · session:${evt.session_id}` : ''}
                        {` · ${formatIsoShort(evt.created_at)}`}
                      </span>
                    </div>
                    {!evt.resolved ? (
                      <div className={styles.rowActions}>
                        <Button
                          size="sm"
                          variant="primary"
                          busy={isBusy}
                          onClick={() => void handleResolveBreaker(evt.id)}
                        >
                          Resolve Breaker
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Budget Policy"
        footer={
          <ButtonRow>
            <Button size="sm" variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={scopeKind !== 'global' && !scopeId.trim()}
              busy={createBudget.isPending}
              onClick={() => void handleCreatePolicy()}
            >
              Save Policy
            </Button>
          </ButtonRow>
        }
      >
        <div className={styles.list}>
          <div className={styles.formGrid}>
            <Field label="Scope kind">
              {(control) => (
                <Select
                  {...control}
                  value={scopeKind}
                  onChange={(event) => setScopeKind(event.target.value as BudgetScopeKind)}
                >
                  {SCOPE_KINDS.map((kind) => (
                    <option key={kind} value={kind}>
                      {kind}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Scope ID (required unless global)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  disabled={scopeKind === 'global'}
                  value={scopeKind === 'global' ? '' : scopeId}
                  placeholder={scopeKind === 'global' ? '(global scope)' : 'veasel'}
                  onChange={(event) => setScopeId(event.target.value)}
                />
              )}
            </Field>
            <Field label="Max tokens (0 = unlimited)">
              {(control) => (
                <TextInput {...control} mono value={maxTokens} onChange={(event) => setMaxTokens(event.target.value)} />
              )}
            </Field>
            <Field label="Max USD cents (e.g. 500 = $5.00)">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={maxUsdCents}
                  onChange={(event) => setMaxUsdCents(event.target.value)}
                />
              )}
            </Field>
            <Field label="Max consecutive errors">
              {(control) => (
                <TextInput {...control} mono value={maxErrors} onChange={(event) => setMaxErrors(event.target.value)} />
              )}
            </Field>
            <Field label="Max identical tool calls">
              {(control) => (
                <TextInput
                  {...control}
                  mono
                  value={maxIdenticalCalls}
                  onChange={(event) => setMaxIdenticalCalls(event.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label="Action on trip">
            {(control) => (
              <Select
                {...control}
                value={actionOnTrip}
                onChange={(event) => setActionOnTrip(event.target.value as BreakerActionOnTrip)}
              >
                {BREAKER_ACTIONS.map((action) => (
                  <option key={action} value={action}>
                    {action}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
      </Dialog>
    </div>
  );
}
