import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import { parseOsc7Path, type SessionMetadata } from '../../data/terminal';
import { getTerminalOptions } from '../../design/terminalTheme';
import { isDarkTheme, useAppearance } from '../../design/theme';
import { requestOpenCodeFile } from '../../shell/events';
import type { PtyExitEvent, PtySessionInfo, PtyVtSnapshot } from '../../types/desktop-bridge';
import { Button, ConfirmAction, StatusBadge } from '../../ui';
import { sessionState } from './sessionState';
import styles from './terminal.module.css';

const SAFE_TEXT_EXTENSIONS = new Set([
  'ts',
  'tsx',
  'js',
  'jsx',
  'mjs',
  'cjs',
  'v',
  'rs',
  'go',
  'py',
  'rb',
  'java',
  'c',
  'h',
  'cpp',
  'hpp',
  'json',
  'yaml',
  'yml',
  'toml',
  'css',
  'scss',
  'html',
  'xml',
  'txt',
  'sh',
  'bash',
  'zsh',
  'sql',
  'env',
  'ini',
  'conf',
]);

export type TerminalPathSafetyAction = 'preview' | 'edit' | 'reveal';

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function classifyTerminalPath(filePath: string): TerminalPathSafetyAction {
  if (hasControlChar(filePath)) return 'reveal';
  const clean = (filePath.split('#')[0]?.split('?')[0] ?? filePath).trim();
  if (!clean) return 'reveal';
  if (clean.startsWith('/') || clean.startsWith('\\') || /^[A-Za-z]:/.test(clean)) {
    return 'reveal';
  }
  if (/(^|[\\/])\.\.([\\/]|$)/.test(clean)) {
    return 'reveal';
  }
  const lower = clean.toLowerCase();
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx + 1) : '';
  if (ext === 'md' || ext === 'mdx') return 'preview';
  if (SAFE_TEXT_EXTENSIONS.has(ext)) return 'edit';
  return 'reveal';
}

export interface TerminalBufferLineLike {
  isWrapped?: boolean;
  translateToString: (trimRight?: boolean) => string;
}

export interface TerminalBufferLike {
  length: number;
  getLine: (index: number) => TerminalBufferLineLike | undefined;
}

export function reconstructLogicalLine(
  buffer: TerminalBufferLike,
  zeroBasedLineIndex: number,
): { text: string; startLine: number; segmentOffsets: number[] } {
  const target = buffer.getLine(zeroBasedLineIndex);
  if (!target) return { text: '', startLine: zeroBasedLineIndex, segmentOffsets: [0] };

  let start = zeroBasedLineIndex;
  while (start > 0 && buffer.getLine(start)?.isWrapped) {
    start -= 1;
  }

  let end = zeroBasedLineIndex;
  while (end + 1 < buffer.length && buffer.getLine(end + 1)?.isWrapped) {
    end += 1;
  }

  let text = '';
  const segmentOffsets: number[] = [];
  for (let i = start; i <= end; i += 1) {
    segmentOffsets.push(text.length);
    const line = buffer.getLine(i);
    if (line) {
      text += line.translateToString(i === end);
    }
  }
  return { text, startLine: start, segmentOffsets };
}

export function dec2031Sequence(isDark: boolean): string {
  return isDark ? '\x1b[?997;1n' : '\x1b[?997;2n';
}

function reconcileSnapshotReplay(
  term: Terminal,
  snap: PtyVtSnapshot,
  pending: Array<{ chunk: string; seq?: number }>,
): number {
  const vtSeq = snap.vtSequence;
  if (vtSeq) {
    const needsAltEnter =
      snap.screen === 'alternate' &&
      !vtSeq.includes('\x1b[?1049h') &&
      !vtSeq.includes('\x1b[?1047h') &&
      !vtSeq.includes('\x1b[?47h');
    term.write(needsAltEnter ? `\x1b[?1049h${vtSeq}` : vtSeq);
  } else if (snap.plainText) {
    term.write(snap.plainText.replace(/\n/g, '\r\n'));
  }
  let maxSeq = snap.seq;
  for (const item of pending) {
    if (item.seq === undefined || item.seq > snap.seq) {
      term.write(item.chunk);
      if (item.seq !== undefined && item.seq > maxSeq) maxSeq = item.seq;
    }
  }
  return maxSeq;
}

