import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useFocusBridge } from '../../data/focus';
import {
  approveWorkspaceEdit,
  createDiffComment,
  getWorkspaceEdit,
  listDiffComments,
  listWorkspaceEdits,
  rejectWorkspaceEdit,
  TeamworkApiError,
  useResolvedVeaselBackendUrl,
  type DiffComment,
  type DiffCommentCreateResponse,
} from '../../data/teamwork';
import type { FocusGitChange } from '../../types/focus';
import { Button } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { tokenizeLine } from '../code/syntaxHighlight';
import { buildSplitDiffRows, parseDiffHunks, resolveSessionFilePath } from './diffFileActions';
import styles from './focus.module.css';

function languageFromPath(filePath: string): string {
  const lower = filePath.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : '';
  switch (ext) {
    case 'v':
      return 'V';
    case 'ts':
      return 'TypeScript';
    case 'tsx':
      return 'TSX';
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'JavaScript';
    case 'jsx':
      return 'JSX';
    case 'json':
      return 'JSON';
    case 'css':
    case 'scss':
      return 'CSS';
    case 'md':
    case 'mdx':
      return 'Markdown';
    case 'py':
      return 'Python';
    case 'sh':
    case 'bash':
    case 'zsh':
      return 'Shell';
    case 'yaml':
    case 'yml':
      return 'YAML';
    case 'toml':
      return 'TOML';
    case 'rs':
      return 'Rust';
    case 'go':
      return 'Go';
    default:
      return 'Plain Text';
  }
}

function HighlightedDiffText({ text, language, isDiffLine }: { text: string; language: string; isDiffLine: boolean }) {
  if (!text) return null;
  if (!isDiffLine || language === 'Plain Text') {
    return <>{text}</>;
  }
  const hasPrefix = text.startsWith('+') || text.startsWith('-') || text.startsWith(' ');
  const prefix = hasPrefix ? text.slice(0, 1) : '';
  const body = hasPrefix ? text.slice(1) : text;
  const tokens = tokenizeLine(body, language);
  return (
    <>
      {prefix}
      {tokens.map((tok, idx) => (
        <span key={idx} className={styles.diffTok} data-tok={tok.kind}>
          {tok.text}
        </span>
      ))}
    </>
  );
}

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

interface SelectedDiffLine {
  path: string;
  line: number;
  hunk: string;
  preview: string;
}

interface UnifiedLineMeta {
  index: number;
  text: string;
  lineNumber: number;
  hunk: string;
  change?: 'added' | 'removed';
  isHeader?: boolean;
}

function buildUnifiedLineMeta(diff: string): UnifiedLineMeta[] {
  const rawLines = diff.split('\n');
  const hunks = parseDiffHunks(diff);
  const hunkHeaderRe = /^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@/;
  let currentHunkHeader = '';
  let oldLine = 1;
  let newLine = 1;

  const findPatch = (header: string) => {
    if (!header) return hunks[0]?.patchText ?? diff;
    return hunks.find((h) => h.header === header)?.patchText ?? header;
  };

  return rawLines.map((text, index) => {
    const match = hunkHeaderRe.exec(text);
    if (match) {
      currentHunkHeader = text;
      oldLine = Number.parseInt(match[1] ?? '1', 10);
      newLine = Number.parseInt(match[2] ?? '1', 10);
      return {
        index,
        text,
        lineNumber: newLine,
        hunk: findPatch(currentHunkHeader),
        isHeader: true,
      };
    }
    if (text.startsWith('+') && !text.startsWith('+++')) {
      const lineNumber = newLine;
      newLine += 1;
      return {
        index,
        text,
        lineNumber,
        hunk: findPatch(currentHunkHeader),
        change: 'added',
      };
    }
    if (text.startsWith('-') && !text.startsWith('---')) {
      const lineNumber = oldLine;
      oldLine += 1;
      return {
        index,
        text,
        lineNumber,
        hunk: findPatch(currentHunkHeader),
        change: 'removed',
      };
    }
    const isMetaHeader =
      text.startsWith('diff --git ') || text.startsWith('index ') || text.startsWith('--- ') || text.startsWith('+++ ');
    const lineNumber = currentHunkHeader && !isMetaHeader ? newLine : index + 1;
    if (currentHunkHeader && !isMetaHeader) {
      oldLine += 1;
      newLine += 1;
    }
    return {
      index,
      text,
      lineNumber,
      hunk: findPatch(currentHunkHeader),
      isHeader: isMetaHeader,
    };
  });
}

