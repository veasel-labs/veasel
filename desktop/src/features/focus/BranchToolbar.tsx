import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useFocusBridge, useOptionalFocusStore } from '../../data/focus';
import type {
  FocusGitChanges,
  FocusGitWorktree,
  FocusProjectRepo,
  FocusThread,
  FocusWorktreeAdminEntry,
} from '../../types/focus';
import { Button, Dialog, PixelIcon, StatusBadge } from '../../ui';
import styles from './focus.module.css';
import parityStyles from './focusParity.module.css';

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

function parentDir(value: string): string {
  const norm = normalizePath(value);
  const idx = norm.lastIndexOf('/');
  if (idx <= 0) return norm.startsWith('/') ? '/' : '.';
  return norm.slice(0, idx);
}

export function sanitizeBranchForPath(branch: string): string {
  return branch
    .trim()
    .replace(/[/\\]+/g, '-')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

export function defaultWorktreePath(cwd: string, branch: string): string {
  const base = basename(cwd) || 'workspace';
  const parent = parentDir(cwd);
  const suffix = sanitizeBranchForPath(branch) || 'worktree';
  const prefix = parent === '/' ? '' : parent;
  return `${prefix}/${base}-${suffix}`;
}

export function validateGitBranchName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Branch name is required.';
  if (trimmed.length > 200) return 'Branch name is too long (max 200 characters).';
  if (
    trimmed.startsWith('-') ||
    trimmed.startsWith('.') ||
    trimmed.endsWith('.') ||
    trimmed.endsWith('/') ||
    trimmed.includes('..') ||
    trimmed.includes('\\') ||
    trimmed.includes(' ') ||
    trimmed.includes('\t') ||
    trimmed.includes('\n') ||
    trimmed.includes('\0') ||
    trimmed.includes('@{') ||
    trimmed.includes('~') ||
    trimmed.includes('^') ||
    trimmed.includes(':') ||
    trimmed.includes('?') ||
    trimmed.includes('*') ||
    trimmed.includes('[')
  ) {
    return 'Invalid git branch name.';
  }
  for (const ch of trimmed) {
    if (!/[A-Za-z0-9_\-/.+]/.test(ch)) {
      return 'Branch name contains unsupported characters.';
    }
  }
  return null;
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
  projectName,
  projectRepos = [],
  activeRepoPath,
  onSelectRepo,
  onOpenChanges,
  onOpenFind,
  onSelectThread,
}: {
  thread: FocusThread;
  projectName?: string | null;
  projectRepos?: readonly FocusProjectRepo[];
  activeRepoPath?: string;
  onSelectRepo?: (path: string) => void;
  onOpenChanges: () => void;
  onOpenFind: () => void;
  onSelectThread?: (threadId: string) => void;
}) {
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const queryClient = useQueryClient();
  const [worktreesOpen, setWorktreesOpen] = useState(false);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [newWtOpen, setNewWtOpen] = useState(false);
  const [newBranch, setNewBranch] = useState('');
  const [newPath, setNewPath] = useState('');
  const [pathEdited, setPathEdited] = useState(false);
  const [wtError, setWtError] = useState<string | null>(null);
  const [wtBusy, setWtBusy] = useState(false);
  const [wtFeedback, setWtFeedback] = useState<string | null>(null);
  const [wtActionPath, setWtActionPath] = useState<string | null>(null);
  const [forceRemovePath, setForceRemovePath] = useState<string | null>(null);
  const [adminOpen, setAdminOpen] = useState(false);
  const [adminEntries, setAdminEntries] = useState<FocusWorktreeAdminEntry[]>([]);
  const [adminLoading, setAdminLoading] = useState(false);
  const [adminError, setAdminError] = useState<string | null>(null);
  const [openingPath, setOpeningPath] = useState<string | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushStatus, setPushStatus] = useState<string | null>(null);
  const [pushConfirmOpen, setPushConfirmOpen] = useState(false);
  const [pushHookWarning, setPushHookWarning] = useState<string | null>(null);
  const [pushConfirmKind, setPushConfirmKind] = useState<'push_hooks' | 'default_branch' | null>(null);
  const [pushConfirmedDefault, setPushConfirmedDefault] = useState(false);
  const [pushConfirmedHooks, setPushConfirmedHooks] = useState(false);
  const [prDialogOpen, setPrDialogOpen] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prBase, setPrBase] = useState('main');
  const [prDraft, setPrDraft] = useState(false);
  const [prBusy, setPrBusy] = useState(false);
  const [prStatus, setPrStatus] = useState<string | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const worktreeWrapRef = useRef<HTMLDivElement | null>(null);

  const isMultiRepo = projectRepos.length > 1;
  const effectiveCwd = activeRepoPath?.trim() || thread.cwd;
  const repoOverride = normalizePath(effectiveCwd) !== normalizePath(thread.cwd) ? effectiveCwd : undefined;
  const activeRepoEntry = isMultiRepo
    ? projectRepos.find((r) => normalizePath(r.path) === normalizePath(effectiveCwd))
    : undefined;

  useEffect(() => {
    setWorktreesOpen(false);
    setCopiedValue(null);
    setNewWtOpen(false);
    setNewBranch('');
    setNewPath('');
    setPathEdited(false);
    setWtError(null);
    setPushStatus(null);
  }, [thread.id, effectiveCwd]);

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
    queryKey: ['focus', 'git', thread.id, 'changes', repoOverride ?? ''],
    queryFn: async () => {
      const result = repoOverride
        ? await bridge?.gitChanges(thread.id, repoOverride)
        : await bridge?.gitChanges(thread.id);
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
    queryKey: ['focus', 'git', thread.id, 'worktrees', repoOverride ?? ''],
    queryFn: async () => {
      const result = repoOverride
        ? await bridge?.gitWorktrees?.(thread.id, repoOverride)
        : await bridge?.gitWorktrees?.(thread.id);
      if (!result) return { worktrees: [] };
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    enabled: hasWorktreeBridge,
    staleTime: 30_000,
    retry: false,
  });

  const env = resolveBranchEnvironment({
    thread: {
      cwd: effectiveCwd,
      projectName: activeRepoEntry?.name ?? projectName ?? thread.projectName,
    },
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

  const hasCreateWorktree = typeof bridge?.createWorktree === 'function';
  const hasLockWorktree = typeof bridge?.lockWorktree === 'function';
  const hasRemoveWorktree = typeof bridge?.removeWorktree === 'function';
  const hasPruneWorktrees = typeof bridge?.pruneWorktrees === 'function';
  const hasAdminWorktrees = typeof bridge?.adminWorktrees === 'function';
  const showWorktreePicker =
    env.worktrees.length > 1 ||
    (env.isGitRepo &&
      (hasCreateWorktree || hasLockWorktree || hasRemoveWorktree || hasPruneWorktrees || hasAdminWorktrees) &&
      env.worktrees.length >= 1);

  const handleToggleLockWorktree = async (wt: FocusGitWorktree) => {
    if (!bridge?.lockWorktree || wtActionPath) return;
    setWtActionPath(wt.path);
    setWtError(null);
    setWtFeedback(null);
    try {
      const res = await bridge.lockWorktree(thread.id, {
        ...(repoOverride ? { directory: repoOverride } : {}),
        path: wt.path,
        locked: !wt.locked,
      });
      if (!res.ok) {
        setWtError(res.error);
        return;
      }
      setWtFeedback(`${wt.locked ? 'Unlocked' : 'Locked'} ${basename(wt.path)}.`);
      await queryClient.invalidateQueries({ queryKey: ['focus', 'git', thread.id, 'worktrees'] });
    } finally {
      setWtActionPath(null);
    }
  };

  const handleRemoveWorktree = async (wtPath: string, force = false) => {
    if (!bridge?.removeWorktree || wtActionPath) return;
    setWtActionPath(wtPath);
    setWtError(null);
    setWtFeedback(null);
    try {
      const res = await bridge.removeWorktree(thread.id, {
        ...(repoOverride ? { directory: repoOverride } : {}),
        path: wtPath,
        force,
      });
      if (!res.ok) {
        const lower = res.error.toLowerCase();
        if (
          !force &&
          (lower.includes('dirty') ||
            lower.includes('modified') ||
            lower.includes('untracked') ||
            lower.includes('unmerged') ||
            lower.includes('force'))
        ) {
          setForceRemovePath(wtPath);
          setWtError(res.error);
        } else {
          setWtError(res.error);
        }
        return;
      }
      setForceRemovePath(null);
      setWtFeedback(`Removed ${basename(wtPath)}.`);
      await queryClient.invalidateQueries({ queryKey: ['focus', 'git', thread.id, 'worktrees'] });
    } finally {
      setWtActionPath(null);
    }
  };

  const handlePruneWorktrees = async () => {
    if (!bridge?.pruneWorktrees || wtBusy) return;
    setWtBusy(true);
    setWtError(null);
    setWtFeedback(null);
    try {
      const res = await bridge.pruneWorktrees(thread.id, repoOverride);
      if (!res.ok) {
        setWtError(res.error);
        return;
      }
      setWtFeedback('Pruned stale git worktree references.');
      await queryClient.invalidateQueries({ queryKey: ['focus', 'git', thread.id, 'worktrees'] });
    } finally {
      setWtBusy(false);
    }
  };

  const openWorktreeAdmin = async () => {
    if (!bridge?.adminWorktrees) return;
    setAdminOpen(true);
    setAdminLoading(true);
    setAdminError(null);
    try {
      const res = await bridge.adminWorktrees(repoOverride ? { directory: repoOverride } : undefined);
      if (!res.ok) {
        setAdminError(res.error);
        setAdminEntries([]);
        return;
      }
      setAdminEntries(res.value);
    } finally {
      setAdminLoading(false);
    }
  };

  const handleGitPush = async (confirmStep = false) => {
    if (!bridge?.gitPush || pushBusy) return;
    setPushBusy(true);
    setPushStatus(null);
    const nextConfirmDefault = confirmStep
      ? pushConfirmedDefault || pushConfirmKind === 'default_branch' || pushConfirmKind === null
      : false;
    const nextConfirmHooks = confirmStep ? pushConfirmedHooks || pushConfirmKind === 'push_hooks' : false;
    if (confirmStep) {
      setPushConfirmedDefault(nextConfirmDefault);
      setPushConfirmedHooks(nextConfirmHooks);
    } else {
      setPushConfirmedDefault(false);
      setPushConfirmedHooks(false);
      setPushConfirmKind(null);
    }
    try {
      const res = await bridge.gitPush(thread.id, {
        ...(repoOverride ? { directory: repoOverride } : {}),
        branch: env.branch || undefined,
        confirmDefaultBranch: nextConfirmDefault,
        ...(nextConfirmHooks ? { confirmPushHooks: true } : {}),
      });
      if (!res.ok) {
        const isHooks = res.error.includes('push_hooks_confirmation_required');
        const isDefault = res.error.includes('default_branch_push_confirmation_required');
        if (isHooks || isDefault) {
          setPushConfirmKind(isHooks ? 'push_hooks' : 'default_branch');
          setPushHookWarning(res.error);
          setPushConfirmOpen(true);
          return;
        }
        setPushStatus(res.error);
        return;
      }
      if (res.value.requiresConfirmation) {
        const kind =
          res.value.confirmationKind ??
          (res.value.prePushHookOutput?.includes('push_hooks_confirmation_required') ? 'push_hooks' : 'default_branch');
        if ((kind === 'push_hooks' && !nextConfirmHooks) || (kind === 'default_branch' && !nextConfirmDefault)) {
          setPushConfirmKind(kind);
          setPushHookWarning(res.value.prePushHookOutput || `Confirm pushing directly to ${res.value.branch}.`);
          setPushConfirmOpen(true);
          return;
        }
      }
      setPushConfirmOpen(false);
      setPushConfirmKind(null);
      setPushHookWarning(null);
      setPushStatus(`Pushed ${res.value.branch}`);
    } finally {
      setPushBusy(false);
    }
  };

  const handleCreatePr = async (event: FormEvent) => {
    event.preventDefault();
    if (!bridge?.gitCreatePr || prBusy || !prTitle.trim()) return;
    setPrBusy(true);
    setPrStatus(null);
    try {
      const res = await bridge.gitCreatePr(thread.id, {
        ...(repoOverride ? { directory: repoOverride } : {}),
        title: prTitle.trim(),
        body: prBody.trim(),
        base: prBase.trim() || 'main',
        draft: prDraft,
      });
      if (!res.ok) {
        setPrStatus(res.error);
        return;
      }
      setPrDialogOpen(false);
      setPushStatus(res.value.number ? `PR #${res.value.number} opened` : `PR created: ${res.value.title}`);
    } finally {
      setPrBusy(false);
    }
  };

  const openSessionInWorktree = async (wtPath: string, branchName?: string) => {
    if (!bridge || openingPath) return;
    setOpeningPath(wtPath);
    setWtError(null);
    try {
      const created = await bridge.createThread({
        cwd: wtPath,
        projectName: env.repoLabel,
        provider: thread.provider === 'unknown' ? 'claude' : thread.provider,
        model: thread.model,
        permissionMode: 'ask',
        title: branchName ? `Worktree: ${branchName}` : basename(wtPath),
      });
      if (!created.ok) {
        setWtError(created.error);
        return;
      }
      focusStore?.apply({ kind: 'thread', thread: created.value });
      setWorktreesOpen(false);
      onSelectThread?.(created.value.id);
    } finally {
      setOpeningPath(null);
    }
  };

  const submitNewWorktree = async (event: FormEvent) => {
    event.preventDefault();
    if (!bridge?.createWorktree || wtBusy) return;
    const branchError = validateGitBranchName(newBranch);
    if (branchError) {
      setWtError(branchError);
      return;
    }
    const targetPath = (newPath.trim() || defaultWorktreePath(effectiveCwd, newBranch)).trim();
    if (!targetPath.startsWith('/')) {
      setWtError('Worktree path must be an absolute path.');
      return;
    }
    setWtBusy(true);
    setWtError(null);
    try {
      const res = await bridge.createWorktree(thread.id, {
        ...(repoOverride ? { directory: repoOverride } : {}),
        path: targetPath,
        new_branch: newBranch.trim(),
      });
      if (!res.ok) {
        setWtError(res.error);
        return;
      }
      await queryClient.invalidateQueries({ queryKey: ['focus', 'git', thread.id, 'worktrees'] });
      setNewWtOpen(false);
      setNewBranch('');
      setNewPath('');
      setPathEdited(false);
    } finally {
      setWtBusy(false);
    }
  };

  const changeLabel = env.changeCount > 0 ? `${env.changeCount}${env.truncated ? '+' : ''} changes` : 'Clean';

  return (
    <div className={styles.branchToolbar} role="region" aria-label="Thread environment">
      <div className={styles.branchStripMain}>
        {isMultiRepo && onSelectRepo ? (
          <label
            className={styles.branchRepoSelectWrap}
            title={`Switch active repository (${projectRepos.length} in ${projectName ?? 'project'})`}
          >
            <PixelIcon name="projects" size={12} />
            <span className={styles.srOnly}>Active repository</span>
            <select
              aria-label="Active repository"
              className={styles.branchRepoSelect}
              value={activeRepoEntry?.path ?? effectiveCwd}
              onChange={(event) => onSelectRepo(event.target.value)}
            >
              {!activeRepoEntry ? <option value={effectiveCwd}>{basename(effectiveCwd) || effectiveCwd}</option> : null}
              {projectRepos.map((repo) => (
                <option key={repo.path} value={repo.path}>
                  {repo.name}
                </option>
              ))}
            </select>
            <span className={styles.branchRepoCount}>{projectRepos.length} repos</span>
          </label>
        ) : (
          <button
            type="button"
            className={styles.branchPillButton}
            onClick={() => copyPath(effectiveCwd, 'workspace')}
            title={`${effectiveCwd} - Copy workspace path`}
          >
            <PixelIcon name="projects" size={12} />
            <span className={styles.branchRepo}>{env.repoLabel}</span>
            {copiedValue === 'workspace' ? <span className={styles.branchCopied}>Copied</span> : null}
          </button>
        )}

        <span
          className={styles.envModeBadge}
          data-mode={env.envMode}
          title={
            env.envMode === 'worktree' ? `Linked worktree at ${effectiveCwd}` : `Local checkout at ${effectiveCwd}`
          }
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

        {showWorktreePicker ? (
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
                <div className={styles.worktreePopoverHeader}>
                  <span>Git worktrees</span>
                  <div className={parityStyles.itemActions}>
                    {hasPruneWorktrees ? (
                      <button
                        type="button"
                        className={styles.branchMiniAction}
                        disabled={wtBusy}
                        onClick={() => void handlePruneWorktrees()}
                      >
                        Prune
                      </button>
                    ) : null}
                    {hasAdminWorktrees ? (
                      <button
                        type="button"
                        className={styles.branchMiniAction}
                        onClick={() => void openWorktreeAdmin()}
                      >
                        Admin
                      </button>
                    ) : null}
                    {hasCreateWorktree ? (
                      <button
                        type="button"
                        className={styles.branchMiniAction}
                        onClick={() => {
                          setNewWtOpen((open) => !open);
                          setWtError(null);
                        }}
                      >
                        {newWtOpen ? 'Close' : '+ New Worktree'}
                      </button>
                    ) : null}
                  </div>
                </div>

                {newWtOpen ? (
                  <form className={styles.worktreeCreateForm} onSubmit={(event) => void submitNewWorktree(event)}>
                    <label className={styles.worktreeField}>
                      <span>Branch name</span>
                      <input
                        type="text"
                        value={newBranch}
                        placeholder="feat/new-branch"
                        onChange={(event) => {
                          const val = event.target.value;
                          setNewBranch(val);
                          if (!pathEdited) {
                            setNewPath(val.trim() ? defaultWorktreePath(effectiveCwd, val) : '');
                          }
                        }}
                      />
                    </label>
                    <label className={styles.worktreeField}>
                      <span>Worktree path</span>
                      <input
                        type="text"
                        value={newPath}
                        placeholder={defaultWorktreePath(effectiveCwd, newBranch || 'worktree')}
                        onChange={(event) => {
                          setPathEdited(true);
                          setNewPath(event.target.value);
                        }}
                      />
                    </label>
                    {wtError ? (
                      <p className={styles.proposalError} role="alert">
                        {wtError}
                      </p>
                    ) : null}
                    <div className={styles.worktreeCreateActions}>
                      <Button type="submit" variant="primary" size="sm" busy={wtBusy} busyLabel="Creating…">
                        Create worktree
                      </Button>
                    </div>
                  </form>
                ) : null}

                {!newWtOpen && wtError ? (
                  <p className={styles.proposalError} role="alert">
                    {wtError}
                  </p>
                ) : null}
                {wtFeedback ? (
                  <p className={styles.diffFeedback} role="status">
                    {wtFeedback}
                  </p>
                ) : null}
                {forceRemovePath ? (
                  <div className={parityStyles.unknownSlashBar} role="alert">
                    <span>Force remove dirty worktree {basename(forceRemovePath)}?</span>
                    <div className={parityStyles.unknownSlashActions}>
                      <Button
                        variant="danger"
                        size="sm"
                        disabled={wtActionPath === forceRemovePath}
                        onClick={() => void handleRemoveWorktree(forceRemovePath, true)}
                      >
                        Force Remove
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setForceRemovePath(null)}>
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : null}

                <ul className={styles.worktreeList}>
                  {env.worktrees.map((wt) => {
                    const isActive = normalizePath(wt.path) === normalizePath(effectiveCwd);
                    const rowBusy = wtActionPath === wt.path;
                    return (
                      <li key={wt.path} className={styles.worktreeItem} data-active={isActive || undefined}>
                        <div className={styles.worktreeItemInfo}>
                          <span className={styles.worktreeItemBranch}>
                            {wt.branch || wt.head?.slice(0, 7) || 'detached'}
                            {wt.is_main ? ' (main)' : ''}
                            {wt.locked ? ' · locked' : ''}
                            {wt.missing ? ' · missing' : ''}
                            {isActive ? ' · active' : ''}
                          </span>
                          <span className={styles.worktreeItemPath} title={wt.path}>
                            {wt.path}
                          </span>
                        </div>
                        <div className={styles.worktreeItemActions}>
                          <button
                            type="button"
                            className={styles.branchMiniAction}
                            onClick={() => copyPath(wt.path, wt.path)}
                          >
                            {copiedValue === wt.path ? 'Copied' : 'Copy'}
                          </button>
                          {!isActive && onSelectThread ? (
                            <button
                              type="button"
                              className={styles.branchMiniAction}
                              disabled={openingPath === wt.path}
                              onClick={() => void openSessionInWorktree(wt.path, wt.branch)}
                            >
                              {openingPath === wt.path ? 'Opening…' : 'Open'}
                            </button>
                          ) : null}
                          {!wt.is_main && hasLockWorktree ? (
                            <button
                              type="button"
                              className={styles.branchMiniAction}
                              disabled={rowBusy}
                              onClick={() => void handleToggleLockWorktree(wt)}
                            >
                              {wt.locked ? 'Unlock' : 'Lock'}
                            </button>
                          ) : null}
                          {!wt.is_main && !isActive && hasRemoveWorktree ? (
                            <button
                              type="button"
                              className={styles.branchMiniAction}
                              disabled={rowBusy}
                              onClick={() => void handleRemoveWorktree(wt.path, false)}
                            >
                              Remove
                            </button>
                          ) : null}
                        </div>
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
        {env.isGitRepo && typeof bridge?.gitPush === 'function' ? (
          <button
            type="button"
            className={styles.branchPillButton}
            disabled={pushBusy}
            onClick={() => void handleGitPush(false)}
            title="Push branch to remote"
          >
            <span>{pushBusy ? 'Pushing…' : 'Push'}</span>
          </button>
        ) : null}
        {env.isGitRepo && typeof bridge?.gitCreatePr === 'function' ? (
          <button
            type="button"
            className={styles.branchPillButton}
            onClick={() => {
              setPrTitle(thread.title || env.branch || 'Update');
              setPrStatus(null);
              setPrDialogOpen(true);
            }}
            title="Create Pull Request"
          >
            <span>Create PR</span>
          </button>
        ) : null}
        {pushStatus ? (
          <span className={styles.branchStatusTag} role="status">
            {pushStatus}
          </span>
        ) : null}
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
      <Dialog
        open={pushConfirmOpen}
        onClose={() => setPushConfirmOpen(false)}
        title="Confirm branch push"
        description={pushHookWarning ?? 'Confirm pushing to protected or default branch.'}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPushConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" size="sm" busy={pushBusy} onClick={() => void handleGitPush(true)}>
              Confirm Push
            </Button>
          </>
        }
      />
      <Dialog
        open={prDialogOpen}
        onClose={() => setPrDialogOpen(false)}
        title="Create Pull Request"
        description={`Open a PR from ${env.branch || 'current branch'}.`}
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setPrDialogOpen(false)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="branch-create-pr-form"
              variant="primary"
              size="sm"
              busy={prBusy}
              disabled={!prTitle.trim()}
            >
              Create PR
            </Button>
          </>
        }
      >
        <form id="branch-create-pr-form" className={styles.worktreeCreateForm} onSubmit={(e) => void handleCreatePr(e)}>
          <label className={styles.worktreeCreateField}>
            <span>Title</span>
            <input type="text" value={prTitle} onChange={(e) => setPrTitle(e.target.value)} required />
          </label>
          <label className={styles.worktreeCreateField}>
            <span>Base branch</span>
            <input type="text" value={prBase} onChange={(e) => setPrBase(e.target.value)} />
          </label>
          <label className={styles.worktreeCreateField}>
            <span>Description</span>
            <textarea rows={3} value={prBody} onChange={(e) => setPrBody(e.target.value)} />
          </label>
          <label className={styles.teamworkPolicyToggle}>
            <input type="checkbox" checked={prDraft} onChange={(e) => setPrDraft(e.target.checked)} />
            <span>Create as draft PR</span>
          </label>
          {prStatus ? (
            <p className={styles.proposalError} role="alert">
              {prStatus}
            </p>
          ) : null}
        </form>
      </Dialog>
      <Dialog
        open={adminOpen}
        onClose={() => setAdminOpen(false)}
        title="Worktree Admin"
        description="Read-only worktree inventory across tracked workspace checkouts."
        size="wide"
        footer={
          <>
            {hasPruneWorktrees ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={wtBusy}
                onClick={() => {
                  void handlePruneWorktrees().then(() => openWorktreeAdmin());
                }}
              >
                Prune Stale
              </Button>
            ) : null}
            <Button variant="primary" size="sm" onClick={() => setAdminOpen(false)}>
              Close
            </Button>
          </>
        }
      >
        <div className={parityStyles.modalStack}>
          {adminLoading ? <p className={parityStyles.itemMeta}>Inspecting worktrees...</p> : null}
          {adminError ? (
            <p className={parityStyles.noticeErr} role="alert">
              {adminError}
            </p>
          ) : null}
          {!adminLoading && !adminError && adminEntries.length === 0 ? (
            <p className={parityStyles.itemMeta}>No worktrees reported.</p>
          ) : (
            <ul className={parityStyles.itemList}>
              {adminEntries.map((entry) => (
                <li key={entry.path} className={parityStyles.itemCard}>
                  <div className={parityStyles.itemHead}>
                    <span className={parityStyles.itemTitle}>
                      {entry.branch || 'detached'}
                      {entry.is_main ? ' (main)' : ''}
                    </span>
                    <div className={parityStyles.itemActions}>
                      {entry.dirty ? <StatusBadge tone="warn" label="dirty" /> : null}
                      {entry.unmerged ? <StatusBadge tone="warn" label="unmerged" /> : null}
                      {entry.locked ? <StatusBadge tone="info" label="locked" /> : null}
                      {entry.missing ? <StatusBadge tone="err" label="missing" /> : null}
                      {!entry.dirty && !entry.unmerged && !entry.missing ? (
                        <StatusBadge tone="ok" label="clean" />
                      ) : null}
                    </div>
                  </div>
                  <span className={parityStyles.itemMono}>{entry.path}</span>
                  <span className={parityStyles.itemMeta}>
                    {entry.base_commit ? `Commit ${entry.base_commit.slice(0, 8)} · ` : ''}
                    {Math.round(entry.disk_bytes / 1024).toLocaleString()} KiB
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Dialog>
    </div>
  );
}
