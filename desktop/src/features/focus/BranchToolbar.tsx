import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useFocusBridge } from '../../data/focus';
import type { FocusGitChanges, FocusGitWorktree, FocusThread } from '../../types/focus';
import { PixelIcon } from '../../ui';
import styles from './focus.module.css';

export interface ResolvedBranchEnvironment {
  readonly repoLabel: string;
  readonly envMode: 'local' | 'worktree';
  readonly isGitRepo: boolean;
  readonly branch: string;
  readonly changeCount: number;
  readonly truncated: boolean;
  readonly worktrees: readonly FocusGitWorktree[];
  readonly activeWorktree: FocusGitWorktree | null;
}

function normalizePath(value: string): string {
  return value.replaceAll('\\', '/').replace(/\/+$/, '');
}

function basename(value: string): string {
  const parts = normalizePath(value).split('/').filter(Boolean);
  return parts.at(-1) ?? value;
}

export function resolveBranchEnvironment(input: {
  thread: Pick<FocusThread, 'cwd' | 'projectName'>;
  gitChanges?: FocusGitChanges | null;
  gitError?: string | null;
  worktrees?: readonly FocusGitWorktree[] | null;
}): ResolvedBranchEnvironment {
  const normalizedCwd = normalizePath(input.thread.cwd);
  const worktrees = input.worktrees ?? [];
  const activeWorktree = worktrees.find((entry) => normalizePath(entry.path) === normalizedCwd) ?? null;
  const envMode: 'local' | 'worktree' = activeWorktree && !activeWorktree.is_main ? 'worktree' : 'local';
  const branch =
    input.gitChanges?.branch || activeWorktree?.branch || (activeWorktree?.head ? activeWorktree.head.slice(0, 7) : '');
  const isGitRepo = Boolean(input.gitChanges) || worktrees.length > 0 || !input.gitError;

  return {
    repoLabel: input.thread.projectName ?? (basename(input.thread.cwd) || 'Workspace'),
    envMode,
    isGitRepo,
    branch,
    changeCount: input.gitChanges?.changes.length ?? 0,
    truncated: input.gitChanges?.truncated ?? false,
    worktrees,
    activeWorktree,
  };
}

