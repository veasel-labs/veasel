import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultAppDir = path.resolve(here, '..');
const defaultOutDir = path.join(defaultAppDir, 'resources', 'lib');

// Pinned upstream release metadata for witty-terminal/witty (C ABI v1.0.0).
// SHA-256 digests match the 0.0.17 release archives built by workflow run 53258905187.
export const WITTY_VT_RELEASE = {
  version: '0.0.17',
  abiVersion: '1.0.0',
  baseUrl: 'https://github.com/witty-terminal/witty/releases/download/0.0.17',
  assets: {
    'linux-x64': {
      archive: 'witty-linux-x86_64.tar.gz',
      kind: 'tar.gz',
      extractPrefix: 'witty/lib',
      entry: 'witty/lib/libwitty-vt.so.0.1.0',
      symlinkFallback: 'witty/lib/libwitty-vt.so',
      outName: 'libwitty-vt.so',
      sha256: 'f46a660058fa967f3c03b96e9b76f7859768b415f235ec0ab4dd528df7291789',
    },
    'linux-arm64': {
      archive: 'witty-linux-aarch64.tar.gz',
      kind: 'tar.gz',
      extractPrefix: 'witty/lib',
      entry: 'witty/lib/libwitty-vt.so.0.1.0',
      symlinkFallback: 'witty/lib/libwitty-vt.so',
      outName: 'libwitty-vt.so',
      sha256: 'c66b304e4caa280638c454e7d1d5b75c10831c624889d5dbe9e69dec0c979897',
    },
    'darwin-arm64': {
      archive: 'witty-macos-arm64.tar.gz',
      kind: 'tar.gz',
      extractPrefix: 'witty/lib',
      entry: 'witty/lib/libwitty-vt.0.1.0.dylib',
      symlinkFallback: 'witty/lib/libwitty-vt.dylib',
      outName: 'libwitty-vt.dylib',
      sha256: 'ccd7160c4a7cf9ea21b17b9eeb483af9e8743b10ec52eb94000b7c37a41e7aef',
    },
    'win32-x64': {
      archive: 'witty-vt-windows-x86_64.zip',
      kind: 'zip',
      extractPrefix: 'witty-vt/lib',
      entry: 'witty-vt/lib/libwitty-vt.dll',
      outName: 'libwitty-vt.dll',
      sha256: '11d19cde564abe4743d103c61446c36b36ef61d3eec5a47beac8e6dcb6463625',
    },
    'win32-arm64': {
      archive: 'witty-vt-windows-aarch64.zip',
      kind: 'zip',
      extractPrefix: 'witty-vt/lib',
      entry: 'witty-vt/lib/libwitty-vt.dll',
      outName: 'libwitty-vt.dll',
      sha256: '395e8b6e49d8e6b95fa6d1fd7c6bfaa777443421af8487d13ae8bdf8662b208f',
    },
  },
};

export function normalizeTarget(platform = process.platform, arch = process.arch) {
  const normPlatform = platform === 'macos' ? 'darwin' : platform === 'windows' ? 'win32' : platform;
  const normArch = arch === 'x86_64' || arch === 'amd64' ? 'x64' : arch === 'aarch64' ? 'arm64' : arch;
  return `${normPlatform}-${normArch}`;
}

export function resolveAsset(platform = process.platform, arch = process.arch, release = WITTY_VT_RELEASE) {
  const key = normalizeTarget(platform, arch);
  const asset = release.assets[key];
  if (!asset) {
    throw new Error(`Unsupported platform/arch for libwitty-vt: ${key}`);
  }
  return { key, asset };
}

export function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex').toLowerCase();
}

export function verifySha256(bytes, expectedSha256, label = 'archive') {
  const expected = String(expectedSha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(expected)) {
    throw new Error(`Invalid pinned SHA-256 for ${label}: ${expectedSha256}`);
  }
  const actual = sha256Hex(bytes);
  if (actual !== expected) {
    throw new Error(`SHA-256 mismatch for ${label}: expected ${expected}, got ${actual}`);
  }
  return actual;
}

