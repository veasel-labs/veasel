import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';

import {
  PACKAGE_VERSION,
  RELEASE_BASE_URL,
  RELEASE_TAG,
  ensureBinary,
  getCacheDir,
  parseSha256Sums,
  resolveTarget,
  verifyChecksum,
} from '../lib/installer.mjs';

const tempDirs = [];

function makeTempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'veasel-npm-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('package metadata', () => {
  it('pins the release tag and GitHub download base URL to package version', () => {
    assert.equal(PACKAGE_VERSION, '0.150.0-next.0');
    assert.equal(RELEASE_TAG, 'v0.150.0-next.0');
    assert.equal(
      RELEASE_BASE_URL,
      'https://github.com/veasel-labs/veasel/releases/download/v0.150.0-next.0',
    );
  });
});

describe('resolveTarget', () => {
  it('maps supported platforms and architectures to exact release archives', () => {
    assert.deepEqual(resolveTarget('linux', 'x64'), {
      platform: 'linux',
      arch: 'x64',
      assetName: 'veasel-Linux.tar.gz',
      archiveType: 'tar.gz',
      binaryName: 'veasel',
    });
    assert.deepEqual(resolveTarget('darwin', 'arm64'), {
      platform: 'darwin',
      arch: 'arm64',
      assetName: 'veasel-macOS.tar.gz',
      archiveType: 'tar.gz',
      binaryName: 'veasel',
    });
    assert.deepEqual(resolveTarget('win32', 'x64'), {
      platform: 'win32',
      arch: 'x64',
      assetName: 'veasel-Windows.zip',
      archiveType: 'zip',
      binaryName: 'veasel.exe',
    });
  });

  it('throws on unsupported platform/arch combinations', () => {
    assert.throws(() => resolveTarget('linux', 'arm64'), /Unsupported platform\/architecture/);
    assert.throws(() => resolveTarget('darwin', 'x64'), /Unsupported platform\/architecture/);
    assert.throws(() => resolveTarget('freebsd', 'x64'), /Unsupported platform\/architecture/);
    assert.throws(() => resolveTarget('win32', 'ia32'), /Unsupported platform\/architecture/);
  });
});

describe('getCacheDir', () => {
  it('uses ~/.cache/veasel-npm/<version> on Linux by default', () => {
    const dir = getCacheDir({
      version: '0.150.0-next.0',
      platform: 'linux',
      env: {},
      homedir: '/home/tester',
    });
    assert.equal(dir, path.join('/home/tester', '.cache', 'veasel-npm', '0.150.0-next.0'));
  });

  it('respects XDG_CACHE_HOME and VEASEL_CACHE_DIR', () => {
    assert.equal(
      getCacheDir({
        version: '0.150.0-next.0',
        platform: 'linux',
        env: { XDG_CACHE_HOME: '/tmp/xdg' },
        homedir: '/home/tester',
      }),
      path.join('/tmp/xdg', 'veasel-npm', '0.150.0-next.0'),
    );
    assert.equal(
      getCacheDir({
        version: '0.150.0-next.0',
        platform: 'linux',
        env: { VEASEL_CACHE_DIR: '/custom/cache', XDG_CACHE_HOME: '/tmp/xdg' },
        homedir: '/home/tester',
      }),
      path.join('/custom/cache', '0.150.0-next.0'),
    );
  });

  it('resolves macOS and Windows OS cache directories', () => {
    assert.equal(
      getCacheDir({
        version: '0.150.0-next.0',
        platform: 'darwin',
        env: {},
        homedir: '/Users/tester',
      }),
      path.join('/Users/tester', 'Library', 'Caches', 'veasel-npm', '0.150.0-next.0'),
    );
    assert.equal(
      getCacheDir({
        version: '0.150.0-next.0',
        platform: 'win32',
        env: { LOCALAPPDATA: 'C:\\Users\\tester\\AppData\\Local' },
        homedir: 'C:\\Users\\tester',
      }),
      path.join('C:\\Users\\tester\\AppData\\Local', 'veasel-npm', 'Cache', '0.150.0-next.0'),
    );
  });
});

describe('parseSha256Sums', () => {
  it('parses release SHA256SUMS entries including binary * markers and ./ prefixes', () => {
    const sample = [
      '# release checksums',
      '622D5DFD45BED81D9DC19569748A3794909392BA56DF77FD1577A8E13E9064AA  veasel-Linux.tar.gz',
      '1267508c8a2130383029df3dadc9a4ac586d433b60989287febadd3baf5b2f5a *./veasel-macOS.tar.gz',
      '513a5d050d524bbf00b86908b3d3e28d8332ab4548c930538b4e610ac352c3f7  veasel-Windows.zip',
      '',
    ].join('\n');

    const map = parseSha256Sums(sample);
    assert.equal(
      map.get('veasel-Linux.tar.gz'),
      '622d5dfd45bed81d9dc19569748a3794909392ba56df77fd1577a8e13e9064aa',
    );
    assert.equal(
      map.get('veasel-macOS.tar.gz'),
      '1267508c8a2130383029df3dadc9a4ac586d433b60989287febadd3baf5b2f5a',
    );
    assert.equal(
      map.get('veasel-Windows.zip'),
      '513a5d050d524bbf00b86908b3d3e28d8332ab4548c930538b4e610ac352c3f7',
    );
  });

  it('rejects empty, malformed, or conflicting SHA256SUMS content', () => {
    assert.throws(() => parseSha256Sums(''), /empty/);
    assert.throws(() => parseSha256Sums('not-a-hash  veasel-Linux.tar.gz'), /Malformed/);
    assert.throws(() => parseSha256Sums(`${'a'.repeat(63)}  veasel-Linux.tar.gz`), /Malformed/);
    assert.throws(
      () =>
        parseSha256Sums(
          `${'a'.repeat(64)}  veasel-Linux.tar.gz\n${'b'.repeat(64)}  veasel-Linux.tar.gz`,
        ),
      /Conflicting/,
    );
  });
});

