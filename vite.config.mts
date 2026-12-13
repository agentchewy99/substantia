import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

const here = import.meta.dirname;

// Renderer build. Output is loaded by Electron from disk (file://), so base must be relative.
export default defineConfig({
  root: path.resolve(here, 'src/renderer'),
  base: './',
  plugins: [react()],
  build: {
    outDir: path.resolve(here, 'dist/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    chunkSizeWarningLimit: 4000,
    sourcemap: false,
  },
  server: {
    port: 5317,
    strictPort: true,
  },
});
