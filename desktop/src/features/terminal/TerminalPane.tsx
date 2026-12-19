import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import { parseOsc7Path, type SessionMetadata } from '../../data/terminal';
import { getTerminalOptions } from '../../design/terminalTheme';
import { useAppearance } from '../../design/theme';
import { requestOpenCodeFile } from '../../shell/events';
import type { PtyExitEvent, PtySessionInfo, PtyVtSnapshot } from '../../types/desktop-bridge';
import { Button, ConfirmAction, StatusBadge } from '../../ui';
import { sessionState } from './sessionState';
import styles from './terminal.module.css';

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
  const containerRef = useRef<HTMLDivElement>(null);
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
              const line = term.buffer.active.getLine(bufferLineNumber - 1);
              if (!line) {
                callback(undefined);
                return;
              }
              const text = line.translateToString(true);
              const regex =
                /((?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]+|[A-Za-z0-9_.-]+\.[A-Za-z0-9]+)(?::(\d+)(?::(\d+))?)?/g;
              const links: Array<{
                range: { start: { x: number; y: number }; end: { x: number; y: number } };
                text: string;
                activate: () => void;
              }> = [];
              let match: RegExpExecArray | null;
              while ((match = regex.exec(text)) !== null) {
                const filePath = match[1];
                if (!filePath || filePath.startsWith('http')) continue;
                const lineNum = match[2] ? Number.parseInt(match[2], 10) : undefined;
                const colNum = match[3] ? Number.parseInt(match[3], 10) : undefined;
                const startX = match.index + 1;
                const endX = match.index + match[0].length;
                links.push({
                  range: {
                    start: { x: startX, y: bufferLineNumber },
                    end: { x: endX, y: bufferLineNumber },
                  },
                  text: match[0],
                  activate: () => requestOpenCodeFile({ path: filePath, line: lineNum, col: colNum }),
                });
              }
              callback(links.length > 0 ? links : undefined);
            },
          })
        : null;
    term.open(container);
    fit.fit();
    term.focus();
    searchAddonRef.current = searchAddon;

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
          if (snap.backend === 'libghostty-vt') {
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
  }, [resolvedTheme]);

  useEffect(() => {
    if (search) searchAddonRef.current?.findNext(search);
  }, [search]);

  const exited = exitCode !== null;
  const state = sessionState(exitCode, exitReason);
  const commandLine = [session.cmd, ...session.args].join(' ');
  const effectiveCwd = oscPwd || session.cwd;

  return (
    <div className={styles.chrome} role="tabpanel" aria-label={session.agent}>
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
          <label className={styles.search}>
            <span className={styles.searchLabel}>Find</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              aria-label="Find in terminal output"
            />
          </label>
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
