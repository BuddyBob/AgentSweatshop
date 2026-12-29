import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // Keep every asset a same-origin file, so the page works under a strict CSP.
  build: { assetsInlineLimit: 0 },
  // For `vite web` during development, with the real server running beside it.
  server: {
    proxy: {
      '/ws': { target: 'ws://localhost:4310', ws: true },
      '/api': 'http://localhost:4310',
      '/files': 'http://localhost:4310',
    },
  },
});
