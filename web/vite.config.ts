import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@shared': fileURLToPath(new URL('../shared/lib', import.meta.url))
    }
  },
  server: {
    port: 5173,
    fs: {
      allow: ['..']
    }
  },
  preview: {
    port: 4173
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    emptyOutDir: true
  }
});
