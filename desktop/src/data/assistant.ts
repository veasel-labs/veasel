import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  isAssistantTurnAccepted,
  type AssistantActivityPage,
  type AssistantManifestSyncResponse,
  type AssistantResetResponse,
  type AssistantSendMessageInput,
  type AssistantSendMessageResponse,
  type AssistantSessionResponse,
  type AssistantStateResponse,
  type CleanSlateManifest,
} from '../lib/api';
import { requireClient, useBackend } from './backend';

export const OPEN_ASSISTANT_DRAWER_EVENT = 'veasel:open-assistant-drawer';
export const CLOSE_ASSISTANT_DRAWER_EVENT = 'veasel:close-assistant-drawer';
export const TOGGLE_ASSISTANT_DRAWER_EVENT = 'veasel:toggle-assistant-drawer';

export interface OpenAssistantDrawerDetail {
  prompt?: string;
}

export function openAssistantDrawer(prompt?: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<OpenAssistantDrawerDetail>(OPEN_ASSISTANT_DRAWER_EVENT, { detail: { prompt } }));
}

export function closeAssistantDrawer(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(CLOSE_ASSISTANT_DRAWER_EVENT));
}

export function toggleAssistantDrawer(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(TOGGLE_ASSISTANT_DRAWER_EVENT));
}

export const assistantKeys = {
  all: ['assistant'] as const,
  session: () => ['assistant', 'session'] as const,
  state: () => ['assistant', 'state'] as const,
  activity: (sessionId: string) => ['assistant', 'activity', sessionId] as const,
  manifest: () => ['assistant', 'manifest'] as const,
};

export function invalidateAssistantDomainQueries(queryClient: QueryClient): Promise<void[]> {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: assistantKeys.all }),
    queryClient.invalidateQueries({ queryKey: ['projects'] }),
    queryClient.invalidateQueries({ queryKey: ['sessions'] }),
    queryClient.invalidateQueries({ queryKey: ['studios'] }),
    queryClient.invalidateQueries({ queryKey: ['attention'] }),
    queryClient.invalidateQueries({ queryKey: ['intents'] }),
    queryClient.invalidateQueries({ queryKey: ['presets'] }),
    queryClient.invalidateQueries({ queryKey: ['automations'] }),
    queryClient.invalidateQueries({ queryKey: ['board'] }),
    queryClient.invalidateQueries({ queryKey: ['governance'] }),
    queryClient.invalidateQueries({ queryKey: ['config'] }),
    queryClient.invalidateQueries({ queryKey: ['providers'] }),
    queryClient.invalidateQueries({ queryKey: ['models'] }),
    queryClient.invalidateQueries({ queryKey: ['veasel', 'project-memories'] }),
    queryClient.invalidateQueries({ queryKey: ['social'] }),
  ]);
}

export function useAssistantSession(options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  return useQuery<AssistantSessionResponse>({
    queryKey: assistantKeys.session(),
    queryFn: () => requireClient(client).getAssistantSession(),
    enabled: client !== null && (options.enabled ?? true),
    staleTime: 2_000,
    retry: false,
  });
}

export function useAssistantState(options: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const { client } = useBackend();
  return useQuery<AssistantStateResponse>({
    queryKey: assistantKeys.state(),
    queryFn: () => requireClient(client).getAssistantState(),
    enabled: client !== null && (options.enabled ?? true),
    staleTime: 2_000,
    refetchInterval: options.refetchInterval,
    retry: false,
  });
}

export function useAssistantActivity(sessionId: string | undefined, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  return useQuery<AssistantActivityPage>({
    queryKey: assistantKeys.activity(sessionId ?? ''),
    queryFn: async () => {
      const api = requireClient(client);
      if (typeof api.listAssistantActivity !== 'function') {
        return { ok: true, session_id: sessionId ?? '', items: [], has_more: false, total_in_page: 0 };
      }
      return api.listAssistantActivity(sessionId!, 60);
    },
    enabled: client !== null && Boolean(sessionId) && (options.enabled ?? true),
    staleTime: 2_000,
    retry: false,
  });
}

export function useAssistantManifestSummary(options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  return useQuery<CleanSlateManifest | null>({
    queryKey: assistantKeys.manifest(),
    queryFn: async () => {
      const api = requireClient(client);
      if (typeof api.exportManifest !== 'function') return null;
      return api.exportManifest();
    },
    enabled: client !== null && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useSendAssistantMessage() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantSendMessageResponse, Error, AssistantSendMessageInput & { preferAsync?: boolean }>({
    mutationFn: async ({ preferAsync, ...input }) => {
      const api = requireClient(client);
      const useAsync =
        preferAsync !== undefined
          ? preferAsync
          : typeof EventSource !== 'undefined' && !input.content.trim().startsWith('/');
      return api.sendAssistantMessage(input, { preferAsync: useAsync });
    },
    onSuccess: async (result) => {
      if (!isAssistantTurnAccepted(result)) {
        queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(), (prev) => {
          if (!prev) return prev;
          const seen = new Set(prev.messages.map((m) => m.id));
          const merged = [...prev.messages];
          for (const msg of result.messages ?? []) {
            if (!seen.has(msg.id)) {
              seen.add(msg.id);
              merged.push(msg);
            }
          }
          return { ...prev, messages: merged };
        });
        await invalidateAssistantDomainQueries(queryClient);
      }
    },
  });
}

export function useResetAssistantSession() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantResetResponse, Error, void>({
    mutationFn: () => requireClient(client).resetAssistantSession(),
    onSuccess: async (result) => {
      queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(), (prev) =>
        prev
          ? {
              ...prev,
              session: result.session,
              messages: [],
            }
          : prev,
      );
      await invalidateAssistantDomainQueries(queryClient);
    },
  });
}

export function useSyncAssistantManifest() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantManifestSyncResponse, Error, void>({
    mutationFn: () => requireClient(client).syncAssistantManifest(),
    onSuccess: async () => {
      await invalidateAssistantDomainQueries(queryClient);
    },
  });
}
