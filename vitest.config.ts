import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    // graphql ships dual CJS/ESM builds; without deduping, Vitest can load two
    // separate module instances (one via our ESM import, one via @apollo/server's
    // internal require), and graphql's instanceof checks then fail across them.
    dedupe: ['graphql'],
    // Mirrors tsconfig.json's "@/*" -> "src/*" path mapping — Vite doesn't read
    // tsconfig "paths" on its own, so this one alias entry is the only extra
    // config needed to run tests against the same `@/engine/...` imports the
    // source and build already use.
    alias: {
      '@': path.resolve(dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts', 'scripts/**/__tests__/*.test.ts'],
    server: {
      deps: {
        inline: ['graphql', '@apollo/server'],
      },
    },
    // Several test files share one throwaway Postgres database and DROP/CREATE
    // the same tables; running them in parallel workers races. Keep sequential.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: [
        'src/**/types.ts', // pure type files
        'src/index.ts', // re-export-only barrel
        'src/adapters/backends/pg-schema.ts', // dev-time-only drizzle-kit schema, never executed at runtime
      ],
      reporter: ['text', 'html', 'lcov'],
      // Engineering-standards coverage policy: at least 90% on each of the four metrics, measured separately.
      thresholds: {
        lines: 90,
        branches: 90,
        functions: 90,
        statements: 90,
      },
    },
  },
});
