import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import { createColumnPolicy } from '@/engine/column-policies/admin.js';
import { generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { assertColumnsWritable } from '@/engine/column-policies/write-guard.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { isConfigError, isForbiddenError } from '@/shared/errors.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

const USER = randomUUID();
const ORG = randomUUID();
const ROLE_ALLOWED = randomUUID();
const ROLE_OTHER = randomUUID();

beforeAll(async () => {
  pool = await freshTestPool();
  await pool.query('DROP TABLE IF EXISTS column_policies CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_visible(text, text) CASCADE');
  await pool.query('DROP FUNCTION IF EXISTS public.zg_column_writable(text, text) CASCADE');
  await pool.query(generateColumnPolicyBaseSql({ core: testPolicyCore() }).sql);

  await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false), ($3, $4, false)', [
    ROLE_ALLOWED,
    'allowed',
    ROLE_OTHER,
    'other',
  ]);
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Org1']);
  await pool.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [USER, 'u@test', 'U']);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,NULL)',
    [USER, ROLE_ALLOWED, ORG]
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM column_policies');
});

async function checkAs(userId: string, orgId: string, tableName: string, columns: string[]) {
  return withRowPolicyIdentity(pool, { userId, orgId }, (client) =>
    assertColumnsWritable(client, { tableName, columns })
  );
}

describe('assertColumnsWritable (plain permission check, no DML interception)', () => {
  it('denies by default when no column policy exists (fail closed)', async () => {
    await expect(checkAs(USER, ORG, 'orders', ['total'])).rejects.toSatisfy(isForbiddenError);
  });

  it('allows when a matching policy grants canWrite', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'orders',
      columnName: 'total',
      roleId: ROLE_ALLOWED,
      orgId: ORG,
      canWrite: true,
    });
    await expect(checkAs(USER, ORG, 'orders', ['total'])).resolves.toBeUndefined();
  });

  it('denies when canWrite is false even if canRead is true (default)', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'orders',
      columnName: 'total',
      roleId: ROLE_ALLOWED,
      orgId: ORG,
    });
    await expect(checkAs(USER, ORG, 'orders', ['total'])).rejects.toSatisfy(isForbiddenError);
  });

  it('checks every supplied column independently — one denial fails the whole check', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'orders',
      columnName: 'total',
      roleId: ROLE_ALLOWED,
      orgId: ORG,
      canWrite: true,
    });
    // 'status' has no policy at all — still denied as a whole
    await expect(checkAs(USER, ORG, 'orders', ['total', 'status'])).rejects.toSatisfy(isForbiddenError);
  });

  it('never checks omitted columns — defaults are never a concern here', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'orders',
      columnName: 'total',
      roleId: ROLE_ALLOWED,
      orgId: ORG,
      canWrite: true,
    });
    // caller only ever supplies 'total' — 'status'/'created_at' are simply never asked about
    await expect(checkAs(USER, ORG, 'orders', ['total'])).resolves.toBeUndefined();
  });

  it('denies for a non-matching role', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    await createColumnPolicy(repo, {
      tableName: 'orders',
      columnName: 'total',
      roleId: ROLE_ALLOWED,
      orgId: ORG,
      canWrite: true,
    });
    await expect(checkAs(USER, ORG, 'orders', ['total'])).resolves.toBeUndefined();

    await pool.query(
      'INSERT INTO assignments (user_id, role_id, org_id, department_id) SELECT $1, $2, $3, NULL WHERE NOT EXISTS (SELECT 1 FROM assignments WHERE user_id = $1 AND role_id = $2)',
      [USER, ROLE_OTHER, ORG]
    );
    // a user with only ROLE_OTHER assigned should still be denied
    const otherUser = randomUUID();
    await pool.query('INSERT INTO users (id, email, name) VALUES ($1,$2,$3)', [otherUser, 'o@test', 'O']);
    await pool.query(
      'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,NULL)',
      [otherUser, ROLE_OTHER, ORG]
    );
    await expect(checkAs(otherUser, ORG, 'orders', ['total'])).rejects.toSatisfy(isForbiddenError);
  });

  it('rejects invalid identifiers with ConfigError', async () => {
    await expect(checkAs(USER, ORG, 'bad-name', ['total'])).rejects.toSatisfy(isConfigError);
    await expect(checkAs(USER, ORG, 'orders', ['bad-col'])).rejects.toSatisfy(isConfigError);
  });

  it('requires a non-empty columns list', async () => {
    await expect(checkAs(USER, ORG, 'orders', [])).rejects.toSatisfy(isConfigError);
  });
});
