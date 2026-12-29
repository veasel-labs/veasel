import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useFocusBridge, useOptionalFocusStore } from '../../data/focus';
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
import type {
  FocusDeterministicReviewInput,
  FocusDeterministicReviewResult,
  FocusGitChange,
  FocusProjectRepo,
} from '../../types/focus';
import { requestOpenCodeFile } from '../../shell/events';
import { Button, ConfirmAction, Pagination, StatusBadge, usePagination, type Tone } from '../../ui';
import { Skeleton } from '../../ui/primitives';
import { discardSessionGitHunk, readSessionWorkspaceFile, stageSessionGitHunk } from '../code/codeApi';
import { tokenizeLine } from '../code/syntaxHighlight';
import { dispatchPromptToFocusComposer } from './composerBridge';
import {
  formatDiffAnnotationsPrompt,
  matchesDiffAnnotationLine,
  upsertDiffAnnotation,
  type DiffAnnotation,
  type DiffAnnotationLineTarget,
} from './diffAnnotations';
import { buildSplitDiffRows, parseDiffHunks, resolveSessionFilePath } from './diffFileActions';
import { computeWordDiffPair, type WordDiffSegment } from './diffWord';
import { MarkdownPreviewCard } from './MarkdownPreviewCard';
import styles from './focus.module.css';
import parityStyles from './focusParity.module.css';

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

