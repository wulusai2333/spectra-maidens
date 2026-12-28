import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  root: __dirname,
  resolve: {
    alias: {
      '@danmaku/core': path.resolve(__dirname, '../../packages/core/src/index.ts'),
      '@danmaku/engine': path.resolve(__dirname, '../../packages/engine/src/index.ts'),
      '@danmaku/content': path.resolve(__dirname, '../../packages/content/src/index.ts'),
      '@danmaku/render-webgl': path.resolve(__dirname, '../../packages/render-webgl/src/index.ts'),
      '@danmaku/audio': path.resolve(__dirname, '../../packages/audio/src/index.ts'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    emptyOutDir: true,
  },
});
