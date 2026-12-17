import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Button, StatusBadge } from '../../ui';
import { Skeleton, Stack } from '../../ui/primitives';
import styles from './code.module.css';

export interface ParsedDiffLine {
  readonly kind: 'context' | 'added' | 'removed' | 'no-newline';
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly text: string;
}

export interface UnifiedDiffHunk {
  readonly index: number;
  readonly header: string;
  readonly oldStart: number;
  readonly oldCount: number;
  readonly newStart: number;
  readonly newCount: number;
  readonly contextHeading: string;
  readonly lines: readonly ParsedDiffLine[];
  readonly addedCount: number;
  readonly removedCount: number;
  readonly patchText: string;
}

const HUNK_HEADER_RE = /^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@(?:\s*(.*))?$/;

/**
 * Parses a unified git diff string into discrete hunks (`@@ -a,b +c,d @@`)
 * with accurate old/new line numbers and `git apply`-ready `patchText`.
 */
export function parseUnifiedDiffHunks(diff: string, filePath?: string): UnifiedDiffHunk[] {
  if (!diff.trim()) return [];
  const rawLines = diff.split('\n');
  if (rawLines[rawLines.length - 1] === '') rawLines.pop();

  let headerOldPath = filePath ? `--- a/${filePath}` : '';
  let headerNewPath = filePath ? `+++ b/${filePath}` : '';

  const hunks: UnifiedDiffHunk[] = [];
  let currentMeta: {
    header: string;
    oldStart: number;
    oldCount: number;
    newStart: number;
    newCount: number;
    contextHeading: string;
  } | null = null;
  let currentLines: ParsedDiffLine[] = [];
  let currentRawBody: string[] = [];
  let oldLine = 0;
  let newLine = 0;
  let addedCount = 0;
  let removedCount = 0;

  const flush = () => {
    if (!currentMeta) return;
    const prefix = headerOldPath && headerNewPath ? `${headerOldPath}\n${headerNewPath}\n` : '';
    const patchText = `${prefix}${currentMeta.header}\n${currentRawBody.join('\n')}\n`;
    hunks.push({
      index: hunks.length,
      header: currentMeta.header,
      oldStart: currentMeta.oldStart,
      oldCount: currentMeta.oldCount,
      newStart: currentMeta.newStart,
      newCount: currentMeta.newCount,
      contextHeading: currentMeta.contextHeading,
      lines: currentLines,
      addedCount,
      removedCount,
      patchText,
    });
    currentMeta = null;
    currentLines = [];
    currentRawBody = [];
    addedCount = 0;
    removedCount = 0;
  };

  for (const line of rawLines) {
    if (line.startsWith('--- ')) {
      if (!currentMeta) headerOldPath = line;
      continue;
    }
    if (line.startsWith('+++ ')) {
      if (!currentMeta) headerNewPath = line;
      continue;
    }
    if (
      line.startsWith('diff --git ') ||
      line.startsWith('index ') ||
      line.startsWith('new file mode ') ||
      line.startsWith('deleted file mode ') ||
      line.startsWith('similarity index ') ||
      line.startsWith('rename from ') ||
      line.startsWith('rename to ')
    ) {
      continue;
    }

    const match = HUNK_HEADER_RE.exec(line);
    if (match) {
      flush();
      const oldStart = Number.parseInt(match[1] ?? '0', 10);
      const oldCount = match[2] !== undefined ? Number.parseInt(match[2], 10) : 1;
      const newStart = Number.parseInt(match[3] ?? '0', 10);
      const newCount = match[4] !== undefined ? Number.parseInt(match[4], 10) : 1;
      const contextHeading = (match[5] ?? '').trim();
      currentMeta = {
        header: line,
        oldStart,
        oldCount,
        newStart,
        newCount,
        contextHeading,
      };
      oldLine = oldStart;
      newLine = newStart;
      continue;
    }

    if (!currentMeta) continue;

    if (line.startsWith('+')) {
      currentLines.push({ kind: 'added', oldLine: null, newLine, text: line });
      currentRawBody.push(line);
      newLine += 1;
      addedCount += 1;
    } else if (line.startsWith('-')) {
      currentLines.push({ kind: 'removed', oldLine, newLine: null, text: line });
      currentRawBody.push(line);
      oldLine += 1;
      removedCount += 1;
    } else if (line.startsWith('\\')) {
      currentLines.push({ kind: 'no-newline', oldLine: null, newLine: null, text: line });
      currentRawBody.push(line);
    } else {
      currentLines.push({ kind: 'context', oldLine, newLine, text: line });
      currentRawBody.push(line);
      oldLine += 1;
      newLine += 1;
    }
  }

  flush();
  return hunks;
}

