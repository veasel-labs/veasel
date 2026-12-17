import { useQuery } from '@tanstack/react-query';
import {
  type ArtifactListResponse,
  type AttentionListResponse,
  type FeedbackDetailResponse,
  type FeedbackListResponse,
  type PairedDevice,
  type ProjectResponse,
  type UniversalProject,
  type YouTubeDiagnostics,
} from '../lib/api';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

export function useUniversalProjects(workspace = '', options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  return useQuery<{ ok: boolean; workspace?: string; projects: UniversalProject[] }>({
    queryKey: qk.projects.list(workspace),
    queryFn: async () => {
      const res = await requireClient(client).projects(workspace || undefined);
      return {
        ok: res.ok,
        workspace: res.workspace,
        projects: (res.projects ?? []).map((entry) => ({
          id: entry.id || entry.name,
          kind: entry.kind || 'engineering',
          repositories: entry.repositories ?? [],
          directories: entry.directories ?? (entry.target ? [entry.target] : []),
          websites: entry.websites ?? [],
          social_accounts: entry.social_accounts ?? [],
          knowledge_paths: entry.knowledge_paths ?? [],
          goal_ids: entry.goal_ids ?? [],
          intent_ids: entry.intent_ids ?? [],
          person_ids: entry.person_ids ?? [],
          public_visibility: entry.public_visibility ?? 'private',
          social_enabled: entry.social_enabled ?? false,
          permission_scope: entry.permission_scope ?? [],
          updated_at: entry.updated_at ?? '',
          ...entry,
        })),
      };
    },
    enabled: client !== null && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useProjectDetail(id: string, workspace = '') {
  const { client } = useBackend();
  return useQuery<ProjectResponse>({
    queryKey: qk.projects.detail(id, workspace),
    queryFn: () => requireClient(client).getProject(id, workspace || undefined),
    enabled: client !== null && id.trim().length > 0,
    staleTime: 5_000,
    retry: false,
  });
}

export function useProjectArtifacts(projectId: string, options: { kind?: string; q?: string } = {}) {
  const { client } = useBackend();
  const kind = options.kind ?? '';
  const q = options.q ?? '';
  return useQuery<ArtifactListResponse>({
    queryKey: qk.artifacts.list(projectId, kind, q),
    queryFn: () =>
      requireClient(client).listProjectArtifacts(projectId, {
        kind: kind || undefined,
        q: q || undefined,
      }),
    enabled: client !== null && projectId.trim().length > 0,
    staleTime: 5_000,
    retry: false,
  });
}

export function useAttentionFeed(options: { project_id?: string; kind?: string; status?: string } = {}) {
  const { client } = useBackend();
  const projectId = options.project_id ?? '';
  const kind = options.kind ?? '';
  const status = options.status ?? 'pending';
  return useQuery<AttentionListResponse>({
    queryKey: qk.attention.list(projectId, kind, status),
    queryFn: () =>
      requireClient(client).listAttention({
        project_id: projectId || undefined,
        kind: kind || undefined,
        status,
      }),
    enabled: client !== null,
    staleTime: 5_000,
    retry: false,
  });
}

export function useFeedbackList(options: { project_id?: string; status?: string } = {}) {
  const { client } = useBackend();
  const projectId = options.project_id ?? '';
  const status = options.status ?? '';
  return useQuery<FeedbackListResponse>({
    queryKey: qk.feedback.list(projectId, status),
    queryFn: () =>
      requireClient(client).listFeedback({
        project_id: projectId || undefined,
        status: status || undefined,
      }),
    enabled: client !== null,
    staleTime: 5_000,
    retry: false,
  });
}

export function useFeedbackDetail(id: string) {
  const { client } = useBackend();
  return useQuery<FeedbackDetailResponse>({
    queryKey: qk.feedback.detail(id),
    queryFn: () => requireClient(client).getFeedback(id),
    enabled: client !== null && id.trim().length > 0,
    retry: false,
  });
}

export function useYouTubeDiagnostics(accountId: string) {
  const { client } = useBackend();
  return useQuery<YouTubeDiagnostics>({
    queryKey: qk.social.youtubeDiagnostics(accountId),
    queryFn: () => requireClient(client).getYouTubeAccountDiagnostics(accountId),
    enabled: client !== null && accountId.trim().length > 0,
    retry: false,
  });
}

export function useMobileDevices() {
  const { client } = useBackend();
  return useQuery<PairedDevice[]>({
    queryKey: qk.mobile.devices(),
    queryFn: () => requireClient(client).listMobileDevices(),
    enabled: client !== null,
    staleTime: 10_000,
    retry: false,
  });
}
