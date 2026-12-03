import { describe, expect, it } from 'vitest';

/** Minimal shape of the built entry point, just enough to type-check this test without `any`. */
interface AccessControlModule {
  createConfigError: (field: string) => Error;
  isConfigError: (err: unknown) => boolean;
  createForbiddenError: (endpointKey?: string) => Error;
  isForbiddenError: (err: unknown) => boolean;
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
      'syncUsers',
    ];
    for (const name of expectedFunctionExports) {
      expect(typeof mod[name], `expected ${name} to be exported`).toBe('function');
    }

    expect(mod.assertAllEndpointsMapped).toBeUndefined();
    expect(mod.assertAllTablesScoped).toBeUndefined();

    expect(mod.createConfigError).toBeTypeOf('function');
    expect(mod.isConfigError).toBeTypeOf('function');
    expect(mod.createForbiddenError).toBeTypeOf('function');
    expect(mod.isForbiddenError).toBeTypeOf('function');
    expect(mod.noopLogger).toBeTypeOf('object');

    expect(mod.createConfigError('field')).toBeInstanceOf(Error);
    expect(mod.isConfigError(mod.createConfigError('field'))).toBe(true);
    expect(mod.createForbiddenError('key')).toBeInstanceOf(Error);
    expect(mod.isForbiddenError(mod.createForbiddenError('key'))).toBe(true);

    const moduleFieldCatalogExports = [
      'createModuleFieldCatalog',
      'loadModuleFieldCatalog',
      'grantModuleColumnAccess',
      'grantModuleRowConstraint',
      'grantModuleScope',
      'createModuleFieldCatalogEntry',
      'updateModuleFieldCatalogEntry',
      'deleteModuleFieldCatalogEntry',
      'listModuleFieldCatalogEntries',
      'getModuleFieldCatalogEntry',
    ];
    for (const name of moduleFieldCatalogExports) {
      expect(typeof mod[name], `expected ${name} to be exported`).toBe('function');
    }

    const roleInheritanceExports = [
      'addRoleParent',
      'removeRoleParent',
      'listRoleParents',
      'listRoleAncestors',
    ];
    for (const name of roleInheritanceExports) {
      expect(typeof mod[name], `expected ${name} to be exported`).toBe('function');
    }

    expect(mod.createCyclicRoleInheritanceError).toBeTypeOf('function');
    expect(mod.isCyclicRoleInheritanceError).toBeTypeOf('function');
    expect(
      (mod.isCyclicRoleInheritanceError as (err: unknown) => boolean)(
        (mod.createCyclicRoleInheritanceError as (childRoleId: string, parentRoleId: string) => Error)(
          'c',
          'p'
        )
      )
    ).toBe(true);

    expect(mod.createDuplicateRoleParentError).toBeTypeOf('function');
    expect(mod.isDuplicateRoleParentError).toBeTypeOf('function');
    expect(
      (mod.isDuplicateRoleParentError as (err: unknown) => boolean)(
        (mod.createDuplicateRoleParentError as (childRoleId: string, parentRoleId: string) => Error)('c', 'p')
      )
    ).toBe(true);

    expect(mod.createDuplicateCatalogEntryError).toBeTypeOf('function');
    expect(mod.isDuplicateCatalogEntryError).toBeTypeOf('function');
    expect(
      (mod.isDuplicateCatalogEntryError as (err: unknown) => boolean)(
        (mod.createDuplicateCatalogEntryError as (moduleKey: string, fieldKey: string) => Error)('m', 'f')
      )
    ).toBe(true);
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

/**
 * Regression test for a tsup/esbuild bug where `createPgAdminRepository` — a bare
 * `export { x } from './y.js'` re-export in adapters/backends/pg.ts — silently vanished from
 * the built dist/esm, dist/cjs, AND dist/types output under tsup's default concurrent build of
 * the multi-config array in tsup.config.ts, despite being correctly exported from source and
 * covered by test/adapters/pg.admin-repository.test.ts (which imports from source, not dist).
 * Fixed by building configs sequentially (see scripts/build.mjs); this test guards the dist
 * output directly so a future build-tooling change can't reintroduce the same silent drop.
 */