/** Builds a valid unified patch containing only the selected hunks in order. */
export function buildCombinedPatch(
  filePath: string,
  hunks: readonly UnifiedDiffHunk[],
  selectedIndices: ReadonlySet<number>,
): string {
  const chosen = hunks.filter((hunk) => selectedIndices.has(hunk.index));
  if (chosen.length === 0) return '';
  const body = chosen.map((hunk) => `${hunk.header}\n${hunk.lines.map((line) => line.text).join('\n')}`).join('\n');
  return `--- a/${filePath}\n+++ b/${filePath}\n${body}\n`;
}

/**
 * Reverses a single working-tree hunk against file text cleanly (fail-closed if
 * the file content does not match the hunk's expected post-change lines).
 */
export function applyReverseHunkToText(content: string, hunk: UnifiedDiffHunk): string | null {
  const fileLines = content.split('\n');
  const expectedNewLines: string[] = [];
  const restoredOldLines: string[] = [];

  for (const entry of hunk.lines) {
    if (entry.kind === 'context') {
      const text = entry.text.startsWith(' ') ? entry.text.slice(1) : entry.text;
      expectedNewLines.push(text);
      restoredOldLines.push(text);
    } else if (entry.kind === 'added') {
      expectedNewLines.push(entry.text.slice(1));
    } else if (entry.kind === 'removed') {
      restoredOldLines.push(entry.text.slice(1));
    }
  }

  const startIdx = Math.max(0, hunk.newStart === 0 ? 0 : hunk.newStart - 1);
  if (startIdx + expectedNewLines.length > fileLines.length) {
    return null;
  }
  for (let i = 0; i < expectedNewLines.length; i += 1) {
    if (fileLines[startIdx + i] !== expectedNewLines[i]) {
      return null;
    }
  }

  const nextLines = [
    ...fileLines.slice(0, startIdx),
    ...restoredOldLines,
    ...fileLines.slice(startIdx + expectedNewLines.length),
  ];
  return nextLines.join('\n');
}

export function stepHunkIndex(currentIndex: number, total: number, delta: 1 | -1): number {
  if (total <= 0) return 0;
  const clamped = Math.max(0, Math.min(currentIndex, total - 1));
  return Math.max(0, Math.min(total - 1, clamped + delta));
}

export interface HunkStagingPanelProps {
  readonly path: string;
  readonly diff: string;
  readonly staged?: boolean;
  readonly loading?: boolean;
  readonly error?: string | null;
  readonly truncated?: boolean;
  readonly onStageHunk?: (hunk: UnifiedDiffHunk, nextStaged: boolean) => Promise<void>;
  readonly onDiscardHunk?: (hunk: UnifiedDiffHunk) => Promise<void>;
  readonly onSelectionChange?: (selectedIndices: number[], combinedPatch: string) => void;
  readonly onCopyPatch?: (patchText: string, label: string) => void;
}

