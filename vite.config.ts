/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { outDir: 'dist/client', sourcemap: true },
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
  // Tests run against the built-in sources only, so a source added through
  // the link checker never changes the counts they expect.
  test: { setupFiles: ['tests/setup.ts'] },
});
