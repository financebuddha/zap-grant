import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import { createRowPolicy, deleteRowPolicy } from '@/engine/row-policies/admin.js';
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
const DEPT_1 = randomUUID();
const APP_ROLE = 'zg_rls_test_app';

beforeAll(async () => {
  pool = await freshTestPool();
  // clean/recreate base RLS objects to avoid stale definitions across runs
  await pool.query('DROP TABLE IF EXISTS row_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_row_visible(text, jsonb) CASCADE');
  await pool.query(generateRowPolicyBaseSql({ core: testPolicyCore() }).sql);

  // protected application table
  await pool.query('DROP TABLE IF EXISTS marketing_reports CASCADE');
  await pool.query(`
    CREATE TABLE marketing_reports (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL,
      lender_code text NOT NULL,
      department_id uuid NULL,
      note text
    )
  `);
  await pool.query(generateRowPolicyTableSql({ table: 'marketing_reports' }).sql);

  // core data needed for role resolution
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
  // assignments: USER_A has ROLE_ALLOWED in ORG_1 (whole org / null dept); USER_B has ROLE_OTHER
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,NULL), ($4,$5,$6,NULL)',
    [USER_A, ROLE_ALLOWED, ORG_1, USER_B, ROLE_OTHER, ORG_1]
  );

  // Non-superuser app role to exercise RLS (superusers bypass RLS even with FORCE)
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
    `GRANT SELECT ON row_policies, assignments, roles, orgs, users, departments, modules, grants TO ${APP_ROLE}`
  );
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON marketing_reports TO ${APP_ROLE}`);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM row_policies');
  await pool.query('DELETE FROM marketing_reports');
});

async function seedReports() {
  const rows = [
    { id: randomUUID(), org_id: ORG_1, lender_code: 'X', department_id: DEPT_1, note: 'x1' },
    { id: randomUUID(), org_id: ORG_1, lender_code: 'Y', department_id: DEPT_1, note: 'y1' },
    { id: randomUUID(), org_id: ORG_2, lender_code: 'Z', department_id: null, note: 'z2' },
  ];
  for (const r of rows) {
    await pool.query(
      'INSERT INTO marketing_reports (id, org_id, lender_code, department_id, note) VALUES ($1,$2,$3,$4,$5)',
      [r.id, r.org_id, r.lender_code, r.department_id, r.note]
    );
  }
  return rows;
}

async function selectAs(userId: string, orgId: string) {
  return withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    const { rows } = await client.query<{ id: string; lender_code: string }>(
      'SELECT id, lender_code FROM marketing_reports ORDER BY lender_code, id'
    );
    return rows;
  });
}

async function insertAs(
  userId: string,
  orgId: string,
  row: { id: string; org_id: string; lender_code: string; department_id: string | null; note?: string }
) {
  return withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    await client.query(
      'INSERT INTO marketing_reports (id, org_id, lender_code, department_id, note) VALUES ($1,$2,$3,$4,$5)',
      [row.id, row.org_id, row.lender_code, row.department_id, row.note ?? null]
    );
  });
}

async function updateAs(userId: string, orgId: string, id: string, newLenderCode: string) {
  return withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    return client.query('UPDATE marketing_reports SET lender_code = $2 WHERE id = $1', [id, newLenderCode]);
  });
}

async function deleteAs(userId: string, orgId: string, id: string) {
  return withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    return client.query('DELETE FROM marketing_reports WHERE id = $1', [id]);
  });
}

describe('row-level policy enforcement (Req 3, Req 5)', () => {
  it('default deny: no matching policy yields zero rows', async () => {
    await seedReports();
    const rows = await selectAs(USER_A, ORG_1);
    expect(rows).toEqual([]);
  });

  it('no caller identity yields zero rows (Req 3.2, 5.2)', async () => {
    await seedReports();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      const { rows } = await client.query('SELECT id FROM marketing_reports');
      expect(rows).toEqual([]);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('matching policy filters rows transparently by column constraints (Req 2,3)', async () => {
    const data = await seedReports();
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X'] },
    });

    const rows = await selectAs(USER_A, ORG_1);
    expect(rows.map((r) => r.lender_code)).toEqual(['X']);
    expect(rows).toHaveLength(1);
    const firstRow = rows[0];
    const firstSeed = data[0];
    expect(firstRow).toBeDefined();
    expect(firstSeed).toBeDefined();
    expect(firstRow?.id).toBe(firstSeed?.id);
  });

  it('non-matching role or org yields zero rows', async () => {
    await seedReports();
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X'] },
    });

    // USER_B has different role
    expect(await selectAs(USER_B, ORG_1)).toEqual([]);
    // USER_A but different org context
    expect(await selectAs(USER_A, ORG_2)).toEqual([]);
  });

  it('deleted policy becomes ineffective on next query (Req 2.2, 5.3)', async () => {
    await seedReports();
    const repo = createPgRowPolicyRepository(pool);
    const policy = await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X'] },
    });

    expect((await selectAs(USER_A, ORG_1)).length).toBe(1);
    await deleteRowPolicy(repo, policy.id);
    expect(await selectAs(USER_A, ORG_1)).toEqual([]);
  });

  it('multiple constraints require all to match', async () => {
    const data = await seedReports();
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X'], note: ['x1'] },
    });

    const rows = await selectAs(USER_A, ORG_1);
    expect(rows[0]).toBeDefined();
    expect(data[0]).toBeDefined();
    expect(rows.map((r) => r.id)).toEqual([data[0]?.id]);
  });
});

describe('row-level policy enforcement — writes (Req 7)', () => {
  it('INSERT satisfying the policy constraints succeeds; violating them is rejected (Req 7.2)', async () => {
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X'] },
    });

    await expect(
      insertAs(USER_A, ORG_1, { id: randomUUID(), org_id: ORG_1, lender_code: 'X', department_id: null })
    ).resolves.toBeUndefined();

    await expect(
      insertAs(USER_A, ORG_1, {
        id: randomUUID(),
        org_id: ORG_1,
        lender_code: 'NOT_ALLOWED',
        department_id: null,
      })
    ).rejects.toThrow(/row-level security/i);
  });

  it('UPDATE requires the existing row visible (USING) and the new row to remain visible (WITH CHECK) (Req 7.3)', async () => {
    const data = await seedReports();
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X', 'Y'] },
    });

    const visibleRow = data[0]; // lender_code 'X'
    const invisibleRow = data[2]; // org_id ORG_2, never matches
    expect(visibleRow).toBeDefined();
    expect(invisibleRow).toBeDefined();

    // existing row not visible to this caller at all -> affects zero rows, no error
    const resultOnInvisible = await updateAs(USER_A, ORG_1, invisibleRow?.id ?? '', 'Y');
    expect(resultOnInvisible.rowCount).toBe(0);

    // existing row visible, new value still satisfies the policy -> succeeds
    const resultOnVisible = await updateAs(USER_A, ORG_1, visibleRow?.id ?? '', 'Y');
    expect(resultOnVisible.rowCount).toBe(1);

    // existing row visible, but the new value would fall outside the policy -> rejected
    await expect(updateAs(USER_A, ORG_1, visibleRow?.id ?? '', 'NOT_ALLOWED')).rejects.toThrow(
      /row-level security/i
    );
  });

  it('DELETE requires the row to be visible (USING) (Req 7.4)', async () => {
    const data = await seedReports();
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_ALLOWED,
      orgId: ORG_1,
      constraints: { lender_code: ['X'] },
    });

    const invisibleRow = data[2];
    const visibleRow = data[0];
    expect(invisibleRow).toBeDefined();
    expect(visibleRow).toBeDefined();

    const invisibleResult = await deleteAs(USER_A, ORG_1, invisibleRow?.id ?? '');
    expect(invisibleResult.rowCount).toBe(0);

    const visibleResult = await deleteAs(USER_A, ORG_1, visibleRow?.id ?? '');
    expect(visibleResult.rowCount).toBe(1);
  });

  it('a role with zero matching policies is denied all four commands, not just SELECT (Req 7.5)', async () => {
    const data = await seedReports();
    const row = data[0];
    expect(row).toBeDefined();

    expect(await selectAs(USER_A, ORG_1)).toEqual([]);
    await expect(
      insertAs(USER_A, ORG_1, { id: randomUUID(), org_id: ORG_1, lender_code: 'X', department_id: null })
    ).rejects.toThrow(/row-level security/i);
    expect((await updateAs(USER_A, ORG_1, row?.id ?? '', 'Z')).rowCount).toBe(0);
    expect((await deleteAs(USER_A, ORG_1, row?.id ?? '')).rowCount).toBe(0);
  });
});

describe('role separation — owner/superuser bypass is what protects unaware callers (Req 8)', () => {
  it('a connection using the table owner role is unaffected by any policy, for all four commands, with no identity bound (Req 8.3, 8.4)', async () => {
    const data = await seedReports();
    const row = data[0];
    expect(row).toBeDefined();

    // No row policies exist at all, and no identity is bound — this is the
    // raw test pool, connected as the table owner (superuser in the test
    // harness), standing in for pgAdmin/cron/migrations/other unaware tools.
    const { rows: selected } = await pool.query('SELECT id FROM marketing_reports');
    expect(selected).toHaveLength(data.length);

    const newId = randomUUID();
    await pool.query(
      'INSERT INTO marketing_reports (id, org_id, lender_code, department_id, note) VALUES ($1,$2,$3,$4,$5)',
      [newId, ORG_2, 'ANYTHING', null, null]
    );

    const updateResult = await pool.query('UPDATE marketing_reports SET lender_code = $2 WHERE id = $1', [
      row?.id,
      'ANYTHING_ELSE',
    ]);
    expect(updateResult.rowCount).toBe(1);

    const deleteResult = await pool.query('DELETE FROM marketing_reports WHERE id = $1', [newId]);
    expect(deleteResult.rowCount).toBe(1);
  });
});
