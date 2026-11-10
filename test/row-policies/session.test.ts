import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { setRowPolicyIdentity, withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { isConfigError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshTestPool();
});

afterAll(async () => {
  await pool.end();
});

const USER = randomUUID();
const ORG = randomUUID();

async function readIdentity(db: pg.Pool | pg.PoolClient) {
  const { rows } = await db.query<{ user_id: string | null; org_id: string | null }>(
    `SELECT
      NULLIF(current_setting('zapgrant.user_id', true), '') AS user_id,
      NULLIF(current_setting('zapgrant.org_id', true), '') AS org_id`
  );
  const row = rows[0];
  if (!row) throw new Error('expected identity row');
  return row;
}

describe('session identity propagation (Req 4)', () => {
  it('setRowPolicyIdentity binds transaction-local settings visible within the transaction', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await setRowPolicyIdentity(client, { userId: USER, orgId: ORG });
      const inside = await readIdentity(client);
      expect(inside.user_id).toBe(USER);
      expect(inside.org_id).toBe(ORG);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });

  it('identity does not leak after commit/rollback (pooled reuse safety)', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await setRowPolicyIdentity(client, { userId: USER, orgId: ORG });
      await client.query('COMMIT');

      const afterCommit = await readIdentity(client);
      expect(afterCommit.user_id).toBeNull();
      expect(afterCommit.org_id).toBeNull();

      await client.query('BEGIN');
      await setRowPolicyIdentity(client, { userId: USER, orgId: ORG });
      await client.query('ROLLBACK');

      const afterRollback = await readIdentity(client);
      expect(afterRollback.user_id).toBeNull();
      expect(afterRollback.org_id).toBeNull();
    } finally {
      client.release();
    }

    // separate query from pool should not see identity
    const fromPool = await readIdentity(pool);
    expect(fromPool.user_id).toBeNull();
    expect(fromPool.org_id).toBeNull();
  });

  it('withRowPolicyIdentity scopes identity to a unit of work and does not leak', async () => {
    const seen = await withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, async (client) => {
      return readIdentity(client);
    });
    expect(seen.user_id).toBe(USER);
    expect(seen.org_id).toBe(ORG);

    const after = await readIdentity(pool);
    expect(after.user_id).toBeNull();
    expect(after.org_id).toBeNull();
  });

  it('withRowPolicyIdentity rolls back and does not leak on error', async () => {
    await expect(
      withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, () => Promise.reject(new Error('boom')))
    ).rejects.toThrow('boom');

    const after = await readIdentity(pool);
    expect(after.user_id).toBeNull();
    expect(after.org_id).toBeNull();
  });

  it('validates identity inputs', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await expect(setRowPolicyIdentity(client, { userId: '', orgId: ORG })).rejects.toSatisfy(isConfigError);
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });
});
