import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type SyntheticEvent,
} from 'react';
import { readSurfaceTokens } from '../../design/surfaceTheme';
import { useAppearance } from '../../design/theme';
import { Button } from '../../ui';
import { Skeleton, Stack } from '../../ui/primitives';
import { buildSplitDiffRows, parseDiffHunks } from '../focus/diffFileActions';
import { computeWordDiffPair, type WordDiffSegment } from '../focus/diffWord';
import { parseUnifiedDiff, tokenizeLine } from './syntaxHighlight';
import styles from './code.module.css';

export interface EditorJumpTarget {
  line: number;
  col?: number;
  seq: number;
}

interface CodeEditorSurfaceProps {
  path: string;
  content: string;
  language: string;
  readOnly?: boolean;
  jumpTarget?: EditorJumpTarget | null;
  onChange: (nextContent: string) => void;
  onCursorChange?: (line: number, col: number) => void;
  onSave?: () => void;
}

export function CodeEditorSurface({
  path,
  content,
  language,
  readOnly = false,
  jumpTarget = null,
  onChange,
  onCursorChange,
  onSave,
}: CodeEditorSurfaceProps) {
  const { resolvedTheme } = useAppearance();
  const surfaceTokens = useMemo(() => {
    void resolvedTheme;
    return readSurfaceTokens();
  }, [resolvedTheme]);
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const highlightRef = useRef<HTMLPreElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const lines = useMemo(() => content.split('\n'), [content]);

  const highlightedLines = useMemo(() => lines.map((line) => tokenizeLine(line, language)), [lines, language]);

  const syncScroll = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (gutterRef.current) gutterRef.current.scrollTop = ta.scrollTop;
    if (highlightRef.current) {
      highlightRef.current.scrollTop = ta.scrollTop;
      highlightRef.current.scrollLeft = ta.scrollLeft;
    }
  }, []);

  const lastJumpSeqRef = useRef<number | null>(null);
  useEffect(() => {
    if (!jumpTarget) return;
    if (lastJumpSeqRef.current === jumpTarget.seq) return;
    const ta = textareaRef.current;
    if (!ta) return;
    lastJumpSeqRef.current = jumpTarget.seq;
    const allLines = content.split('\n');
    const clampedLine = Math.max(1, Math.min(jumpTarget.line, Math.max(1, allLines.length)));
    let offset = 0;
    for (let i = 0; i < clampedLine - 1; i += 1) {
      offset += (allLines[i]?.length ?? 0) + 1;
    }
    const targetLineLen = allLines[clampedLine - 1]?.length ?? 0;
    const clampedCol = Math.max(1, Math.min(jumpTarget.col ?? 1, targetLineLen + 1));
    offset += clampedCol - 1;

    ta.focus();
    ta.setSelectionRange(offset, offset);
    const computed = typeof window !== 'undefined' ? window.getComputedStyle(ta) : null;
    const parsedLineHeight = computed ? Number.parseFloat(computed.lineHeight) : Number.NaN;
    const lineHeight = Number.isFinite(parsedLineHeight) && parsedLineHeight > 0 ? parsedLineHeight : 20;
    const viewportOffset = ta.clientHeight > 0 ? ta.clientHeight * 0.3 : 0;
    ta.scrollTop = Math.max(0, (clampedLine - 1) * lineHeight - viewportOffset);
    syncScroll();
    onCursorChange?.(clampedLine, clampedCol);
  }, [content, jumpTarget, onCursorChange, path, syncScroll]);

  const reportCursor = useCallback(
    (event: SyntheticEvent<HTMLTextAreaElement>) => {
      if (!onCursorChange) return;
      const ta = event.currentTarget;
      const before = ta.value.slice(0, ta.selectionStart);
      const split = before.split('\n');
      const lastLine = split[split.length - 1] ?? '';
      onCursorChange(split.length, lastLine.length + 1);
    },
    [onCursorChange],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        onSave?.();
        return;
      }
      if (event.key === 'Tab' && !readOnly) {
        event.preventDefault();
        const ta = event.currentTarget;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        const indent = language === 'V' || language === 'Go' ? '\t' : '  ';
        const next = `${content.slice(0, start)}${indent}${content.slice(end)}`;
        onChange(next);
        requestAnimationFrame(() => {
          if (textareaRef.current) {
            textareaRef.current.selectionStart = start + indent.length;
            textareaRef.current.selectionEnd = start + indent.length;
          }
        });
      }
    },
    [content, language, onChange, onSave, readOnly],
  );

  const editorBridgeStyle = {
    '--editor-font-mono': surfaceTokens.fontMono,
    '--editor-surface-bg': surfaceTokens.surfaceCanvas,
    '--editor-surface-fg': surfaceTokens.textPrimary,
  } as CSSProperties;

  return (
    <div className={styles.editorSurface} style={editorBridgeStyle}>
      <div ref={gutterRef} className={styles.gutter} aria-hidden="true">
        {lines.map((_, index) => (
          <div key={index} className={styles.gutterLine}>
            {index + 1}
          </div>
        ))}
      </div>
      <div className={styles.codeStage}>
        <pre ref={highlightRef} className={styles.highlightLayer} aria-hidden="true">
          {highlightedLines.map((tokens, lineIdx) => (
            <div key={lineIdx} className={styles.codeLine}>
              {tokens.length === 0
                ? ' '
                : tokens.map((tok, tokIdx) => (
                    <span key={tokIdx} data-tok={tok.kind}>
                      {tok.text}
                    </span>
                  ))}
            </div>
          ))}
        </pre>
        <textarea
          ref={textareaRef}
          className={styles.editorInput}
          aria-label={`Code editor for ${path}`}
          value={content}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          wrap="off"
          onChange={(e) => onChange(e.target.value)}
          onScroll={syncScroll}
          onKeyUp={reportCursor}
          onClick={reportCursor}
          onSelect={reportCursor}
          onKeyDown={handleKeyDown}
        />
      </div>
    </div>
  );
}

