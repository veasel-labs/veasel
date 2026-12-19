import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ApiClient, ProjectGitDiffResponse, ProjectGitStatusResponse, ProjectListResponse } from '../lib/api';
import { qk } from '../lib/query/keys';
import { requireClient, useBackend } from './backend';

/** Registered project links from the canonical typed V project operation. */
export function useProjects(workspace: string, options: { enabled?: boolean } = {}) {
  const { client } = useBackend();
  return useQuery<ProjectListResponse>({
    queryKey: qk.projects.list(workspace),
    queryFn: () => requireClient(client).projects(workspace),
    enabled: client !== null && workspace.trim().length > 0 && (options.enabled ?? true),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/** Working-tree state for one registered project repository. */
export function useProjectGitStatus(
  workspace: string,
  project: string,
  repo?: string,
  options: { enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const repoKey = repo?.trim() ?? '';
  return useQuery<ProjectGitStatusResponse>({
    queryKey: [...qk.projects.gitStatus(workspace, project), repoKey],
    queryFn: () => requireClient(client).projectGitStatus(workspace, project, repoKey || undefined),
    enabled: client !== null && workspace.trim().length > 0 && project.length > 0 && (options.enabled ?? true),
    staleTime: 0,
    refetchOnMount: 'always',
  });
}

/** Unified diff for one changed file; staged=false reads working tree vs index, or merge-base compare. */
export function useProjectGitDiff(
  workspace: string,
  project: string,
  path: string,
  staged: boolean,
  repo?: string,
  scopeOrOptions: 'working' | 'merge-base' | { enabled?: boolean } = 'working',
  maybeOptions: { enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const repoKey = repo?.trim() ?? '';
  const scope = typeof scopeOrOptions === 'string' ? scopeOrOptions : 'working';
  const options = typeof scopeOrOptions === 'string' ? maybeOptions : scopeOrOptions;
  return useQuery<ProjectGitDiffResponse>({
    queryKey: [...qk.projects.gitDiff(workspace, project, path, staged), repoKey, scope],
    queryFn: () =>
      scope === 'merge-base'
        ? requireClient(client).projectGitDiff(workspace, project, path, staged, repoKey || undefined, 'merge-base')
        : requireClient(client).projectGitDiff(workspace, project, path, staged, repoKey || undefined),
    enabled:
      client !== null &&
      workspace.trim().length > 0 &&
      project.length > 0 &&
      path.length > 0 &&
      (options.enabled ?? true),
    staleTime: 0,
  });
}

function useProjectGitMutation<I>(
  workspace: string,
  project: string,
  repo: string | undefined,
  fn: (client: ApiClient, input: I) => Promise<ProjectGitStatusResponse>,
) {
  const { client } = useBackend();
  const queryClient = useQueryClient();
  const repoKey = repo?.trim() ?? '';
  return useMutation({
    // TanStack Query serializes mutations with the same scope across hook instances.
    // Stage, unstage, hunk and commit operations must not publish out-of-order snapshots.
    scope: { id: JSON.stringify(['project-git', workspace, project, repoKey]) },
    mutationFn: (input: I) => fn(requireClient(client), input),
    // The V git mutation returns the authoritative post-operation index.
    // Publish it directly: an older in-flight status read must not overwrite
    // the result and leave the Changes panel showing a stale staged count.
    onSuccess: async (result) => {
      if (!result.ok) return;
      const key = [...qk.projects.gitStatus(workspace, project), repoKey];
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<ProjectGitStatusResponse>(key, result);
    },
    onSettled: (result, error) => {
      // Refreshing derived views must not keep the mutation pending: a slow
      // diff or history read would disable every Git action after the backend
      // had already completed the operation. Successful mutations publish
      // authoritative status in onSuccess; these queries can catch up in the
      // background. Scoped mutations still serialize Git writes per project.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects', 'git-diff', workspace, project] }),
        ...(error || !result?.ok
          ? [queryClient.invalidateQueries({ queryKey: [...qk.projects.gitStatus(workspace, project), repoKey] })]
          : []),
        queryClient.invalidateQueries({ queryKey: ['projects', 'git-log', workspace, project, repoKey] }),
      ]).catch(() => undefined);
    },
  });
}

export function useProjectGitStage(workspace: string, project: string, repo?: string) {
  const normalizedRepo = repo?.trim() || undefined;
  return useProjectGitMutation(workspace, project, normalizedRepo, (client, paths: string[]) =>
    client.projectGitStage(workspace, project, paths, normalizedRepo),
  );
}

export function useProjectGitUnstage(workspace: string, project: string, repo?: string) {
  const normalizedRepo = repo?.trim() || undefined;
  return useProjectGitMutation(workspace, project, normalizedRepo, (client, paths: string[]) =>
    client.projectGitUnstage(workspace, project, paths, normalizedRepo),
  );
}

/** Recent commits of one registered project repository. */
export function useProjectGitLog(
  workspace: string,
  project: string,
  repo?: string,
  limit = 50,
  options: { enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const repoKey = repo?.trim() ?? '';
  return useQuery({
    queryKey: ['projects', 'git-log', workspace, project, repoKey, limit],
    queryFn: () => requireClient(client).projectGitLog(workspace, project, limit, repoKey || undefined),
    enabled: client !== null && workspace.trim().length > 0 && project.length > 0 && (options.enabled ?? true),
    staleTime: 0,
    refetchOnMount: 'always' as const,
  });
}

/** Full diff of one commit in the project repository. */
export function useProjectGitShow(
  workspace: string,
  project: string,
  hash: string,
  repo?: string,
  options: { enabled?: boolean } = {},
) {
  const { client } = useBackend();
  const repoKey = repo?.trim() ?? '';
  return useQuery({
    queryKey: ['projects', 'git-show', workspace, project, hash, repoKey],
    queryFn: () => requireClient(client).projectGitShow(workspace, project, hash, repoKey || undefined),
    enabled:
      client !== null &&
      workspace.trim().length > 0 &&
      project.length > 0 &&
      hash.length > 0 &&
      (options.enabled ?? true),
    staleTime: 0,
  });
}

export interface GitHunkSelection {
  path: string;
  staged: boolean;
  hunk: number;
}

export function useProjectGitStageHunk(workspace: string, project: string, repo?: string) {
  const normalizedRepo = repo?.trim() || undefined;
  return useProjectGitMutation(workspace, project, normalizedRepo, (client, input: GitHunkSelection) =>
    client.projectGitStageHunk(workspace, project, input.path, input.staged, input.hunk, normalizedRepo),
  );
}

export function useProjectGitCommit(workspace: string, project: string, repo?: string) {
  const normalizedRepo = repo?.trim() || undefined;
  return useProjectGitMutation(workspace, project, normalizedRepo, (client, message: string) =>
    client.projectGitCommit(workspace, project, message, normalizedRepo),
  );
}

/**
 * Link an existing repository folder into the workspace. The native folder
 * picker is the review step: the user chose that folder. The repository is
 * never moved or modified; only a workspace link is created.
 */
export function useLinkProject(workspace: string) {
  const { client } = useBackend();
  const queryClient = useQueryClient();
  return useMutation<{ name: string; path: string } | null, Error, void>({
    mutationKey: ['project', 'link', workspace],
    mutationFn: async () => {
      const bridge = typeof window !== 'undefined' ? window.atk : undefined;
      if (!bridge) throw new Error('Linking a folder needs the Veasel Desktop app.');
      if (!workspace) throw new Error('The workspace is still starting. Try again in a moment.');
      const selected = await bridge.projectChooseDirectory(workspace);
      if (!selected) return null;
      const envelope = await requireClient(client).sub('project', 'add', { arg: selected, workspace });
      if (!envelope.ok) throw new Error(envelope.message.split('\n')[0] || 'The folder could not be linked.');
      const name = selected.split(/[\\/]/).filter(Boolean).at(-1) ?? selected;
      return { name, path: selected };
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['projects'] }),
        queryClient.invalidateQueries({ queryKey: ['workspace'] }),
      ]),
  });
}
