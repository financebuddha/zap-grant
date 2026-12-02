import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createIdentityAwarePool, withCallerIdentity } from '@/engine/row-policies/async-pool.js';
import { isConfigError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

let rawPool: pg.Pool;
let pool: pg.Pool;

const USER = randomUUID();
const ORG = randomUUID();

beforeAll(async () => {
  rawPool = await freshTestPool();
  pool = createIdentityAwarePool(rawPool);
});

afterAll(async () => {
  await rawPool.end();
});

async function readIdentity(db: Pick<pg.Pool, 'query'>) {
  const { rows } = await db.query<{ user_id: string | null; org_id: string | null }>(
    `SELECT
      NULLIF(current_setting('zapgrant.user_id', true), '') AS user_id,
      NULLIF(current_setting('zapgrant.org_id', true), '') AS org_id`
  );
  const row = rows[0];
  if (!row) throw new Error('expected identity row');
  return row;
}

describe('createIdentityAwarePool / withCallerIdentity (transparent identity propagation)', () => {
  it('existing call sites are unchanged: plain query with no identity bound sees no identity', async () => {
    const identity = await readIdentity(pool);
    expect(identity.user_id).toBeNull();
    expect(identity.org_id).toBeNull();
  });

  it('a query run inside withCallerIdentity sees the bound identity, with no call-site change', async () => {
    const identity = await withCallerIdentity({ userId: USER, orgId: ORG }, () => readIdentity(pool));
    expect(identity.user_id).toBe(USER);
    expect(identity.org_id).toBe(ORG);
  });

  it('identity does not leak to a later unrelated query on the same wrapped pool', async () => {
    const inside = await withCallerIdentity({ userId: USER, orgId: ORG }, () => readIdentity(pool));
    expect(inside.user_id).toBe(USER);

    const after = await readIdentity(pool);
    expect(after.user_id).toBeNull();
    expect(after.org_id).toBeNull();
  });

  it('concurrent calls with different identities do not cross-contaminate', async () => {
    const userB = randomUUID();
    const orgB = randomUUID();

    const [a, b] = await Promise.all([
      withCallerIdentity({ userId: USER, orgId: ORG }, () => readIdentity(pool)),
      withCallerIdentity({ userId: userB, orgId: orgB }, () => readIdentity(pool)),
    ]);

    expect(a.user_id).toBe(USER);
    expect(a.org_id).toBe(ORG);
    expect(b.user_id).toBe(userB);
    expect(b.org_id).toBe(orgB);
  });

  it('rolls back and still releases the connection on query error inside withCallerIdentity', async () => {
    await expect(
      withCallerIdentity({ userId: USER, orgId: ORG }, () => pool.query('SELECT invalid_column_xyz'))
    ).rejects.toThrow();

    // pool must still be usable afterward (connection was released, not leaked/hung)
    const { rows } = await pool.query<{ one: number }>('SELECT 1 AS one');
    expect(rows).toEqual([{ one: 1 }]);

    // and no identity leaked from the failed attempt either
    const after = await readIdentity(pool);
    expect(after.user_id).toBeNull();
  });

  it('forwards non-query pool operations (connect, properties) to the real pool unchanged', async () => {
    const client = await pool.connect();
    try {
      const { rows } = await client.query('SELECT 1 AS one');
      expect(rows).toEqual([{ one: 1 }]);
    } finally {
      client.release();
    }
    expect(typeof pool.totalCount).toBe('number');
  });

  it('rejects callback-style query usage with a ConfigError instead of silently ignoring identity', () => {
    let caught: unknown;
    try {
      pool.query('SELECT 1', () => undefined);
    } catch (err) {
      caught = err;
    }
    expect(isConfigError(caught)).toBe(true);
  });

  it('accepts an identity with no organization (audit columns only)', async () => {
    const identity = await withCallerIdentity({ userId: USER }, () => readIdentity(pool));
    expect(identity).toEqual({ user_id: USER, org_id: null });
  });

  it('rejects an organization that is given but empty', async () => {
    await expect(
      withCallerIdentity({ userId: USER, orgId: '' }, () => pool.query('SELECT 1'))
    ).rejects.toSatisfy(isConfigError);
  });

  it('rejects an identity missing userId', async () => {
    await expect(
      withCallerIdentity({ userId: '', orgId: ORG }, () => pool.query('SELECT 1'))
    ).rejects.toSatisfy(isConfigError);
  });
});