export function BranchToolbar({
  thread,
  onOpenChanges,
  onOpenFind,
}: {
  thread: FocusThread;
  onOpenChanges: () => void;
  onOpenFind: () => void;
}) {
  const bridge = useFocusBridge();
  const [worktreesOpen, setWorktreesOpen] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const worktreeWrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setWorktreesOpen(false);
    setCopiedValue(null);
  }, [thread.id]);

  useEffect(() => {
    if (!worktreesOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (worktreeWrapRef.current && !worktreeWrapRef.current.contains(event.target as Node)) {
        setWorktreesOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f')) {
        setWorktreesOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [worktreesOpen]);

  useEffect(() => () => void (copyTimer.current && clearTimeout(copyTimer.current)), []);

  const changesQuery = useQuery({
    queryKey: ['focus', 'git', thread.id, 'changes'],
    queryFn: async () => {
      const result = await bridge?.gitChanges(thread.id);
      if (!result) throw new Error('Unavailable');
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    enabled: bridge !== undefined,
    staleTime: 10_000,
    retry: false,
  });

  const hasWorktreeBridge = typeof bridge?.gitWorktrees === 'function';
  const worktreesQuery = useQuery({
    queryKey: ['focus', 'git', thread.id, 'worktrees'],
    queryFn: async () => {
      const result = await bridge?.gitWorktrees?.(thread.id);
      if (!result) return { worktrees: [] };
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    enabled: hasWorktreeBridge,
    staleTime: 30_000,
    retry: false,
  });

  const env = resolveBranchEnvironment({
    thread,
    gitChanges: changesQuery.data ?? null,
    gitError: changesQuery.error instanceof Error ? changesQuery.error.message : null,
    worktrees: worktreesQuery.data?.worktrees ?? null,
  });

  const copyPath = (value: string, label: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    void navigator.clipboard.writeText(value).then(
      () => {
        setCopiedValue(label);
        if (copyTimer.current) clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopiedValue(null), 2_000);
      },
      () => undefined,
    );
  };

  const changeLabel = env.changeCount > 0 ? `${env.changeCount}${env.truncated ? '+' : ''} changes` : 'Clean';

  return (
    <div className={styles.branchToolbar} role="region" aria-label="Thread environment">
      <div className={styles.branchStripMain}>
        <button
          type="button"
          className={styles.branchPillButton}
          onClick={() => copyPath(thread.cwd, 'workspace')}
          title={`${thread.cwd} — Copy workspace path`}
        >
          <PixelIcon name="projects" size={12} />
          <span className={styles.branchRepo}>{env.repoLabel}</span>
          {copiedValue === 'workspace' ? <span className={styles.branchCopied}>Copied</span> : null}
        </button>

        <span
          className={styles.envModeBadge}
          data-mode={env.envMode}
          title={env.envMode === 'worktree' ? `Linked worktree at ${thread.cwd}` : `Local checkout at ${thread.cwd}`}
        >
          {env.envMode === 'worktree' ? 'Worktree' : 'Local'}
        </span>

        {env.isGitRepo && env.branch ? (
          <span className={styles.branchNamePill} title={`Current branch: ${env.branch}`}>
            <PixelIcon name="branch" size={12} />
            <span>{env.branch}</span>
          </span>
        ) : !env.isGitRepo ? (
          <span className={styles.branchMutedPill} title="Directory is not a git repository">
            Folder
          </span>
        ) : null}

        {env.worktrees.length > 1 ? (
          <div ref={worktreeWrapRef} className={styles.worktreePickerWrap}>
            <button
              type="button"
              className={styles.branchPillButton}
              aria-expanded={worktreesOpen}
              onClick={() => setWorktreesOpen((open) => !open)}
              title="Inspect linked git worktrees"
            >
              <span>Worktrees ({env.worktrees.length})</span>
            </button>
            {worktreesOpen ? (
              <div className={styles.worktreePopover} role="region" aria-label="Linked worktrees">
                <ul className={styles.worktreeList}>
                  {env.worktrees.map((wt) => {
                    const isActive = normalizePath(wt.path) === normalizePath(thread.cwd);
                    return (
                      <li key={wt.path} className={styles.worktreeItem} data-active={isActive || undefined}>
                        <div className={styles.worktreeItemInfo}>
                          <span className={styles.worktreeItemBranch}>
                            {wt.branch || wt.head?.slice(0, 7) || 'detached'}
                            {wt.is_main ? ' (main)' : ''}
                            {isActive ? ' · active' : ''}
                          </span>
                          <span className={styles.worktreeItemPath} title={wt.path}>
                            {wt.path}
                          </span>
                        </div>
                        <button
                          type="button"
                          className={styles.branchMiniAction}
                          onClick={() => copyPath(wt.path, wt.path)}
                        >
                          {copiedValue === wt.path ? 'Copied' : 'Copy'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className={styles.branchStripActions}>
        {env.isGitRepo && changesQuery.isSuccess ? (
          <button
            type="button"
            className={styles.branchPillButton}
            data-dirty={env.changeCount > 0 || undefined}
            onClick={onOpenChanges}
            title="Open Working tree changes"
          >
            <span className={styles.branchDirtyDot} aria-hidden="true" />
            <span>{changeLabel}</span>
          </button>
        ) : null}
        <button
          type="button"
          className={styles.branchPillButton}
          onClick={() => {
            setWorktreesOpen(false);
            onOpenFind();
          }}
          title="Find in conversation (Ctrl+F)"
        >
          <PixelIcon name="search" size={12} />
          <span>Find</span>
        </button>
      </div>
    </div>
  );
}
