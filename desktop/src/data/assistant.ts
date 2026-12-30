import { useCallback, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  isAssistantTurnAccepted,
  type AssistantActivityPage,
  type AssistantCreateSessionInput,
  type AssistantDeleteSessionResponse,
  type AssistantManifestSyncResponse,
  type AssistantRenameSessionResponse,
  type AssistantResetResponse,
  type AssistantSendMessageInput,
  type AssistantSendMessageResponse,
  type AssistantSession,
  type AssistantSessionResponse,
  type AssistantSessionsListResponse,
  type AssistantStateResponse,
  type CleanSlateManifest,
  type SessionPreferencesPatchInput,
} from '../lib/api';
import { requireClient, useBackend } from './backend';

export const OPEN_ASSISTANT_DRAWER_EVENT = 'veasel:open-assistant-drawer';
export const CLOSE_ASSISTANT_DRAWER_EVENT = 'veasel:close-assistant-drawer';
export const TOGGLE_ASSISTANT_DRAWER_EVENT = 'veasel:toggle-assistant-drawer';
export const OPEN_GUIDED_SETUP_EVENT = 'veasel:open-guided-setup';

const ACTIVE_SESSION_STORAGE_KEY = 'veasel.assistant.activeSessionId';
const ACTIVE_SESSION_CHANGE_EVENT = 'veasel:assistant-active-session-change';

export interface OpenAssistantDrawerDetail {
  prompt?: string;
  newChat?: boolean;
  sessionId?: string;
}

export function openAssistantDrawer(input?: string | OpenAssistantDrawerDetail): void {
  if (typeof window === 'undefined') return;
  const detail: OpenAssistantDrawerDetail = typeof input === 'string' ? { prompt: input } : input ? { ...input } : {};
  window.dispatchEvent(new CustomEvent<OpenAssistantDrawerDetail>(OPEN_ASSISTANT_DRAWER_EVENT, { detail }));
}

export function closeAssistantDrawer(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(CLOSE_ASSISTANT_DRAWER_EVENT));
}

export function toggleAssistantDrawer(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(TOGGLE_ASSISTANT_DRAWER_EVENT));
}

export function openGuidedSetup(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(OPEN_GUIDED_SETUP_EVENT));
}

export function readActiveAssistantSessionId(): string | undefined {
  try {
    if (typeof window === 'undefined') return undefined;
    const raw = window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY)?.trim();
    return raw || undefined;
  } catch {
    return undefined;
  }
}

export function writeActiveAssistantSessionId(sessionId: string | undefined): void {
  try {
    if (typeof window === 'undefined') return;
    if (sessionId && sessionId.trim()) {
      window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, sessionId.trim());
    } else {
      window.localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
    }
    window.dispatchEvent(new Event(ACTIVE_SESSION_CHANGE_EVENT));
  } catch {
    // localStorage unavailable
  }
}