function HighlightedDiffText({
  text,
  language,
  isDiffLine,
  wordSegments,
  changeKind,
}: {
  text: string;
  language: string;
  isDiffLine: boolean;
  wordSegments?: readonly WordDiffSegment[];
  changeKind?: 'added' | 'removed';
}) {
  if (!text) return null;
  if (wordSegments && wordSegments.length > 0 && changeKind) {
    const hasPrefix = text.startsWith('+') || text.startsWith('-') || text.startsWith(' ');
    const prefix = hasPrefix ? text.slice(0, 1) : '';
    return (
      <>
        {prefix}
        {wordSegments.map((seg, idx) =>
          seg.emphasized ? (
            <span key={idx} className={styles.diffWordEmph} data-change={changeKind}>
              {seg.text}
            </span>
          ) : (
            <span key={idx}>{seg.text}</span>
          ),
        )}
      </>
    );
  }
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

function stripDiffPrefix(text: string): string {
  return text.startsWith('+') || text.startsWith('-') || text.startsWith(' ') ? text.slice(1) : text;
}

function isWhitespaceOnlyChangePair(removedText: string, addedText: string): boolean {
  return stripDiffPrefix(removedText).replace(/\s+/g, '') === stripDiffPrefix(addedText).replace(/\s+/g, '');
}

function filterWhitespaceOnlyLines(diff: string): string {
  const lines = diff.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const next = lines[i + 1] ?? '';
    if (
      line.startsWith('-') &&
      !line.startsWith('---') &&
      next.startsWith('+') &&
      !next.startsWith('+++') &&
      isWhitespaceOnlyChangePair(line, next)
    ) {
      out.push(` ${stripDiffPrefix(next)}`);
      i += 1;
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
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

export function isTestFilePath(filePath: string): boolean {
  return /(?:\.test\.|\.spec\.|_test\.|\/__tests__\/|^__tests__\/|^test_)/i.test(filePath);
}

function InlineAnnotationEditor({
  target,
  comment,
  hasExisting,
  onChangeComment,
  onSave,
  onRemove,
  onCancel,
}: {
  target: DiffAnnotationLineTarget;
  comment: string;
  hasExisting: boolean;
  onChangeComment: (value: string) => void;
  onSave: () => void;
  onRemove?: () => void;
  onCancel: () => void;
}) {
  return (
    <form
      className={styles.diffAnnotationEditor}
      aria-label={`Inline note for ${target.filePath}:${target.lineNumber}`}
      onSubmit={(event) => {
        event.preventDefault();
        onSave();
      }}
    >
      <div className={styles.diffAnnotationEditorHeader}>
        <span>
          Review note: {target.filePath}:{target.lineNumber}
        </span>
      </div>
      <textarea
        aria-label="Inline diff note"
        rows={2}
        value={comment}
        onChange={(event) => onChangeComment(event.target.value)}
        placeholder="Add a review note for this line..."
      />
      <div className={styles.diffAnnotationActions}>
        <Button type="submit" variant="primary" size="sm" disabled={!comment.trim()}>
          {hasExisting ? 'Update note' : 'Save note'}
        </Button>
        {hasExisting && onRemove ? (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove}>
            Remove
          </Button>
        ) : null}
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function InlineAnnotationCard({
  annotation,
  onEdit,
  onRemove,
}: {
  annotation: DiffAnnotation;
  onEdit: () => void;
  onRemove: () => void;
}) {
  return (
    <div className={styles.diffAnnotationCard} data-annotation-id={annotation.id}>
      <div className={styles.diffAnnotationText}>
        <span className={styles.diffAnnotationLineTag}>Line {annotation.lineNumber}</span>
        <span>{annotation.comment}</span>
      </div>
      <div className={styles.diffAnnotationActions}>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Edit note on ${annotation.filePath} line ${annotation.lineNumber}`}
          onClick={onEdit}
        >
          Edit
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={`Remove note on ${annotation.filePath} line ${annotation.lineNumber}`}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>
    </div>
  );
}

export function DiffLines({
  path,
  diff,
  selectedLine,
  wrapLines = false,
  hideWhitespace = false,
  searchQuery = '',
  activeMatchIndex = 0,
  annotations = [],
  editingAnnotation = null,
  editingAnnotationComment = '',
  onSelectLine,
  onStartAnnotate,
  onChangeAnnotationComment,
  onSaveAnnotation,
  onCancelAnnotation,
  onRemoveAnnotation,
}: {
  path: string;
  diff: string;
  selectedLine?: SelectedDiffLine | null;
  wrapLines?: boolean;
  hideWhitespace?: boolean;
  searchQuery?: string;
  activeMatchIndex?: number;
  annotations?: readonly DiffAnnotation[];
  editingAnnotation?: DiffAnnotationLineTarget | null;
  editingAnnotationComment?: string;
  onSelectLine?: (line: SelectedDiffLine) => void;
  onStartAnnotate?: (target: DiffAnnotationLineTarget) => void;
  onChangeAnnotationComment?: (value: string) => void;
  onSaveAnnotation?: () => void;
  onCancelAnnotation?: () => void;
  onRemoveAnnotation?: (id: string) => void;
}) {
  const effectiveDiff = useMemo(
    () => (hideWhitespace ? filterWhitespaceOnlyLines(diff) : diff),
    [diff, hideWhitespace],
  );
  const lines = useMemo(() => buildUnifiedLineMeta(effectiveDiff), [effectiveDiff]);
  const needle = searchQuery.trim().toLowerCase();
  const activeMatchRef = useRef<HTMLDivElement | null>(null);
  const matchRowIndices = useMemo(() => {
    if (!needle) return [];
    const indices: number[] = [];
    for (const entry of lines) {
      if (entry.text.toLowerCase().includes(needle)) indices.push(entry.index);
    }
    return indices;
  }, [lines, needle]);
  const activeMatchLineIdx =
    matchRowIndices.length > 0 ? matchRowIndices[activeMatchIndex % matchRowIndices.length] : -1;

  useEffect(() => {
    if (needle && activeMatchRef.current && typeof activeMatchRef.current.scrollIntoView === 'function') {
      activeMatchRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [activeMatchIndex, activeMatchLineIdx, needle]);

  const wordSegmentsByIndex = useMemo(() => {
    const map = new Map<number, { segments: readonly WordDiffSegment[]; kind: 'added' | 'removed' }>();
    for (let i = 0; i < lines.length - 1; i += 1) {
      const curr = lines[i];
      const next = lines[i + 1];
      if (curr?.change === 'removed' && next?.change === 'added') {
        const pair = computeWordDiffPair(stripDiffPrefix(curr.text), stripDiffPrefix(next.text));
        map.set(curr.index, { segments: pair.removed, kind: 'removed' });
        map.set(next.index, { segments: pair.added, kind: 'added' });
      }
    }
    return map;
  }, [lines]);
  const language = useMemo(() => languageFromPath(path), [path]);
  return (
    <pre className={styles.diffPreview} data-wrap={wrapLines || undefined} aria-label={`Changes to ${path}`}>
      {lines.map((entry) => {
        const active =
          selectedLine !== null &&
          selectedLine !== undefined &&
          selectedLine.path === path &&
          selectedLine.line === entry.lineNumber &&
          selectedLine.preview === entry.text;
        const isCodeLine = !entry.isHeader;
        const wordInfo = wordSegmentsByIndex.get(entry.index);
        const isSearchMatch = Boolean(needle && entry.text.toLowerCase().includes(needle));
        const isActiveMatch = isSearchMatch && entry.index === activeMatchLineIdx;
        const target: DiffAnnotationLineTarget = {
          filePath: path,
          lineNumber: entry.lineNumber,
          lineContent: entry.text,
        };
        const lineAnnotation = isCodeLine
          ? annotations.find((entryAnn) => matchesDiffAnnotationLine(entryAnn, target))
          : undefined;
        const isEditingThisLine = Boolean(
          isCodeLine && editingAnnotation && matchesDiffAnnotationLine(editingAnnotation, target),
        );
        return onSelectLine ? (
          <Fragment key={entry.index}>
            <div
              ref={isActiveMatch ? activeMatchRef : undefined}
              className={styles.diffLineRow}
              data-change={entry.change}
              data-selected={active ? 'true' : undefined}
              data-search-match={isSearchMatch ? 'true' : undefined}
              data-active-match={isActiveMatch ? 'true' : undefined}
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
                <HighlightedDiffText
                  text={entry.text}
                  language={language}
                  isDiffLine={isCodeLine}
                  wordSegments={wordInfo?.segments}
                  changeKind={wordInfo?.kind}
                />
              </span>
              {isCodeLine && onStartAnnotate ? (
                <button
                  type="button"
                  className={styles.diffAnnotateButton}
                  data-annotated={lineAnnotation ? 'true' : undefined}
                  aria-label={
                    entry.change === 'removed'
                      ? `Annotate ${path} removed line ${entry.lineNumber}`
                      : `Annotate ${path} line ${entry.lineNumber}`
                  }
                  title={lineAnnotation ? 'Edit inline note' : 'Add inline note'}
                  onClick={() => onStartAnnotate(target)}
                >
                  {lineAnnotation ? 'Note' : '+'}
                </button>
              ) : null}
            </div>
            {isEditingThisLine &&
            editingAnnotation &&
            onChangeAnnotationComment &&
            onSaveAnnotation &&
            onCancelAnnotation ? (
              <InlineAnnotationEditor
                target={editingAnnotation}
                comment={editingAnnotationComment}
                hasExisting={Boolean(lineAnnotation)}
                onChangeComment={onChangeAnnotationComment}
                onSave={onSaveAnnotation}
                onRemove={
                  lineAnnotation && onRemoveAnnotation ? () => onRemoveAnnotation(lineAnnotation.id) : undefined
                }
                onCancel={onCancelAnnotation}
              />
            ) : lineAnnotation && onStartAnnotate && onRemoveAnnotation ? (
              <InlineAnnotationCard
                annotation={lineAnnotation}
                onEdit={() => onStartAnnotate(target)}
                onRemove={() => onRemoveAnnotation(lineAnnotation.id)}
              />
            ) : null}
          </Fragment>
        ) : (
          <span key={entry.index} data-change={entry.change}>
            <HighlightedDiffText
              text={`${entry.text}\n`}
              language={language}
              isDiffLine={isCodeLine}
              wordSegments={wordInfo?.segments}
              changeKind={wordInfo?.kind}
            />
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
  wrapLines = false,
  hideWhitespace = false,
  searchQuery = '',
  activeMatchIndex = 0,
  annotations = [],
  editingAnnotation = null,
  editingAnnotationComment = '',
  onSelectLine,
  onStartAnnotate,
  onChangeAnnotationComment,
  onSaveAnnotation,
  onCancelAnnotation,
  onRemoveAnnotation,
}: {
  path: string;
  diff: string;
  selectedLine?: SelectedDiffLine | null;
  wrapLines?: boolean;
  hideWhitespace?: boolean;
  searchQuery?: string;
  activeMatchIndex?: number;
  annotations?: readonly DiffAnnotation[];
  editingAnnotation?: DiffAnnotationLineTarget | null;
  editingAnnotationComment?: string;
  onSelectLine?: (line: SelectedDiffLine) => void;
  onStartAnnotate?: (target: DiffAnnotationLineTarget) => void;
  onChangeAnnotationComment?: (value: string) => void;
  onSaveAnnotation?: () => void;
  onCancelAnnotation?: () => void;
  onRemoveAnnotation?: (id: string) => void;
}) {
  const effectiveDiff = useMemo(
    () => (hideWhitespace ? filterWhitespaceOnlyLines(diff) : diff),
    [diff, hideWhitespace],
  );
  const rows = useMemo(() => buildSplitDiffRows(effectiveDiff), [effectiveDiff]);
  const hunks = useMemo(() => parseDiffHunks(effectiveDiff), [effectiveDiff]);
  const language = useMemo(() => languageFromPath(path), [path]);
  const needle = searchQuery.trim().toLowerCase();
  const activeMatchRef = useRef<HTMLDivElement | null>(null);
  const matchingRowIndices = useMemo(() => {
    if (!needle) return [];
    const indices: number[] = [];
    rows.forEach((row, idx) => {
      if (row.kind === 'hunk') {
        if ((row.header ?? '').toLowerCase().includes(needle)) indices.push(idx);
      } else if (
        (row.left?.text ?? '').toLowerCase().includes(needle) ||
        (row.right?.text ?? '').toLowerCase().includes(needle)
      ) {
        indices.push(idx);
      }
    });
    return indices;
  }, [needle, rows]);
  const activeMatchRowIdx =
    matchingRowIndices.length > 0 ? matchingRowIndices[activeMatchIndex % matchingRowIndices.length] : -1;

  useEffect(() => {
    if (needle && activeMatchRef.current && typeof activeMatchRef.current.scrollIntoView === 'function') {
      activeMatchRef.current.scrollIntoView({ block: 'nearest' });
    }
  }, [activeMatchIndex, activeMatchRowIdx, needle]);

  let currentHunk = hunks[0]?.patchText ?? effectiveDiff;
  return (
    <div
      className={styles.splitDiff}
      data-wrap={wrapLines || undefined}
      role="region"
      aria-label={`Changes to ${path}`}
    >
      {rows.map((row, index) => {
        if (row.kind === 'hunk') {
          currentHunk = hunks.find((h) => h.header === row.header)?.patchText ?? row.header ?? currentHunk;
          const hunkMatch = Boolean(needle && (row.header ?? '').toLowerCase().includes(needle));
          const isActiveHunkMatch = hunkMatch && index === activeMatchRowIdx;
          return (
            <div
              key={`hunk-${index}`}
              ref={isActiveHunkMatch ? activeMatchRef : undefined}
              className={styles.splitDiffHunk}
              data-search-match={hunkMatch ? 'true' : undefined}
              data-active-match={isActiveHunkMatch ? 'true' : undefined}
            >
              {row.header}
            </div>
          );
        }
        const hunkPatch = currentHunk;
        const leftLineNum = row.left?.oldLine ?? row.left?.newLine ?? index + 1;
        const rightLineNum = row.right?.newLine ?? row.right?.oldLine ?? index + 1;
        const leftMatch = Boolean(needle && (row.left?.text ?? '').toLowerCase().includes(needle));
        const rightMatch = Boolean(needle && (row.right?.text ?? '').toLowerCase().includes(needle));
        const isActiveRowMatch = (leftMatch || rightMatch) && index === activeMatchRowIdx;
        const wordPair =
          row.left?.kind === 'removed' && row.right?.kind === 'added'
            ? computeWordDiffPair(stripDiffPrefix(row.left.text), stripDiffPrefix(row.right.text))
            : null;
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
        const leftTarget: DiffAnnotationLineTarget | null = row.left
          ? { filePath: path, lineNumber: leftLineNum, lineContent: row.left.text }
          : null;
        const rightTarget: DiffAnnotationLineTarget | null = row.right
          ? { filePath: path, lineNumber: rightLineNum, lineContent: row.right.text }
          : null;
        const leftAnnotation = leftTarget
          ? annotations.find((entryAnn) => matchesDiffAnnotationLine(entryAnn, leftTarget))
          : undefined;
        const rightAnnotation = rightTarget
          ? annotations.find((entryAnn) => matchesDiffAnnotationLine(entryAnn, rightTarget))
          : undefined;
        const isEditingLeft = Boolean(
          leftTarget && editingAnnotation && matchesDiffAnnotationLine(editingAnnotation, leftTarget),
        );
        const isEditingRight = Boolean(
          rightTarget && editingAnnotation && matchesDiffAnnotationLine(editingAnnotation, rightTarget),
        );
        return (
          <Fragment key={`row-${index}`}>
            <div
              ref={isActiveRowMatch ? activeMatchRef : undefined}
              className={styles.splitDiffRow}
              data-search-match={leftMatch || rightMatch ? 'true' : undefined}
              data-active-match={isActiveRowMatch ? 'true' : undefined}
            >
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
                    <HighlightedDiffText
                      text={row.left.text}
                      language={language}
                      isDiffLine
                      wordSegments={wordPair?.removed}
                      changeKind={wordPair ? 'removed' : undefined}
                    />
                  </code>
                  {leftTarget && onStartAnnotate ? (
                    <button
                      type="button"
                      className={styles.diffAnnotateButton}
                      data-annotated={leftAnnotation ? 'true' : undefined}
                      aria-label={`Annotate ${path} left line ${leftLineNum}`}
                      title={leftAnnotation ? 'Edit inline note' : 'Add inline note'}
                      onClick={() => onStartAnnotate(leftTarget)}
                    >
                      {leftAnnotation ? 'Note' : '+'}
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className={styles.splitDiffCell} data-change={row.left?.kind}>
                  <span className={styles.splitLineNum}>{row.left?.oldLine ?? ''}</span>
                  <code>
                    <HighlightedDiffText
                      text={row.left?.text ?? ''}
                      language={language}
                      isDiffLine
                      wordSegments={wordPair?.removed}
                      changeKind={wordPair ? 'removed' : undefined}
                    />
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
                    <HighlightedDiffText
                      text={row.right.text}
                      language={language}
                      isDiffLine
                      wordSegments={wordPair?.added}
                      changeKind={wordPair ? 'added' : undefined}
                    />
                  </code>
                  {rightTarget && onStartAnnotate ? (
                    <button
                      type="button"
                      className={styles.diffAnnotateButton}
                      data-annotated={rightAnnotation ? 'true' : undefined}
                      aria-label={`Annotate ${path} line ${rightLineNum}`}
                      title={rightAnnotation ? 'Edit inline note' : 'Add inline note'}
                      onClick={() => onStartAnnotate(rightTarget)}
                    >
                      {rightAnnotation ? 'Note' : '+'}
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className={styles.splitDiffCell} data-change={row.right?.kind}>
                  <span className={styles.splitLineNum}>{row.right?.newLine ?? ''}</span>
                  <code>
                    <HighlightedDiffText
                      text={row.right?.text ?? ''}
                      language={language}
                      isDiffLine
                      wordSegments={wordPair?.added}
                      changeKind={wordPair ? 'added' : undefined}
                    />
                  </code>
                </div>
              )}
            </div>
            {isEditingLeft &&
            editingAnnotation &&
            onChangeAnnotationComment &&
            onSaveAnnotation &&
            onCancelAnnotation ? (
              <InlineAnnotationEditor
                target={editingAnnotation}
                comment={editingAnnotationComment}
                hasExisting={Boolean(leftAnnotation)}
                onChangeComment={onChangeAnnotationComment}
                onSave={onSaveAnnotation}
                onRemove={
                  leftAnnotation && onRemoveAnnotation ? () => onRemoveAnnotation(leftAnnotation.id) : undefined
                }
                onCancel={onCancelAnnotation}
              />
            ) : leftAnnotation && leftTarget && onStartAnnotate && onRemoveAnnotation ? (
              <InlineAnnotationCard
                annotation={leftAnnotation}
                onEdit={() => onStartAnnotate(leftTarget)}
                onRemove={() => onRemoveAnnotation(leftAnnotation.id)}
              />
            ) : null}
            {isEditingRight &&
            !isEditingLeft &&
            editingAnnotation &&
            onChangeAnnotationComment &&
            onSaveAnnotation &&
            onCancelAnnotation ? (
              <InlineAnnotationEditor
                target={editingAnnotation}
                comment={editingAnnotationComment}
                hasExisting={Boolean(rightAnnotation)}
                onChangeComment={onChangeAnnotationComment}
                onSave={onSaveAnnotation}
                onRemove={
                  rightAnnotation && onRemoveAnnotation ? () => onRemoveAnnotation(rightAnnotation.id) : undefined
                }
                onCancel={onCancelAnnotation}
              />
            ) : rightAnnotation && rightTarget && !leftAnnotation && onStartAnnotate && onRemoveAnnotation ? (
              <InlineAnnotationCard
                annotation={rightAnnotation}
                onEdit={() => onStartAnnotate(rightTarget)}
                onRemove={() => onRemoveAnnotation(rightAnnotation.id)}
              />
            ) : rightAnnotation &&
              rightTarget &&
              leftAnnotation &&
              rightAnnotation.id !== leftAnnotation.id &&
              onStartAnnotate &&
              onRemoveAnnotation ? (
              <InlineAnnotationCard
                annotation={rightAnnotation}
                onEdit={() => onStartAnnotate(rightTarget)}
                onRemove={() => onRemoveAnnotation(rightAnnotation.id)}
              />
            ) : null}
          </Fragment>
        );
      })}
    </div>
  );
}

function normalizeRepoPath(value: string): string {
  return value.replaceAll('\\', '/').replace(/\/+$/, '');
}

export interface DeterministicReviewTrigger {
  id: number;
  scope?: 'uncommitted' | 'base' | 'commit';
  target?: string;
}

function reviewSeverityTone(severity: string): Tone {
  const s = severity.toLowerCase();
  if (s === 'high' || s === 'critical' || s === 'error') return 'err';
  if (s === 'medium' || s === 'warn' || s === 'warning') return 'warn';
  return 'info';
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
  projectHref,
  projectRepos = [],
  activeRepoPath,
  onSelectRepo,
  onDiffLayoutChange,
  onSendAnnotationsPrompt,
  reviewTrigger,
}: {
  threadId: string;
  threadCwd?: string;
  projectId?: string | null;
  projectHref?: string;
  projectRepos?: readonly FocusProjectRepo[];
  activeRepoPath?: string;
  onSelectRepo?: (path: string) => void;
  onDiffLayoutChange?: (layout: 'unified' | 'split') => void;
  onSendAnnotationsPrompt?: (prompt: string) => void;
  reviewTrigger?: DeterministicReviewTrigger | null;
}) {
  const bridge = useFocusBridge();
  const focusStore = useOptionalFocusStore();
  const queryClient = useQueryClient();
  const baseUrl = useResolvedVeaselBackendUrl();
  const isMultiRepo = projectRepos.length > 1;
  const effectiveCwd = activeRepoPath?.trim() || threadCwd || '';
  const repoOverride =
    effectiveCwd && threadCwd && normalizeRepoPath(effectiveCwd) !== normalizeRepoPath(threadCwd)
      ? effectiveCwd
      : undefined;
  const [selected, setSelected] = useState<{ path: string; staged: boolean } | null>(null);
  const [selectedProposalId, setSelectedProposalId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState<'unified' | 'split'>('unified');
  const [wrapLines, setWrapLines] = useState(false);
  const [hideWhitespace, setHideWhitespace] = useState(false);
  const [hideTestFiles, setHideTestFiles] = useState(false);
  const [diffScope, setDiffScope] = useState<'working' | 'merge-base' | 'turn' | 'compare'>('working');
  const [compareBase, setCompareBase] = useState('main');
  const [compareHead, setCompareHead] = useState('HEAD');
  const [compareMode, setCompareMode] = useState<'three' | 'two'>('three');
  const [diffSearchOpen, setDiffSearchOpen] = useState(false);
  const [diffSearchQuery, setDiffSearchQuery] = useState('');
  const [diffSearchIndex, setDiffSearchIndex] = useState(0);
  const [fileFilterQuery, setFileFilterQuery] = useState('');
  const [reviewSeverityFilter, setReviewSeverityFilter] = useState<'all' | 'high' | 'medium' | 'low'>('all');
  const [mdMode, setMdMode] = useState<'preview' | 'diff'>('preview');
  const [hunkBusyIndex, setHunkBusyIndex] = useState<number | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);
  const [selectedLine, setSelectedLine] = useState<SelectedDiffLine | null>(null);
  const [commentText, setCommentText] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [commentReceipt, setCommentReceipt] = useState<DiffCommentCreateResponse | null>(null);
  const [annotations, setAnnotations] = useState<DiffAnnotation[]>([]);
  const [editingAnnotation, setEditingAnnotation] = useState<DiffAnnotationLineTarget | null>(null);
  const [editingAnnotationComment, setEditingAnnotationComment] = useState('');
  const [annotationNotice, setAnnotationNotice] = useState<string | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [reviewResult, setReviewResult] = useState<FocusDeterministicReviewResult | null>(null);
  const lastReviewTriggerRef = useRef<number>(0);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        event.stopPropagation();
        setDiffSearchOpen(true);
      }
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    setSelected(null);
    setSelectedProposalId(null);
    setActionError(null);
    setCopyFeedback(null);
    setSelectedLine(null);
    setCommentText('');
    setCommentError(null);
    setCommentReceipt(null);
    setAnnotations([]);
    setEditingAnnotation(null);
    setEditingAnnotationComment('');
    setAnnotationNotice(null);
    setReviewError(null);
    setReviewResult(null);
  }, [threadId, effectiveCwd]);

  const runReview = async (input?: FocusDeterministicReviewInput) => {
    if (!bridge?.runDeterministicReview || reviewBusy) return;
    setReviewBusy(true);
    setReviewError(null);
    try {
      const payload: FocusDeterministicReviewInput = input ?? {
        scope: diffScope === 'merge-base' ? 'base' : 'uncommitted',
        ...(diffScope === 'merge-base' ? { base_ref: compareBase.trim() || 'main' } : {}),
      };
      const res = await bridge.runDeterministicReview(threadId, payload);
      if (!res.ok) {
        setReviewError(res.error);
        return;
      }
      setReviewResult(res.value);
    } finally {
      setReviewBusy(false);
    }
  };

  useEffect(() => {
    if (!reviewTrigger || reviewTrigger.id === lastReviewTriggerRef.current) return;
    lastReviewTriggerRef.current = reviewTrigger.id;
    const scope = reviewTrigger.scope ?? 'uncommitted';
    void runReview({
      scope,
      ...(scope === 'base' && reviewTrigger.target ? { base_ref: reviewTrigger.target } : {}),
      ...(scope === 'commit' && reviewTrigger.target ? { commit: reviewTrigger.target } : {}),
    });
  });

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

  const repoStatusQueries = useQueries({
    queries: isMultiRepo
      ? projectRepos.map((repo) => {
          const override =
            threadCwd && normalizeRepoPath(repo.path) !== normalizeRepoPath(threadCwd) ? repo.path : undefined;
          return {
            queryKey: ['focus', 'git', threadId, 'changes', override ?? ''],
            queryFn: async () => {
              const result = override
                ? await bridge?.gitChanges(threadId, override)
                : await bridge?.gitChanges(threadId);
              if (!result) throw new Error('Unavailable');
              if (!result.ok) throw new Error(result.error);
              return result.value;
            },
            enabled: bridge !== undefined,
            staleTime: 15_000,
            retry: false,
          };
        })
      : [],
  });

  const changes = useQuery({
    queryKey: ['focus', 'git', threadId, 'changes', repoOverride ?? ''],
    queryFn: async () => {
      const result = repoOverride
        ? await bridge?.gitChanges(threadId, repoOverride)
        : await bridge?.gitChanges(threadId);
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
  useEffect(() => {
    onDiffLayoutChange?.(diffMode);
  }, [diffMode, onDiffLayoutChange]);

  const diff = useQuery({
    queryKey: [
      'focus',
      'git',
      threadId,
      'diff',
      repoOverride ?? '',
      active?.path ?? '',
      active?.staged ?? false,
      diffScope,
    ],
    queryFn: async () => {
      if (diffScope === 'turn' && active?.path) {
        const turnEdit = (edits.data ?? []).find((entry) => entry.path === active.path);
        if (turnEdit && baseUrl) {
          const detail = await getWorkspaceEdit(threadId, turnEdit.id, { baseUrl });
          return {
            path: active.path,
            staged: false,
            diff: detail.diff ?? '',
            truncated: false,
          };
        }
        const turnFallback = repoOverride
          ? await bridge?.gitDiff(threadId, active.path, false, 'merge-base', repoOverride)
          : await bridge?.gitDiff(threadId, active.path, false, 'merge-base');
        if (!turnFallback) throw new Error('Sessions run inside the Veasel Desktop app.');
        if (!turnFallback.ok) throw new Error(turnFallback.error);
        return turnFallback.value;
      }
      const apiScope = diffScope === 'merge-base' ? 'merge-base' : 'working';
      const result = repoOverride
        ? await bridge?.gitDiff(threadId, active?.path ?? '', active?.staged ?? false, apiScope, repoOverride)
        : await bridge?.gitDiff(threadId, active?.path ?? '', active?.staged ?? false, apiScope);
      if (!result) throw new Error('Sessions run inside the Veasel Desktop app.');
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    enabled:
      bridge !== undefined &&
      active !== null &&
      diffScope !== 'compare' &&
      !(changes.data?.changes.find((c) => c.path === active.path)?.untracked ?? false),
    staleTime: 0,
    retry: false,
  });

  const compareQuery = useQuery({
    queryKey: ['focus', 'git', threadId, 'compare', repoOverride ?? '', compareBase, compareHead, compareMode],
    queryFn: async () => {
      if (!bridge?.gitCompare) throw new Error('Ref compare requires the Veasel git compare bridge.');
      const res = repoOverride
        ? await bridge.gitCompare(
            threadId,
            compareBase.trim() || 'main',
            compareHead.trim() || 'HEAD',
            compareMode,
            repoOverride,
          )
        : await bridge.gitCompare(threadId, compareBase.trim() || 'main', compareHead.trim() || 'HEAD', compareMode);
      if (!res.ok) throw new Error(res.error);
      return res.value;
    },
    enabled: bridge !== undefined && diffScope === 'compare' && typeof bridge?.gitCompare === 'function',
    staleTime: 10_000,
    retry: false,
  });

  const isMarkdownFile = Boolean(active && /\.(?:md|mdx)$/i.test(active.path));
  const markdownContentQuery = useQuery({
    queryKey: ['focus', 'file-preview', threadId, active?.path ?? ''],
    queryFn: async () => {
      if (!active?.path) return '';
      const res = await readSessionWorkspaceFile(threadId, active.path, { editor: false, lsp: false, checked: true });
      return res.content;
    },
    enabled: Boolean(isMarkdownFile && mdMode === 'preview' && active?.path),
    staleTime: 5_000,
    retry: false,
  });

  const markdownFallbackSource = useMemo(() => {
    const raw = diff.data?.diff ?? '';
    if (!raw) return '';
    return raw
      .split('\n')
      .filter(
        (line) =>
          !line.startsWith('diff ') &&
          !line.startsWith('index ') &&
          !line.startsWith('---') &&
          !line.startsWith('+++') &&
          !line.startsWith('@@') &&
          !line.startsWith('-'),
      )
      .map((line) => (line.startsWith('+') || line.startsWith(' ') ? line.slice(1) : line))
      .join('\n');
  }, [diff.data?.diff]);

  const handleStageOrDiscardHunk = async (action: 'stage' | 'discard', hunkIndex: number, patchText: string) => {
    if (!active) return;
    setHunkBusyIndex(hunkIndex);
    setActionError(null);
    const fullPatch = patchText.startsWith('--- ')
      ? patchText
      : `--- a/${active.path}\n+++ b/${active.path}\n${patchText}\n`;
    try {
      if (action === 'stage') {
        await stageSessionGitHunk(threadId, {
          path: active.path,
          staged: !active.staged,
          hunkIndex,
          patch: fullPatch,
        });
        flashCopied(`${active.staged ? 'Unstaged' : 'Staged'} hunk ${hunkIndex + 1}`);
      } else {
        await discardSessionGitHunk(threadId, {
          path: active.path,
          hunkIndex,
          patch: fullPatch,
        });
        flashCopied(`Discarded hunk ${hunkIndex + 1}`);
      }
      await queryClient.invalidateQueries({ queryKey: ['focus', 'git', threadId] });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : `Unable to ${action} hunk.`);
    } finally {
      setHunkBusyIndex(null);
    }
  };

  const activeFullPath = active ? resolveSessionFilePath(effectiveCwd || threadCwd, active.path) : null;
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

  const handleStartAnnotate = (target: DiffAnnotationLineTarget) => {
    const existing = annotations.find((entry) => matchesDiffAnnotationLine(entry, target));
    setEditingAnnotation(target);
    setEditingAnnotationComment(existing?.comment ?? '');
    setAnnotationNotice(null);
  };

  const handleSaveAnnotation = () => {
    if (!editingAnnotation) return;
    setAnnotations((prev) => upsertDiffAnnotation(prev, editingAnnotation, editingAnnotationComment));
    setEditingAnnotation(null);
    setEditingAnnotationComment('');
  };

  const handleCancelAnnotation = () => {
    setEditingAnnotation(null);
    setEditingAnnotationComment('');
  };

  const handleRemoveAnnotation = (id: string) => {
    setAnnotations((prev) => prev.filter((entry) => entry.id !== id));
    if (
      editingAnnotation &&
      annotations.some((entry) => entry.id === id && matchesDiffAnnotationLine(entry, editingAnnotation))
    ) {
      setEditingAnnotation(null);
      setEditingAnnotationComment('');
    }
  };

  const handleClearAnnotations = () => {
    setAnnotations([]);
    setEditingAnnotation(null);
    setEditingAnnotationComment('');
    setAnnotationNotice(null);
  };

  const handleSendAnnotations = () => {
    const prompt = formatDiffAnnotationsPrompt(annotations);
    if (!prompt) return;
    const count = annotations.length;
    if (onSendAnnotationsPrompt) {
      onSendAnnotationsPrompt(prompt);
    } else {
      dispatchPromptToFocusComposer({
        text: prompt,
        focusStore,
        threadId,
        focusComposer: true,
      });
    }
    setAnnotations([]);
    setEditingAnnotation(null);
    setEditingAnnotationComment('');
    setAnnotationNotice(`Added ${count} review ${count === 1 ? 'note' : 'notes'} to Focus composer.`);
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

  const activeDiffText =
    diffScope === 'compare'
      ? (compareQuery.data?.files.find((f) => f.path === active?.path)?.diff ?? compareQuery.data?.diff ?? '')
      : (diff.data?.diff ?? '');
  const diffSearchMatchCount = useMemo(() => {
    const q = diffSearchQuery.trim().toLowerCase();
    if (!q || !activeDiffText) return 0;
    return activeDiffText.split('\n').filter((line) => line.toLowerCase().includes(q)).length;
  }, [activeDiffText, diffSearchQuery]);

  useEffect(() => {
    setDiffSearchIndex(0);
  }, [active?.path, diffMode, diffSearchQuery]);

  const allGitChanges = useMemo(() => changes.data?.changes ?? [], [changes.data?.changes]);
  const nonTestChanges = useMemo(
    () => (hideTestFiles ? allGitChanges.filter((c) => !isTestFilePath(c.path)) : allGitChanges),
    [allGitChanges, hideTestFiles],
  );
  const hiddenTestCount = allGitChanges.length - nonTestChanges.length;
  const gitChanges = useMemo(() => {
    const q = fileFilterQuery.trim().toLowerCase();
    if (!q) return nonTestChanges;
    return nonTestChanges.filter((c) => c.path.toLowerCase().includes(q));
  }, [fileFilterQuery, nonTestChanges]);
  const changedFilesPagination = usePagination(
    gitChanges,
    10,
    `${threadId}:${effectiveCwd}:${hideTestFiles}:${fileFilterQuery}`,
  );

  const reviewFindings = useMemo(() => reviewResult?.findings ?? [], [reviewResult?.findings]);
  const reviewSeverityCounts = useMemo(() => {
    let high = 0;
    let medium = 0;
    let low = 0;
    for (const f of reviewFindings) {
      const s = f.severity.toLowerCase();
      if (s === 'high' || s === 'critical' || s === 'error') high += 1;
      else if (s === 'medium' || s === 'warn' || s === 'warning') medium += 1;
      else low += 1;
    }
    return { all: reviewFindings.length, high, medium, low };
  }, [reviewFindings]);
  const filteredReviewFindings = useMemo(() => {
    if (reviewSeverityFilter === 'all') return reviewFindings;
    return reviewFindings.filter((f) => {
      const s = f.severity.toLowerCase();
      if (reviewSeverityFilter === 'high') return s === 'high' || s === 'critical' || s === 'error';
      if (reviewSeverityFilter === 'medium') return s === 'medium' || s === 'warn' || s === 'warning';
      return s !== 'high' && s !== 'critical' && s !== 'error' && s !== 'medium' && s !== 'warn' && s !== 'warning';
    });
  }, [reviewFindings, reviewSeverityFilter]);

  const repoSwitcherBar =
    isMultiRepo && onSelectRepo ? (
      <div className={styles.repoSwitcherBar} role="tablist" aria-label="Project repositories">
        {projectRepos.map((repo, index) => {
          const isSelected = normalizeRepoPath(repo.path) === normalizeRepoPath(effectiveCwd);
          const repoQuery = repoStatusQueries[index];
          const count = repoQuery?.data?.changes.length ?? 0;
          const truncated = repoQuery?.data?.truncated ?? false;
          return (
            <button
              key={repo.path}
              type="button"
              role="tab"
              aria-selected={isSelected}
              className={styles.repoSwitcherPill}
              data-active={isSelected || undefined}
              data-dirty={count > 0 || undefined}
              onClick={() => onSelectRepo(repo.path)}
              title={`${repo.name} (${repo.path})`}
            >
              {count > 0 ? <span className={styles.repoSwitcherDot} aria-hidden="true" /> : null}
              <span className={styles.repoSwitcherName}>{repo.name}</span>
              {count > 0 ? (
                <span className={styles.repoSwitcherCount}>
                  {count}
                  {truncated ? '+' : ''}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    ) : null;

  if (changes.isPending && pendingProposals.length === 0)
    return (
      <div ref={containerRef}>
        {repoSwitcherBar}
        <div className={styles.changesSkeleton} aria-label="Reading working tree">
          <Skeleton variant="row" lines={4} label="Reading working tree" />
        </div>
      </div>
    );

  if (changes.isError && pendingProposals.length === 0) {
    return (
      <div ref={containerRef}>
        {repoSwitcherBar}
        <p className={styles.quiet} role="alert">
          {changes.error.message}
        </p>
      </div>
    );
  }

  const workbenchHeader = projectId ? (
    <div className={styles.changesWorkbenchBar}>
      <Link className={styles.worldToggleLink} to={projectHref ?? `/projects/${encodeURIComponent(projectId)}`}>
        Open in Project Workbench
      </Link>
    </div>
  ) : null;
  const activeEntry = active ? allGitChanges.find((entry) => entry.path === active.path) : undefined;
  const compareActivePath = active?.path ?? compareQuery.data?.files?.[0]?.path ?? `${compareBase}..${compareHead}`;
  const hasCompareOutput = diffScope === 'compare' && Boolean(compareQuery.data);

  return (
    <div ref={containerRef}>
      {repoSwitcherBar}
      {workbenchHeader}
      {pendingSection}
      {reviewError ? (
        <p className={styles.proposalError} role="alert">
          {reviewError}
        </p>
      ) : null}
      {reviewResult ? (
        <section className={parityStyles.reviewFindingsPanel} aria-label="Deterministic review findings">
          <div className={parityStyles.compactRow}>
            <strong className={parityStyles.itemTitle}>
              Deterministic Review ({reviewResult.findings.length} finding
              {reviewResult.findings.length === 1 ? '' : 's'})
            </strong>
            <div className={parityStyles.itemActions}>
              <span className={parityStyles.itemMeta}>
                {reviewResult.files_changed.length} files · +{reviewResult.additions} / -{reviewResult.deletions}
              </span>
              <Button variant="ghost" size="sm" onClick={() => setReviewResult(null)}>
                Dismiss
              </Button>
            </div>
          </div>
          {reviewResult.summary ? <p className={parityStyles.itemMeta}>{reviewResult.summary}</p> : null}
          {reviewResult.findings.length > 0 ? (
            <div className={parityStyles.filterPillsRow} role="group" aria-label="Filter findings by severity">
              {(
                [
                  ['all', `All (${reviewSeverityCounts.all})`],
                  ['high', `High (${reviewSeverityCounts.high})`],
                  ['medium', `Medium (${reviewSeverityCounts.medium})`],
                  ['low', `Low (${reviewSeverityCounts.low})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  className={parityStyles.filterPill}
                  aria-pressed={reviewSeverityFilter === key}
                  onClick={() => setReviewSeverityFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          {reviewResult.findings.length === 0 ? (
            <p className={parityStyles.noticeOk} role="status">
              No findings detected.
            </p>
          ) : filteredReviewFindings.length === 0 ? (
            <p className={parityStyles.itemMeta}>No {reviewSeverityFilter} findings.</p>
          ) : (
            <ul className={parityStyles.itemList}>
              {filteredReviewFindings.map((finding, idx) => (
                <li key={`${finding.path}:${finding.line}:${idx}`} className={parityStyles.reviewFindingCard}>
                  <div className={parityStyles.itemHead}>
                    <button
                      type="button"
                      className={parityStyles.reviewFindingButton}
                      onClick={() => {
                        const match = allGitChanges.find((c) => c.path === finding.path);
                        setSelected({
                          path: finding.path,
                          staged: match ? changeStaged(match) : false,
                        });
                      }}
                      title={`Jump to ${finding.path}:${finding.line}`}
                    >
                      {finding.path}
                      {finding.line > 0 ? `:${finding.line}` : ''}
                    </button>
                    <div className={parityStyles.itemActions}>
                      <StatusBadge tone={reviewSeverityTone(finding.severity)} label={finding.severity} />
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          requestOpenCodeFile({
                            path: finding.path,
                            ...(finding.line > 0 ? { line: finding.line } : {}),
                          })
                        }
                      >
                        Open in Code
                      </Button>
                    </div>
                  </div>
                  <strong className={parityStyles.itemTitle}>{finding.title}</strong>
                  {finding.detail ? <p className={parityStyles.itemMeta}>{finding.detail}</p> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      <section aria-label="Changes">
        <div className={styles.changesHeaderRow}>
          <h2 className={styles.threadGroup}>
            Changes{changes.data?.branch ? ` on ${changes.data.branch}` : ''}
            {allGitChanges.length > 0
              ? ` (${gitChanges.length}${gitChanges.length !== allGitChanges.length ? `/${allGitChanges.length}` : ''})`
              : ''}
          </h2>
          <div className={styles.diffToolbarGroup}>
            <select
              aria-label="Diff compare scope"
              className={styles.compactSelect}
              value={diffScope}
              onChange={(event) => setDiffScope(event.target.value as 'working' | 'merge-base' | 'turn' | 'compare')}
            >
              <option value="working">Working tree</option>
              <option value="merge-base">Merge base</option>
              <option value="turn">Turn changes</option>
              <option value="compare">Compare refs</option>
            </select>
            {typeof bridge?.runDeterministicReview === 'function' ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={reviewBusy}
                busy={reviewBusy}
                busyLabel="Reviewing..."
                onClick={() => void runReview()}
                title="Run deterministic diff review"
              >
                Run Deterministic Review
              </Button>
            ) : null}
            {allGitChanges.length > 0 ? (
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={hideTestFiles}
                onClick={() => setHideTestFiles((v) => !v)}
                title="Hide test and spec files"
              >
                {hideTestFiles ? `Show tests (${hiddenTestCount})` : 'Hide test files'}
              </Button>
            ) : null}
          </div>
        </div>
        {allGitChanges.length === 0 && diffScope !== 'compare' ? (
          <p className={styles.quiet} role="status">
            No changes{changes.data?.branch ? ` on ${changes.data.branch}` : ''}.
          </p>
        ) : null}
        {allGitChanges.length > 0 ? (
          <>
            {allGitChanges.length > 3 || fileFilterQuery ? (
              <div className={styles.diffSearchBar}>
                <input
                  type="search"
                  aria-label="Filter changed files"
                  placeholder="Filter changed files..."
                  value={fileFilterQuery}
                  onChange={(event) => setFileFilterQuery(event.target.value)}
                />
                <span className={styles.diffSearchCount}>
                  {gitChanges.length} / {nonTestChanges.length}
                </span>
              </div>
            ) : null}
            {gitChanges.length === 0 ? (
              <p className={styles.quiet}>No changed files match your filter.</p>
            ) : (
              <>
                <ul className={styles.changeFilesList}>
                  {changedFilesPagination.pageItems.map((change) => (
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
                <Pagination
                  pagination={changedFilesPagination}
                  label="Changed files"
                  itemName="file"
                  itemNamePlural="files"
                  compact
                />
              </>
            )}
          </>
        ) : null}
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
                aria-pressed={diffSearchOpen}
                onClick={() => setDiffSearchOpen((open) => !open)}
                title="Find in diff (Ctrl+F)"
              >
                Find in diff
              </Button>
              <Button variant="ghost" size="sm" aria-pressed={wrapLines} onClick={() => setWrapLines((w) => !w)}>
                Wrap lines
              </Button>
              <Button
                variant="ghost"
                size="sm"
                aria-pressed={hideWhitespace}
                onClick={() => setHideWhitespace((w) => !w)}
              >
                Hide whitespace
              </Button>
              {isMarkdownFile ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={mdMode === 'preview'}
                    onClick={() => setMdMode('preview')}
                  >
                    Preview
                  </Button>
                  <Button variant="ghost" size="sm" aria-pressed={mdMode === 'diff'} onClick={() => setMdMode('diff')}>
                    Diff
                  </Button>
                </>
              ) : null}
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
        {diffSearchOpen ? (
          <div className={styles.diffSearchBar} role="search" aria-label="Search diff">
            <input
              type="search"
              aria-label="Search diff query"
              placeholder="Find text in diff..."
              value={diffSearchQuery}
              onChange={(event) => setDiffSearchQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && diffSearchMatchCount > 0) {
                  event.preventDefault();
                  setDiffSearchIndex((prev) =>
                    event.shiftKey
                      ? (prev - 1 + diffSearchMatchCount) % diffSearchMatchCount
                      : (prev + 1) % diffSearchMatchCount,
                  );
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setDiffSearchOpen(false);
                  setDiffSearchQuery('');
                }
              }}
            />
            {diffSearchQuery.trim() ? (
              <span className={styles.diffSearchCount}>
                {diffSearchMatchCount > 0
                  ? `${(diffSearchIndex % diffSearchMatchCount) + 1} / ${diffSearchMatchCount} match${diffSearchMatchCount === 1 ? '' : 'es'}`
                  : '0 matches'}
              </span>
            ) : null}
            {diffSearchMatchCount > 1 ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Previous diff match"
                  onClick={() => setDiffSearchIndex((prev) => (prev - 1 + diffSearchMatchCount) % diffSearchMatchCount)}
                >
                  Prev
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="Next diff match"
                  onClick={() => setDiffSearchIndex((prev) => (prev + 1) % diffSearchMatchCount)}
                >
                  Next
                </Button>
              </>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDiffSearchOpen(false);
                setDiffSearchQuery('');
              }}
            >
              Close
            </Button>
          </div>
        ) : null}
        {diffScope === 'compare' ? (
          <div className={styles.diffCompareBar} aria-label="Compare git refs">
            <input
              type="text"
              aria-label="Base ref"
              value={compareBase}
              onChange={(event) => setCompareBase(event.target.value)}
              placeholder="main"
            />
            <button
              type="button"
              className={styles.branchMiniAction}
              onClick={() => setCompareMode((m) => (m === 'three' ? 'two' : 'three'))}
              title="Toggle between two-dot (two) and three-dot (three) comparison"
            >
              {compareMode === 'three' ? '...' : '..'}
            </button>
            <input
              type="text"
              aria-label="Head ref"
              value={compareHead}
              onChange={(event) => setCompareHead(event.target.value)}
              placeholder="HEAD"
            />
            {compareQuery.data ? (
              <span className={styles.diffAheadBehind} role="status">
                +{compareQuery.data.ahead} / -{compareQuery.data.behind}
              </span>
            ) : null}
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
        {compareQuery.isError ? (
          <p className={styles.quiet} role="alert">
            {compareQuery.error.message}
          </p>
        ) : null}
        {(diff.data && active) || hasCompareOutput ? (
          <>
            {active && isMarkdownFile && mdMode === 'preview' ? (
              <MarkdownPreviewCard
                path={active.path}
                source={markdownContentQuery.data || markdownFallbackSource || '(empty markdown document)'}
              />
            ) : (
              <>
                {diffHunks.length > 0 ? (
                  <div className={styles.hunkBar} aria-label="Diff hunks">
                    {diffHunks.map((hunk) => (
                      <div key={hunk.index} className={styles.hunkActionCluster}>
                        <button
                          type="button"
                          className={styles.hunkCopyButton}
                          onClick={() => copyText(hunk.patchText, `Hunk ${hunk.index + 1}`)}
                          title={`Copy patch for ${hunk.header}`}
                        >
                          Copy hunk {hunk.index + 1}
                        </button>
                        <button
                          type="button"
                          className={styles.hunkCopyButton}
                          disabled={hunkBusyIndex === hunk.index}
                          onClick={() => void handleStageOrDiscardHunk('stage', hunk.index, hunk.patchText)}
                          title={`Stage hunk ${hunk.index + 1}`}
                        >
                          Stage
                        </button>
                        <ConfirmAction
                          size="sm"
                          label="Discard"
                          title={`Discard hunk ${hunk.index + 1}?`}
                          description={`This reverts hunk ${hunk.index + 1} in ${active?.path ?? compareActivePath} and cannot be undone.`}
                          confirmLabel="Discard hunk"
                          triggerVariant="ghost"
                          disabled={hunkBusyIndex === hunk.index}
                          onConfirm={() => void handleStageOrDiscardHunk('discard', hunk.index, hunk.patchText)}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
                {diffMode === 'split' && activeDiffText ? (
                  <SplitDiffPreview
                    path={compareActivePath}
                    diff={activeDiffText}
                    selectedLine={selectedLine}
                    wrapLines={wrapLines}
                    hideWhitespace={hideWhitespace}
                    searchQuery={diffSearchOpen ? diffSearchQuery : ''}
                    activeMatchIndex={diffSearchIndex}
                    annotations={annotations}
                    editingAnnotation={editingAnnotation}
                    editingAnnotationComment={editingAnnotationComment}
                    onSelectLine={handleSelectLine}
                    onStartAnnotate={handleStartAnnotate}
                    onChangeAnnotationComment={setEditingAnnotationComment}
                    onSaveAnnotation={handleSaveAnnotation}
                    onCancelAnnotation={handleCancelAnnotation}
                    onRemoveAnnotation={handleRemoveAnnotation}
                  />
                ) : (
                  <DiffLines
                    path={compareActivePath}
                    diff={activeDiffText || '(no textual changes)'}
                    selectedLine={selectedLine}
                    wrapLines={wrapLines}
                    hideWhitespace={hideWhitespace}
                    searchQuery={diffSearchOpen ? diffSearchQuery : ''}
                    activeMatchIndex={diffSearchIndex}
                    annotations={annotations}
                    editingAnnotation={editingAnnotation}
                    editingAnnotationComment={editingAnnotationComment}
                    onSelectLine={handleSelectLine}
                    onStartAnnotate={handleStartAnnotate}
                    onChangeAnnotationComment={setEditingAnnotationComment}
                    onSaveAnnotation={handleSaveAnnotation}
                    onCancelAnnotation={handleCancelAnnotation}
                    onRemoveAnnotation={handleRemoveAnnotation}
                  />
                )}
              </>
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
        {annotations.length > 0 ? (
          <div className={styles.diffAnnotationsBar} role="region" aria-label="Diff review notes">
            <span className={styles.diffAnnotationsCount}>
              {annotations.length} review {annotations.length === 1 ? 'note' : 'notes'}
            </span>
            <div className={styles.diffAnnotationsActions}>
              <Button variant="primary" size="sm" onClick={handleSendAnnotations}>
                Send {annotations.length} review {annotations.length === 1 ? 'note' : 'notes'} to agent
              </Button>
              <Button variant="ghost" size="sm" onClick={handleClearAnnotations}>
                Clear
              </Button>
            </div>
          </div>
        ) : null}
        {annotationNotice ? (
          <p className={styles.diffFeedback} role="status" aria-live="polite">
            {annotationNotice}
          </p>
        ) : null}
      </section>
    </div>
  );
}

function changeStaged(change: FocusGitChange): boolean {
  return change.worktree === ' ';
}
