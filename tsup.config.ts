import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      'adapters/backends/pg': 'src/adapters/backends/pg.ts',
      'testing/index': 'src/testing/index.ts',
    },
    format: ['esm'],
    outDir: 'dist/esm',
    dts: false,
    sourcemap: true,
    clean: true,
    // true (not false): the two entry points share code (ConfigError,
    // ForbiddenError, DEFAULT_SCHEMA_MAPPING, etc). Without splitting, each
    // entry bundles its own independent copy of that code, so e.g.
    // `err instanceof ForbiddenError` fails when the error was thrown by
    // adapters/backends/pg.js but checked against the class imported from the
    // main index.js — two different class identities despite identical
    // source. Splitting makes esbuild emit one shared chunk instead.
    splitting: true,
  },
  {
    entry: {
      index: 'src/index.ts',
      'adapters/backends/pg': 'src/adapters/backends/pg.ts',
      'testing/index': 'src/testing/index.ts',
    },
    format: ['cjs'],
    outDir: 'dist/cjs',
    dts: false,
    sourcemap: true,
    clean: false,
    // See the ESM block above — same shared-identity requirement applies to
    // the CJS build; esbuild supports chunk splitting for CJS output too.
    splitting: true,
  },
  {
    entry: {
      index: 'src/index.ts',
      'adapters/backends/pg': 'src/adapters/backends/pg.ts',
      'testing/index': 'src/testing/index.ts',
    },
    format: ['esm'],
    outDir: 'dist/types',
    dts: { only: true },
    clean: false,
  },
]);