/**
 * One xterm instance. The parent keeps this mounted for the life of the
 * session so destination changes never dispose the PTY view.
 */
export function TerminalPane({
  session,
  run,
  onMetadata,
  onClose,
  onRestart,
}: {
  session: PtySessionInfo;
  run?: string;
  onMetadata?: (patch: SessionMetadata) => void;
  onClose: () => void;
  onRestart: () => void;
}) {
  const bridge = window.atk;
  const { resolvedTheme } = useAppearance();
  const initialThemeRef = useRef(resolvedTheme);
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const termRef = useRef<Terminal | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const onMetadataRef = useRef(onMetadata);
  onMetadataRef.current = onMetadata;
  const [exitCode, setExitCode] = useState<number | null>(session.exitCode);
  const [exitReason, setExitReason] = useState<PtyExitEvent['exitReason']>(session.exitReason);
  const [oscTitle, setOscTitle] = useState('');
  const [oscPwd, setOscPwd] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const container = containerRef.current;
    if (!bridge || !container) return;
    const term = new Terminal(getTerminalOptions());
    termRef.current = term;
    const fit = new FitAddon();
    const searchAddon = new SearchAddon();
    term.loadAddon(fit);
    term.loadAddon(searchAddon);
    term.loadAddon(new WebLinksAddon());
    const filePathLinkDisposable =
      typeof term.registerLinkProvider === 'function'
        ? term.registerLinkProvider({
            provideLinks: (bufferLineNumber, callback) => {
              const zeroIdx = bufferLineNumber - 1;
              const buf = term.buffer.active;
              const line = buf.getLine(zeroIdx);
              if (!line) {
                callback(undefined);
                return;
              }
              const logical = reconstructLogicalLine(buf, zeroIdx);
              const rowOffsetInLogical = logical.segmentOffsets[zeroIdx - logical.startLine] ?? 0;
              const currentRowLen = line.translateToString(false).length;
              const regex =
                /((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]+)(?::(\d+)(?::(\d+))?)?/g;
              const links: Array<{
                range: { start: { x: number; y: number }; end: { x: number; y: number } };
                text: string;
                activate: () => void;
              }> = [];
              let match: RegExpExecArray | null;
              while ((match = regex.exec(logical.text)) !== null) {
                const filePath = match[1];
                if (!filePath || filePath.startsWith('http')) continue;
                const matchStart = match.index;
                const matchEnd = match.index + match[0].length;
                if (matchEnd <= rowOffsetInLogical || matchStart >= rowOffsetInLogical + currentRowLen) {
                  continue;
                }
                const lineNum = match[2] ? Number.parseInt(match[2], 10) : undefined;
                const colNum = match[3] ? Number.parseInt(match[3], 10) : undefined;
                const startX = Math.max(1, matchStart - rowOffsetInLogical + 1);
                const endX = Math.min(currentRowLen, matchEnd - rowOffsetInLogical);
                const safety = classifyTerminalPath(filePath);
                links.push({
                  range: {
                    start: { x: startX, y: bufferLineNumber },
                    end: { x: Math.max(startX, endX), y: bufferLineNumber },
                  },
                  text: match[0],
                  activate: () => {
                    if (safety === 'reveal') {
                      if (bridge?.openPath) {
                        void bridge.openPath(filePath);
                      }
                      return;
                    }
                    requestOpenCodeFile({ path: filePath, line: lineNum, col: colNum });
                  },
                });
              }
              callback(links.length > 0 ? links : undefined);
            },
          })
        : null;
    if (typeof term.attachCustomKeyEventHandler === 'function') {
      term.attachCustomKeyEventHandler((event) => {
        if (
          event.type === 'keydown' &&
          (event.ctrlKey || event.metaKey) &&
          !event.altKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === 'f'
        ) {
          event.preventDefault();
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
          return false;
        }
        if (
          event.type === 'keydown' &&
          event.key === 'Enter' &&
          event.shiftKey &&
          !event.ctrlKey &&
          !event.altKey &&
          !event.metaKey
        ) {
          void bridge.ptyWrite(session.id, '\x1b\r');
          return false;
        }
        return true;
      });
    }
    term.open(container);
    fit.fit();
    term.focus();
    searchAddonRef.current = searchAddon;
    void bridge.ptyWrite(session.id, dec2031Sequence(isDarkTheme(initialThemeRef.current)));

    let disposed = false;
    let caughtUp = false;
    let lastSeq = -1;
    const pending: Array<{ chunk: string; seq?: number }> = [];
    const suppressedHandlers: Array<{ dispose: () => void }> = [];

    const suppressDuplicateDaReplies = () => {
      if (suppressedHandlers.length > 0) return;
      suppressedHandlers.push(
        term.parser.registerCsiHandler({ final: 'c' }, () => true),
        term.parser.registerCsiHandler({ prefix: '>', final: 'c' }, () => true),
        term.parser.registerCsiHandler({ prefix: '>', final: 'q' }, () => true),
        term.parser.registerCsiHandler({ final: 'n' }, (params) => {
          const code = params[0];
          return code === 5 || code === 6;
        }),
      );
    };

    const offData = bridge.onPtyData((event) => {
      if (event.id !== session.id) return;
      if (caughtUp) {
        if (event.seq !== undefined && event.seq <= lastSeq) return;
        if (event.seq !== undefined) lastSeq = event.seq;
        term.write(event.chunk);
      } else {
        pending.push({ chunk: event.chunk, seq: event.seq });
      }
    });

    const attachFromTail = () =>
      bridge
        .ptyTail(session.id)
        .then((tail) => {
          if (disposed) return;
          if (tail) term.write(tail);
          for (const item of pending) term.write(item.chunk);
          pending.length = 0;
          caughtUp = true;
        })
        .catch(() => {
          pending.length = 0;
          caughtUp = true;
        });

    if (bridge.ptySnapshot) {
      void bridge
        .ptySnapshot(session.id)
        .then((snap) => {
          if (disposed) return;
          if (!snap) {
            return attachFromTail();
          }
          if (snap.backend === 'libghostty-vt' || snap.backend === 'witty-vt' || snap.backend === 'witty-vt-native') {
            suppressDuplicateDaReplies();
          }
          const initialTitle = snap.title || '';
          const initialPwd = snap.pwd ? parseOsc7Path(snap.pwd) : '';
          if (initialTitle) setOscTitle(initialTitle);
          if (initialPwd) setOscPwd(initialPwd);
          if (initialTitle || initialPwd) {
            onMetadataRef.current?.({
              ...(initialTitle ? { title: initialTitle } : {}),
              ...(initialPwd ? { pwd: initialPwd } : {}),
            });
          }
          lastSeq = reconcileSnapshotReplay(term, snap, pending);
          pending.length = 0;
          caughtUp = true;
        })
        .catch(() => attachFromTail());
    } else {
      void attachFromTail();
    }

    const onTitle = term.onTitleChange((title) => {
      setOscTitle(title);
      onMetadataRef.current?.({ title });
    });
    const onOsc7 = term.parser.registerOscHandler(7, (data) => {
      const nextPwd = parseOsc7Path(data);
      if (nextPwd) {
        setOscPwd(nextPwd);
        onMetadataRef.current?.({ pwd: nextPwd });
      }
      return true;
    });
    const offExit = bridge.onPtyExit((event) => {
      if (event.id === session.id) {
        setExitCode(event.exitCode);
        setExitReason(event.exitReason);
      }
    });
    const onData = term.onData((data) => {
      void bridge.ptyWrite(session.id, data);
    });
    const onResize = term.onResize(({ cols, rows }) => {
      void bridge.ptyResize(session.id, cols, rows);
    });
    const observer = new ResizeObserver(() => {
      try {
        fit.fit();
      } catch {
        // terminal disposed mid-resize
      }
    });
    observer.observe(container);

    return () => {
      disposed = true;
      termRef.current = null;
      filePathLinkDisposable?.dispose();
      observer.disconnect();
      for (const h of suppressedHandlers) h.dispose();
      onTitle.dispose();
      onOsc7.dispose();
      offData();
      offExit();
      onData.dispose();
      onResize.dispose();
      term.dispose();
    };
  }, [bridge, session.id]);

  useEffect(() => {
    if (!termRef.current?.options) return;
    termRef.current.options.theme = getTerminalOptions().theme;
    if (bridge?.ptyWrite) {
      void bridge.ptyWrite(session.id, dec2031Sequence(isDarkTheme(resolvedTheme)));
    }
  }, [bridge, resolvedTheme, session.id]);

  useEffect(() => {
    if (search) {
      searchAddonRef.current?.findNext(search);
    } else {
      searchAddonRef.current?.clearDecorations?.();
    }
  }, [search]);

  const handleFindNext = () => {
    if (!search) return;
    searchAddonRef.current?.findNext(search);
  };

  const handleFindPrev = () => {
    if (!search) return;
    searchAddonRef.current?.findPrevious?.(search);
  };

  const handleClearSearch = () => {
    setSearch('');
    searchAddonRef.current?.clearDecorations?.();
    termRef.current?.focus();
  };

  const chromeRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = chromeRef.current;
    if (!el) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    el.addEventListener('keydown', handleKeyDown);
    return () => el.removeEventListener('keydown', handleKeyDown);
  }, []);

  const exited = exitCode !== null;
  const state = sessionState(exitCode, exitReason);
  const commandLine = [session.cmd, ...session.args].join(' ');
  const effectiveCwd = oscPwd || session.cwd;

  return (
    <div ref={chromeRef} className={styles.chrome} role="tabpanel" aria-label={session.agent}>
      <div className={styles.chromeBar}>
        <div className={styles.identity}>
          <StatusBadge tone={state.tone} label={state.label} />
          <span className={styles.chromeTitle} title={`${commandLine} in ${effectiveCwd}`}>
            <span className={styles.chromeCmd}>
              {session.agent}
              {run ? ` · ${run}` : ''}
              {oscTitle ? ` · ${oscTitle}` : ` · ${commandLine}`}
            </span>
            <span className={styles.chromeCwd}>{effectiveCwd}</span>
          </span>
        </div>
        <div className={styles.controls}>
          <div className={styles.search}>
            <label className={styles.searchField}>
              <span className={styles.searchLabel}>Find</span>
              <input
                ref={searchInputRef}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (event.shiftKey) {
                      handleFindPrev();
                    } else {
                      handleFindNext();
                    }
                  } else if (event.key === 'Escape') {
                    event.preventDefault();
                    handleClearSearch();
                  }
                }}
                placeholder="Ctrl+F"
                aria-label="Find in terminal output"
              />
            </label>
            {search ? (
              <div className={styles.searchNav}>
                <button
                  type="button"
                  className={styles.searchNavBtn}
                  onClick={handleFindPrev}
                  aria-label="Previous terminal match"
                  title="Previous match (Shift+Enter)"
                >
                  Prev
                </button>
                <button
                  type="button"
                  className={styles.searchNavBtn}
                  onClick={handleFindNext}
                  aria-label="Next terminal match"
                  title="Next match (Enter)"
                >
                  Next
                </button>
                <button
                  type="button"
                  className={styles.searchNavBtn}
                  onClick={handleClearSearch}
                  aria-label="Clear terminal search"
                  title="Clear search (Esc)"
                >
                  Clear
                </button>
              </div>
            ) : null}
          </div>
          {exited ? (
            <Button size="sm" onClick={onRestart}>
              Restart
            </Button>
          ) : (
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void bridge?.ptySignal(session.id, 'int')}
                title="Send SIGINT"
              >
                Interrupt
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => void bridge?.ptySignal(session.id, 'term')}
                title="Send SIGTERM"
              >
                Terminate
              </Button>
            </>
          )}
          <ConfirmAction
            label="Close"
            title="Close this session?"
            description={
              exited
                ? 'The session and its scrollback are discarded.'
                : 'The process is killed and its scrollback is discarded.'
            }
            confirmLabel={exited ? 'Close session' : 'Kill and close'}
            triggerVariant="ghost"
            onConfirm={onClose}
          />
        </div>
      </div>
      {exited ? (
        <p className={styles.exitNotice} role="status">
          {exitReason === 'time-budget'
            ? `The configured ${session.maxSeconds}s time limit ended this process.`
            : exitReason === 'user-stop'
              ? 'You stopped this process from Desktop.'
              : exitReason === 'app-shutdown'
                ? 'Desktop closed before this process completed; its Person session is marked interrupted.'
                : `The process ended with exit code ${exitCode}.`}{' '}
          Output is kept until you close or restart the session.
        </p>
      ) : null}
      <div ref={containerRef} className={styles.viewport} aria-label={`Terminal for ${session.agent}`} />
    </div>
  );
}