export function HunkStagingPanel({
  path,
  diff,
  staged = false,
  loading = false,
  error = null,
  truncated = false,
  onStageHunk,
  onDiscardHunk,
  onSelectionChange,
  onCopyPatch,
}: HunkStagingPanelProps) {
  const parsedHunks = useMemo(() => parseUnifiedDiffHunks(diff, path), [diff, path]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedHunks, setSelectedHunks] = useState<Set<number>>(() => new Set());
  const [discardedHunks, setDiscardedHunks] = useState<Set<number>>(() => new Set());
  const [confirmDiscardIndex, setConfirmDiscardIndex] = useState<number | null>(null);
  const [busyIndex, setBusyIndex] = useState<number | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const panelRef = useRef<HTMLDivElement | null>(null);
  const cancelDiscardRef = useRef<HTMLButtonElement | null>(null);

  const visibleHunks = useMemo(
    () => parsedHunks.filter((hunk) => !discardedHunks.has(hunk.index)),
    [discardedHunks, parsedHunks],
  );

  // Reset per-diff state when the diff or file changes.
  useEffect(() => {
    setActiveIndex(0);
    setSelectedHunks(staged ? new Set(parsedHunks.map((h) => h.index)) : new Set());
    setDiscardedHunks(new Set());
    setConfirmDiscardIndex(null);
    setActionError(null);
    setFeedback(null);
  }, [diff, parsedHunks, path, staged]);

  useEffect(() => {
    if (confirmDiscardIndex === null) return;
    requestAnimationFrame(() => cancelDiscardRef.current?.focus());
    const onWindowKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setConfirmDiscardIndex(null);
        requestAnimationFrame(() => panelRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onWindowKeyDown);
    return () => window.removeEventListener('keydown', onWindowKeyDown);
  }, [confirmDiscardIndex]);

  const clampedActivePos = visibleHunks.length === 0 ? 0 : Math.min(activeIndex, visibleHunks.length - 1);
  const activeHunk = visibleHunks[clampedActivePos] ?? null;

  const toggleHunkStage = useCallback(
    async (hunk: UnifiedDiffHunk) => {
      if (busyIndex !== null) return;
      const currentlySelected = selectedHunks.has(hunk.index);
      const nextStaged = !currentlySelected;
      setActionError(null);

      if (onStageHunk) {
        setBusyIndex(hunk.index);
        try {
          await onStageHunk(hunk, nextStaged);
        } catch (err) {
          setActionError(err instanceof Error ? err.message : 'Unable to update hunk stage state.');
          setBusyIndex(null);
          return;
        }
        setBusyIndex(null);
      }

      const nextSet = new Set(selectedHunks);
      if (nextStaged) nextSet.add(hunk.index);
      else nextSet.delete(hunk.index);
      setSelectedHunks(nextSet);

      const orderedIndices = Array.from(nextSet).sort((a, b) => a - b);
      onSelectionChange?.(orderedIndices, buildCombinedPatch(path, parsedHunks, nextSet));
      setFeedback(
        nextStaged
          ? `Hunk #${hunk.index + 1} ${onStageHunk ? 'staged' : 'selected for patch'}.`
          : `Hunk #${hunk.index + 1} ${onStageHunk ? 'unstaged' : 'removed from patch'}.`,
      );
    },
    [busyIndex, onSelectionChange, onStageHunk, parsedHunks, path, selectedHunks],
  );

  const confirmDiscard = useCallback(
    async (hunk: UnifiedDiffHunk) => {
      if (busyIndex !== null) return;
      setActionError(null);
      if (onDiscardHunk) {
        setBusyIndex(hunk.index);
        try {
          await onDiscardHunk(hunk);
        } catch (err) {
          setActionError(err instanceof Error ? err.message : 'Unable to discard hunk.');
          setBusyIndex(null);
          return;
        }
        setBusyIndex(null);
      }
      setDiscardedHunks((prev) => {
        const next = new Set(prev);
        next.add(hunk.index);
        return next;
      });
      setSelectedHunks((prev) => {
        if (!prev.has(hunk.index)) return prev;
        const next = new Set(prev);
        next.delete(hunk.index);
        const ordered = Array.from(next).sort((a, b) => a - b);
        onSelectionChange?.(ordered, buildCombinedPatch(path, parsedHunks, next));
        return next;
      });
      setConfirmDiscardIndex(null);
      setFeedback(`Discarded hunk #${hunk.index + 1}.`);
      requestAnimationFrame(() => panelRef.current?.focus());
    },
    [busyIndex, onDiscardHunk, onSelectionChange, parsedHunks, path],
  );

  const copyPatch = useCallback(
    (patchText: string, label: string) => {
      if (onCopyPatch) {
        onCopyPatch(patchText, label);
        setFeedback(`Copied ${label}.`);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        void navigator.clipboard.writeText(patchText).then(
          () => setFeedback(`Copied ${label}.`),
          () => setActionError(`Could not copy ${label}.`),
        );
      }
    },
    [onCopyPatch],
  );

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }

    if (event.key === 'Escape' && confirmDiscardIndex !== null) {
      event.preventDefault();
      setConfirmDiscardIndex(null);
      requestAnimationFrame(() => panelRef.current?.focus());
      return;
    }

    if (confirmDiscardIndex !== null) {
      return;
    }

    if (visibleHunks.length === 0) return;

    if (event.key === 'j' || event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((idx) => stepHunkIndex(idx, visibleHunks.length, 1));
    } else if (event.key === 'k' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((idx) => stepHunkIndex(idx, visibleHunks.length, -1));
    } else if (event.key === ' ' && activeHunk) {
      if (target && target.tagName === 'BUTTON') return;
      event.preventDefault();
      void toggleHunkStage(activeHunk);
    } else if (event.key === 'r' && !event.ctrlKey && !event.metaKey && !event.altKey && activeHunk) {
      event.preventDefault();
      setConfirmDiscardIndex(activeHunk.index);
    }
  };

  if (loading) {
    return (
      <div className={styles.diffEmpty}>
        <Stack>
          <Skeleton
            variant="card"
            width="28rem"
            label={`Loading ${staged ? 'staged' : 'working-tree'} hunks for ${path}…`}
          />
          <Skeleton variant="card" width="28rem" />
        </Stack>
      </div>
    );
  }

  if (error) {
    return (
      <div className={styles.diffEmpty} data-tone="err" role="alert">
        Unable to load diff: {error}
      </div>
    );
  }

  if (visibleHunks.length === 0) {
    return (
      <div className={styles.diffEmpty} role="status">
        No {staged ? 'staged' : 'unstaged'} diff hunks for <code>{path}</code>.
      </div>
    );
  }

  const combinedPatch = buildCombinedPatch(path, parsedHunks, selectedHunks);
  const confirmTargetHunk =
    confirmDiscardIndex !== null ? (visibleHunks.find((h) => h.index === confirmDiscardIndex) ?? null) : null;

  return (
    <div className={styles.hunkStagingPanel} role="region" aria-label={`Hunk staging for ${path}`}>
      <div className={styles.hunkStagingHeader}>
        <div className={styles.hunkStagingMeta}>
          <span className={styles.hunkStagingTitle}>
            {visibleHunks.length} hunk{visibleHunks.length === 1 ? '' : 's'}
          </span>
          <StatusBadge
            tone={selectedHunks.size > 0 ? 'ok' : 'idle'}
            label={`${selectedHunks.size} ${onStageHunk ? 'staged' : 'selected'}`}
          />
          {truncated ? <StatusBadge tone="warn" label="truncated" /> : null}
        </div>
        <div className={styles.hunkStagingMeta}>
          {selectedHunks.size > 0 ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => copyPatch(combinedPatch, `${selectedHunks.size} selected hunk(s)`)}
            >
              Copy selected patch
            </Button>
          ) : null}
          <span className={styles.hunkKeyHints} aria-label="Keyboard shortcuts">
            <kbd className={styles.kbdHint}>j/k</kbd> nav · <kbd className={styles.kbdHint}>Space</kbd> stage ·{' '}
            <kbd className={styles.kbdHint}>r</kbd> discard
          </span>
        </div>
      </div>

      {actionError ? (
        <p className={styles.hunkError} role="alert">
          {actionError}
        </p>
      ) : null}

      {feedback ? (
        <p className={styles.hunkFeedback} role="status" aria-live="polite">
          {feedback}
        </p>
      ) : null}

      {confirmTargetHunk ? (
        <div className={styles.hunkDiscardPrompt} role="alertdialog" aria-label="Confirm discard hunk">
          <div className={styles.hunkDiscardText}>
            <strong>Discard hunk #{confirmTargetHunk.index + 1}?</strong>
            <span>
              Reverts {confirmTargetHunk.header} in <code>{path}</code>. This action cannot be undone.
            </span>
          </div>
          <div className={styles.hunkDiscardActions}>
            <Button
              ref={cancelDiscardRef}
              size="sm"
              variant="ghost"
              disabled={busyIndex !== null}
              onClick={() => {
                setConfirmDiscardIndex(null);
                requestAnimationFrame(() => panelRef.current?.focus());
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="danger"
              busy={busyIndex === confirmTargetHunk.index}
              busyLabel="Discarding…"
              onClick={() => void confirmDiscard(confirmTargetHunk)}
            >
              Confirm discard
            </Button>
          </div>
        </div>
      ) : null}

      <div
        ref={panelRef}
        className={styles.hunkCardList}
        role="listbox"
        aria-label="Diff hunks"
        aria-activedescendant={activeHunk ? `hunk-option-${activeHunk.index}` : undefined}
        tabIndex={0}
        onKeyDown={handleKeyDown}
      >
        {visibleHunks.map((hunk, pos) => {
          const isActive = pos === clampedActivePos;
          const isStaged = selectedHunks.has(hunk.index);
          const isBusy = busyIndex === hunk.index;
          return (
            <div
              key={`${hunk.index}-${hunk.header}`}
              id={`hunk-option-${hunk.index}`}
              className={styles.hunkCard}
              role="option"
              tabIndex={-1}
              aria-selected={isActive}
              data-active={isActive ? 'true' : undefined}
              data-staged={isStaged ? 'true' : undefined}
              onClick={() => setActiveIndex(pos)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  setActiveIndex(pos);
                }
              }}
            >
              <div className={styles.hunkCardBar}>
                <div className={styles.hunkCardHeading}>
                  <span className={styles.hunkIndexPill}>#{hunk.index + 1}</span>
                  <code className={styles.hunkHeaderCode}>{hunk.header}</code>
                  <span className={styles.hunkDeltaCounts}>
                    <span className={styles.hunkDeltaAdd}>+{hunk.addedCount}</span>
                    <span className={styles.hunkDeltaDel}>-{hunk.removedCount}</span>
                  </span>
                  <StatusBadge
                    tone={isStaged ? 'ok' : 'idle'}
                    label={isStaged ? (onStageHunk ? 'Staged' : 'Selected') : 'Unstaged'}
                  />
                </div>
                <div className={styles.hunkCardActions}>
                  <Button
                    size="sm"
                    variant={isStaged ? 'primary' : 'secondary'}
                    busy={isBusy}
                    busyLabel="Updating…"
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveIndex(pos);
                      void toggleHunkStage(hunk);
                    }}
                  >
                    {isStaged ? 'Unstage hunk' : 'Stage hunk'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={(event) => {
                      event.stopPropagation();
                      copyPatch(hunk.patchText, `hunk #${hunk.index + 1}`);
                    }}
                  >
                    Copy
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isBusy}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveIndex(pos);
                      setConfirmDiscardIndex(hunk.index);
                    }}
                    title="Discard hunk (r)"
                  >
                    Discard
                  </Button>
                </div>
              </div>

              <div className={styles.hunkDiffBody}>
                {hunk.lines.map((row, lineIdx) => (
                  <div key={lineIdx} className={styles.hunkDiffRow} data-kind={row.kind}>
                    <span className={styles.hunkDiffNum}>{row.oldLine ?? ''}</span>
                    <span className={styles.hunkDiffNum}>{row.newLine ?? ''}</span>
                    <span className={styles.hunkDiffText}>{row.text || ' '}</span>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
