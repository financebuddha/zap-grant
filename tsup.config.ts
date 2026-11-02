import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: {
      index: 'src/index.ts',
      'adapters/backends/pg': 'src/adapters/backends/pg.ts',
      'adapters/backends/mongo': 'src/adapters/backends/mongo.ts',
      'adapters/backends/memory': 'src/adapters/backends/memory.ts',
      'adapters/frameworks/apollo': 'src/adapters/frameworks/apollo.ts',
      'adapters/frameworks/express': 'src/adapters/frameworks/express.ts',
      'testing/index': 'src/testing/index.ts',
    },
    format: ['esm'],
    outDir: 'dist/esm',
    dts: false,
    sourcemap: true,
    clean: true,
    // true (not false): multiple entry points share code (ConfigError,
    // ForbiddenError, DEFAULT_SCHEMA_MAPPING, etc). Without splitting, each
    // entry bundles its own independent copy of that code, so e.g.
    // `err instanceof ForbiddenError` fails when the error was thrown by
    // adapters/frameworks/express.js but checked against the class imported from the
    // main index.js — two different class identities despite identical
    // source. Splitting makes esbuild emit one shared chunk instead.
    splitting: true,
  },
  {
    entry: {
      index: 'src/index.ts',
      'adapters/backends/pg': 'src/adapters/backends/pg.ts',
      'adapters/backends/mongo': 'src/adapters/backends/mongo.ts',
      'adapters/backends/memory': 'src/adapters/backends/memory.ts',
      'adapters/frameworks/apollo': 'src/adapters/frameworks/apollo.ts',
      'adapters/frameworks/express': 'src/adapters/frameworks/express.ts',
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
      'adapters/backends/mongo': 'src/adapters/backends/mongo.ts',
      'adapters/backends/memory': 'src/adapters/backends/memory.ts',
      'adapters/frameworks/apollo': 'src/adapters/frameworks/apollo.ts',
      'adapters/frameworks/express': 'src/adapters/frameworks/express.ts',
      'testing/index': 'src/testing/index.ts',
    },
    format: ['esm'],
    outDir: 'dist/types',
    dts: { only: true },
    clean: false,
  },
  {
    // The `zap-grant` bin — CJS only for maximum `npx` compatibility across
    // Node setups, no .d.ts (it's executed, never imported), its own
    // bundle rather than shared chunks since it's not part of the public
    // library surface.
    entry: { 'cli/index': 'src/cli/index.ts' },
    format: ['cjs'],
    outDir: 'dist',
    dts: false,
    sourcemap: false,
    clean: false,
    splitting: false,
  },
]);
