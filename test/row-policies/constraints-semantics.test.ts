import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import { createRowPolicy } from '@/engine/row-policies/admin.js';
import { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

const USER = randomUUID();
const ORG = randomUUID();
const ROLE = randomUUID();
const APP_ROLE = 'zg_rls_semantics_app';

beforeAll(async () => {
  pool = await freshTestPool();
  await pool.query('DROP TABLE IF EXISTS row_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_row_visible(text, jsonb) CASCADE');
  await pool.query(generateRowPolicyBaseSql({ core: testPolicyCore() }).sql);

  await pool.query('DROP TABLE IF EXISTS typed_rows CASCADE');
  await pool.query(`
    CREATE TABLE typed_rows (
      id uuid PRIMARY KEY,
      num_val integer NULL,
      bool_val boolean NULL,
      text_val text NULL
    )
  `);
  await pool.query(generateRowPolicyTableSql({ table: 'typed_rows' }).sql);

  await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [ROLE, 'r']);
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'o']);
  await pool.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [USER, 'u@test', 'U']);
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
  await pool.query(
    `GRANT SELECT ON typed_rows, row_policies, assignments, roles, orgs, users, departments, modules, grants TO ${APP_ROLE}`
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM row_policies');
  await pool.query('DELETE FROM typed_rows');
});

async function selectIds() {
  return withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, async (client) => {
    await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
    const { rows } = await client.query<{ id: string }>('SELECT id FROM typed_rows ORDER BY id');
    return rows.map((r) => r.id);
  });
}

describe('row policy constraint value semantics', () => {
  it('matches numeric values', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await pool.query('INSERT INTO typed_rows (id, num_val, text_val) VALUES ($1,1,$3), ($2,2,$3)', [
      a,
      b,
      'x',
    ]);
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'typed_rows',
      roleId: ROLE,
      orgId: ORG,
      constraints: { num_val: [1] },
    });
    expect(await selectIds()).toEqual([a].sort());
  });

  it('matches boolean values', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await pool.query('INSERT INTO typed_rows (id, bool_val, text_val) VALUES ($1,true,$3), ($2,false,$3)', [
      a,
      b,
      'x',
    ]);
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'typed_rows',
      roleId: ROLE,
      orgId: ORG,
      constraints: { bool_val: [true] },
    });
    expect(await selectIds()).toEqual([a].sort());
  });

  it('matches null values when null is allowed', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await pool.query('INSERT INTO typed_rows (id, text_val) VALUES ($1,NULL), ($2,$3)', [a, b, 'x']);
    const repo = createPgRowPolicyRepository(pool);
    await createRowPolicy(repo, {
      tableName: 'typed_rows',
      roleId: ROLE,
      orgId: ORG,
      constraints: { text_val: [null] },
    });
    const ids = await selectIds();
    expect(ids).toContain(a);
    expect(ids).not.toContain(b);
  });
});
