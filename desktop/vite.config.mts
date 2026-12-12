import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import eslint from 'vite-plugin-eslint';

const { PORT = '3000' } = process.env;

const root = path.resolve(import.meta.dirname, 'src');

function vulpiAssetManifestPlugin() {
  return {
    name: 'vulpi-assets-manifest',
    generateBundle(
      this: { emitFile?: (file: { type: 'asset'; fileName: string; source: string }) => void },
      _outputOptions: unknown,
      bundle: Record<string, { fileName?: string; source?: string | Uint8Array; code?: string }>,
    ) {
      let appId = 'com.veasel.desktop';
      let csp: string | null = null;
      try {
        const cfg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'vulpi.config.json'), 'utf8')) as {
          app_id?: string;
          remote?: { csp?: string };
        };
        if (cfg.app_id) appId = cfg.app_id;
        if (cfg.remote?.csp) csp = cfg.remote.csp;
      } catch {
        // Optional config fallback.
      }
      const assets = Object.entries(bundle)
        .map(([key, item]) => {
          const fileName = item.fileName ?? key;
          const content = item.source ?? item.code ?? '';
          const size = typeof content === 'string' ? Buffer.byteLength(content, 'utf8') : content.byteLength;
          return { fileName, size };
        })
        .sort((a, b) => a.fileName.localeCompare(b.fileName));
      const manifest = { schema: 'vulpi-assets/1', appId, base: './', csp, assets };
      this.emitFile?.({
        type: 'asset',
        fileName: 'vulpi-assets-manifest.json',
        source: JSON.stringify(manifest, null, 2) + '\n',
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  // Relative base keeps built assets relocatable across packaged layouts.
  base: './',
  plugins: [react(), vulpiAssetManifestPlugin() as never, eslint()],
  css: {
    preprocessorOptions: {
      less: {
        math: 'always',
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: parseInt(PORT, 10),
  },
  resolve: {
    alias: {
      '@/': root + '/',
    },
  },
  build: {
    cssMinify: false,
    outDir: 'dist',
  },
});
