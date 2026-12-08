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
    // true (not false): the entry points share code (error factories and
    // guards, DEFAULT_SCHEMA_MAPPING, etc). Without splitting, each entry
    // bundles its own independent copy, so an error thrown from one entry
    // point could fail the other's `isXError` guard. Splitting makes esbuild
    // emit one shared chunk instead (test/public-api-shared-identity.test.ts).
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
