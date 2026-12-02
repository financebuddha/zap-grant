import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import { createColumnPolicy, deleteColumnPolicy } from '@/engine/column-policies/admin.js';
import { generateColumnMaskViewSql, generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import { createRowPolicy } from '@/engine/row-policies/admin.js';
import { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

const USER_A = randomUUID();
const USER_B = randomUUID();
const ORG_1 = randomUUID();
const ORG_2 = randomUUID();
const ROLE_ALLOWED = randomUUID();
const ROLE_OTHER = randomUUID();
const APP_ROLE = 'zg_column_mask_test_app';

beforeAll(async () => {
  pool = await freshTestPool();
  await pool.query('DROP TABLE IF EXISTS column_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_visible(text, text) CASCADE');
  await pool.query(generateColumnPolicyBaseSql({ core: testPolicyCore() }).sql);

  await pool.query('DROP TABLE IF EXISTS row_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_row_visible(text, jsonb) CASCADE');
  await pool.query(generateRowPolicyBaseSql({ core: testPolicyCore() }).sql);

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
  await pool.query(
    generateColumnMaskViewSql({
      table: 'processing_emails',
      columns: ['id', 'org_id', 'lender_code', 'ssn'],
      exemptColumns: ['id', 'org_id'],
    }).sql
  );

  await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false), ($3, $4, false)', [
    ROLE_ALLOWED,
    'allowed',
    ROLE_OTHER,
    'other',
  ]);
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2), ($3, $4)', [ORG_1, 'Org1', ORG_2, 'Org2']);
  await pool.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3), ($4,$5,$6)', [
    USER_A,
    'a@test',
    'A',
    USER_B,
    'b@test',
    'B',
  ]);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,NULL), ($4,$5,$6,NULL)',
    [USER_A, ROLE_ALLOWED, ORG_1, USER_B, ROLE_OTHER, ORG_1]
  );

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
    `GRANT SELECT ON processing_emails, processing_emails_secured, column_policies, row_policies, assignments, roles, orgs, users, departments, modules, grants TO ${APP_ROLE}`
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM column_policies');
  await pool.query('DELETE FROM row_policies');
  await pool.query('DELETE FROM processing_emails');
});

async function seedRow() {
  const row = { id: randomUUID(), org_id: ORG_1, lender_code: 'X', ssn: '123-45-6789' };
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
    const { rows } = await client.query<{
      id: string;
      org_id: string;
      lender_code: string | null;
      ssn: string | null;
    }>('SELECT id, org_id, lender_code, ssn FROM processing_emails_secured');
    return rows;
  });
}

describe('column-level masking enforcement (Req 3, Req 5)', () => {
  it('masked by default: no column-policy row yields NULL for masked columns', async () => {
    const row = await seedRow();
    const rows = await selectSecuredAs(USER_A, ORG_1);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(row.id);
    expect(rows[0]?.org_id).toBe(row.org_id); // exempt, always visible
    expect(rows[0]?.lender_code).toBeNull();
    expect(rows[0]?.ssn).toBeNull();
  });

  it('no caller identity yields NULL for every masked column (Req 3.2)', async () => {
    await seedRow();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      const { rows } = await client.query<{ lender_code: string | null; ssn: string | null }>(
        'SELECT lender_code, ssn FROM processing_emails_secured'
      );
      expect(rows[0]?.lender_code).toBeNull();
      expect(rows[0]?.ssn).toBeNull();
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('matching column policy reveals the real value', async () => {
    const row = await seedRow();
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'processing_emails',
      columnName: 'lender_code',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
    });

    const rows = await selectSecuredAs(USER_A, ORG_1);
    expect(rows[0]?.lender_code).toBe(row.lender_code);
    expect(rows[0]?.ssn).toBeNull(); // still masked, no policy for this column
  });

  it('non-matching role or org still masks the column', async () => {
    await seedRow();
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'processing_emails',
      columnName: 'lender_code',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
    });

    const asOtherRole = await selectSecuredAs(USER_B, ORG_1);
    expect(asOtherRole[0]?.lender_code).toBeNull();

    // USER_A has no assignment in ORG_2, so the policy's org/assignment join
    // never matches when acting as ORG_2 — column stays masked (no row-level
    // policy is active in this test, so the row itself is still returned).
    const asOtherOrg = await selectSecuredAs(USER_A, ORG_2);
    expect(asOtherOrg[0]?.lender_code).toBeNull();
  });

  it('deleted column policy re-masks on next query (Req 5.2)', async () => {
    const row = await seedRow();
    const repo = createPgColumnPolicyRepository(pool);
    const policy = await createColumnPolicy(repo, {
      tableName: 'processing_emails',
      columnName: 'lender_code',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
    });

    expect((await selectSecuredAs(USER_A, ORG_1))[0]?.lender_code).toBe(row.lender_code);
    await deleteColumnPolicy(repo, policy.id);
    expect((await selectSecuredAs(USER_A, ORG_1))[0]?.lender_code).toBeNull();
  });

  it('exempt columns are always visible regardless of policy (Req 1.5, 3.4)', async () => {
    const row = await seedRow();
    const rows = await selectSecuredAs(USER_B, ORG_1); // role with zero column policies at all
    expect(rows[0]?.id).toBe(row.id);
    expect(rows[0]?.org_id).toBe(row.org_id);
  });

  it('composes with an active row-level policy: row filtering and column masking both apply (Req 4.1)', async () => {
    await pool.query(generateRowPolicyTableSql({ table: 'processing_emails' }).sql);
    try {
      const data = [
        { id: randomUUID(), org_id: ORG_1, lender_code: 'X', ssn: 's1' },
        { id: randomUUID(), org_id: ORG_1, lender_code: 'Y', ssn: 's2' },
      ];
      for (const r of data) {
        await pool.query(
          'INSERT INTO processing_emails (id, org_id, lender_code, ssn) VALUES ($1,$2,$3,$4)',
          [r.id, r.org_id, r.lender_code, r.ssn]
        );
      }

      const rowRepo = createPgRowPolicyRepository(pool);
      await createRowPolicy(rowRepo, {
        tableName: 'processing_emails',
        roleId: ROLE_ALLOWED,
        orgId: ORG_1,
        constraints: { lender_code: ['X'] },
      });
      const colRepo = createPgColumnPolicyRepository(pool);
      await createColumnPolicy(colRepo, {
        tableName: 'processing_emails',
        columnName: 'lender_code',
        roleId: ROLE_ALLOWED,
        orgId: ORG_1,
      });

      const rows = await selectSecuredAs(USER_A, ORG_1);
      // row-level policy filters to only the 'X' row; column policy reveals lender_code, masks ssn
      expect(rows).toHaveLength(1);
      expect(rows[0]?.lender_code).toBe('X');
      expect(rows[0]?.ssn).toBeNull();
    } finally {
      await pool.query('DROP POLICY IF EXISTS zg_row_access ON processing_emails');
      await pool.query('ALTER TABLE processing_emails NO FORCE ROW LEVEL SECURITY');
      await pool.query('ALTER TABLE processing_emails DISABLE ROW LEVEL SECURITY');
    }
  });
});