export function DiffLines({
  path,
  diff,
  selectedLine,
  onSelectLine,
}: {
  path: string;
  diff: string;
  selectedLine?: SelectedDiffLine | null;
  onSelectLine?: (line: SelectedDiffLine) => void;
}) {
  const lines = useMemo(() => buildUnifiedLineMeta(diff), [diff]);
  const language = useMemo(() => languageFromPath(path), [path]);
  return (
    <pre className={styles.diffPreview} aria-label={`Changes to ${path}`}>
      {lines.map((entry) => {
        const active =
          selectedLine !== null &&
          selectedLine !== undefined &&
          selectedLine.path === path &&
          selectedLine.line === entry.lineNumber &&
          selectedLine.preview === entry.text;
        const isCodeLine = !entry.isHeader;
        return onSelectLine ? (
          <div
            key={entry.index}
            className={styles.diffLineRow}
            data-change={entry.change}
            data-selected={active ? 'true' : undefined}
          >
            <button
              type="button"
              className={styles.diffLineButton}
              aria-label={
                entry.isHeader
                  ? `Ask worker about ${path} header ${entry.index + 1}`
                  : entry.change === 'removed'
                    ? `Ask worker about ${path} removed line ${entry.lineNumber}`
                    : `Ask worker about ${path} line ${entry.lineNumber}`
              }
              onClick={() =>
                onSelectLine({
                  path,
                  line: entry.lineNumber,
                  hunk: entry.hunk,
                  preview: entry.text,
                })
              }
            >
              {entry.isHeader ? '' : entry.lineNumber}
            </button>
            <span className={styles.diffLineCode}>
              <HighlightedDiffText text={entry.text} language={language} isDiffLine={isCodeLine} />
            </span>
          </div>
        ) : (
          <span key={entry.index} data-change={entry.change}>
            <HighlightedDiffText text={`${entry.text}\n`} language={language} isDiffLine={isCodeLine} />
          </span>
        );
      })}
    </pre>
  );
}

