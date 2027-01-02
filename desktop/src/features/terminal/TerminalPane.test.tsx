import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseOsc7Path } from '../../data/terminal';
import type { AtkBridge, PtyDataEvent, PtySessionInfo, PtyVtSnapshot } from '../../types/desktop-bridge';
import { classifyTerminalPath, dec2031Sequence, reconstructLogicalLine, TerminalPane } from './TerminalPane';

const mocks = vi.hoisted(() => {
  const writes: string[] = [];
  const dataCallbacks: Array<(data: string) => void> = [];
  const titleCallbacks: Array<(title: string) => void> = [];
  const oscHandlers = new Map<number, (data: string) => boolean>();
  const csiRegistrations: Array<{ id: Record<string, unknown> }> = [];
  const searchFindNext = vi.fn();
  const searchFindPrevious = vi.fn();
  const searchClearDecorations = vi.fn();
  return {
    writes,
    dataCallbacks,
    titleCallbacks,
    oscHandlers,
    csiRegistrations,
    searchFindNext,
    searchFindPrevious,
    searchClearDecorations,
  };
});

vi.mock('@xterm/xterm', () => {
  class MockTerminal {
    parser = {
      registerCsiHandler: vi.fn((id: Record<string, unknown>) => {
        mocks.csiRegistrations.push({ id });
        return { dispose: vi.fn() };
      }),
      registerOscHandler: vi.fn((ident: number, cb: (data: string) => boolean) => {
        mocks.oscHandlers.set(ident, cb);
        return { dispose: vi.fn() };
      }),
    };
    loadAddon = vi.fn();
    open = vi.fn();
    focus = vi.fn();
    dispose = vi.fn();
    write = vi.fn((data: string) => {
      mocks.writes.push(data);
    });
    onTitleChange = vi.fn((cb: (title: string) => void) => {
      mocks.titleCallbacks.push(cb);
      return { dispose: vi.fn() };
    });
    onData = vi.fn((cb: (data: string) => void) => {
      mocks.dataCallbacks.push(cb);
      return { dispose: vi.fn() };
    });
    onResize = vi.fn(() => ({ dispose: vi.fn() }));
  }
  return { Terminal: MockTerminal };
});

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class {
    fit = vi.fn();
  },
}));

vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class {
    findNext = mocks.searchFindNext;
    findPrevious = mocks.searchFindPrevious;
    clearDecorations = mocks.searchClearDecorations;
  },
}));

vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class {},
}));

const baseSession: PtySessionInfo = {
  id: 'pty-1',
  agent: 'shell',
  cmd: '/bin/bash',
  args: [],
  cwd: '/tmp/initial',
  cols: 120,
  rows: 30,
  exitCode: null,
  createdAt: '2026-12-14T00:00:00Z',
};

