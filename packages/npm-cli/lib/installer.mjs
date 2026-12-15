import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';

const PACKAGE_JSON = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);

export const PACKAGE_VERSION = PACKAGE_JSON.version;
export const RELEASE_TAG = `v${PACKAGE_VERSION}`;
export const RELEASE_BASE_URL = `https://github.com/veasel-labs/veasel/releases/download/${RELEASE_TAG}`;

const TARGET_MAP = Object.freeze({
  'linux:x64': Object.freeze({
    platform: 'linux',
    arch: 'x64',
    assetName: 'veasel-Linux.tar.gz',
    archiveType: 'tar.gz',
    binaryName: 'veasel',
  }),
  'darwin:arm64': Object.freeze({
    platform: 'darwin',
    arch: 'arm64',
    assetName: 'veasel-macOS.tar.gz',
    archiveType: 'tar.gz',
    binaryName: 'veasel',
  }),
  'win32:x64': Object.freeze({
    platform: 'win32',
    arch: 'x64',
    assetName: 'veasel-Windows.zip',
    archiveType: 'zip',
    binaryName: 'veasel.exe',
  }),
});

/**
 * Map Node platform and architecture to the official Veasel release asset.
 */
export function resolveTarget(platform = process.platform, arch = process.arch) {
  const key = `${platform}:${arch}`;
  const target = TARGET_MAP[key];
  if (!target) {
    const supported = Object.keys(TARGET_MAP).join(', ');
    throw new Error(
      `Unsupported platform/architecture "${key}". Supported targets: ${supported}.`,
    );
  }
  return target;
}

/**
 * Resolve the user cache directory for the pinned Veasel release.
 */
export function getCacheDir({
  version = PACKAGE_VERSION,
  platform = process.platform,
  env = process.env,
  homedir = os.homedir(),
} = {}) {
  if (env.VEASEL_CACHE_DIR) {
    return path.join(env.VEASEL_CACHE_DIR, version);
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || path.join(homedir, 'AppData', 'Local');
    return path.join(localAppData, 'veasel-npm', 'Cache', version);
  }
  if (platform === 'darwin') {
    const macCache = env.XDG_CACHE_HOME || path.join(homedir, 'Library', 'Caches');
    return path.join(macCache, 'veasel-npm', version);
  }
  const xdgCache = env.XDG_CACHE_HOME || path.join(homedir, '.cache');
  return path.join(xdgCache, 'veasel-npm', version);
}

/**
 * Parse GNU sha256sum formatted text into a Map of filename -> lowercase hex digest.
 */
export function parseSha256Sums(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new Error('SHA256SUMS content is empty.');
  }

  const checksums = new Map();
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i].trim();
    if (!rawLine || rawLine.startsWith('#')) {
      continue;
    }

    const match = /^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(rawLine);
    if (!match) {
      throw new Error(`Malformed SHA256SUMS entry on line ${i + 1}: "${rawLine}"`);
    }

    const digest = match[1].toLowerCase();
    const filename = match[2].trim().replace(/^\.\//, '');
    if (!filename) {
      throw new Error(`Missing filename in SHA256SUMS on line ${i + 1}.`);
    }

    const existing = checksums.get(filename);
    if (existing && existing !== digest) {
      throw new Error(`Conflicting SHA256SUMS entries for "${filename}".`);
    }
    checksums.set(filename, digest);
  }

  if (checksums.size === 0) {
    throw new Error('SHA256SUMS contained no checksum entries.');
  }

  return checksums;
}

/**
 * Compute the lowercase SHA-256 hex digest of a file.
 */
export async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Verify a file against an expected SHA-256 hex digest (fail-closed).
 */
export async function verifyChecksum(filePath, expectedHex) {
  if (typeof expectedHex !== 'string' || !/^[0-9a-fA-F]{64}$/.test(expectedHex)) {
    throw new Error(`Invalid expected SHA-256 digest: "${expectedHex}"`);
  }

  const actualHex = await sha256File(filePath);
  const expectedBuf = Buffer.from(expectedHex.toLowerCase(), 'hex');
  const actualBuf = Buffer.from(actualHex.toLowerCase(), 'hex');

  if (
    expectedBuf.length !== actualBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, actualBuf)
  ) {
    throw new Error(
      `SHA-256 verification failed for "${path.basename(filePath)}": expected ${expectedHex.toLowerCase()}, got ${actualHex}.`,
    );
  }

  return actualHex;
}

function requestHttps(url, { maxRedirects = 5, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') {
      reject(new Error(`Refusing non-HTTPS URL: ${url}`));
      return;
    }

    const req = https.get(
      parsed,
      {
        headers: {
          'User-Agent': `veasel-code-npm/${PACKAGE_VERSION}`,
          Accept: 'application/octet-stream, text/plain, */*',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (maxRedirects <= 0) {
            reject(new Error(`Too many redirects fetching ${url}`));
            return;
          }
          const nextUrl = new URL(res.headers.location, parsed).toString();
          resolve(requestHttps(nextUrl, { maxRedirects: maxRedirects - 1, timeoutMs }));
          return;
        }

        if (status !== 200) {
          res.resume();
          reject(new Error(`HTTP ${status} fetching ${url}`));
          return;
        }

        resolve(res);
      },
    );

    req.on('timeout', () => {
      req.destroy(new Error(`Request timed out fetching ${url}`));
    });
    req.on('error', reject);
  });
}

export async function downloadText(url, options = {}) {
  const maxBytes = options.maxBytes ?? 1024 * 1024;
  const res = await requestHttps(url, options);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    res.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        res.destroy(new Error(`Response exceeded ${maxBytes} bytes for ${url}`));
        return;
      }
      chunks.push(chunk);
    });
    res.on('error', reject);
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

