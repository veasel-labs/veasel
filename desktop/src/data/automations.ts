import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AutomationInput,
  AutomationListResponse,
  AutomationResponse,
  AutomationRunResponse,
  AutomationRunsResponse,
} from '../lib/api';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

export function useAutomations(options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.listAutomations === 'function';

  return useQuery<AutomationListResponse>({
    queryKey: qk.automations.list(),
    queryFn: () => requireClient(client).listAutomations(),
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useAutomationRuns(id: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.listAutomationRuns === 'function';

  return useQuery<AutomationRunsResponse>({
    queryKey: qk.automations.runs(id),
    queryFn: () => requireClient(client).listAutomationRuns(id),
    enabled: client !== null && hasMethod && id.trim().length > 0 && (options.enabled ?? true),
    staleTime: 3_000,
    retry: false,
  });
}

export function useCreateAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AutomationResponse, Error, AutomationInput>({
    mutationFn: (input) => requireClient(client).createAutomation(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('automations') });
    },
  });
}

export function useUpdateAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AutomationResponse, Error, { id: string; input: AutomationInput }>({
    mutationFn: ({ id, input }) => requireClient(client).updateAutomation(id, input),
    onSuccess: async (_res, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.domain('automations') }),
        queryClient.invalidateQueries({ queryKey: qk.automations.detail(vars.id) }),
      ]);
    },
  });
}

export function useDeleteAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<{ ok: boolean; deleted?: string }, Error, string>({
    mutationFn: (id) => requireClient(client).deleteAutomation(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('automations') });
    },
  });
}

export function useRunAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AutomationRunResponse, Error, string>({
    mutationFn: (id) => requireClient(client).runAutomation(id),
    onSuccess: async (_res, id) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.domain('automations') }),
        queryClient.invalidateQueries({ queryKey: qk.automations.runs(id) }),
      ]);
    },
  });
}
