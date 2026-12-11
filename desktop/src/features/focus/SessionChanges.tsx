import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useFocusBridge } from '../../data/focus';
import {
  approveWorkspaceEdit,
  getWorkspaceEdit,
  listWorkspaceEdits,
  rejectWorkspaceEdit,
  useResolvedVeaselBackendUrl,
} from '../../data/teamwork';
import type { FocusGitChange } from '../../types/focus';
import { Button } from '../../ui';
import styles from './focus.module.css';

const STATE_LABEL: Record<string, string> = {
  M: 'modified',
  A: 'added',
  D: 'deleted',
  R: 'renamed',
  C: 'copied',
  U: 'conflict',
  '?': 'untracked',
};

function describe(change: FocusGitChange): string {
  if (change.untracked) return 'untracked';
  const code = change.worktree !== ' ' ? change.worktree : change.index;
  return STATE_LABEL[code] ?? 'changed';
}

export function DiffLines({ path, diff }: { path: string; diff: string }) {
  return (
    <pre className={styles.diffPreview} aria-label={`Changes to ${path}`}>
      {diff.split('\n').map((line, index) => (
        <span
          key={index}
          data-change={
            line.startsWith('+') && !line.startsWith('+++')
              ? 'added'
              : line.startsWith('-') && !line.startsWith('---')
                ? 'removed'
                : undefined
          }
        >
          {`${line}\n`}
        </span>
      ))}
    </pre>
  );
}

/**
 * What the agent changed, read straight from the repository the session runs in (Veasel backend
 * `workspace/git/changes` and `workspace/git/diff`), plus pending `WorkspaceEditProposal`s
 * awaiting user review and explicit Approve/Reject.
 */
