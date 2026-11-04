import { describe, expect, it } from 'vitest';

/** Minimal shape of the built entry point, just enough to type-check this test without `any`. */
interface AccessControlModule {
  ConfigError: new (field: string) => Error;
  ForbiddenError: new (endpointKey?: string) => Error;
  noopLogger: unknown;
  [exportName: string]: unknown;
}

/**
 * Imports from the built entry points (run `npm run build` first) so an
 * accidental removal of a public export fails this test, not just a
 * TypeScript narrowing elsewhere.
 */
describe('public API surface (dist/esm/index.js)', () => {
  it('exports exactly the documented functions and errors — no testing helpers (those live in ./testing)', async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; this import is only resolved at runtime, after `npm run build`.
    const mod = (await import('../dist/esm/index.js')) as AccessControlModule;

    const expectedFunctionExports = [
      'check',
      'explain',
      'scopeWhere',
      'enforce',
      'assignRole',
      'revokeRole',
      'copyAssignments',
      'setGrants',
    ];
    for (const name of expectedFunctionExports) {
      expect(typeof mod[name], `expected ${name} to be exported`).toBe('function');
    }

    expect(mod.assertAllEndpointsMapped).toBeUndefined();
    expect(mod.assertAllTablesScoped).toBeUndefined();

    expect(mod.ConfigError).toBeTypeOf('function');
    expect(mod.ForbiddenError).toBeTypeOf('function');
    expect(mod.noopLogger).toBeTypeOf('object');

    expect(new mod.ConfigError('field')).toBeInstanceOf(Error);
    expect(new mod.ForbiddenError('key')).toBeInstanceOf(Error);
  });
});

describe('public API surface (dist/esm/testing/index.js)', () => {
  it('exports the schema-wide coverage test helpers from their own optional subpath', async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; this import is only resolved at runtime, after `npm run build`.
    const mod = (await import('../dist/esm/testing/index.js')) as Record<string, unknown>;

    expect(typeof mod.assertAllEndpointsMapped).toBe('function');
    expect(typeof mod.assertAllTablesScoped).toBe('function');
  });
});
