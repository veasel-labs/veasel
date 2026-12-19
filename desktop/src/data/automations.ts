import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Automation,
  AutomationInput,
  AutomationListResponse,
  AutomationResponse,
  AutomationRunResponse,
  AutomationRunsResponse,
  AutopilotNextRunsResponse,
  AutopilotRotateSecretResponse,
} from '../lib/api';
import { ApiError } from '../lib/api/errors';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

function normalizeListResponse(res: AutomationListResponse): AutomationListResponse {
  const list = res.automations ?? res.autopilots ?? [];
  return { ok: res.ok ?? true, automations: list, autopilots: list };
}

function normalizeSingleResponse(res: AutomationResponse): {
  ok: boolean;
  automation: Automation;
  webhook_signing_key?: string;
} {
  const item = (res.automation ?? res.autopilot)!;
  return { ok: res.ok ?? true, automation: item, webhook_signing_key: res.webhook_signing_key };
}

async function withAutopilotFallback<T>(primary?: () => Promise<T>, legacy?: () => Promise<T>): Promise<T> {
  if (primary) {
    try {
      return await primary();
    } catch (err) {
      if (legacy && err instanceof ApiError && err.status === 404) {
        return legacy();
      }
      if (!legacy || (err instanceof ApiError && err.status !== 404)) {
        throw err;
      }
    }
  }
  if (legacy) return legacy();
  throw new Error('Autopilots endpoint is unavailable.');
}

export function useAutomations(options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.listAutopilots === 'function' || typeof client?.listAutomations === 'function';

  return useQuery<AutomationListResponse>({
    queryKey: qk.automations.list(),
    queryFn: async () => {
      const c = requireClient(client);
      const res = await withAutopilotFallback(
        typeof c.listAutopilots === 'function' ? () => c.listAutopilots() : undefined,
        typeof c.listAutomations === 'function' ? () => c.listAutomations() : undefined,
      );
      return normalizeListResponse(res);
    },
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useAutomationRuns(id: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.listAutopilotRuns === 'function' || typeof client?.listAutomationRuns === 'function';

  return useQuery<AutomationRunsResponse>({
    queryKey: qk.automations.runs(id),
    queryFn: async () => {
      const c = requireClient(client);
      return withAutopilotFallback(
        typeof c.listAutopilotRuns === 'function' ? () => c.listAutopilotRuns(id) : undefined,
        typeof c.listAutomationRuns === 'function' ? () => c.listAutomationRuns(id) : undefined,
      );
    },
    enabled: client !== null && hasMethod && id.trim().length > 0 && (options.enabled ?? true),
    staleTime: 3_000,
    retry: false,
  });
}

export function useAutopilotNextRuns(
  id: string,
  params: { count?: number; timezone?: string; cron_expr?: string } = {},
  options: { enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const hasMethod = typeof client?.previewAutopilotNextRuns === 'function';

  return useQuery<AutopilotNextRunsResponse>({
    queryKey: ['automations', 'next-runs', id, params.timezone ?? '', params.cron_expr ?? ''],
    queryFn: () => requireClient(client).previewAutopilotNextRuns(id, params),
    enabled: client !== null && hasMethod && id.trim().length > 0 && (options.enabled ?? true),
    staleTime: 10_000,
    retry: false,
  });
}

export function useCreateAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<{ ok: boolean; automation: Automation; webhook_signing_key?: string }, Error, AutomationInput>({
    mutationFn: async (input) => {
      const c = requireClient(client);
      const res = await withAutopilotFallback(
        typeof c.createAutopilot === 'function' ? () => c.createAutopilot(input) : undefined,
        typeof c.createAutomation === 'function' ? () => c.createAutomation(input) : undefined,
      );
      return normalizeSingleResponse(res);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('automations') });
    },
  });
}

export function useUpdateAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<{ ok: boolean; automation: Automation }, Error, { id: string; input: AutomationInput }>({
    mutationFn: async ({ id, input }) => {
      const c = requireClient(client);
      const res = await withAutopilotFallback(
        typeof c.updateAutopilot === 'function' ? () => c.updateAutopilot(id, input) : undefined,
        typeof c.updateAutomation === 'function' ? () => c.updateAutomation(id, input) : undefined,
      );
      return normalizeSingleResponse(res);
    },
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
    mutationFn: (id) => {
      const c = requireClient(client);
      return withAutopilotFallback(
        typeof c.deleteAutopilot === 'function' ? () => c.deleteAutopilot(id) : undefined,
        typeof c.deleteAutomation === 'function' ? () => c.deleteAutomation(id) : undefined,
      );
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('automations') });
    },
  });
}

export function useRunAutomation() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AutomationRunResponse, Error, string>({
    mutationFn: (id) => {
      const c = requireClient(client);
      return withAutopilotFallback(
        typeof c.runAutopilot === 'function' ? () => c.runAutopilot(id) : undefined,
        typeof c.runAutomation === 'function' ? () => c.runAutomation(id) : undefined,
      );
    },
    onSuccess: async (_res, id) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.domain('automations') }),
        queryClient.invalidateQueries({ queryKey: qk.automations.runs(id) }),
      ]);
    },
  });
}

export function useRotateAutopilotSecret() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AutopilotRotateSecretResponse, Error, string>({
    mutationFn: (id) => requireClient(client).rotateAutopilotSecret(id),
    onSuccess: async (_res, id) => {
      await queryClient.invalidateQueries({ queryKey: qk.automations.detail(id) });
    },
  });
}

export function useReplayAutopilotRun() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AutomationRunResponse, Error, { id: string; runId: string }>({
    mutationFn: ({ id, runId }) => requireClient(client).replayAutopilotRun(id, runId),
    onSuccess: async (_res, vars) => {
      await queryClient.invalidateQueries({ queryKey: qk.automations.runs(vars.id) });
    },
  });
}
