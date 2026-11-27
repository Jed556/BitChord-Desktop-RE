import { fileURLToPath, URL } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig(({ mode }) => ({
  plugins: [svelte(), tailwindcss()],
  // Share the tracked ONNX assets with the web app in dev and packaged builds.
  publicDir: fileURLToPath(new URL('../web/app/public', import.meta.url)),
  define: {
    DEV_EXTENSION_ID: JSON.stringify(''),
    'import.meta.env.VITE_DESKTOP': JSON.stringify(mode === 'browser' ? '0' : '1'),
    'import.meta.env.VITE_PARTY_SERVER_URL': JSON.stringify(
      process.env.VITE_PARTY_SERVER_URL || 'https://api.bitchord.kushagrasinghx.in',
    ),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      '@bitchord/shared/bridge': fileURLToPath(new URL('./src/bridge', import.meta.url)),
      '@bitchord/shared': fileURLToPath(new URL('./src/bridge', import.meta.url)),
    },
  },
  optimizeDeps: {
    exclude: ['essentia.js'],
  },
  worker: {
    format: 'es',
  },
  server: {
    port: 5173,
    strictPort: true,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
}));
