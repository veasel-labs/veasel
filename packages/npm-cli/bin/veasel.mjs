#!/usr/bin/env node

import { spawn } from 'node:child_process';
import { ensureBinary } from '../lib/installer.mjs';

async function main() {
  const binaryPath = await ensureBinary();

  const child = spawn(binaryPath, process.argv.slice(2), {
    stdio: 'inherit',
  });

  const forwardSignal = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };

  process.on('SIGINT', () => forwardSignal('SIGINT'));
  process.on('SIGTERM', () => forwardSignal('SIGTERM'));

  child.on('error', (err) => {
    console.error(`veasel: failed to launch binary (${binaryPath}): ${err.message}`);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
      return;
    }
    process.exit(code ?? 1);
  });
}

main().catch((err) => {
  console.error(`veasel: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
