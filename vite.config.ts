/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  // No source maps in the shipped site, so the code a visitor downloads stays minified.
  build: { outDir: 'dist/client', sourcemap: false },
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8787', changeOrigin: false } } },
  // Tests run against the built-in sources only, so a source added through
  // the link checker never changes the counts they expect.
  test: { setupFiles: ['tests/setup.ts'] },
});
