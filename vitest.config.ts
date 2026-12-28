import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@danmaku/core': path.resolve(__dirname, 'packages/core/src/index.ts'),
      '@danmaku/engine': path.resolve(__dirname, 'packages/engine/src/index.ts'),
      '@danmaku/content': path.resolve(__dirname, 'packages/content/src/index.ts'),
      '@danmaku/render-webgl': path.resolve(__dirname, 'packages/render-webgl/src/index.ts'),
      '@danmaku/audio': path.resolve(__dirname, 'packages/audio/src/index.ts'),
    },
  },
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'apps/*/tests/**/*.test.ts'],
    environment: 'node',
  },
});
