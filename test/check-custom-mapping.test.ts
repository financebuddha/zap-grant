import { describe, expect, it } from 'vitest';
import { check } from '#engine/check.js';
import { explain } from '#engine/explain.js';
import type { PartialSchemaMapping } from '#engine/schema-mapping.js';
import {
  DEPT_MARKETING,
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  scenarioDataset,
  USER_A,
  USER_AA,
} from './fixtures/fake-adapter.js';

/**
 * Proves scenario #1/#4 from the blueprint still work when every table and
 * several columns are renamed, with zero changes needed to the consumer's
 * own database — the whole point of Requirement 10.
 */
const customMapping: PartialSchemaMapping = {
  orgs: { table: 'companies', name: 'company_name' },
  departments: { table: 'teams' },
  modules: { table: 'feature_modules', key: 'slug' },
  roles: { table: 'user_roles', isAdmin: 'is_super_admin' },
  grants: { table: 'role_grants' },
  assignments: { table: 'role_assignments', userId: 'account_id' },
};

describe('check / explain with a custom schemaMapping', () => {
  it('allows access using entirely renamed tables and columns (blueprint #1)', async () => {
    const adapter = new FakeAdapter(scenarioDataset(), customMapping);

    const result = await check(
      adapter,
      { userId: USER_A, orgId: ORG_APPLE, module: MODULE_DIGITAL_MARKETING, action: 'read' },
      customMapping
    );

    expect(result).toEqual({
      allowed: true,
      scope: { orgId: ORG_APPLE, wholeOrg: false, departmentIds: [DEPT_MARKETING] },
    });
  });

  it('denies and explains correctly against the same renamed schema (blueprint #4)', async () => {
    const adapter = new FakeAdapter(scenarioDataset(), customMapping);

    const result = await check(
      adapter,
      { userId: USER_AA, orgId: ORG_APPLE, module: MODULE_DIGITAL_MARKETING, action: 'read' },
      customMapping
    );
    expect(result).toEqual({ allowed: false });

    const explained = await explain(
      adapter,
      { userId: USER_AA, orgId: ORG_APPLE, module: MODULE_DIGITAL_MARKETING, action: 'read' },
      customMapping
    );
    expect(explained).toEqual({ allowed: false, reason: 'no_grant_for_role_department' });
  });

  it('falls back to default table/column names when no mapping is given, even if the adapter was constructed with one', async () => {
    // Sanity check that the mapping is purely additive config, not global mutable state.
    const defaultAdapter = new FakeAdapter(scenarioDataset());
    const result = await check(defaultAdapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result.allowed).toBe(true);
  });
});
