import { afterEach, describe, expect, it, vi } from 'vitest';
import { installVulpiBridge, parseJsonPayload } from './vulpi-bridge';

describe('vulpi-bridge', () => {
  const originalVulpi = (window as unknown as { __vulpi__?: unknown }).__vulpi__;
  const originalAtk = window.atk;
  const originalVeaselDesktop = window.veaselDesktop;

  afterEach(() => {
    (window as unknown as { __vulpi__?: unknown }).__vulpi__ = originalVulpi;
    window.atk = originalAtk;
    window.veaselDesktop = originalVeaselDesktop;
  });

  it('parses double-encoded JSON event payloads and object payloads', () => {
    expect(parseJsonPayload<{ id: string }>('{"id":"abc"}')).toEqual({ id: 'abc' });
    expect(parseJsonPayload<{ id: string }>({ id: 'xyz' })).toEqual({ id: 'xyz' });
  });

  it('does not install window.atk when native __vulpi__ bridge is absent', () => {
    delete (window as unknown as { __vulpi__?: unknown }).__vulpi__;
    delete window.atk;
    delete window.veaselDesktop;

    const cleanup = installVulpiBridge();
    expect(window.atk).toBeUndefined();
    expect(window.veaselDesktop).toBeUndefined();
    cleanup();
  });

  it('installs window.atk and window.veaselDesktop and unwraps both native JSON strings and objects', async () => {
    delete window.atk;
    delete window.veaselDesktop;
    const listeners = new Map<string, Set<(payload: unknown) => void>>();
    const invokeMock = vi.fn(async (cmd: string, args?: unknown) => {
      if (cmd === 'desktop.backend.url') return JSON.stringify({ url: 'http://127.0.0.1:4444' });
      if (cmd === 'desktop.backend.restart') return JSON.stringify({ ok: true });
      if (cmd === 'desktop.open_path') return { ok: Boolean((args as { path?: string })?.path) };
      if (cmd === 'desktop.pty.write') return JSON.stringify({ ok: true });
      if (cmd === 'desktop.pty.tail') return JSON.stringify({ tail: 'hello\n' });
      return 'null';
    });

    (window as unknown as { __vulpi__?: unknown }).__vulpi__ = {
      invoke: invokeMock,
      listen: (event: string, cb: (payload: unknown) => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(cb);
        return () => listeners.get(event)?.delete(cb);
      },
    };

    const cleanup = installVulpiBridge();
    expect(window.atk).toBeDefined();
    expect(window.veaselDesktop).toBeDefined();

    await expect(window.veaselDesktop!.getBackendUrl()).resolves.toBe('http://127.0.0.1:4444');
    await expect(window.atk!.backendRestart()).resolves.toBe(true);
    await expect(window.atk!.openPath!('/tmp/a.md')).resolves.toBe(true);
    await expect(window.atk!.ptyWrite('p1', 'ls\n')).resolves.toBe(true);
    await expect(window.atk!.ptyTail('p1')).resolves.toBe('hello\n');

    const ptyChunks: Array<{ id: string; chunk: string }> = [];
    const unsub = window.atk!.onPtyData((ev) => ptyChunks.push(ev));
    for (const cb of listeners.get('atk:pty-data') ?? []) {
      cb('{"id":"p1","chunk":"out"}');
    }
    expect(ptyChunks).toEqual([{ id: 'p1', chunk: 'out' }]);
    unsub();
    cleanup();
  });
});
