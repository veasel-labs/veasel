import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  AnalyticsSummaryResponse,
  BoardIssueCommentsResponse,
  BoardIssueDeleteResponse,
  BoardIssuePatch,
  BoardIssueResponse,
  BoardIssuesResponse,
  BoardIssueTransitionInput,
  BoardIssueTransitionResponse,
  BoardProjectWorkflow,
  BoardTriggerPreviewResponse,
  BoardWakeupsResponse,
  BoardWorkflowResponse,
  CreateBoardIssueCommentInput,
  CreateBoardIssueInput,
  ScheduleBoardIssueWakeupInput,
} from '../lib/api';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

export function useBoardIssues(options: { project_id?: string; status?: string; enabled?: boolean } = {}) {
  const { client } = useBackend();
  const projectId = options.project_id ?? '';
  const status = options.status ?? '';
  const hasMethod = typeof client?.listBoardIssues === 'function';

  return useQuery<BoardIssuesResponse>({
    queryKey: qk.board.issues(projectId, status),
    queryFn: () =>
      requireClient(client).listBoardIssues({
        project_id: projectId || undefined,
        status: status || undefined,
      }),
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useBoardIssue(id: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.getBoardIssue === 'function';

  return useQuery<BoardIssueResponse>({
    queryKey: qk.board.issue(id),
    queryFn: () => requireClient(client).getBoardIssue(id),
    enabled: client !== null && hasMethod && id.trim().length > 0 && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useBoardIssueComments(issueId: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.listBoardIssueComments === 'function';

  return useQuery<BoardIssueCommentsResponse>({
    queryKey: qk.board.comments(issueId),
    queryFn: () => requireClient(client).listBoardIssueComments(issueId),
    enabled: client !== null && hasMethod && issueId.trim().length > 0 && (options.enabled ?? true),
    staleTime: 3_000,
    retry: false,
  });
}

export function useDueBoardWakeups(projectId = '', options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.listDueBoardWakeups === 'function';

  return useQuery<BoardWakeupsResponse>({
    queryKey: qk.board.wakeups(projectId),
    queryFn: () => requireClient(client).listDueBoardWakeups({ project_id: projectId || undefined }),
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 5_000,
    retry: false,
  });
}

export function useCreateBoardIssue() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<BoardIssueResponse, Error, CreateBoardIssueInput>({
    mutationFn: (input) => requireClient(client).createBoardIssue(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('board') });
    },
  });
}

export function useUpdateBoardIssue() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<BoardIssueResponse, Error, { id: string; patch: BoardIssuePatch }>({
    mutationFn: ({ id, patch }) => requireClient(client).updateBoardIssue(id, patch),
    onSuccess: async (_res, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.domain('board') }),
        queryClient.invalidateQueries({ queryKey: qk.board.issue(vars.id) }),
      ]);
    },
  });
}

export function useDeleteBoardIssue() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<BoardIssueDeleteResponse, Error, string>({
    mutationFn: (id) => requireClient(client).deleteBoardIssue(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: qk.domain('board') });
    },
  });
}

export function useAddBoardIssueComment() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<
    ReturnType<typeof requireClient> extends infer C
      ? C extends { addBoardIssueComment: (...args: never[]) => Promise<infer R> }
        ? R
        : never
      : never,
    Error,
    { issueId: string; input: CreateBoardIssueCommentInput }
  >({
    mutationFn: ({ issueId, input }) => requireClient(client).addBoardIssueComment(issueId, input),
    onSuccess: async (_res, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.board.comments(vars.issueId) }),
        queryClient.invalidateQueries({ queryKey: qk.domain('board') }),
      ]);
    },
  });
}

export function useScheduleBoardIssueWakeup() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<BoardIssueResponse, Error, { issueId: string; input?: ScheduleBoardIssueWakeupInput }>({
    mutationFn: ({ issueId, input }) => requireClient(client).scheduleBoardIssueWakeup(issueId, input),
    onSuccess: async (_res, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.board.issue(vars.issueId) }),
        queryClient.invalidateQueries({ queryKey: qk.domain('board') }),
      ]);
    },
  });
}

export function useBoardWorkflow(projectId = '', options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.getBoardWorkflow === 'function';

  return useQuery<BoardWorkflowResponse>({
    queryKey: ['board', 'workflow', projectId],
    queryFn: () => requireClient(client).getBoardWorkflow(projectId),
    enabled: client !== null && hasMethod && projectId.trim().length > 0 && (options.enabled ?? true),
    staleTime: 30_000,
    retry: false,
  });
}

export function useUpdateBoardWorkflow() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<BoardWorkflowResponse, Error, { projectId: string; workflow: Partial<BoardProjectWorkflow> }>({
    mutationFn: ({ projectId, workflow }) => requireClient(client).updateBoardWorkflow(projectId, workflow),
    onSuccess: async (_res, vars) => {
      await queryClient.invalidateQueries({ queryKey: ['board', 'workflow', vars.projectId] });
    },
  });
}

export function useTransitionBoardIssue() {
  const { client } = useBackend();
  const queryClient = useQueryClient();

  return useMutation<BoardIssueTransitionResponse, Error, { issueId: string; input: BoardIssueTransitionInput }>({
    mutationFn: ({ issueId, input }) => requireClient(client).transitionBoardIssue(issueId, input),
    onSuccess: async (_res, vars) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.domain('board') }),
        queryClient.invalidateQueries({ queryKey: qk.board.issue(vars.issueId) }),
      ]);
    },
  });
}

export function usePreviewBoardIssueTrigger(issueId: string, body: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  const hasMethod = typeof client?.previewBoardIssueTrigger === 'function';

  return useQuery<BoardTriggerPreviewResponse>({
    queryKey: ['board', 'trigger-preview', issueId, body],
    queryFn: () => requireClient(client).previewBoardIssueTrigger(issueId, body),
    enabled:
      client !== null && hasMethod && issueId.trim().length > 0 && body.trim().length > 0 && (options.enabled ?? true),
    staleTime: 2_000,
    retry: false,
  });
}

export function useAnalyticsSummary(
  params: { project_id?: string; window?: '7d' | '30d' | string } = {},
  options: { enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const hasMethod = typeof client?.getAnalyticsSummary === 'function';
  const windowParam = params.window ?? '7d';

  return useQuery<AnalyticsSummaryResponse>({
    queryKey: ['analytics', 'summary', params.project_id ?? '', windowParam],
    queryFn: () => requireClient(client).getAnalyticsSummary({ project_id: params.project_id, window: windowParam }),
    enabled: client !== null && hasMethod && (options.enabled ?? true),
    staleTime: 15_000,
    retry: false,
  });
}