describe('verifyChecksum', () => {
  it('succeeds when SHA-256 matches and fails closed when tampered', async () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'payload.bin');
    const payload = Buffer.from('veasel-authentic-binary-bytes');
    fs.writeFileSync(file, payload);

    const expected = crypto.createHash('sha256').update(payload).digest('hex');
    const verified = await verifyChecksum(file, expected.toUpperCase());
    assert.equal(verified, expected);

    // Flip one byte to simulate tampering or corruption.
    const tampered = Buffer.from(payload);
    tampered[0] ^= 0xff;
    fs.writeFileSync(file, tampered);

    await assert.rejects(() => verifyChecksum(file, expected), /SHA-256 verification failed/);
    await assert.rejects(() => verifyChecksum(file, 'deadbeef'), /Invalid expected SHA-256/);
  });
});

describe('ensureBinary', () => {
  it('downloads, verifies SHA-256, extracts, and reuses cached binary', async () => {
    const work = makeTempDir();
    const fixtureSrc = path.join(work, 'src');
    const archivePath = path.join(work, 'veasel-Linux.tar.gz');
    const cacheDir = path.join(work, 'cache', '0.150.0-next.0');

    fs.mkdirSync(fixtureSrc, { recursive: true });
    fs.writeFileSync(path.join(fixtureSrc, 'veasel'), '#!/bin/sh\necho ok\n', { mode: 0o755 });
    const tarRes = spawnSync('tar', ['-czf', archivePath, '-C', fixtureSrc, 'veasel'], {
      encoding: 'utf8',
    });
    assert.equal(tarRes.status, 0, tarRes.stderr);

    const archiveBytes = fs.readFileSync(archivePath);
    const sha256 = crypto.createHash('sha256').update(archiveBytes).digest('hex');
    const sums = `${sha256}  veasel-Linux.tar.gz\n`;

    let downloadCalls = 0;
    const binPath = await ensureBinary({
      platform: 'linux',
      arch: 'x64',
      cacheDir,
      fetchText: async () => sums,
      fetchFile: async (_url, dest) => {
        downloadCalls += 1;
        fs.copyFileSync(archivePath, dest);
        return dest;
      },
      log: () => {},
    });

    assert.equal(downloadCalls, 1);
    assert.equal(binPath, path.join(cacheDir, 'bin', 'veasel'));
    assert.equal(fs.existsSync(binPath), true);
    assert.equal(fs.existsSync(path.join(cacheDir, '.verified.json')), true);

    // Second invocation hits cache without network calls.
    const cachedPath = await ensureBinary({
      platform: 'linux',
      arch: 'x64',
      cacheDir,
      fetchText: async () => {
        throw new Error('should not fetch SHA256SUMS when cached');
      },
      fetchFile: async () => {
        throw new Error('should not download archive when cached');
      },
      log: () => {},
    });
    assert.equal(cachedPath, binPath);
  });

  it('fails closed before extracting when downloaded archive fails SHA-256 check', async () => {
    const work = makeTempDir();
    const fixtureSrc = path.join(work, 'src');
    const archivePath = path.join(work, 'veasel-Linux.tar.gz');
    const cacheDir = path.join(work, 'cache', '0.150.0-next.0');

    fs.mkdirSync(fixtureSrc, { recursive: true });
    fs.writeFileSync(path.join(fixtureSrc, 'veasel'), '#!/bin/sh\necho bad\n', { mode: 0o755 });
    const tarRes = spawnSync('tar', ['-czf', archivePath, '-C', fixtureSrc, 'veasel'], {
      encoding: 'utf8',
    });
    assert.equal(tarRes.status, 0, tarRes.stderr);

    // Expected hash does NOT match archivePath.
    const wrongHash = '0'.repeat(64);
    let extracted = false;

    await assert.rejects(
      () =>
        ensureBinary({
          platform: 'linux',
          arch: 'x64',
          cacheDir,
          fetchText: async () => `${wrongHash}  veasel-Linux.tar.gz\n`,
          fetchFile: async (_url, dest) => {
            fs.copyFileSync(archivePath, dest);
            return dest;
          },
          extract: () => {
            extracted = true;
          },
          log: () => {},
        }),
      /SHA-256 verification failed/,
    );

    assert.equal(extracted, false);
    assert.equal(fs.existsSync(path.join(cacheDir, 'bin')), false);
    assert.equal(fs.existsSync(path.join(cacheDir, '.verified.json')), false);
    const leftoverFiles = fs.readdirSync(cacheDir);
    assert.deepEqual(leftoverFiles, []);
  });

  it('fails closed when SHA256SUMS omits the target asset', async () => {
    const work = makeTempDir();
    const cacheDir = path.join(work, 'cache', '0.150.0-next.0');

    await assert.rejects(
      () =>
        ensureBinary({
          platform: 'linux',
          arch: 'x64',
          cacheDir,
          fetchText: async () => `${'a'.repeat(64)}  veasel-macOS.tar.gz\n`,
          fetchFile: async () => {
            throw new Error('should not download asset when missing from SHA256SUMS');
          },
          log: () => {},
        }),
      /does not contain an entry for "veasel-Linux\.tar\.gz"/,
    );
  });
});
