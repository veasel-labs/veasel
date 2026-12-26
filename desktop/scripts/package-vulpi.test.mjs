import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildVulpiBinary,
  collectDistFiles,
  defaultFormatsForPlatform,
  expectedArtifactName,
  packageVulpi,
  renderEmbeddedAssetsFile,
  writeEmbeddedAssetsFile,
} from './package-vulpi.mjs';

describe('package-vulpi', () => {
  const dirs = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function mkTempApp() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veasel-pkg-test-'));
    dirs.push(root);
    fs.mkdirSync(path.join(root, 'dist', 'assets'), { recursive: true });
    fs.mkdirSync(path.join(root, 'src-vulpi'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dist', 'index.html'), '<html></html>\n');
    fs.writeFileSync(path.join(root, 'dist', 'assets', 'app.js'), 'console.log(1);\n');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'veasel-desktop', version: '1.47.5' }));
    return root;
  }

  it('collects sorted dist files and emits deterministic $embed_file code', () => {
    const root = mkTempApp();
    const files = collectDistFiles(path.join(root, 'dist'));
    expect(files).toEqual(['assets/app.js', 'index.html']);

    const code = renderEmbeddedAssetsFile(files);
    expect(code).toContain("assets['assets/app.js'] = $embed_file('../dist/assets/app.js').to_bytes()");
    expect(code).toContain("assets['index.html'] = $embed_file('../dist/index.html').to_bytes()");

    const written = writeEmbeddedAssetsFile(root);
    expect(written.fileCount).toBe(2);
    expect(fs.readFileSync(written.outFile, 'utf8')).toBe(code);
  });

  it('produces release artifact names compatible with build_release_assets.py', () => {
    expect(expectedArtifactName({ version: '1.47.5', platform: 'linux', arch: 'x64', format: 'deb' })).toBe(
      'veasel-desktop-1.47.5-linux-x86_64.deb',
    );
    expect(expectedArtifactName({ version: '1.47.5', platform: 'linux', arch: 'x64', format: 'appimage' })).toBe(
      'veasel-desktop-1.47.5-linux-x86_64.AppImage',
    );
    expect(expectedArtifactName({ version: '1.47.5', platform: 'darwin', arch: 'arm64', format: 'dmg' })).toBe(
      'veasel-desktop-1.47.5-mac-arm64.dmg',
    );
    expect(expectedArtifactName({ version: '1.47.5', platform: 'win32', arch: 'x64', format: 'nsis' })).toBe(
      'veasel-desktop-1.47.5-win-x64.exe',
    );
    expect(defaultFormatsForPlatform('linux')).toEqual(['deb', 'appimage']);
    expect(defaultFormatsForPlatform('darwin')).toEqual(['dmg']);
    expect(defaultFormatsForPlatform('win32')).toEqual(['nsis']);
  });

  it('invokes embedded compile and vulpi bundler script per format', () => {
    const root = mkTempApp();
    const execSync = vi.fn((_cmd, args) => {
      if (args.includes('run')) {
        return `${root}/release/veasel-desktop-1.47.5-linux-x86_64.${args[args.indexOf('--format') + 1]}`;
      }
      return '';
    });

    const result = packageVulpi({
      appDir: root,
      version: '1.47.5',
      platform: 'linux',
      arch: 'x64',
      env: { VMODULES: path.join(root, 'empty-vmodules') },
      execSync,
      log: () => {},
    });

    expect(result.version).toBe('1.47.5');
    expect(result.artifacts).toHaveLength(2);
    expect(execSync).toHaveBeenCalledTimes(3);
    expect(execSync.mock.calls[0][1]).toContain('-d');
    expect(execSync.mock.calls[0][1]).toContain('vulpi_embedded');
    expect(execSync.mock.calls[0][1]).not.toContain('veasel_libghostty');
    expect(execSync.mock.calls[1][1]).toContain('scripts/package_vulpi_bundler.v');
  });

  it('compiles pure-V Witty VT binary without libghostty build flags or Zig artifacts', () => {
    const root = mkTempApp();
    const execSync = vi.fn((cmd) => {
      if (cmd === 'v') {
        fs.writeFileSync(path.join(root, 'target', 'release', 'veasel-desktop'), 'elf');
        return '';
      }
      return '';
    });

    buildVulpiBinary({
      appDir: root,
      platform: 'linux',
      execSync,
    });

    expect(execSync).toHaveBeenCalledTimes(1);
    expect(execSync.mock.calls[0][0]).toBe('v');
    expect(execSync.mock.calls[0][1]).toContain('vulpi_embedded');
    expect(execSync.mock.calls[0][1]).not.toContain('veasel_libghostty');
    expect(fs.existsSync(path.join(root, 'resources', 'ghostty-licenses', 'LICENSE'))).toBe(false);
  });
});
