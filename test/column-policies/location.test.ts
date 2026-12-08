import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import { createColumnPolicy } from '@/engine/column-policies/admin.js';
import {
  generateColumnMaskViewSql,
  generateColumnPolicyBaseSql,
  type ColumnPolicyLocation,
} from '@/engine/column-policies/sql.js';
import { assertColumnsWritable } from '@/engine/column-policies/write-guard.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { isForbiddenError } from '@/shared/errors.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Proves column-policy-schema-consistency: one ColumnPolicyLocation, passed
 * to all four column-policy call sites, resolves consistently end-to-end
 * against a non-public schema — no repeated/independently-defaulted
 * schema string at each call site.
 */
let pool: pg.Pool;
const USER = randomUUID();
const ORG = randomUUID();
const ROLE_ALLOWED = randomUUID();

const location: ColumnPolicyLocation = { schema: 'loc_test', policyTable: 'cp' };

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });

  await pool.query('DROP SCHEMA IF EXISTS loc_test CASCADE');
  await pool.query('CREATE SCHEMA loc_test');

  await pool.query('DROP TABLE IF EXISTS loc_roles, loc_assignments CASCADE');
  await pool.query('CREATE TABLE loc_roles (id uuid PRIMARY KEY, name text NOT NULL)');
  await pool.query(
    'CREATE TABLE loc_assignments (user_id uuid NOT NULL, role_id uuid NOT NULL REFERENCES loc_roles (id), org_id uuid NOT NULL, department_id uuid)'
  );
  await pool.query('INSERT INTO loc_roles (id, name) VALUES ($1, $2)', [ROLE_ALLOWED, 'allowed']);
  await pool.query('INSERT INTO loc_assignments (user_id, role_id, org_id) VALUES ($1, $2, $3)', [
    USER,
    ROLE_ALLOWED,
    ORG,
  ]);

  const core = {
    assignments: {
      table: 'loc_assignments',
      userId: 'user_id',
      roleId: 'role_id',
      orgId: 'org_id',
      departmentId: 'department_id',
    },
    roles: { table: 'loc_roles', id: 'id' },
  };

  await pool.query(generateColumnPolicyBaseSql({ location, core }).sql);

  await pool.query(
    'CREATE TABLE public.loc_orders (id uuid PRIMARY KEY, org_id uuid NOT NULL, total int NOT NULL)'
  );
  await pool.query(
    generateColumnMaskViewSql({
      table: 'loc_orders',
      columns: ['id', 'org_id', 'total'],
      exemptColumns: ['id', 'org_id'],
      location,
    }).sql
  );

  const orderId = randomUUID();
  await pool.query('INSERT INTO public.loc_orders (id, org_id, total) VALUES ($1, $2, $3)', [
    orderId,
    ORG,
    42,
  ]);

  const columnPolicyRepo = createPgColumnPolicyRepository(pool, { location });
  await createColumnPolicy(columnPolicyRepo, {
    tableName: 'loc_orders',
    columnName: 'total',
    roleId: ROLE_ALLOWED,
    orgId: ORG,
    canWrite: true,
  });
});

afterAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS loc_test CASCADE');
  await pool.query(
    'DROP TABLE IF EXISTS public.loc_orders_secured, public.loc_orders, loc_assignments, loc_roles CASCADE'
  );
  await pool.end();
});

describe('ColumnPolicyLocation passed to all four column-policy call sites', () => {
  it('masked view read: a column with a matching policy is visible', async () => {
    const result = await withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, (db) =>
      db.query('SELECT total FROM loc_orders_secured WHERE org_id = $1', [ORG])
    );
    expect(result.rows).toEqual([{ total: 42 }]);
  });

  it('write guard: assertColumnsWritable resolves against the same location', async () => {
    await withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, (db) =>
      assertColumnsWritable(db, { tableName: 'loc_orders', columns: ['total'] }, { location })
    );
  });

  it('write guard denies a column with no matching policy', async () => {
    await expect(
      withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, (db) =>
        assertColumnsWritable(db, { tableName: 'loc_orders', columns: ['org_id'] }, { location })
      )
    ).rejects.toSatisfy(isForbiddenError);
  });

  it('a mismatched schema (not using location consistently) surfaces a real Postgres error, not a silent pass', async () => {
    await expect(
      withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, (db) =>
        // Deliberately points at a schema zg_column_writable was never
        // created in, instead of this fixture's real 'loc_test' location.
        assertColumnsWritable(
          db,
          { tableName: 'loc_orders', columns: ['total'] },
          { location: { schema: 'zg_nonexistent_schema_xyz' } }
        )
      )
    ).rejects.toThrow(/zg_nonexistent_schema_xyz/);
  });
});
