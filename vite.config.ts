import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative asset URLs let the same build run from any folder, a web server or the desktop shell.
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  worker: { format: 'es' },
  // ffmpeg.wasm locates its worker relative to its own module, which pre-bundling would break.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg', '@ffmpeg/core'] },
  test: { include: ['tests/unit/**/*.test.ts'] },
});
