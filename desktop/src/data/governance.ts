import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  BudgetPolicyInput,
  GovernanceBreakerEventResponse,
  GovernanceBreakersResponse,
  GovernanceBudgetDeleteResponse,
  GovernanceBudgetResponse,
  GovernanceBudgetsResponse,
} from '../lib/api';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

export function useGovernanceBudgets(options: { scope_kind?: string; scope_id?: string; enabled?: boolean } = {}) {
  const { client } = useBackend();
  const scopeKind = options.scope_kind ?? '';
  const scopeId = options.scope_id ?? '';
  const hasMethod = typeof client?.listGovernanceBudgets === 'function';

  return useQuery<GovernanceBudgetsResponse>({
    queryKey: qk.governance.budgets(scopeKind, scopeId),
    queryFn: () =>
      requireClient(client).listGovernanceBudgets({
        scope_kind: scopeKind || undefined,
        scope_id: scopeId || undefined,
      }),
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useGovernanceBreakers(
  options: { session_id?: string; include_resolved?: boolean; enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const sessionId = options.session_id ?? '';
  const includeResolved = options.include_resolved ?? false;
  const hasMethod = typeof client?.listGovernanceBreakers === 'function';

  return useQuery<GovernanceBreakersResponse>({
    queryKey: qk.governance.breakers(sessionId, includeResolved),
    queryFn: () =>
      requireClient(client).listGovernanceBreakers({
        session_id: sessionId || undefined,
        include_resolved: includeResolved,
      }),
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useCreateGovernanceBudget() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<GovernanceBudgetResponse, Error, BudgetPolicyInput>({
    mutationFn: (input) => requireClient(client).createGovernanceBudget(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('governance') });
    },
  });
}

export function useUpdateGovernanceBudget() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<GovernanceBudgetResponse, Error, BudgetPolicyInput>({
    mutationFn: (input) => requireClient(client).updateGovernanceBudget(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('governance') });
    },
  });
}

export function useDeleteGovernanceBudget() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<GovernanceBudgetDeleteResponse, Error, string>({
    mutationFn: (id) => requireClient(client).deleteGovernanceBudget(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('governance') });
    },
  });
}

export function useResolveGovernanceBreaker() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<GovernanceBreakerEventResponse, Error, string>({
    mutationFn: (id) => requireClient(client).resolveGovernanceBreaker(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('governance') });
    },
  });
}