export async function downloadFile(url, destPath, options = {}) {
  const res = await requestHttps(url, options);
  const tmpPath = `${destPath}.part-${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });

  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(tmpPath, { mode: 0o600 });
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      out.destroy();
      fs.rmSync(tmpPath, { force: true });
      reject(err);
    };

    res.on('error', fail);
    out.on('error', fail);
    out.on('finish', async () => {
      if (settled) return;
      settled = true;
      try {
        await fs.promises.rename(tmpPath, destPath);
        resolve(destPath);
      } catch (err) {
        fs.rmSync(tmpPath, { force: true });
        reject(err);
      }
    });

    res.pipe(out);
  });
}

/**
 * Extract a verified .tar.gz or .zip archive into destDir.
 */
export function extractArchive(archivePath, destDir, archiveType) {
  fs.mkdirSync(destDir, { recursive: true });

  if (archiveType === 'tar.gz') {
    const result = spawnSync('tar', ['-xzf', archivePath, '-C', destDir], {
      encoding: 'utf8',
    });
    if (result.error) {
      throw new Error(`Failed to execute tar: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(
        `tar extraction failed (exit ${result.status}): ${result.stderr || result.stdout}`,
      );
    }
    return;
  }

  if (archiveType === 'zip') {
    const escapedArchive = archivePath.replace(/'/g, "''");
    const escapedDest = destDir.replace(/'/g, "''");
    const psCommand = `Expand-Archive -LiteralPath '${escapedArchive}' -DestinationPath '${escapedDest}' -Force`;
    const result = spawnSync('powershell', ['-NoProfile', '-Command', psCommand], {
      encoding: 'utf8',
    });
    if (result.error) {
      throw new Error(`Failed to execute PowerShell Expand-Archive: ${result.error.message}`);
    }
    if (result.status !== 0) {
      throw new Error(
        `Zip extraction failed (exit ${result.status}): ${result.stderr || result.stdout}`,
      );
    }
    return;
  }

  throw new Error(`Unsupported archive type: "${archiveType}"`);
}

function isExecutableReady(binPath, markerPath, assetName) {
  if (!fs.existsSync(binPath) || !fs.existsSync(markerPath)) {
    return false;
  }
  try {
    const marker = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
    if (marker.assetName !== assetName || !/^[0-9a-f]{64}$/.test(marker.sha256 || '')) {
      return false;
    }
    const stat = fs.statSync(binPath);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
}

/**
 * Ensure the pinned, SHA-256 verified Veasel binary is installed in the cache directory.
 * Returns the absolute path to the native executable.
 */
export async function ensureBinary({
  version = PACKAGE_VERSION,
  releaseBaseUrl = RELEASE_BASE_URL,
  cacheDir,
  platform = process.platform,
  arch = process.arch,
  fetchText = downloadText,
  fetchFile = downloadFile,
  extract = extractArchive,
  log = (msg) => console.error(msg),
} = {}) {
  const target = resolveTarget(platform, arch);
  const resolvedCacheDir = cacheDir || getCacheDir({ version, platform });
  const binDir = path.join(resolvedCacheDir, 'bin');
  const binPath = path.join(binDir, target.binaryName);
  const markerPath = path.join(resolvedCacheDir, '.verified.json');

  if (isExecutableReady(binPath, markerPath, target.assetName)) {
    return binPath;
  }

  fs.mkdirSync(resolvedCacheDir, { recursive: true });

  const sumsUrl = `${releaseBaseUrl}/SHA256SUMS`;
  const assetUrl = `${releaseBaseUrl}/${target.assetName}`;
  const nonce = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const tmpArchivePath = path.join(resolvedCacheDir, `${target.assetName}.${nonce}.download`);
  const stagingDir = path.join(resolvedCacheDir, `staging-${nonce}`);

  try {
    log(`veasel: downloading ${target.assetName} (${RELEASE_TAG})...`);

    const sumsText = await fetchText(sumsUrl);
    const checksums = parseSha256Sums(sumsText);
    const expectedSha256 = checksums.get(target.assetName);

    if (!expectedSha256) {
      throw new Error(
        `SHA256SUMS from ${sumsUrl} does not contain an entry for "${target.assetName}".`,
      );
    }

    await fetchFile(assetUrl, tmpArchivePath);

    // Fail-closed SHA-256 verification before extracting or executing anything.
    const verifiedSha256 = await verifyChecksum(tmpArchivePath, expectedSha256);

    extract(tmpArchivePath, stagingDir, target.archiveType);

    const stagedBinaryPath = path.join(stagingDir, target.binaryName);
    if (!fs.existsSync(stagedBinaryPath)) {
      throw new Error(
        `Extracted archive "${target.assetName}" did not contain "${target.binaryName}".`,
      );
    }

    if (platform !== 'win32') {
      fs.chmodSync(stagedBinaryPath, 0o755);
      const tuiPath = path.join(stagingDir, 'veasel-tui');
      if (fs.existsSync(tuiPath)) {
        fs.chmodSync(tuiPath, 0o755);
      }
    }

    // Replace binDir safely. If a concurrent invocation already finished, keep it cleanly.
    if (!isExecutableReady(binPath, markerPath, target.assetName)) {
      fs.rmSync(binDir, { recursive: true, force: true });
      fs.renameSync(stagingDir, binDir);
      fs.writeFileSync(
        markerPath,
        JSON.stringify(
          {
            version,
            tag: `v${version}`,
            assetName: target.assetName,
            sha256: verifiedSha256,
            verifiedAt: new Date().toISOString(),
          },
          null,
          2,
        ) + '\n',
        'utf8',
      );
    }

    return binPath;
  } finally {
    fs.rmSync(tmpArchivePath, { force: true });
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}