describe('public API surface (dist/esm/adapters/backends/*.js — AdminRepository factories)', () => {
  it('exports createPgAdminRepository alongside createPgAdapter', async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; this import is only resolved at runtime, after `npm run build`.
    const mod = (await import('../dist/esm/adapters/backends/pg.js')) as Record<string, unknown>;
    expect(typeof mod.createPgAdapter, 'expected createPgAdapter to be exported').toBe('function');
    expect(typeof mod.createPgAdminRepository, 'expected createPgAdminRepository to be exported').toBe(
      'function'
    );
    expect(
      typeof mod.createPgModuleFieldCatalogRepository,
      'expected createPgModuleFieldCatalogRepository to be exported'
    ).toBe('function');
  });
});

/**
 * specs/admin-ui-gaps: every export added by that change, checked against the
 * built ESM and CJS entry points so an accidental removal fails here.
 */
describe('public API surface: admin-ui-gaps exports', () => {
  const newFunctions = [
    'removeGrant',
    'setGrantActive',
    'setAssignmentActive',
    'setUserAssignmentsActive',
    'updateRole',
    'updateDepartment',
    'createDuplicateNameError',
    'isDuplicateNameError',
  ];

  async function load(format: 'esm' | 'cjs'): Promise<AccessControlModule> {
    if (format === 'esm') {
      // @ts-expect-error — dist/ is excluded from the typecheck project; this import is only resolved at runtime, after `npm run build`.
      return (await import('../dist/esm/index.js')) as AccessControlModule;
    }
    const { createRequire } = await import('node:module');
    return createRequire(import.meta.url)('../dist/cjs/index.cjs') as AccessControlModule;
  }

  it.each(['esm', 'cjs'] as const)(
    '%s build exports the new functions and the mapping constant',
    async (format) => {
      const mod = await load(format);
      for (const name of newFunctions) {
        expect(typeof mod[name], `expected ${name} to be exported (${format})`).toBe('function');
      }
      expect(mod.ADMIN_UI_SCHEMA_MAPPING).toEqual({
        assignments: { active: 'active' },
        grants: { active: 'active', orgId: 'org_id' },
      });
      // the defaults must stay opt-out: the three columns are not in DEFAULT_SCHEMA_MAPPING
      const defaults = mod.DEFAULT_SCHEMA_MAPPING as {
        assignments: Record<string, unknown>;
        grants: Record<string, unknown>;
      };
      expect(defaults.assignments).not.toHaveProperty('active');
      expect(defaults.grants).not.toHaveProperty('active');
      expect(defaults.grants).not.toHaveProperty('orgId');
    }
  );

  it('DuplicateNameError round-trips through its factory and guard', async () => {
    const mod = await load('esm');
    const create = mod.createDuplicateNameError as (e: string, n: string, c?: unknown) => Error;
    const is = mod.isDuplicateNameError as (err: unknown) => boolean;
    const err = create('role', 'head', new Error('driver'));
    expect(is(err)).toBe(true);
    expect(err).toMatchObject({ entity: 'role', duplicateName: 'head' });
    expect(is(new Error('x'))).toBe(false);
  });

  it('the Postgres entry still exposes the adapter factories that carry the new behaviour', async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; this import is only resolved at runtime, after `npm run build`.
    const mod = (await import('../dist/esm/adapters/backends/pg.js')) as Record<string, unknown>;
    expect(typeof mod.createPgAdapter).toBe('function');
    expect(typeof mod.createPgAdminRepository).toBe('function');
  });
});

describe('public API surface: user row policies (specs/user-row-policies)', () => {
  it('the root entry exports the generators, admin functions and userRowWhere', async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; resolved at runtime after `npm run build`.
    const mod = (await import('../dist/esm/index.js')) as Record<string, unknown>;
    for (const name of [
      'generateUserRowPolicyBaseSql',
      'generateUserRowPolicyTableSql',
      'createUserRowPolicy',
      'updateUserRowPolicy',
      'deleteUserRowPolicy',
      'getUserRowPolicy',
      'listUserRowPolicies',
      'userRowWhere',
    ]) {
      expect(typeof mod[name], `expected ${name} to be exported`).toBe('function');
    }
    // The Postgres repository is only on the pg entry point, like the other repositories.
    expect(mod.createPgUserRowPolicyRepository).toBeUndefined();
  });

  it('the Postgres entry exports createPgUserRowPolicyRepository', async () => {
    // @ts-expect-error — dist/ is excluded from the typecheck project; resolved at runtime after `npm run build`.
    const mod = (await import('../dist/esm/adapters/backends/pg.js')) as Record<string, unknown>;
    expect(typeof mod.createPgUserRowPolicyRepository).toBe('function');
  });
});