describe('TerminalPane snapshot reconciliation and OSC metadata', () => {
  const originalAtk = window.atk;
  const originalRO = globalThis.ResizeObserver;

  beforeEach(() => {
    mocks.writes.length = 0;
    mocks.dataCallbacks.length = 0;
    mocks.titleCallbacks.length = 0;
    mocks.oscHandlers.clear();
    mocks.csiRegistrations.length = 0;
    mocks.searchFindNext.mockClear();
    mocks.searchFindPrevious.mockClear();
    mocks.searchClearDecorations.mockClear();
    globalThis.ResizeObserver = class {
      constructor(_callback?: ResizeObserverCallback) {}
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    window.atk = originalAtk;
    globalThis.ResizeObserver = originalRO;
  });

  it('parses OSC 7 file URLs and plain paths', () => {
    expect(parseOsc7Path('file://localhost/home/user/my%20repo')).toBe('/home/user/my repo');
    expect(parseOsc7Path('/var/tmp/work')).toBe('/var/tmp/work');
    expect(parseOsc7Path('')).toBe('');
  });

  it('reconciles ptySnapshot without double-rendering seq <= snap.seq and updates OSC title/CWD', async () => {
    let emitData: ((event: PtyDataEvent) => void) | undefined;
    let resolveSnap!: (snap: PtyVtSnapshot) => void;
    const ptyTail = vi.fn(async () => 'should-not-be-used');
    const ptyWrite = vi.fn(async () => true);
    const ptySnapshot = vi.fn(
      () =>
        new Promise<PtyVtSnapshot>((resolve) => {
          resolveSnap = resolve;
        }),
    );

    window.atk = {
      ptyTail,
      ptySnapshot,
      ptyWrite,
      ptyResize: vi.fn(async () => true),
      ptySignal: vi.fn(async () => true),
      onPtyData: (cb: (event: PtyDataEvent) => void) => {
        emitData = cb;
        return () => undefined;
      },
      onPtyExit: () => () => undefined,
    } as unknown as AtkBridge;

    const onMetadata = vi.fn();
    render(<TerminalPane session={baseSession} onMetadata={onMetadata} onClose={vi.fn()} onRestart={vi.fn()} />);

    // Chunks arrive while snapshot IPC is in flight
    emitData?.({ id: 'pty-1', chunk: 'stale-1', seq: 2 });
    emitData?.({ id: 'pty-1', chunk: 'stale-2', seq: 3 });
    emitData?.({ id: 'pty-1', chunk: 'fresh-4', seq: 4 });

    resolveSnap({
      backend: 'libghostty-vt',
      seq: 3,
      cols: 120,
      rows: 30,
      screen: 'primary',
      scrollbackRows: 5,
      totalRows: 35,
      title: 'nvim src/main.v',
      pwd: 'file://localhost/tmp/veasel-repo',
      fgDefault: '#e9e1cf',
      bgDefault: '#161510',
      cursor: { x: 4, y: 2, visible: true, blinking: false, style: 'block' },
      plainText: 'snapshot-screen',
      vtSequence: '\x1b[2Jsnapshot-vt',
      rowsData: [],
      oscEvents: [],
    });

    await waitFor(() => {
      expect(mocks.writes).toEqual(['\x1b[2Jsnapshot-vt', 'fresh-4']);
    });
    expect(ptyTail).not.toHaveBeenCalled();
    expect(mocks.csiRegistrations.length).toBeGreaterThanOrEqual(4);
    expect(onMetadata).toHaveBeenCalledWith({ title: 'nvim src/main.v', pwd: '/tmp/veasel-repo' });
    expect(screen.getByText(/nvim src\/main\.v/)).toBeInTheDocument();
    expect(screen.getByText('/tmp/veasel-repo')).toBeInTheDocument();

    // Live duplicate seq <= 4 is ignored; seq 5 is written
    emitData?.({ id: 'pty-1', chunk: 'dup-4', seq: 4 });
    emitData?.({ id: 'pty-1', chunk: 'live-5', seq: 5 });
    expect(mocks.writes).toEqual(['\x1b[2Jsnapshot-vt', 'fresh-4', 'live-5']);

    // Synchronous interactive typing flows straight to ptyWrite
    mocks.dataCallbacks[0]?.('ls\r');
    expect(ptyWrite).toHaveBeenCalledWith('pty-1', 'ls\r');
  });

  it('preserves alt-screen entry when snapshot is alternate and vtSequence omits 1049h', async () => {
    window.atk = {
      ptyTail: vi.fn(async () => ''),
      ptySnapshot: vi.fn(async () => ({
        backend: 'fallback',
        seq: 1,
        cols: 80,
        rows: 24,
        screen: 'alternate',
        scrollbackRows: 0,
        totalRows: 24,
        title: '',
        pwd: '',
        fgDefault: '#e9e1cf',
        bgDefault: '#161510',
        cursor: { x: 0, y: 0, visible: true, blinking: false, style: 'block' as const },
        plainText: 'alt-ui',
        vtSequence: 'alt-ui',
        rowsData: [],
        oscEvents: [],
      })),
      ptyWrite: vi.fn(async () => true),
      ptyResize: vi.fn(async () => true),
      ptySignal: vi.fn(async () => true),
      onPtyData: () => () => undefined,
      onPtyExit: () => () => undefined,
    } as unknown as AtkBridge;

    render(<TerminalPane session={baseSession} onClose={vi.fn()} onRestart={vi.fn()} />);

    await waitFor(() => {
      expect(mocks.writes).toEqual(['\x1b[?1049halt-ui']);
    });
  });

  it('suppresses duplicate DA replies for witty-vt backend snapshots', async () => {
    window.atk = {
      ptyTail: vi.fn(async () => ''),
      ptySnapshot: vi.fn(async () => ({
        backend: 'witty-vt',
        seq: 2,
        cols: 120,
        rows: 30,
        screen: 'primary',
        scrollbackRows: 1,
        totalRows: 31,
        title: 'witty session',
        pwd: '',
        fgDefault: '#e9e1cf',
        bgDefault: '#161510',
        cursor: { x: 0, y: 0, visible: true, blinking: false, style: 'block' as const },
        plainText: 'hello witty',
        vtSequence: 'hello witty',
        rowsData: [],
        oscEvents: [],
      })),
      ptyWrite: vi.fn(async () => true),
      ptyResize: vi.fn(async () => true),
      ptySignal: vi.fn(async () => true),
      onPtyData: () => () => undefined,
      onPtyExit: () => () => undefined,
    } as unknown as AtkBridge;

    render(<TerminalPane session={baseSession} onClose={vi.fn()} onRestart={vi.fn()} />);

    await waitFor(() => {
      expect(mocks.writes).toEqual(['hello witty']);
    });
    expect(mocks.csiRegistrations.length).toBeGreaterThanOrEqual(4);
  });

  it('sends DEC 2031 sequences, reconstructs wrapped lines, and classifies hostile terminal paths safely', () => {
    expect(dec2031Sequence(true)).toBe('\x1b[?997;1n');
    expect(dec2031Sequence(false)).toBe('\x1b[?997;2n');

    expect(classifyTerminalPath('docs/ARCHITECTURE.md')).toBe('preview');
    expect(classifyTerminalPath('src/core/engine.ts')).toBe('edit');
    expect(classifyTerminalPath('payload/installer.dmg')).toBe('reveal');
    expect(classifyTerminalPath('malicious.desktop')).toBe('reveal');
    expect(classifyTerminalPath('report.pdf')).toBe('reveal');
    expect(classifyTerminalPath('../escape.ts')).toBe('reveal');
    expect(classifyTerminalPath('src/../../secret.env')).toBe('reveal');
    expect(classifyTerminalPath('/etc/passwd')).toBe('reveal');

    const lines = [
      {
        isWrapped: false,
        translateToString: (trimRight?: boolean) =>
          trimRight ? 'See error in src/very/long/'.trimEnd() : 'See error in src/very/long/',
      },
      {
        isWrapped: true,
        translateToString: (trimRight?: boolean) =>
          trimRight ? 'nested/path/handler.ts:42:5  '.trimEnd() : 'nested/path/handler.ts:42:5  ',
      },
    ];
    const buf = { length: lines.length, getLine: (i: number) => lines[i] };
    const logical = reconstructLogicalLine(buf, 1);
    expect(logical.startLine).toBe(0);
    expect(logical.text).toBe('See error in src/very/long/nested/path/handler.ts:42:5');
    expect(logical.segmentOffsets).toEqual([0, 27]);
  });

  it('supports terminal search Prev/Next/Clear, Enter/Shift+Enter, and Ctrl+F focus', async () => {
    window.atk = {
      ptyTail: vi.fn(async () => ''),
      ptyWrite: vi.fn(async () => true),
      ptyResize: vi.fn(async () => true),
      ptySignal: vi.fn(async () => true),
      onPtyData: () => () => undefined,
      onPtyExit: () => () => undefined,
    } as unknown as AtkBridge;

    const user = userEvent.setup();
    render(<TerminalPane session={baseSession} onClose={vi.fn()} onRestart={vi.fn()} />);

    const panel = screen.getByRole('tabpanel', { name: 'shell' });
    fireEvent.keyDown(panel, { key: 'f', ctrlKey: true });
    const searchInput = screen.getByRole('textbox', { name: 'Find in terminal output' });
    expect(searchInput).toHaveFocus();

    await user.type(searchInput, 'error');
    expect(mocks.searchFindNext).toHaveBeenCalledWith('error');

    await user.keyboard('{Enter}');
    expect(mocks.searchFindNext).toHaveBeenLastCalledWith('error');

    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(mocks.searchFindPrevious).toHaveBeenCalledWith('error');

    await user.click(screen.getByRole('button', { name: 'Previous terminal match' }));
    expect(mocks.searchFindPrevious).toHaveBeenCalledTimes(2);

    await user.click(screen.getByRole('button', { name: 'Clear terminal search' }));
    expect(searchInput).toHaveValue('');
    expect(mocks.searchClearDecorations).toHaveBeenCalled();
  });
});