function SplitDiffPreview({
  path,
  diff,
  selectedLine,
  onSelectLine,
}: {
  path: string;
  diff: string;
  selectedLine?: SelectedDiffLine | null;
  onSelectLine?: (line: SelectedDiffLine) => void;
}) {
  const rows = useMemo(() => buildSplitDiffRows(diff), [diff]);
  const hunks = useMemo(() => parseDiffHunks(diff), [diff]);
  const language = useMemo(() => languageFromPath(path), [path]);
  let currentHunk = hunks[0]?.patchText ?? diff;
  return (
    // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable diff region must be keyboard-reachable
    <div className={styles.splitDiff} role="region" aria-label={`Changes to ${path}`} tabIndex={0}>
      {rows.map((row, index) => {
        if (row.kind === 'hunk') {
          currentHunk = hunks.find((h) => h.header === row.header)?.patchText ?? row.header ?? currentHunk;
          return (
            <div key={`hunk-${index}`} className={styles.splitDiffHunk}>
              {row.header}
            </div>
          );
        }
        const hunkPatch = currentHunk;
        const leftLineNum = row.left?.oldLine ?? row.left?.newLine ?? index + 1;
        const rightLineNum = row.right?.newLine ?? row.right?.oldLine ?? index + 1;
        const leftSelected =
          Boolean(selectedLine) &&
          selectedLine?.path === path &&
          selectedLine?.line === leftLineNum &&
          selectedLine?.preview === (row.left?.text ?? '');
        const rightSelected =
          Boolean(selectedLine) &&
          selectedLine?.path === path &&
          selectedLine?.line === rightLineNum &&
          selectedLine?.preview === (row.right?.text ?? '');
        return (
          <div key={`row-${index}`} className={styles.splitDiffRow}>
            {row.left && onSelectLine ? (
              <div
                className={`${styles.splitDiffCell} ${styles.splitDiffCellButton}`}
                data-change={row.left.kind}
                data-selected={leftSelected ? 'true' : undefined}
              >
                <button
                  type="button"
                  className={`${styles.splitLineNum} ${styles.splitLineNumButton}`}
                  aria-label={`Ask worker about ${path} left line ${leftLineNum}`}
                  onClick={() =>
                    onSelectLine({
                      path,
                      line: leftLineNum,
                      hunk: hunkPatch,
                      preview: row.left?.text ?? '',
                    })
                  }
                >
                  {row.left.oldLine ?? ''}
                </button>
                <code>
                  <HighlightedDiffText text={row.left.text} language={language} isDiffLine />
                </code>
              </div>
            ) : (
              <div className={styles.splitDiffCell} data-change={row.left?.kind}>
                <span className={styles.splitLineNum}>{row.left?.oldLine ?? ''}</span>
                <code>
                  <HighlightedDiffText text={row.left?.text ?? ''} language={language} isDiffLine />
                </code>
              </div>
            )}
            {row.right && onSelectLine ? (
              <div
                className={`${styles.splitDiffCell} ${styles.splitDiffCellButton}`}
                data-change={row.right.kind}
                data-selected={rightSelected ? 'true' : undefined}
              >
                <button
                  type="button"
                  className={`${styles.splitLineNum} ${styles.splitLineNumButton}`}
                  aria-label={`Ask worker about ${path} line ${rightLineNum}`}
                  onClick={() =>
                    onSelectLine({
                      path,
                      line: rightLineNum,
                      hunk: hunkPatch,
                      preview: row.right?.text ?? '',
                    })
                  }
                >
                  {row.right.newLine ?? ''}
                </button>
                <code>
                  <HighlightedDiffText text={row.right.text} language={language} isDiffLine />
                </code>
              </div>
            ) : (
              <div className={styles.splitDiffCell} data-change={row.right?.kind}>
                <span className={styles.splitLineNum}>{row.right?.newLine ?? ''}</span>
                <code>
                  <HighlightedDiffText text={row.right?.text ?? ''} language={language} isDiffLine />
                </code>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/**
 * What the agent changed, read straight from the repository the session runs in (Veasel backend
 * `workspace/git/changes` and `workspace/git/diff`), plus pending `WorkspaceEditProposal`s
 * awaiting user review and explicit Approve/Reject.
 */
export function SessionChanges({
  threadId,
  threadCwd,
  projectId,
}: {
  threadId: string;
  threadCwd?: string;
  projectId?: string | null;
}) {
  const bridge = useFocusBridge();
  const queryClient = useQueryClient();
  const baseUrl = useResolvedVeaselBackendUrl();
  const [selected, setSelected] = useState<{ path: string; staged: boolean } | null>(null);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState<'unified' | 'split'>('unified');
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [selectedLine, setSelectedLine] = useState<SelectedDiffLine | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentReceipt, setCommentReceipt] = useState<DiffCommentCreateResponse | null>(null);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setSelected(null);
    setSelectedProposalId(null);
    setActionError(null);
    setCopyFeedback(null);
    setSelectedLine(null);
    setCommentText('');
    setCommentError(null);
    setCommentReceipt(null);
  }, [threadId]);

  useEffect(() => () => void (copyTimer.current && clearTimeout(copyTimer.current)), []);

  const flashCopied = (label: string) => {
    setCopyFeedback(label);
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyFeedback(null), 2_000);
  };

  const copyText = (value: string, label: string) => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setActionError('Clipboard is unavailable in this environment.');
      return;
    }
    void navigator.clipboard.writeText(value).then(
      () => {
        setActionError(null);
        flashCopied(label);
      },
      () => setActionError(`Could not copy ${label.toLowerCase()}.`),
    );
  };

  const openExternal = (fullPath: string) => {
    const openPath = typeof window !== 'undefined' ? window.atk?.openPath : undefined;
    if (!openPath) return;
    void openPath(fullPath).then(
      (ok) => {
        if (!ok) setActionError(`Could not open ${fullPath}.`);
        else setActionError(null);
      },
      () => setActionError(`Could not open ${fullPath}.`),
    );
  };

  const edits = useQuery({
    queryKey: ['workspace-edits', threadId],
    queryFn: () => listWorkspaceEdits(threadId, { baseUrl }),
    enabled: Boolean(baseUrl),
    staleTime: 0,
    retry: false,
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
  const active = useMemo(
    () => selected ?? (first ? { path: first.path, staged: changeStaged(first) } : null),
    [selected, first],
  );
  const diffCommentsQuery = useQuery({
    queryKey: ['diff-comments', threadId],
    queryFn: () => listDiffComments(threadId, { baseUrl }).catch(() => [] as DiffComment[]),
    enabled: Boolean(baseUrl && active),
    staleTime: 0,
    retry: false,
  });

  const askWorkerMutation = useMutation({
    mutationFn: (payload: { path: string; line: number; hunk: string; comment: string }) =>
      createDiffComment(threadId, payload, { baseUrl }),
    onSuccess: async (response) => {
      setCommentError(null);
      setCommentReceipt(response);
      setCommentText('');
      setSelectedLine(null);
      await queryClient.invalidateQueries({ queryKey: ['diff-comments', threadId] });
    },
    onError: (err) => {
      if (err instanceof TeamworkApiError && err.status === 409) {
        setCommentError(
          `Active turn running (409): ${err.message}. Wait for the current turn to complete and try again.`,
        );
      } else {
        setCommentError(err instanceof Error ? err.message : String(err));
      }
    },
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

  const activeFullPath = active ? resolveSessionFilePath(threadCwd, active.path) : null;
  const canOpenExternal = Boolean(activeFullPath && typeof window !== 'undefined' && window.atk?.openPath);
  const diffHunks = useMemo(() => (diff.data?.diff ? parseDiffHunks(diff.data.diff) : []), [diff.data?.diff]);
  const activeComments = useMemo(
    () => (diffCommentsQuery.data ?? []).filter((entry) => !active || entry.path === active.path),
    [active, diffCommentsQuery.data],
  );
  const handleSelectLine = (line: SelectedDiffLine) => {
    setSelectedLine(line);
    setCommentError(null);
    setCommentReceipt(null);
  };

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
      <div className={styles.changesSkeleton} aria-label="Reading working tree">
        <Skeleton variant="row" lines={4} label="Reading working tree" />
      </div>
    );

  if (changes.isError && pendingProposals.length === 0) {
    return (
      <p className={styles.quiet} role="alert">
        {changes.error.message}
      </p>
    );
  }

  const gitChanges = changes.data?.changes ?? [];
  const workbenchHeader = projectId ? (
    <div className={styles.changesWorkbenchBar}>
      <Link className={styles.worldToggleLink} to={`/projects/${encodeURIComponent(projectId)}`}>
        Open in Project Workbench
      </Link>
    </div>
  ) : null;
  if (gitChanges.length === 0) {
    return (
      <>
        {workbenchHeader}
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
      {workbenchHeader}
      {pendingSection}
      <section aria-label="Changes">
        <h2 className={styles.threadGroup}>Changes{changes.data?.branch ? ` on ${changes.data.branch}` : ''}</h2>
        <ul className={styles.changeFilesList}>
          {gitChanges.map((change) => (
            <li key={`${change.index}${change.worktree}${change.path}`}>
              <button
                type="button"
                className={styles.changeFileRow}
                aria-pressed={active?.path === change.path}
                onClick={() => setSelected({ path: change.path, staged: change.worktree === ' ' })}
              >
                <span className={styles.changeFilePath} title={change.path}>
                  {change.path}
                </span>
                <span className={styles.changeFileStatus}>{describe(change)}</span>
              </button>
            </li>
          ))}
        </ul>
        {changes.data?.truncated ? <p className={styles.toolNote}>Only the first changes are listed.</p> : null}
        {active ? (
          <div className={styles.diffToolbar} role="toolbar" aria-label="File diff actions">
            <div className={styles.diffToolbarGroup}>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => copyText(active.path, 'Relative path')}
                title="Copy relative file path"
              >
                Copy path
              </Button>
              {activeFullPath ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => copyText(activeFullPath, 'Full path')}
                  title={`Copy ${activeFullPath}`}
                >
                  Copy full path
                </Button>
              ) : null}
              {canOpenExternal && activeFullPath ? (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => openExternal(activeFullPath)}
                  title="Open file in external editor"
                >
                  Open in editor
                </Button>
              ) : null}
            </div>
            <div className={styles.diffToolbarGroup}>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={diffMode === 'unified'}
                onClick={() => setDiffMode('unified')}
              >
                Unified
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={diffMode === 'split'}
                onClick={() => setDiffMode('split')}
              >
                Split
              </Button>
            </div>
          </div>
        ) : null}
        {copyFeedback ? (
          <p className={styles.diffFeedback} role="status" aria-live="polite">
            Copied {copyFeedback}
          </p>
        ) : null}
        {actionError && pendingProposals.length === 0 ? (
          <p className={styles.proposalError} role="alert">
            {actionError}
          </p>
        ) : null}
        {active && activeEntry?.untracked ? (
          <p className={styles.quiet}>{active.path} is a new file that git does not track yet.</p>
        ) : null}
        {diff.isError ? (
          <p className={styles.quiet} role="alert">
            {diff.error.message}
          </p>
        ) : null}
        {diff.data && active ? (
          <>
            {diffHunks.length > 0 ? (
              <div className={styles.hunkBar} aria-label="Diff hunks">
                {diffHunks.map((hunk) => (
                  <button
                    key={hunk.index}
                    type="button"
                    className={styles.hunkCopyButton}
                    onClick={() => copyText(hunk.patchText, `Hunk ${hunk.index + 1}`)}
                    title={`Copy patch for ${hunk.header}`}
                  >
                    Copy hunk {hunk.index + 1}
                  </button>
                ))}
              </div>
            ) : null}
            {diffMode === 'split' && diff.data.diff ? (
              <SplitDiffPreview
                path={active.path}
                diff={diff.data.diff}
                selectedLine={selectedLine}
                onSelectLine={handleSelectLine}
              />
            ) : (
              <DiffLines
                path={active.path}
                diff={diff.data.diff || '(no textual changes)'}
                selectedLine={selectedLine}
                onSelectLine={handleSelectLine}
              />
            )}
            {selectedLine ? (
              <form
                className={styles.diffCommentComposer}
                aria-label="Ask Worker diff comment"
                onSubmit={(event) => {
                  event.preventDefault();
                  const trimmed = commentText.trim();
                  if (!trimmed) return;
                  askWorkerMutation.mutate({
                    path: selectedLine.path,
                    line: selectedLine.line,
                    hunk: selectedLine.hunk,
                    comment: trimmed,
                  });
                }}
              >
                <div className={styles.diffCommentHeader}>
                  <strong>
                    Ask Worker · {selectedLine.path}:{selectedLine.line}
                  </strong>
                  <code className={styles.diffCommentPreview}>{selectedLine.preview}</code>
                </div>
                <textarea
                  aria-label="Diff comment"
                  rows={2}
                  value={commentText}
                  onChange={(event) => setCommentText(event.target.value)}
                  placeholder="Ask the owning worker or active session about this line…"
                />
                {commentError ? (
                  <p className={styles.proposalError} role="alert">
                    {commentError}
                  </p>
                ) : null}
                <div className={styles.diffCommentActions}>
                  <Button
                    type="submit"
                    variant="primary"
                    size="sm"
                    disabled={!commentText.trim() || askWorkerMutation.isPending}
                    busy={askWorkerMutation.isPending}
                    busyLabel="Sending…"
                  >
                    Ask Worker
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={askWorkerMutation.isPending}
                    onClick={() => {
                      setSelectedLine(null);
                      setCommentError(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            ) : null}
            {commentReceipt ? (
              <p className={styles.diffFeedback} role="status">
                Comment saved for {commentReceipt.path}:{commentReceipt.line} · routed to{' '}
                {commentReceipt.worker_id ? `worker ${commentReceipt.worker_id}` : 'Focus session'} (
                {commentReceipt.status}).
              </p>
            ) : null}
            {activeComments.length > 0 ? (
              <section className={styles.diffCommentsThread} aria-label="Diff comments">
                <h3 className={styles.threadGroup}>Diff Comments ({activeComments.length})</h3>
                <ul className={styles.diffCommentsList}>
                  {activeComments.map((entry) => (
                    <li key={entry.id} className={styles.diffCommentItem}>
                      <span className={styles.diffCommentMeta}>
                        {entry.path}:{entry.line} · {entry.worker_id || 'Focus session'} · {entry.status}
                      </span>
                      <p className={styles.diffCommentBody}>{entry.comment}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </section>
    </>
  );
}

function changeStaged(change: FocusGitChange): boolean {
  return change.worktree === ' ';
}
