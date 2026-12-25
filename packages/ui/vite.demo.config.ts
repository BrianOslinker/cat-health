import { cp, copyFile } from 'node:fs/promises';
import path from 'node:path';

import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

/**
 * Builds the demo site: the app answered from a recording, for a host that only
 * serves files. Record every scene first: `npm run build:demo` at the root does both.
 * `DEMO_BASE` is the path the site is served under, with slashes at both ends.
 */
const base = process.env.DEMO_BASE ?? '/cat-health/';
const recording = path.resolve(__dirname, '.demo-recording');
/** The same in every scene. */
const media = path.join(recording, 'health/media');
const outDir = path.resolve(__dirname, 'dist-demo');

const demoSite = (): Plugin => ({
  name: 'demo-site',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) =>
      html
        .replace(
          '<base href="/" />',
          `<base href="${base}" /><script>window.baseUrl = ${JSON.stringify(base)};</script>`,
        )
        .replace('/src/main.tsx', '/src/demo/main.ts')
        .replace(/\s*<link rel="manifest"[^>]*>/, '')
        .replace(/\s*<link\s+rel="apple-touch-icon"[^>]*>/g, '')
        .replace('<title>', '<meta name="robots" content="noindex" /><title>'),
  },
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const url = req.url ?? '';
      if (url.startsWith(`${base}recording/`)) {
        req.url = `${base}@fs${recording}${url.slice(`${base}recording`.length)}`;
      } else if (url.startsWith(`${base}api/media/`)) {
        req.url = `${base}@fs${media}${url.slice(`${base}api/media`.length)}`;
      }
      next();
    });
  },
  async closeBundle() {
    await cp(recording, path.join(outDir, 'recording'), {
      recursive: true,
      filter: (source) => path.basename(source) !== 'media',
    });
    await cp(media, path.join(outDir, 'api/media'), {
      recursive: true,
    });
    /* A page opened by its own address is a file the host does not have. */
    await copyFile(
      path.join(outDir, 'index.html'),
      path.join(outDir, '404.html'),
    );
  },
});

export default defineConfig({
  base,
  plugins: [react(), demoSite()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      'virtual:pwa-register': path.resolve(
        __dirname,
        './src/demo/pwaRegister.ts',
      ),
    },
  },
  build: { outDir, emptyOutDir: true, target: 'esnext' },
});
