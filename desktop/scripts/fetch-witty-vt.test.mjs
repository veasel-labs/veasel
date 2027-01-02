import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  WITTY_VT_RELEASE,
  fetchWittyVt,
  normalizeTarget,
  resolveAsset,
  resolveExtractedBinary,
  sha256Hex,
  verifySha256,
} from './fetch-witty-vt.mjs';

describe('fetch-witty-vt', () => {
  const dirs = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function mkTempDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veasel-witty-fetch-test-'));
    dirs.push(dir);
    return dir;
  }

  it('normalizes platform/arch targets across Linux, macOS, and Windows', () => {
    expect(normalizeTarget('linux', 'x86_64')).toBe('linux-x64');
    expect(normalizeTarget('linux', 'aarch64')).toBe('linux-arm64');
    expect(normalizeTarget('macos', 'arm64')).toBe('darwin-arm64');
    expect(normalizeTarget('windows', 'x86_64')).toBe('win32-x64');
    expect(normalizeTarget('windows', 'aarch64')).toBe('win32-arm64');

    expect(resolveAsset('linux', 'x64').asset.outName).toBe('libwitty-vt.so');
    expect(resolveAsset('darwin', 'arm64').asset.outName).toBe('libwitty-vt.dylib');
    expect(resolveAsset('win32', 'x64').asset.outName).toBe('libwitty-vt.dll');
    expect(() => resolveAsset('freebsd', 'x64')).toThrow(/Unsupported platform\/arch/);
  });

  it('enforces fail-closed SHA-256 verification before extraction', async () => {
    const payload = Buffer.from('fake-tarball-content');
    const validHash = sha256Hex(payload);
    expect(verifySha256(payload, validHash, 'test.tar.gz')).toBe(validHash);
    expect(() => verifySha256(payload, '0'.repeat(64), 'test.tar.gz')).toThrow(/SHA-256 mismatch/);
    expect(() => verifySha256(payload, 'not-a-hash', 'test.tar.gz')).toThrow(/Invalid pinned SHA-256/);

    const outDir = mkTempDir();
    let extracted = false;
    const release = {
      ...WITTY_VT_RELEASE,
      assets: {
        'linux-x64': {
          ...WITTY_VT_RELEASE.assets['linux-x64'],
          sha256: 'f'.repeat(64),
        },
      },
    };
    await expect(
      fetchWittyVt({
        outDir,
        platform: 'linux',
        arch: 'x64',
        release,
        fetchImpl: async () => new Response(payload, { status: 200 }),
        extractFn: () => {
          extracted = true;
        },
      }),
    ).rejects.toThrow(/SHA-256 mismatch/);
    expect(extracted).toBe(false);
    expect(fs.readdirSync(outDir)).toEqual([]);
  });

  it('resolves symlinked library targets inside extractDir and rejects escaping symlinks', () => {
    const extractDir = mkTempDir();
    const libDir = path.join(extractDir, 'witty', 'lib');
    fs.mkdirSync(libDir, { recursive: true });
    const realFile = path.join(libDir, 'libwitty-vt.so.0.1.0');
    fs.writeFileSync(realFile, 'ELF-stub');
    fs.symlinkSync('libwitty-vt.so.0.1.0', path.join(libDir, 'libwitty-vt.so'));

    const resolved = resolveExtractedBinary(extractDir, {
      entry: 'witty/lib/libwitty-vt.so.0.1.0',
      symlinkFallback: 'witty/lib/libwitty-vt.so',
    });
    expect(fs.readFileSync(resolved, 'utf8')).toBe('ELF-stub');

    const resolvedFallback = resolveExtractedBinary(extractDir, {
      entry: 'witty/lib/missing.so',
      symlinkFallback: 'witty/lib/libwitty-vt.so',
    });
    expect(fs.readFileSync(resolvedFallback, 'utf8')).toBe('ELF-stub');

    const outsideDir = mkTempDir();
    const secretFile = path.join(outsideDir, 'outside.so');
    fs.writeFileSync(secretFile, 'SECRET');
    fs.symlinkSync(secretFile, path.join(libDir, 'escape.so'));
    expect(() =>
      resolveExtractedBinary(extractDir, {
        entry: 'witty/lib/escape.so',
      }),
    ).toThrow(/symlink escape/);
  });

  it('downloads, verifies, extracts, and copies binary into outDir', async () => {
    const payload = Buffer.from('verified-archive');
    const validHash = sha256Hex(payload);
    const outDir = mkTempDir();
    const release = {
      version: '0.0.17',
      abiVersion: '1.0.0',
      baseUrl: 'https://example.invalid/witty/0.0.17',
      assets: {
        'linux-x64': {
          archive: 'witty-linux-x86_64.tar.gz',
          kind: 'tar.gz',
          extractPrefix: 'witty/lib',
          entry: 'witty/lib/libwitty-vt.so.0.1.0',
          symlinkFallback: 'witty/lib/libwitty-vt.so',
          outName: 'libwitty-vt.so',
          sha256: validHash,
        },
      },
    };

    const result = await fetchWittyVt({
      outDir,
      platform: 'linux',
      arch: 'x64',
      release,
      fetchImpl: async () => new Response(payload, { status: 200 }),
      extractFn: ({ extractDir }) => {
        const libDir = path.join(extractDir, 'witty', 'lib');
        fs.mkdirSync(libDir, { recursive: true });
        fs.writeFileSync(path.join(libDir, 'libwitty-vt.so.0.1.0'), 'REAL-SO-BYTES');
        fs.symlinkSync('libwitty-vt.so.0.1.0', path.join(libDir, 'libwitty-vt.so'));
      },
    });

    expect(result.sha256).toBe(validHash);
    expect(result.destPath).toBe(path.join(outDir, 'libwitty-vt.so'));
    const fd = fs.openSync(result.destPath, 'r');
    try {
      expect(fs.fstatSync(fd).isFile()).toBe(true);
      expect(fs.readFileSync(fd, 'utf8')).toBe('REAL-SO-BYTES');
    } finally {
      fs.closeSync(fd);
    }
  });
});
