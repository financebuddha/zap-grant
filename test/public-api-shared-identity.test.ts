import { describe, expect, it } from 'vitest';

/**
 * Regression test: tsup bundles multiple entry points (index.js,
 * adapters/**\/*.js). Without chunk splitting, each entry gets its own
 * independent copy of shared code (ConfigError, ForbiddenError), so an
 * error thrown by e.g. adapters/frameworks/express.js would fail
 * `instanceof` checks against the class imported from the main entry point
 * — two different class identities despite identical source. This caught a
 * real bug in tsup.config.ts (`splitting: false`); this test pins the fix.
 */
describe('shared error class identity across built entry points', () => {
  it("ForbiddenError thrown by adapters/frameworks/express.js is instanceof the main entry point's ForbiddenError", async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; resolved only after `npm run build`.
    const core = (await import('../dist/esm/index.js')) as { ForbiddenError: new (key?: string) => Error };
    // @ts-expect-error — same as above.
    const expressAdapter = (await import('../dist/esm/adapters/frameworks/express.js')) as {
      accessMiddleware: (
        accessMap: Record<string, [string, string]>,
        publicFields: string[],
        repository: unknown,
        opts: { ctxFromRequest: (req: unknown) => { userId: string; orgId: string } }
      ) => (req: unknown, res: unknown, next: (err?: unknown) => void) => void;
    };

    const middleware = expressAdapter.accessMiddleware(
      {},
      [],
      // never called — 'GET /unmapped' isn't in accessMap/publicFields, so
      // enforce() denies before touching the repository.
      {},
      { ctxFromRequest: () => ({ userId: 'u', orgId: 'o' }) }
    );

    const thrown = await new Promise<unknown>((resolve) => {
      middleware({ method: 'GET', path: '/unmapped' }, {}, resolve);
    });

    expect(thrown).toBeInstanceOf(core.ForbiddenError);
  });
});
