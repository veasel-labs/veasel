import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultAppDir = path.resolve(here, '..');

/** Resolve the V backend binary: explicit path, release dist, or PATH. */
export function resolveSource({
  env = process.env,
  appDir = defaultAppDir,
  platform = process.platform,
  execSync = execFileSync,
} = {}) {
  const exe = platform === 'win32' ? 'veasel.exe' : 'veasel';
  const explicit = env.VEASEL_BACKEND_BIN;
  if (explicit && fs.existsSync(explicit)) return explicit;
  const repoDist = path.resolve(appDir, '..', 'dist', exe);
  if (fs.existsSync(repoDist)) return repoDist;
  try {
    const found = execSync(platform === 'win32' ? 'where' : 'which', [exe], {
      encoding: 'utf8',
    })
      .trim()
      .split('\n')[0];
    if (found) return found.trim();
  } catch {
    // fall through
  }
  throw new Error('no veasel backend found (set VEASEL_BACKEND_BIN, build dist/, or install on PATH)');
}

/**
 * Resolve the offline bundled plugin catalog directory (`bundled/catalog.json`).
 * Prefers an explicit `VEASEL_BUNDLED_DIR`, then a `bundled/` directory next to
 * the backend binary (used by release archives), then the repo root `bundled/`.
 */
export function resolveBundledSource({ env = process.env, appDir = defaultAppDir, backendSource }) {
  const explicit = env.VEASEL_BUNDLED_DIR?.trim();
  if (explicit) {
    if (!fs.existsSync(path.join(explicit, 'catalog.json'))) {
      throw new Error(`VEASEL_BUNDLED_DIR is missing catalog.json: ${explicit}`);
    }
    return explicit;
  }

  const sibling = path.join(path.dirname(backendSource), 'bundled');
  if (fs.existsSync(path.join(sibling, 'catalog.json'))) {
    return sibling;
  }

  const repoBundled = path.resolve(appDir, '..', 'bundled');
  if (fs.existsSync(path.join(repoBundled, 'catalog.json'))) {
    return repoBundled;
  }

  throw new Error('no bundled plugin catalog found (expected bundled/catalog.json next to backend binary or in repo bundled/)');
}

/** Stage the backend binary, bundled plugin catalog, and version pin into `resources/`. */
export function stageBackend({
  env = process.env,
  appDir = defaultAppDir,
  platform = process.platform,
  execSync = execFileSync,
  log = console.log,
} = {}) {
  const destDir = path.resolve(appDir, 'resources', 'bin');
  const exe = platform === 'win32' ? 'veasel.exe' : 'veasel';
  const source = resolveSource({ env, appDir, platform, execSync });
  const bundledSource = resolveBundledSource({ env, appDir, backendSource: source });

  fs.mkdirSync(destDir, { recursive: true });
  const stagedExe = path.join(destDir, exe);
  fs.copyFileSync(source, stagedExe);
  fs.chmodSync(stagedExe, 0o755);
  log(`staged backend ${source} -> ${stagedExe}`);

  const destBundledDir = path.join(destDir, 'bundled');
  if (path.resolve(bundledSource) !== path.resolve(destBundledDir)) {
    fs.rmSync(destBundledDir, { recursive: true, force: true });
    fs.cpSync(bundledSource, destBundledDir, { recursive: true });
  }
  if (!fs.existsSync(path.join(destBundledDir, 'catalog.json'))) {
    throw new Error(`staged bundled catalog missing at ${path.join(destBundledDir, 'catalog.json')}`);
  }
  log(`staged bundled catalog ${bundledSource} -> ${destBundledDir}`);

  // Pin the staged binary's version for the supervisor's startup check:
  // a stale bundled backend is caught as version-mismatch instead of
  // failing mysteriously at runtime. The previous pin is removed first and
  // any probe failure aborts staging, so `dist` can never package a pin that
  // describes a different binary.
  const resDir = path.resolve(appDir, 'resources');
  const pinPath = path.join(resDir, 'backend-version.json');
  fs.mkdirSync(resDir, { recursive: true });
  fs.rmSync(pinPath, { force: true });
  let version = '';
  try {
    const out = execSync(stagedExe, ['--version'], { encoding: 'utf8' }).trim();
    version = out.split(/\s+/).pop() ?? '';
  } catch (error) {
    throw new Error(`could not probe staged backend version: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!version) {
    throw new Error('staged backend printed no version; refusing to write a pin');
  }
  fs.writeFileSync(pinPath, JSON.stringify({ version }) + '\n');
  log(`pinned backend version ${version}`);

  return { stagedExe, destBundledDir, pinPath, version };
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
    stageBackend();
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
