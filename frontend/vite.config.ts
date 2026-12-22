import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {parseEnv} from 'util';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  // The project shares one .env (in the root) with the backend. Only VITE_BACKEND_URL is read from it,
  // so backend settings (NODE_ENV, secrets) never reach Vite or the browser bundle.
  const rootEnv = path.resolve(import.meta.dirname, '..', '.env');
  const shared: Record<string, string | undefined> = fs.existsSync(rootEnv) ? parseEnv(fs.readFileSync(rootEnv, 'utf8')) : {};
  // Backend that serves /api and /uploads
  const backendUrl = process.env.VITE_BACKEND_URL || shared.VITE_BACKEND_URL || 'http://localhost:5000';

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      port: 3000,
      proxy: {
        '/api': {target: backendUrl, changeOrigin: true},
        '/uploads': {target: backendUrl, changeOrigin: true},
      },
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
