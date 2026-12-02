import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import { generateColumnMaskViewSql, generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { createModuleFieldCatalog } from '@/engine/module-field-catalog/catalog.js';
import {
  grantModuleColumnAccess,
  grantModuleRowConstraint,
  grantModuleScope,
} from '@/engine/module-field-catalog/admin.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

const ORG = randomUUID();
const ROLE_AGENT = randomUUID();
const USER_A = randomUUID();
const MODULE = 'processing';
const APP_ROLE = 'module_field_catalog_test_app';

beforeAll(async () => {
  pool = await freshTestPool();
  await pool.query('DROP TABLE IF EXISTS row_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_row_visible(text, jsonb) CASCADE');
  await pool.query(generateRowPolicyBaseSql({ core: testPolicyCore() }).sql);
  await pool.query('DROP TABLE IF EXISTS column_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_visible(text, text) CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_writable(text, text) CASCADE');
  await pool.query(generateColumnPolicyBaseSql({ core: testPolicyCore() }).sql);

  await pool.query('DROP VIEW IF EXISTS processing_emails_secured CASCADE');
  await pool.query('DROP TABLE IF EXISTS processing_emails CASCADE');
  await pool.query(`
    CREATE TABLE processing_emails (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL,
      lender_code text NOT NULL,
      ssn text NOT NULL
    )
  `);
  await pool.query(generateRowPolicyTableSql({ table: 'processing_emails' }).sql);
  await pool.query(
    generateColumnMaskViewSql({
      table: 'processing_emails',
      columns: ['id', 'org_id', 'lender_code', 'ssn'],
      exemptColumns: ['id', 'org_id'],
    }).sql
  );

  await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [ROLE_AGENT, 'agent']);
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Org1']);
  await pool.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [USER_A, 'a@test', 'A']);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,NULL)',
    [USER_A, ROLE_AGENT, ORG]
  );

  // Non-superuser app role to exercise RLS (superusers bypass RLS even with FORCE).
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
      EXECUTE 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${APP_ROLE}';
      EXECUTE 'REVOKE USAGE ON SCHEMA public FROM ${APP_ROLE}';
      EXECUTE 'DROP ROLE ${APP_ROLE}';
    END IF;
  END $$;`);
  await pool.query(`CREATE ROLE ${APP_ROLE} NOLOGIN NOBYPASSRLS`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
  await pool.query(
    `GRANT SELECT ON processing_emails, processing_emails_secured, row_policies, column_policies, assignments, roles, orgs, users, departments, modules, grants TO ${APP_ROLE}`
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM row_policies');
  await pool.query('DELETE FROM column_policies');
  await pool.query('DELETE FROM processing_emails');
});

async function seedRow() {
  const row = { id: randomUUID(), org_id: ORG, lender_code: 'X', ssn: '111-11-1111' };
  await pool.query('INSERT INTO processing_emails (id, org_id, lender_code, ssn) VALUES ($1,$2,$3,$4)', [
    row.id,
    row.org_id,
    row.lender_code,
    row.ssn,
  ]);
  return row;
}

async function selectSecuredAs(userId: string, orgId: string) {
  return withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    const { rows } = await client.query<{ id: string; lender_code: string | null; ssn: string | null }>(
      'SELECT id, lender_code, ssn FROM processing_emails_secured'
    );
    return rows;
  });
}

describe('module field catalog — end-to-end, indistinguishable from direct table/column calls', () => {
  const catalog = createModuleFieldCatalog([
    { moduleKey: MODULE, fieldKey: 'lenderCode', tableName: 'processing_emails', columnName: 'lender_code' },
    { moduleKey: MODULE, fieldKey: 'ssn', tableName: 'processing_emails', columnName: 'ssn' },
  ]);

  it('grantModuleScope + grantModuleColumnAccess reproduce real row filtering and column masking', async () => {
    await seedRow();
    const rowRepo = createPgRowPolicyRepository(pool);
    const colRepo = createPgColumnPolicyRepository(pool);

    await grantModuleScope(catalog, rowRepo, { moduleKey: MODULE, roleId: ROLE_AGENT, orgId: ORG });
    await grantModuleColumnAccess(catalog, colRepo, {
      moduleKey: MODULE,
      fieldKey: 'lenderCode',
      roleId: ROLE_AGENT,
      orgId: ORG,
      canRead: true,
    });

    const rows = await selectSecuredAs(USER_A, ORG);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.lender_code).toBe('X'); // readable — column policy granted
    expect(rows[0]?.ssn).toBeNull(); // masked — no column policy for ssn
  });

  it('grantModuleRowConstraint reproduces a real value-constrained row policy', async () => {
    await seedRow();
    const row2 = { id: randomUUID(), org_id: ORG, lender_code: 'Y', ssn: '222-22-2222' };
    await pool.query('INSERT INTO processing_emails (id, org_id, lender_code, ssn) VALUES ($1,$2,$3,$4)', [
      row2.id,
      row2.org_id,
      row2.lender_code,
      row2.ssn,
    ]);
    const rowRepo = createPgRowPolicyRepository(pool);

    await grantModuleRowConstraint(catalog, rowRepo, {
      moduleKey: MODULE,
      fields: [{ fieldKey: 'lenderCode', allowedValues: ['X'] }],
      roleId: ROLE_AGENT,
      orgId: ORG,
    });

    const rows = await selectSecuredAs(USER_A, ORG);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.lender_code).toBeNull(); // row visible, but no column policy was granted here
  });

  it('default deny: no catalog-driven grant at all means zero rows, matching direct-policy default deny', async () => {
    await seedRow();
    const rows = await selectSecuredAs(USER_A, ORG);
    expect(rows).toEqual([]);
  });
});
