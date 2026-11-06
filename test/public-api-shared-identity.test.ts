import { describe, expect, it } from 'vitest';

/**
 * Regression test: tsup bundles multiple entry points (index.js,
 * adapters/backends/pg.js). Without chunk splitting, each entry gets its
 * own independent copy of shared code (createConfigError, createInvalidReferenceError),
 * so an error thrown by e.g. adapters/backends/pg.js would fail an `isXError`
 * guard (which checks `err.name`, set by the factory imported from the main
 * entry point) — two different module instances despite identical source.
 * This caught a real bug in tsup.config.ts (`splitting: false`); this test
 * pins the fix.
 */
describe('shared error identity across built entry points', () => {
  it("InvalidReferenceError thrown by adapters/backends/pg.js is recognized by the main entry point's isInvalidReferenceError", async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; resolved only after `npm run build`.
    const core = (await import('../dist/esm/index.js')) as {
      isInvalidReferenceError: (err: unknown) => boolean;
    };
    // @ts-expect-error — same as above.
    const pgAdapter = (await import('../dist/esm/adapters/backends/pg.js')) as {
      createPgAdapter: (pool: unknown) => { setGrants: (input: unknown) => Promise<void> };
    };

    const pool = {
      query: () => {
        const err = new Error('foreign key violation') as Error & { code: string; detail: string };
        err.code = '23503';
        err.detail = 'Key (role_id)=(nonexistent) is not present in table "roles".';
        throw err;
      },
    };

    const repository = pgAdapter.createPgAdapter(pool);
    const thrown = await repository
      .setGrants({ roleId: 'nonexistent', departmentId: 'd', moduleId: 'm', actions: ['read'] })
      .catch((err: unknown) => err);

    expect(core.isInvalidReferenceError(thrown)).toBe(true);
  });
});
