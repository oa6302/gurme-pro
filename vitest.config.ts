import path from 'node:path';
import { defineConfig } from 'vitest/config';
export default defineConfig({
  resolve: { alias: { '@': path.resolve('src') } },
  test: { include: ['tests/unit/**/*.test.ts'], testTimeout: 60000, hookTimeout: 120000, fileParallelism: false, env: process.env.DATABASE_URL ? { AUTO_MIGRATE: '1' } : { PGLITE_DIR: 'memory://' } },
});
