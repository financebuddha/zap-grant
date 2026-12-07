/**
 * Row policies must fail CLOSED on two inputs that used to fail open (review of PR #4):
 * - a protected table with a column named like the table: `to_jsonb("t")` resolved to that column, not the row,
 *   so every constraint read NULL and passed;
 * - a constraint on a column the row does not have (a typo, or a later rename/drop): `row_data -> col` was NULL,
 *   the "violation" test was NULL, and the constraint was skipped.
 * Queried as a non-owner, NOBYPASSRLS role so RLS actually applies.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import { createRowPolicy } from '@/engine/row-policies/admin.js';
import type { RowPolicyConstraints } from '@/engine/row-policies/policy-types.js';
import { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

const USER = randomUUID();
const ORG = randomUUID();
const ROLE = randomUUID();
const APP_ROLE = 'zg_rls_fail_closed_app';

const APAC = randomUUID();
const EMEA = randomUUID();

beforeAll(async () => {
  pool = await freshTestPool();
  await pool.query('DROP TABLE IF EXISTS row_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_row_visible(text, jsonb) CASCADE');
  await pool.query(generateRowPolicyBaseSql({ core: testPolicyCore() }).sql);

  // "region" is both the table and one of its columns.
  await pool.query('DROP TABLE IF EXISTS region CASCADE');
  await pool.query('CREATE TABLE region (id uuid PRIMARY KEY, region text NOT NULL, note text)');
  await pool.query(generateRowPolicyTableSql({ table: 'region' }).sql);

  await pool.query('DROP TABLE IF EXISTS accounts CASCADE');
  await pool.query('CREATE TABLE accounts (id uuid PRIMARY KEY, region text NOT NULL)');
  await pool.query(generateRowPolicyTableSql({ table: 'accounts' }).sql);

  await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [ROLE, 'r']);
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'o']);
  await pool.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [USER, 'fc@test', 'FC']);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,NULL)',
    [USER, ROLE, ORG]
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
  await pool.query(`GRANT SELECT, INSERT, UPDATE ON region, accounts TO ${APP_ROLE}`);
  await pool.query(
    `GRANT SELECT ON row_policies, assignments, roles, orgs, users, departments, modules, grants TO ${APP_ROLE}`
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM row_policies');
  await pool.query('DELETE FROM region');
  await pool.query('DELETE FROM accounts');
  await pool.query("INSERT INTO region (id, region) VALUES ($1, 'APAC'), ($2, 'EMEA')", [APAC, EMEA]);
  await pool.query("INSERT INTO accounts (id, region) VALUES ($1, 'APAC'), ($2, 'EMEA')", [APAC, EMEA]);
});

/** Runs `sql` as the app role with the test user bound; returns the rows, or the SQLSTATE it failed with. */
async function asApp(
  sql: string,
  params: unknown[] = []
): Promise<{ rows: pg.QueryResultRow[] } | { code: string }> {
  try {
    return await withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, async (client) => {
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      const { rows } = await client.query(sql, params);
      return { rows };
    });
  } catch (err) {
    return { code: (err as { code?: string }).code ?? 'unknown' };
  }
}

async function idsOf(table: string): Promise<string[]> {
  const result = await asApp(`SELECT id FROM ${table} ORDER BY id`);
  if ('code' in result) throw new Error(`select failed: ${result.code}`);
  return (result.rows as { id: string }[]).map((r) => r.id);
}

async function policy(tableName: string, constraints: RowPolicyConstraints): Promise<void> {
  await createRowPolicy(createPgRowPolicyRepository(pool), {
    tableName,
    roleId: ROLE,
    orgId: ORG,
    constraints,
  });
}

describe('row policies: a column named like its table', () => {
  it('generates a whole-row reference that cannot resolve to the column', () => {
    expect(generateRowPolicyTableSql({ table: 'region' }).sql).toContain('to_jsonb("region".*)');
  });

  it('filters reads by the real column value', async () => {
    await policy('region', { region: ['APAC'] });
    expect(await idsOf('region')).toEqual([APAC]);
  });

  it('blocks updating or inserting a row outside the allowed values', async () => {
    await policy('region', { region: ['APAC'] });
    const update = await asApp('UPDATE region SET note = $1 WHERE id = $2 RETURNING id', ['x', EMEA]);
    expect(update).toEqual({ rows: [] });
    const insert = await asApp("INSERT INTO region (id, region) VALUES ($1, 'EMEA')", [randomUUID()]);
    expect(insert).toEqual({ code: '42501' });
  });
});

describe('row policies: a constraint on a column the row does not have', () => {
  it('hides every row instead of ignoring the constraint', async () => {
    await policy('accounts', { regoin: ['APAC'] });
    expect(await idsOf('accounts')).toEqual([]);
  });

  it('rejects writes too', async () => {
    await policy('accounts', { regoin: ['APAC'] });
    const insert = await asApp("INSERT INTO accounts (id, region) VALUES ($1, 'APAC')", [randomUUID()]);
    expect(insert).toEqual({ code: '42501' });
  });

  it('still applies the constraints on columns that do exist', async () => {
    await policy('accounts', { region: ['APAC'] });
    expect(await idsOf('accounts')).toEqual([APAC]);
  });

  it('still lets an allowed JSON null match a NULL column value', async () => {
    await pool.query('ALTER TABLE accounts ALTER COLUMN region DROP NOT NULL');
    const blank = randomUUID();
    await pool.query('INSERT INTO accounts (id, region) VALUES ($1, NULL)', [blank]);
    await policy('accounts', { region: [null] });
    expect(await idsOf('accounts')).toEqual([blank]);
  });
});