function stripPrefix(text: string): string {
  return text.startsWith('+') || text.startsWith('-') || text.startsWith(' ') ? text.slice(1) : text;
}

function renderWordOrSyntax(text: string, segments?: readonly WordDiffSegment[], kind?: 'added' | 'removed') {
  if (!text) return ' ';
  if (!segments || segments.length === 0 || !kind) return text;
  const prefix = text.startsWith('+') || text.startsWith('-') || text.startsWith(' ') ? text.slice(0, 1) : '';
  return (
    <>
      {prefix}
      {segments.map((seg, i) =>
        seg.emphasized ? (
          <span key={i} className={styles.diffWordEmph} data-change={kind}>
            {seg.text}
          </span>
        ) : (
          <span key={i}>{seg.text}</span>
        ),
      )}
    </>
  );
}

function filterWhitespaceDiff(diff: string): string {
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
      stripPrefix(line).replace(/\s+/g, '') === stripPrefix(next).replace(/\s+/g, '')
    ) {
      out.push(` ${stripPrefix(next)}`);
      i += 1;
      continue;
    }
    out.push(line);
  }
  return out.join('\n');
}

export function GitDiffSurface({
  path,
  diff,
  staged,
  truncated,
  loading,
  error,
}: {
  path: string;
  diff: string;
  staged: boolean;
  truncated?: boolean;
  loading?: boolean;
  error?: string | null;
}) {
  const [layout, setLayout] = useState<'unified' | 'split'>('unified');
  const [wrapLines, setWrapLines] = useState(false);
  const [hideWhitespace, setHideWhitespace] = useState(false);
  const effectiveDiff = useMemo(() => (hideWhitespace ? filterWhitespaceDiff(diff) : diff), [diff, hideWhitespace]);
  const parsed = useMemo(() => parseUnifiedDiff(effectiveDiff), [effectiveDiff]);
  const splitRows = useMemo(() => buildSplitDiffRows(effectiveDiff), [effectiveDiff]);
  const hunks = useMemo(() => parseDiffHunks(effectiveDiff), [effectiveDiff]);

  const wordMap = useMemo(() => {
    const map = new Map<number, { segments: readonly WordDiffSegment[]; kind: 'added' | 'removed' }>();
    for (let i = 0; i < parsed.length - 1; i += 1) {
      const a = parsed[i];
      const b = parsed[i + 1];
      if (a?.kind === 'del' && b?.kind === 'add') {
        const pair = computeWordDiffPair(stripPrefix(a.text), stripPrefix(b.text));
        map.set(i, { segments: pair.removed, kind: 'removed' });
        map.set(i + 1, { segments: pair.added, kind: 'added' });
      }
    }
    return map;
  }, [parsed]);

  if (loading) {
    return (
      <div className={styles.diffEmpty}>
        <Stack>
          <Skeleton
            variant="row"
            width="24rem"
            label={`Loading ${staged ? 'staged' : 'working-tree'} diff for ${path}…`}
          />
          <Skeleton variant="row" width="24rem" />
          <Skeleton variant="row" width="24rem" />
        </Stack>
      </div>
    );
  }
  if (error) {
    return (
      <div className={styles.diffEmpty} data-tone="err">
        Unable to load diff: {error}
      </div>
    );
  }
  if (parsed.length === 0) {
    return (
      <div className={styles.diffEmpty}>
        No {staged ? 'staged' : 'unstaged'} diff hunks for <code>{path}</code>.
      </div>
    );
  }

  return (
    <div
      className={styles.diffSurface}
      data-wrap={wrapLines || undefined}
      role="region"
      aria-label={`Git diff for ${path}`}
    >
      <div className={styles.diffControlsBar}>
        <div className={styles.diffControlsGroup}>
          <Button size="sm" variant="ghost" aria-pressed={layout === 'unified'} onClick={() => setLayout('unified')}>
            Unified
          </Button>
          <Button size="sm" variant="ghost" aria-pressed={layout === 'split'} onClick={() => setLayout('split')}>
            Split
          </Button>
          <Button size="sm" variant="ghost" aria-pressed={wrapLines} onClick={() => setWrapLines((w) => !w)}>
            Wrap lines
          </Button>
          <Button size="sm" variant="ghost" aria-pressed={hideWhitespace} onClick={() => setHideWhitespace((w) => !w)}>
            Hide whitespace
          </Button>
        </div>
        <span className={styles.diffControlsMeta}>{hunks.length} hunk(s)</span>
      </div>
      {truncated ? (
        <div className={styles.diffTruncated}>Diff output was truncated by the backend size limit.</div>
      ) : null}
      {layout === 'split' ? (
        <div className={styles.splitDiffLines}>
          {splitRows.map((row, idx) => {
            if (row.kind === 'hunk') {
              return (
                <div key={`h-${idx}`} className={styles.splitDiffHunk}>
                  {row.header}
                </div>
              );
            }
            const pair =
              row.left?.kind === 'removed' && row.right?.kind === 'added'
                ? computeWordDiffPair(stripPrefix(row.left.text), stripPrefix(row.right.text))
                : null;
            return (
              <div key={`r-${idx}`} className={styles.splitDiffRow}>
                <div className={styles.splitDiffCell} data-kind={row.left?.kind}>
                  <span className={styles.diffNum}>{row.left?.oldLine ?? ''}</span>
                  <span className={styles.diffText}>
                    {renderWordOrSyntax(row.left?.text ?? '', pair?.removed, pair ? 'removed' : undefined)}
                  </span>
                </div>
                <div className={styles.splitDiffCell} data-kind={row.right?.kind}>
                  <span className={styles.diffNum}>{row.right?.newLine ?? ''}</span>
                  <span className={styles.diffText}>
                    {renderWordOrSyntax(row.right?.text ?? '', pair?.added, pair ? 'added' : undefined)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className={styles.diffLines}>
          {parsed.map((row, idx) => {
            const word = wordMap.get(idx);
            return (
              <div key={idx} className={styles.diffRow} data-kind={row.kind}>
                <span className={styles.diffNum}>{row.oldLine ?? ''}</span>
                <span className={styles.diffNum}>{row.newLine ?? ''}</span>
                <span className={styles.diffText}>{renderWordOrSyntax(row.text, word?.segments, word?.kind)}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
