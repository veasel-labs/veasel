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
      if (cmd === 'desktop.deep_link.current') return JSON.stringify({ url: 'veasel://focus/s-1' });
      if (cmd === 'desktop.backend.restart') return JSON.stringify({ ok: true });
      if (cmd === 'desktop.open_path') return { ok: Boolean((args as { path?: string })?.path) };
      if (cmd === 'desktop.pty.write') return JSON.stringify({ ok: true });
      if (cmd === 'desktop.pty.tail') return JSON.stringify({ tail: 'hello\n' });
      if (cmd === 'desktop.pty.snapshot') {
        return JSON.stringify({
          backend: 'witty-vt',
          seq: 4,
          cols: 120,
          rows: 30,
          screen: 'primary',
          scrollbackRows: 2,
          totalRows: 32,
          title: 'shell',
          pwd: 'file://localhost/tmp/repo',
          fgDefault: '#e9e1cf',
          bgDefault: '#161510',
          cursor: { x: 0, y: 1, visible: true, blinking: false, style: 'block' },
          plainText: 'hello',
          vtSequence: 'hello',
          rowsData: [],
          oscEvents: [],
        });
      }
      if (cmd === 'desktop.pty.encode_key') return JSON.stringify({ ok: true, data: '\x03', bytes: [3] });
      if (cmd === 'desktop.tray.status') return JSON.stringify({ enabled: true, active: true, closeToTray: true });
      if (cmd === 'desktop.tray.set_close_to_tray') return JSON.stringify({ ok: true, closeToTray: false });
      if (cmd === 'desktop.app.quit') return JSON.stringify({ ok: true });
      if (cmd === 'desktop.hub.list') {
        return JSON.stringify({
          activeHubId: 'local',
          activeHub: {
            id: 'local',
            name: 'Local',
            url: '',
            isRemote: false,
            hasToken: false,
            tokenSource: 'local',
            createdAt: '',
          },
          hubs: [],
        });
      }
      if (cmd === 'desktop.hub.upsert') {
        return JSON.stringify({
          ok: true,
          updated: false,
          hub: {
            id: 'colibri',
            name: 'Colibri',
            url: 'https://colibri.tailnet.ts.net',
            isRemote: true,
            hasToken: true,
            tokenSource: 'saved',
            createdAt: '2027-01-01T00:00:00Z',
          },
        });
      }
      if (cmd === 'desktop.hub.select') {
        return JSON.stringify({
          ok: true,
          activeHubId: 'colibri',
          activeHub: {
            id: 'colibri',
            name: 'Colibri',
            url: 'https://colibri.tailnet.ts.net',
            isRemote: true,
            hasToken: true,
            tokenSource: 'saved',
            createdAt: '2027-01-01T00:00:00Z',
          },
          backend: null,
        });
      }
      if (cmd === 'desktop.hub.remove') return JSON.stringify({ ok: true, activeHubId: 'local' });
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
    await expect(window.veaselDesktop!.deepLinkCurrent!()).resolves.toBe('veasel://focus/s-1');
    await expect(window.atk!.backendRestart()).resolves.toBe(true);
    await expect(window.atk!.openPath!('/tmp/a.md')).resolves.toBe(true);
    await expect(window.atk!.ptyWrite('p1', 'ls\n')).resolves.toBe(true);
    await expect(window.atk!.ptyTail('p1')).resolves.toBe('hello\n');
    await expect(window.atk!.ptySnapshot!('p1')).resolves.toMatchObject({
      backend: 'witty-vt',
      seq: 4,
      title: 'shell',
    });
    await expect(window.atk!.ptyEncodeKey!('p1', { key: 'c', mods: ['ctrl'], utf8: 'c' })).resolves.toEqual({
      ok: true,
      data: '\x03',
      bytes: [3],
    });

    const ptyChunks: Array<{ id: string; chunk: string }> = [];
    const unsub = window.atk!.onPtyData((ev) => ptyChunks.push(ev));
    for (const cb of listeners.get('atk:pty-data') ?? []) {
      cb('{"id":"p1","chunk":"out"}');
    }
    expect(ptyChunks).toEqual([{ id: 'p1', chunk: 'out' }]);
    await expect(window.veaselDesktop!.trayStatus!()).resolves.toEqual({
      enabled: true,
      active: true,
      closeToTray: true,
    });
    await expect(window.veaselDesktop!.traySetCloseToTray!(false)).resolves.toEqual({
      ok: true,
      closeToTray: false,
    });
    await expect(window.veaselDesktop!.quitApp!()).resolves.toBe(true);
    await expect(window.atk!.hubList!()).resolves.toMatchObject({ activeHubId: 'local' });
    await expect(
      window.atk!.hubUpsert!({ name: 'Colibri', url: 'https://colibri.tailnet.ts.net' }),
    ).resolves.toMatchObject({ ok: true, hub: { id: 'colibri' } });
    await expect(window.atk!.hubSelect!('colibri')).resolves.toMatchObject({ ok: true, activeHubId: 'colibri' });
    await expect(window.atk!.hubRemove!('colibri')).resolves.toEqual({ ok: true, activeHubId: 'local' });

    const trayRoutes: string[] = [];
    const onTrayNav = (ev: Event) => {
      trayRoutes.push((ev as CustomEvent<{ route: string }>).detail.route);
    };
    window.addEventListener('veasel:tray-navigate', onTrayNav);
    for (const cb of listeners.get('atk:tray-navigate') ?? []) {
      cb('{"route":"/social"}');
    }
    expect(trayRoutes).toEqual(['/social']);
    window.removeEventListener('veasel:tray-navigate', onTrayNav);

    unsub();
    cleanup();
  });
});
