import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // graphql ships dual CJS/ESM builds; without deduping, Vitest can load two
    // separate module instances (one via our ESM import, one via @apollo/server's
    // internal require), and graphql's instanceof checks then fail across them.
    dedupe: ['graphql'],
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
      thresholds: {
        lines: 85,
        branches: 80,
        functions: 85,
        statements: 85,
      },
    },
  },
});