function defaultExtractArchive({ archivePath, extractDir, asset, hostPlatform = process.platform, execSync = execFileSync }) {
  if (asset.kind === 'tar.gz') {
    execSync('tar', ['-xzf', archivePath, '-C', extractDir, asset.extractPrefix], { stdio: 'inherit' });
    return;
  }
  if (asset.kind === 'zip') {
    if (hostPlatform === 'win32') {
      const escapedArchive = archivePath.replace(/'/g, "''");
      const escapedDir = extractDir.replace(/'/g, "''");
      execSync(
        'pwsh',
        [
          '-NoProfile',
          '-Command',
          `Expand-Archive -LiteralPath '${escapedArchive}' -DestinationPath '${escapedDir}' -Force`,
        ],
        { stdio: 'inherit' },
      );
      return;
    }
    execSync('unzip', ['-q', '-o', archivePath, `${asset.extractPrefix}/*`, '-d', extractDir], {
      stdio: 'inherit',
    });
    return;
  }
  throw new Error(`Unsupported archive kind: ${asset.kind}`);
}

export function resolveExtractedBinary(extractDir, asset) {
  const realRoot = fs.realpathSync(extractDir);
  const candidates = [asset.entry];
  if (asset.symlinkFallback) candidates.push(asset.symlinkFallback);

  for (const rel of candidates) {
    const candidate = path.join(realRoot, ...rel.split('/'));
    if (!fs.existsSync(candidate)) continue;
    const realTarget = fs.realpathSync(candidate);
    if (!realTarget.startsWith(realRoot + path.sep)) {
      throw new Error(`Refusing symlink escape outside extraction directory: ${rel}`);
    }
    const stat = fs.statSync(realTarget);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Extracted libwitty-vt binary is not a non-empty regular file: ${rel}`);
    }
    return realTarget;
  }
  throw new Error(`libwitty-vt binary not found in archive (looked for ${candidates.join(', ')})`);
}

export async function fetchWittyVt({
  outDir = defaultOutDir,
  platform = process.platform,
  arch = process.arch,
  release = WITTY_VT_RELEASE,
  archivePath: localArchivePath,
  fetchImpl = globalThis.fetch,
  execSync = execFileSync,
  hostPlatform = process.platform,
  extractFn = defaultExtractArchive,
} = {}) {
  const { key, asset } = resolveAsset(platform, arch, release);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'veasel-witty-vt-'));
  try {
    let archivePath = localArchivePath;
    let bytes;
    if (archivePath) {
      bytes = fs.readFileSync(archivePath);
    } else {
      if (typeof fetchImpl !== 'function') {
        throw new Error('Global fetch is unavailable; Node 22+ is required.');
      }
      const url = `${release.baseUrl}/${asset.archive}`;
      const res = await fetchImpl(url);
      if (!res.ok) {
        throw new Error(`Failed to download ${url}: HTTP ${res.status} ${res.statusText}`);
      }
      bytes = Buffer.from(await res.arrayBuffer());
    }

    const digest = verifySha256(bytes, asset.sha256, asset.archive);

    if (!archivePath) {
      archivePath = path.join(tmpDir, asset.archive);
      fs.writeFileSync(archivePath, bytes, { mode: 0o600 });
    }

    const extractDir = path.join(tmpDir, 'extracted');
    fs.mkdirSync(extractDir, { recursive: true });
    extractFn({ archivePath, extractDir, asset, hostPlatform, execSync });

    const srcBin = resolveExtractedBinary(extractDir, asset);
    fs.mkdirSync(outDir, { recursive: true });
    const destPath = path.join(outDir, asset.outName);
    fs.copyFileSync(srcBin, destPath);
    if (hostPlatform !== 'win32') {
      fs.chmodSync(destPath, 0o755);
    }

    return {
      version: release.version,
      abiVersion: release.abiVersion,
      target: key,
      archive: asset.archive,
      sha256: digest,
      destPath,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function parseCliArgs(argv) {
  const opts = { printPath: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out-dir' && argv[i + 1]) opts.outDir = path.resolve(argv[++i]);
    else if (arg === '--platform' && argv[i + 1]) opts.platform = argv[++i];
    else if (arg === '--arch' && argv[i + 1]) opts.arch = argv[++i];
    else if (arg === '--archive' && argv[i + 1]) opts.archivePath = path.resolve(argv[++i]);
    else if (arg === '--print-path') opts.printPath = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function isEntrypoint() {
  if (!process.argv[1]) return false;
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  }
}

if (isEntrypoint()) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    if (opts.help) {
      console.log('Usage: node scripts/fetch-witty-vt.mjs [--out-dir <dir>] [--platform <linux|darwin|win32>] [--arch <x64|arm64>] [--archive <path>] [--print-path]');
      process.exit(0);
    }
    const result = await fetchWittyVt(opts);
    if (opts.printPath) {
      console.log(result.destPath);
    } else {
      console.log(
        `fetched libwitty-vt ${result.version} (ABI ${result.abiVersion}) for ${result.target}: ${result.destPath} (sha256 ${result.sha256})`,
      );
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