export function SessionChanges({ threadId }: { threadId: string }) {
  const bridge = useFocusBridge();
  const queryClient = useQueryClient();
  const baseUrl = useResolvedVeaselBackendUrl();
  const [selected, setSelected] = useState<{ path: string; staged: boolean } | null>(null);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    setSelected(null);
    setSelectedProposalId(null);
    setActionError(null);
  }, [threadId]);

  const edits = useQuery({
    queryKey: ['workspace-edits', threadId],
    queryFn: () => listWorkspaceEdits(threadId, { baseUrl }),
    enabled: Boolean(baseUrl),
    staleTime: 0,
    retry: false,
  });

  const pendingProposals = (edits.data ?? []).filter((edit) => edit.status === 'pending');
  const activeProposal = pendingProposals.find((edit) => edit.id === selectedProposalId) ?? null;

  const proposalDetail = useQuery({
    queryKey: ['workspace-edits', threadId, 'detail', activeProposal?.id ?? ''],
    queryFn: () => getWorkspaceEdit(threadId, activeProposal!.id, { baseUrl }),
    enabled: Boolean(baseUrl && activeProposal),
    staleTime: 0,
    retry: false,
  });

  const invalidateEditsAndGit = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['workspace-edits', threadId] }),
      queryClient.invalidateQueries({ queryKey: ['focus', 'git', threadId] }),
    ]);
  };

  const approveMutation = useMutation({
    mutationFn: (editId: string) => approveWorkspaceEdit(threadId, editId, { baseUrl }),
    onSuccess: async () => {
      setActionError(null);
      setSelectedProposalId(null);
      await invalidateEditsAndGit();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (editId: string) => rejectWorkspaceEdit(threadId, editId, { baseUrl }),
    onSuccess: async () => {
      setActionError(null);
      setSelectedProposalId(null);
      await invalidateEditsAndGit();
    },
    onError: (err) => {
      setActionError(err instanceof Error ? err.message : String(err));
    },
  });

  const changes = useQuery({
    queryKey: ['focus', 'git', threadId, 'changes'],
    queryFn: async () => {
      const result = await bridge?.gitChanges(threadId);
      if (!result) throw new Error('Sessions run inside the Veasel Desktop app.');
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    enabled: bridge !== undefined,
    staleTime: 0,
    retry: false,
  });
  const first = changes.data?.changes[0];
  const active = selected ?? (first ? { path: first.path, staged: changeStaged(first) } : null);
  const diff = useQuery({
    queryKey: ['focus', 'git', threadId, 'diff', active?.path ?? '', active?.staged ?? false],
    queryFn: async () => {
      const result = await bridge?.gitDiff(threadId, active?.path ?? '', active?.staged ?? false);
      if (!result) throw new Error('Sessions run inside the Veasel Desktop app.');
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    enabled:
      bridge !== undefined &&
      active !== null &&
      !(changes.data?.changes.find((c) => c.path === active.path)?.untracked ?? false),
    staleTime: 0,
    retry: false,
  });

  const pendingSection =
    pendingProposals.length > 0 ? (
      <section className={styles.proposalsSection} aria-label="Pending proposals">
        <div className={styles.proposalsHeader}>
          <h2 className={styles.threadGroup}>Pending proposals ({pendingProposals.length})</h2>
        </div>
        <ul className={styles.proposalsList}>
          {pendingProposals.map((proposal) => (
            <li key={proposal.id}>
              <button
                type="button"
                className={styles.thread}
                aria-pressed={activeProposal?.id === proposal.id}
                onClick={() => {
                  setActionError(null);
                  setSelectedProposalId(proposal.id);
                }}
              >
                <span className={styles.threadLamp} data-pending="true" aria-hidden="true" />
                <span className={styles.threadTitle}>{proposal.path}</span>
                <span className={styles.threadMeta}>{proposal.status}</span>
              </button>
            </li>
          ))}
        </ul>
        {actionError ? (
          <p className={styles.proposalError} role="alert">
            {actionError}
          </p>
        ) : null}
        {activeProposal ? (
          <div className={styles.proposalDetail}>
            {proposalDetail.isPending ? (
              <p className={styles.quiet} role="status">
                Loading proposal diff…
              </p>
            ) : proposalDetail.isError ? (
              <p className={styles.proposalError} role="alert">
                {proposalDetail.error instanceof Error ? proposalDetail.error.message : String(proposalDetail.error)}
              </p>
            ) : proposalDetail.data ? (
              <>
                <DiffLines path={proposalDetail.data.path} diff={proposalDetail.data.diff || '(no textual changes)'} />
                <div className={styles.proposalActions}>
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={approveMutation.isPending || rejectMutation.isPending}
                    busy={approveMutation.isPending}
                    busyLabel="Approving…"
                    onClick={() => approveMutation.mutate(activeProposal.id)}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    disabled={approveMutation.isPending || rejectMutation.isPending}
                    busy={rejectMutation.isPending}
                    busyLabel="Rejecting…"
                    onClick={() => rejectMutation.mutate(activeProposal.id)}
                  >
                    Reject
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        ) : (
          <p className={styles.quiet}>Select a proposal to review its diff before approving or rejecting.</p>
        )}
      </section>
    ) : null;

  if (changes.isPending && pendingProposals.length === 0)
    return (
      <p className={styles.quiet} role="status">
        Reading working tree…
      </p>
    );

  if (changes.isError && pendingProposals.length === 0) {
    return (
      <p className={styles.quiet} role="alert">
        {changes.error.message}
      </p>
    );
  }

  const gitChanges = changes.data?.changes ?? [];
  if (gitChanges.length === 0) {
    return (
      <>
        {pendingSection}
        <p className={styles.quiet} role="status">
          No changes{changes.data?.branch ? ` on ${changes.data.branch}` : ''}.
        </p>
      </>
    );
  }

  const activeEntry = active ? gitChanges.find((entry) => entry.path === active.path) : undefined;
  return (
    <>
      {pendingSection}
      <section aria-label="Changes">
        <h2 className={styles.threadGroup}>Changes{changes.data?.branch ? ` on ${changes.data.branch}` : ''}</h2>
        <ul>
          {gitChanges.map((change) => (
            <li key={`${change.index}${change.worktree}${change.path}`}>
              <button
                type="button"
                className={styles.thread}
                aria-pressed={active?.path === change.path}
                onClick={() => setSelected({ path: change.path, staged: change.worktree === ' ' })}
              >
                <span className={styles.threadTitle}>{change.path}</span>
                <span className={styles.threadMeta}>{describe(change)}</span>
              </button>
            </li>
          ))}
        </ul>
        {changes.data?.truncated ? <p className={styles.toolNote}>Only the first changes are listed.</p> : null}
        {active && activeEntry?.untracked ? (
          <p className={styles.quiet}>{active.path} is a new file that git does not track yet.</p>
        ) : null}
        {diff.isError ? (
          <p className={styles.quiet} role="alert">
            {diff.error.message}
          </p>
        ) : null}
        {diff.data && active ? <DiffLines path={active.path} diff={diff.data.diff || '(no textual changes)'} /> : null}
      </section>
    </>
  );
}

function changeStaged(change: FocusGitChange): boolean {
  return change.worktree === ' ';
}
