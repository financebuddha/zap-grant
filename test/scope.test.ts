import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import { scopeWhere } from '@/engine/scope.js';
import type { Scope, TableScopeDeclaration } from '@/engine/types.js';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import { testDatabaseUrl } from './helpers/test-db.js';

const pool = new pg.Pool({ connectionString: testDatabaseUrl() });

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DROP TABLE IF EXISTS scope_fixture');
  await pool.query(`
    CREATE TABLE scope_fixture (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL,
      department_id uuid
    )
  `);
});

const APPLE = randomUUID();
const BANANA = randomUUID();
const MARKETING = randomUUID();
const TECH = randomUUID();

async function insertRows(rows: { orgId: string; departmentId: string | null }[]) {
  const ids: string[] = [];
  for (const row of rows) {
    const id = randomUUID();
    ids.push(id);
    await pool.query('INSERT INTO scope_fixture (id, org_id, department_id) VALUES ($1, $2, $3)', [
      id,
      row.orgId,
      row.departmentId,
    ]);
  }
  return ids;
}

async function visibleRowIds(scope: Scope, decl: TableScopeDeclaration): Promise<string[]> {
  const where = scopeWhere(scope, decl, 't', 1);
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM scope_fixture t WHERE ${where.sql}`,
    where.params
  );
  return rows.map((r) => r.id);
}

describe('scopeWhere — blueprint row-filtering scenarios (section 6, #11-17)', () => {
  it('#11 org+department declaration: trainee sees only Apple marketing rows', async () => {
    const [appleMarketing, appleTech, bananaMarketing] = await insertRows([
      { orgId: APPLE, departmentId: MARKETING },
      { orgId: APPLE, departmentId: TECH },
      { orgId: BANANA, departmentId: MARKETING },
    ]);

    const scope: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
    const visible = await visibleRowIds(scope, { org: 'org_id', department: 'department_id' });

    expect(visible).toEqual([appleMarketing]);
    expect(visible).not.toContain(appleTech);
    expect(visible).not.toContain(bananaMarketing);
  });

  it('#12 org admin: sees all Apple rows, none from Banana', async () => {
    const [appleMarketing, appleTech, bananaMarketing] = await insertRows([
      { orgId: APPLE, departmentId: MARKETING },
      { orgId: APPLE, departmentId: TECH },
      { orgId: BANANA, departmentId: MARKETING },
    ]);

    const scope: Scope = { orgId: APPLE, wholeOrg: true, departmentIds: [] };
    const visible = await visibleRowIds(scope, { org: 'org_id', department: 'department_id' });

    expect(visible.sort()).toEqual([appleMarketing, appleTech].sort());
    expect(visible).not.toContain(bananaMarketing);
  });

  it('#13 org-only declaration: all Apple rows visible regardless of department', async () => {
    const [appleMarketing, appleTech, bananaMarketing] = await insertRows([
      { orgId: APPLE, departmentId: MARKETING },
      { orgId: APPLE, departmentId: TECH },
      { orgId: BANANA, departmentId: MARKETING },
    ]);

    const scope: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
    const visible = await visibleRowIds(scope, { org: 'org_id' });

    expect(visible.sort()).toEqual([appleMarketing, appleTech].sort());
    expect(visible).not.toContain(bananaMarketing);
  });

  it('#14 no declaration ({}): every row visible, no filter applied', async () => {
    const ids = await insertRows([
      { orgId: APPLE, departmentId: MARKETING },
      { orgId: BANANA, departmentId: TECH },
    ]);

    const scope: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
    const visible = await visibleRowIds(scope, {});

    expect(visible.sort()).toEqual(ids.sort());
  });

  it('#15 nullDepartmentIsShared: trainee sees Apple marketing rows and Apple rows with no department', async () => {
    const [appleMarketing, appleShared, appleTech, bananaShared] = await insertRows([
      { orgId: APPLE, departmentId: MARKETING },
      { orgId: APPLE, departmentId: null },
      { orgId: APPLE, departmentId: TECH },
      { orgId: BANANA, departmentId: null },
    ]);

    const scope: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
    const visible = await visibleRowIds(scope, {
      org: 'org_id',
      department: 'department_id',
      nullDepartmentIsShared: true,
    });

    expect(visible.sort()).toEqual([appleMarketing, appleShared].sort());
    expect(visible).not.toContain(appleTech);
    expect(visible).not.toContain(bananaShared);
  });

  it('#16 a null-department row is hidden from a trainee and visible to an org admin', async () => {
    const [nullDeptRow] = await insertRows([{ orgId: APPLE, departmentId: null }]);

    const trainee: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
    const visibleToTrainee = await visibleRowIds(trainee, { org: 'org_id', department: 'department_id' });
    expect(visibleToTrainee).not.toContain(nullDeptRow);

    const admin: Scope = { orgId: APPLE, wholeOrg: true, departmentIds: [] };
    const visibleToAdmin = await visibleRowIds(admin, { org: 'org_id', department: 'department_id' });
    expect(visibleToAdmin).toContain(nullDeptRow);
  });

  it('uses only compile-time column names from the declaration, never request input (requirement 6.7; blueprint #17 — "denied, no query runs" — is covered in enforce.test.ts)', () => {
    const scope: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
    const where = scopeWhere(scope, { org: 'org_id', department: 'department_id' }, 't', 1);
    expect(where.sql).toContain('t.org_id');
    expect(where.sql).toContain('t.department_id');
    expect(where.params).toEqual([APPLE, [MARKETING]]);
  });
});

describe('scopeWhere — fails closed on unsupported declarations (design-review requirement 4.2, 4.3)', () => {
  const trainee: Scope = { orgId: APPLE, wholeOrg: false, departmentIds: [MARKETING] };
  const admin: Scope = { orgId: APPLE, wholeOrg: true, departmentIds: [] };

  it('rejects a department-only declaration instead of returning an unrestricted TRUE', () => {
    for (const scope of [trainee, admin]) {
      let thrown: unknown;
      try {
        // @ts-expect-error a department column without an org column is not a valid declaration
        scopeWhere(scope, { department: 'department_id' }, 't', 1);
      } catch (err) {
        thrown = err;
      }
      expect(isConfigError(thrown)).toBe(true);
      expect((thrown as ConfigError).field).toBe('scopeWhere.decl.org');
    }
  });

  it('rejects nullDepartmentIsShared without an org column', () => {
    expect(() =>
      // @ts-expect-error nullDepartmentIsShared needs an org (and department) column
      scopeWhere(trainee, { nullDepartmentIsShared: true }, 't', 1)
    ).toThrow(/scopeWhere\.decl\.org/);
  });

  it('rejects an empty org or department column name instead of treating it as omitted', () => {
    expect(() => scopeWhere(trainee, { org: '' }, 't', 1)).toThrow(/scopeWhere\.decl\.org/);
    expect(() => scopeWhere(trainee, { org: '', department: 'department_id' }, 't', 1)).toThrow(
      /scopeWhere\.decl\.org/
    );
    expect(() => scopeWhere(trainee, { org: 'org_id', department: '' }, 't', 1)).toThrow(
      /scopeWhere\.decl\.department/
    );
  });

  it('rejects a department-only declaration arriving untyped (e.g. from JSON config)', () => {
    const decl = JSON.parse('{"department":"department_id"}') as TableScopeDeclaration;
    expect(() => scopeWhere(trainee, decl, 't', 1)).toThrow(/scopeWhere\.decl\.org/);
  });

  it('{} is the only declaration that returns TRUE with no params', () => {
    expect(scopeWhere(trainee, {}, 't', 1)).toEqual({ sql: 'TRUE', params: [] });
  });
});