function subscribeActiveSession(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onChange = () => onStoreChange();
  window.addEventListener(ACTIVE_SESSION_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(ACTIVE_SESSION_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

export function useActiveAssistantSessionId(): [string | undefined, (sessionId: string | undefined) => void] {
  const sessionId = useSyncExternalStore(subscribeActiveSession, readActiveAssistantSessionId, () => undefined);
  const setSessionId = useCallback((nextId: string | undefined) => {
    writeActiveAssistantSessionId(nextId);
  }, []);
  return [sessionId, setSessionId];
}

export const assistantKeys = {
  all: ['assistant'] as const,
  sessions: () => ['assistant', 'sessions'] as const,
  session: (sessionId?: string) =>
    sessionId ? (['assistant', 'session', sessionId] as const) : (['assistant', 'session'] as const),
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

function synthesizeSessionsList(fallback: AssistantSessionResponse): AssistantSessionsListResponse {
  const s = fallback.session;
  const lastTurn = fallback.messages.at(-1);
  return {
    ok: fallback.ok,
    active_session_id: s.id,
    state: fallback.state,
    sessions: [
      {
        id: s.id,
        title: s.title || 'Veasel Management Assistant',
        message_count: fallback.messages.length,
        created_at: s.created_at,
        updated_at: lastTurn?.created_at || s.created_at,
        preferred_provider: s.preferred_provider,
        preferred_model: s.preferred_model,
        permission_mode: s.permission_mode,
        active_turn: false,
      },
    ],
  };
}

export function useAssistantSessions(options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasSessionApi = Boolean(
    client && (typeof client.listAssistantSessions === 'function' || typeof client.getAssistantSession === 'function'),
  );
  return useQuery<AssistantSessionsListResponse>({
    queryKey: assistantKeys.sessions(),
    queryFn: async () => {
      const api = requireClient(client);
      if (typeof api.listAssistantSessions === 'function') {
        try {
          const listed = await api.listAssistantSessions();
          if (listed && Array.isArray(listed.sessions)) {
            return listed;
          }
        } catch {
          // Graceful fallback when an older backend or test mock does not implement /v1/assistant/sessions.
        }
      }
      const fallback = await api.getAssistantSession();
      return synthesizeSessionsList(fallback);
    },
    enabled: hasSessionApi && (options.enabled ?? true),
    staleTime: 2_000,
    retry: false,
  });
}

export function useAssistantSession(sessionId?: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasSessionApi = Boolean(client && typeof client.getAssistantSession === 'function');
  return useQuery<AssistantSessionResponse>({
    queryKey: assistantKeys.session(sessionId),
    queryFn: () => {
      const api = requireClient(client);
      return sessionId ? api.getAssistantSession(sessionId) : api.getAssistantSession();
    },
    enabled: hasSessionApi && (options.enabled ?? true),
    staleTime: 2_000,
    retry: false,
  });
}

export function useAssistantState(options: { enabled?: boolean; refetchInterval?: number | false } = {}) {
  const { client } = useBackend();
  const hasStateApi = Boolean(client && typeof client.getAssistantState === 'function');
  return useQuery<AssistantStateResponse>({
    queryKey: assistantKeys.state(),
    queryFn: () => requireClient(client).getAssistantState(),
    enabled: hasStateApi && (options.enabled ?? true),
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

export function useCreateAssistantSession() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantSessionResponse, Error, AssistantCreateSessionInput | undefined>({
    mutationFn: async (input) => {
      const api = requireClient(client);
      if (typeof api.createAssistantSession === 'function') {
        return api.createAssistantSession(input ?? {});
      }
      const reset = await api.resetAssistantSession();
      const stateRes = typeof api.getAssistantState === 'function' ? await api.getAssistantState() : undefined;
      return {
        ok: reset.ok,
        session: reset.session,
        messages: [],
        state: stateRes?.state as AssistantSessionResponse['state'],
      };
    },
    onSuccess: async (result) => {
      writeActiveAssistantSessionId(result.session.id);
      queryClient.setQueryData<AssistantSessionResponse>(assistantKeys.session(result.session.id), result);
      queryClient.setQueryData<AssistantSessionResponse>(assistantKeys.session(), result);
      await queryClient.invalidateQueries({ queryKey: assistantKeys.sessions() });
      await queryClient.invalidateQueries({ queryKey: assistantKeys.state() });
    },
  });
}

export function useRenameAssistantSession() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantRenameSessionResponse, Error, { id: string; title: string }>({
    mutationFn: ({ id, title }) => requireClient(client).renameAssistantSession(id, title),
    onSuccess: async (result, variables) => {
      queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(variables.id), (prev) =>
        prev ? { ...prev, session: result.session } : prev,
      );
      queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(), (prev) =>
        prev && prev.session.id === variables.id ? { ...prev, session: result.session } : prev,
      );
      await queryClient.invalidateQueries({ queryKey: assistantKeys.sessions() });
    },
  });
}

export function useDeleteAssistantSession() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantDeleteSessionResponse, Error, string>({
    mutationFn: (id) => requireClient(client).deleteAssistantSession(id),
    onSuccess: async (_result, id) => {
      if (readActiveAssistantSessionId() === id) {
        writeActiveAssistantSessionId(undefined);
      }
      queryClient.removeQueries({ queryKey: assistantKeys.session(id) });
      await queryClient.invalidateQueries({ queryKey: assistantKeys.all });
    },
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
    onSuccess: async (result, variables) => {
      if (!isAssistantTurnAccepted(result)) {
        const updateSessionCache = (prev: AssistantSessionResponse | undefined) => {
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
        };
        if (variables.session_id) {
          queryClient.setQueryData<AssistantSessionResponse | undefined>(
            assistantKeys.session(variables.session_id),
            updateSessionCache,
          );
        }
        queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(), updateSessionCache);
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
      writeActiveAssistantSessionId(result.session.id);
      const updateReset = (prev: AssistantSessionResponse | undefined) =>
        prev
          ? {
              ...prev,
              session: result.session,
              messages: [],
            }
          : prev;
      queryClient.setQueryData<AssistantSessionResponse | undefined>(
        assistantKeys.session(result.session.id),
        updateReset,
      );
      queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(), updateReset);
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

export function useUpdateAssistantSessionPrefs() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<AssistantSession, Error, { id: string } & SessionPreferencesPatchInput>({
    mutationFn: async ({ id, ...patch }) => {
      const api = requireClient(client);
      if (typeof api.updateSessionPreferences === 'function') {
        return api.updateSessionPreferences(id, patch);
      }
      const base = api.url ?? '';
      const response = await fetch(`${base}/api/v1/sessions/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json', 'x-atk-desktop': '1' },
        body: JSON.stringify(patch),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `HTTP ${response.status}`);
      }
      return (await response.json()) as AssistantSession;
    },
    onSuccess: async (updated, variables) => {
      const mergeSession = (prev: AssistantSessionResponse | undefined): AssistantSessionResponse | undefined =>
        prev ? { ...prev, session: { ...prev.session, ...updated } } : prev;
      queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(variables.id), mergeSession);
      queryClient.setQueryData<AssistantSessionResponse | undefined>(assistantKeys.session(), (prev) =>
        prev && prev.session.id === variables.id ? mergeSession(prev) : prev,
      );
      await queryClient.invalidateQueries({ queryKey: assistantKeys.sessions() });
      await queryClient.invalidateQueries({ queryKey: assistantKeys.state() });
    },
  });
}
