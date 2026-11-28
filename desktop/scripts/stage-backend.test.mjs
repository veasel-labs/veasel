// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stageBackend } from './stage-backend.mjs';

function makeExecutable(filePath, version = '0.118.0-next.0') {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `#!/bin/sh\necho "Veasel Code ${version}"\n`, { mode: 0o755 });
}

function writeBundledCatalog(dir, name = 'veasel-bundled') {
  const skillDir = path.join(dir, 'veasel-essentials', 'skills', 'output-handshake');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify({ name, version: 1, plugins: [] }));
  fs.writeFileSync(path.join(dir, 'veasel-essentials', 'plugin.json'), JSON.stringify({ name: 'veasel-essentials' }));
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), '# output-handshake\n');
}

describe('stageBackend', () => {
  let tmpRoot = '';

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'veasel-stage-backend-'));
  });

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('stages bundled/catalog.json and bundled/veasel-essentials next to resources/bin/veasel from sibling bundled/', () => {
    const appDir = path.join(tmpRoot, 'repo', 'desktop');
    const backendBinDir = path.join(tmpRoot, 'backend-bin');
    const backendExe = path.join(backendBinDir, 'veasel');
    makeExecutable(backendExe, '0.118.0-next.0');
    writeBundledCatalog(path.join(backendBinDir, 'bundled'), 'veasel-bundled-from-archive');
    // Also create repo/bundled to prove sibling takes precedence over repo fallback.
    writeBundledCatalog(path.join(tmpRoot, 'repo', 'bundled'), 'veasel-bundled-from-repo');

    // Seed a stale file in resources/bin/bundled to ensure clean replacement.
    const staleFile = path.join(appDir, 'resources', 'bin', 'bundled', 'stale.txt');
    fs.mkdirSync(path.dirname(staleFile), { recursive: true });
    fs.writeFileSync(staleFile, 'stale');

    const result = stageBackend({
      appDir,
      platform: 'linux',
      env: { VEASEL_BACKEND_BIN: backendExe },
      log: () => {},
    });

    expect(result.version).toBe('0.118.0-next.0');
    expect(fs.existsSync(path.join(appDir, 'resources', 'bin', 'veasel'))).toBe(true);
    expect(fs.existsSync(staleFile)).toBe(false);

    const stagedCatalogPath = path.join(appDir, 'resources', 'bin', 'bundled', 'catalog.json');
    expect(fs.existsSync(stagedCatalogPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(stagedCatalogPath, 'utf8')).name).toBe('veasel-bundled-from-archive');
    expect(fs.existsSync(path.join(appDir, 'resources', 'bin', 'bundled', 'veasel-essentials', 'plugin.json'))).toBe(
      true,
    );
    expect(
      fs.existsSync(
        path.join(appDir, 'resources', 'bin', 'bundled', 'veasel-essentials', 'skills', 'output-handshake', 'SKILL.md'),
      ),
    ).toBe(true);
    expect(JSON.parse(fs.readFileSync(path.join(appDir, 'resources', 'backend-version.json'), 'utf8'))).toEqual({
      version: '0.118.0-next.0',
    });
  });

  it('falls back to repo bundled/ when running stage-backend locally without sibling bundled/', () => {
    const appDir = path.join(tmpRoot, 'repo', 'desktop');
    const standaloneExe = path.join(tmpRoot, 'local-bin', 'veasel');
    makeExecutable(standaloneExe, '0.118.0-dev');
    writeBundledCatalog(path.join(tmpRoot, 'repo', 'bundled'), 'veasel-bundled-repo');

    stageBackend({
      appDir,
      platform: 'linux',
      env: { VEASEL_BACKEND_BIN: standaloneExe },
      log: () => {},
    });

    const stagedCatalogPath = path.join(appDir, 'resources', 'bin', 'bundled', 'catalog.json');
    expect(fs.existsSync(stagedCatalogPath)).toBe(true);
    expect(JSON.parse(fs.readFileSync(stagedCatalogPath, 'utf8')).name).toBe('veasel-bundled-repo');
  });

  it('aborts staging when bundled/catalog.json cannot be found', () => {
    const appDir = path.join(tmpRoot, 'repo', 'desktop');
    const standaloneExe = path.join(tmpRoot, 'local-bin', 'veasel');
    makeExecutable(standaloneExe, '0.118.0-dev');

    expect(() =>
      stageBackend({
        appDir,
        platform: 'linux',
        env: { VEASEL_BACKEND_BIN: standaloneExe },
        log: () => {},
      }),
    ).toThrow(/no bundled plugin catalog found/);
  });
});
