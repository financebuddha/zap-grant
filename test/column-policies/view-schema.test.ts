import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import { createColumnPolicy } from '@/engine/column-policies/admin.js';
import { generateColumnMaskViewSql, generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Proves column-mask-view-schema: a generated view placed in a schema
 * (`biz_read`) separate from its base table's schema (`biz`), via
 * viewSchema, reading/masking correctly end-to-end.
 */
let pool: pg.Pool;
const USER_A = randomUUID();
const ORG_1 = randomUUID();
const ROLE_ALLOWED = randomUUID();

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });

  await pool.query('DROP SCHEMA IF EXISTS biz, biz_read CASCADE');
  await pool.query('CREATE SCHEMA biz');
  await pool.query('CREATE SCHEMA biz_read');

  // Minimal core tables zg_column_visible needs, in the default schema.
  await pool.query('DROP TABLE IF EXISTS vs_assignments, vs_roles CASCADE');
  await pool.query('CREATE TABLE vs_roles (id uuid PRIMARY KEY, name text NOT NULL)');
  await pool.query(
    'CREATE TABLE vs_assignments (user_id uuid NOT NULL, role_id uuid NOT NULL REFERENCES vs_roles (id), org_id uuid NOT NULL, department_id uuid)'
  );
  await pool.query('INSERT INTO vs_roles (id, name) VALUES ($1, $2)', [ROLE_ALLOWED, 'allowed']);
  await pool.query('INSERT INTO vs_assignments (user_id, role_id, org_id) VALUES ($1, $2, $3)', [
    USER_A,
    ROLE_ALLOWED,
    ORG_1,
  ]);

  await pool.query('DROP TABLE IF EXISTS column_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_visible(text, text) CASCADE');
  await pool.query(
    generateColumnPolicyBaseSql({
      core: {
        assignments: {
          table: 'vs_assignments',
          userId: 'user_id',
          roleId: 'role_id',
          orgId: 'org_id',
          departmentId: 'department_id',
        },
        roles: { table: 'vs_roles', id: 'id' },
      },
    }).sql
  );

  await pool.query(
    'CREATE TABLE biz.widgets (id uuid PRIMARY KEY, org_id uuid NOT NULL, secret text NOT NULL)'
  );
  await pool.query(
    generateColumnMaskViewSql({
      schema: 'biz',
      viewSchema: 'biz_read',
      table: 'widgets',
      columns: ['id', 'org_id', 'secret'],
      exemptColumns: ['id', 'org_id'],
    }).sql
  );

  const widgetId = randomUUID();
  await pool.query('INSERT INTO biz.widgets (id, org_id, secret) VALUES ($1, $2, $3)', [
    widgetId,
    ORG_1,
    'topsecret',
  ]);

  const columnPolicyRepo = createPgColumnPolicyRepository(pool);
  await createColumnPolicy(columnPolicyRepo, {
    tableName: 'widgets',
    columnName: 'secret',
    roleId: ROLE_ALLOWED,
  });
});

afterAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS biz, biz_read CASCADE');
  await pool.query('DROP TABLE IF EXISTS vs_assignments, vs_roles, column_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_visible(text, text) CASCADE');
  await pool.end();
});

describe('generateColumnMaskViewSql with viewSchema (real Postgres, two-schema setup)', () => {
  it('creates the view in biz_read, reading unmasked data from biz, for a caller with a matching policy', async () => {
    const result = await withRowPolicyIdentity(pool, { userId: USER_A, orgId: ORG_1 }, (db) =>
      db.query('SELECT secret FROM biz_read.widgets_secured WHERE org_id = $1', [ORG_1])
    );
    expect(result.rows).toEqual([{ secret: 'topsecret' }]);
  });

  it('masks the column for a caller with no identity bound', async () => {
    const result = await pool.query('SELECT secret FROM biz_read.widgets_secured');
    expect(result.rows).toEqual([{ secret: null }]);
  });

  it('confirms the view does not exist in biz (only in biz_read)', async () => {
    const result = await pool.query(
      `SELECT table_schema FROM information_schema.views WHERE table_name = 'widgets_secured'`
    );
    expect(result.rows).toEqual([{ table_schema: 'biz_read' }]);
  });
});
