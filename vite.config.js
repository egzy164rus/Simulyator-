import { defineConfig } from 'vite';
import { pwaPlugins } from './vite-pwa.config.js';

// PWA_BASE=/repo/ — публикация на GitHub Pages во вложенном каталоге, иначе корень сайта.
const base = process.env.PWA_BASE || '/';

export default defineConfig((env) => ({
  base,
  server: { host: '0.0.0.0', port: 5173, allowedHosts: true },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  plugins: pwaPlugins(env),
}));
