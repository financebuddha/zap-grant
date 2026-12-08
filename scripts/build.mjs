#!/usr/bin/env node
/**
 * Runs tsup.config.ts's build configs sequentially instead of letting the
 * `tsup` CLI run the array concurrently.
 *
 * Bug: `tsup.config.ts` exports an array of build configs (ESM, CJS,
 * types-only). The `tsup` CLI builds array entries concurrently, and
 * under that concurrency esbuild nondeterministically drops bare re-exports
 * (`export { x } from './y.js'`) from one of the parallel builds — observed
 * with `createPgAdminRepository` vanishing from `dist/esm/adapters/backends/pg.js`
 * and `dist/types/adapters/backends/pg.d.ts` despite being correctly exported
 * from source and present when any single config is built in isolation.
 * Awaiting each config in turn (same tsup programmatic `build()` API, just
 * not run concurrently) reproduces correctly every time. This script is the
 * fix: `npm run build` now calls this instead of the bare `tsup` CLI.
 */
import { rmSync } from 'node:fs';
import { build } from 'tsup';

// Start from an empty dist/. Only the first config cleans its own outDir, and
// the type build emits hash-named shared chunks (e.g. policy-types-<hash>.d.ts),
// so without this old chunks from earlier builds stayed in dist/types and were
// packed into the tarball.
rmSync(new URL('../dist', import.meta.url), { recursive: true, force: true });

const { default: config } = await import('../tsup.config.ts');
const configs = Array.isArray(config) ? config : [config];

for (const c of configs) {
  await build(c);
}
