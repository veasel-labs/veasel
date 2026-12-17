import { useCallback, useMemo, useRef, type KeyboardEvent, type SyntheticEvent } from 'react';
import { Skeleton, Stack } from '../../ui/primitives';
import { parseUnifiedDiff, tokenizeLine } from './syntaxHighlight';
import styles from './code.module.css';

interface CodeEditorSurfaceProps {
  path: string;
  content: string;
  language: string;
  readOnly?: boolean;
  onChange: (nextContent: string) => void;
  onCursorChange?: (line: number, col: number) => void;
  onSave?: () => void;
}

export function CodeEditorSurface({
  path,
  content,
  language,
  readOnly = false,
  onChange,
  onCursorChange,
  onSave,
}: CodeEditorSurfaceProps) {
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

  return (
    <div className={styles.editorSurface}>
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
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff]);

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
    <div className={styles.diffSurface} role="region" aria-label={`Git diff for ${path}`}>
      {truncated ? (
        <div className={styles.diffTruncated}>Diff output was truncated by the backend size limit.</div>
      ) : null}
      <div className={styles.diffLines}>
        {parsed.map((row, idx) => (
          <div key={idx} className={styles.diffRow} data-kind={row.kind}>
            <span className={styles.diffNum}>{row.oldLine ?? ''}</span>
            <span className={styles.diffNum}>{row.newLine ?? ''}</span>
            <span className={styles.diffText}>{row.text || ' '}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
