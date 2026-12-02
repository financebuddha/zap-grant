import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type pg from 'pg';
import {
  setCallerIdentity,
  setRowPolicyIdentity,
  withCallerTransaction,
  withRowPolicyIdentity,
} from '@/engine/row-policies/session.js';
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

describe('caller identity without an organization (audit columns)', () => {
  it('setCallerIdentity binds the user and leaves the organization empty', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await setCallerIdentity(client, { userId: USER });
      const inside = await readIdentity(client);
      expect(inside.user_id).toBe(USER);
      expect(inside.org_id).toBeNull();
      await client.query('COMMIT');
    } finally {
      client.release();
    }
  });

  it('clears an organization bound earlier in the same transaction', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await setRowPolicyIdentity(client, { userId: USER, orgId: ORG });
      await setCallerIdentity(client, { userId: USER });
      expect((await readIdentity(client)).org_id).toBeNull();
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  it('rejects an empty userId, and an orgId that is given but empty', async () => {
    const client = await pool.connect();
    try {
      await expect(setCallerIdentity(client, { userId: '' })).rejects.toSatisfy(isConfigError);
      await expect(setCallerIdentity(client, { userId: USER, orgId: '' })).rejects.toSatisfy(isConfigError);
    } finally {
      client.release();
    }
  });

  it('setRowPolicyIdentity still requires an organization (row policies scope by it)', async () => {
    const client = await pool.connect();
    try {
      await expect(setRowPolicyIdentity(client, { userId: USER } as never)).rejects.toSatisfy(isConfigError);
    } finally {
      client.release();
    }
  });
});

describe('withCallerTransaction', () => {
  const roleName = () => `role-${randomUUID()}`;

  it('fills created_by/updated_by on writes made through the client, with no organization', async () => {
    const id = randomUUID();
    await withCallerTransaction(pool, { userId: USER }, (client) =>
      client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [id, roleName()])
    );
    const { rows } = await pool.query('SELECT created_by, updated_by FROM roles WHERE id = $1', [id]);
    expect(rows[0]).toEqual({ created_by: USER, updated_by: USER });
  });

  it('records the updating user separately and keeps created_by', async () => {
    const id = randomUUID();
    const other = randomUUID();
    await withCallerTransaction(pool, { userId: USER }, (client) =>
      client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [id, roleName()])
    );
    await withCallerTransaction(pool, { userId: other }, (client) =>
      client.query('UPDATE roles SET name = $2 WHERE id = $1', [id, roleName()])
    );
    const { rows } = await pool.query('SELECT created_by, updated_by FROM roles WHERE id = $1', [id]);
    expect(rows[0]).toEqual({ created_by: USER, updated_by: other });
  });

  it('is atomic: an error rolls back every write in the unit of work', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await expect(
      withCallerTransaction(pool, { userId: USER }, async (client) => {
        await client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [a, roleName()]);
        await client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [b, roleName()]);
        throw new Error('boom');
      })
    ).rejects.toThrow('boom');
    const { rows } = await pool.query('SELECT id FROM roles WHERE id = ANY($1::uuid[])', [[a, b]]);
    expect(rows).toHaveLength(0);
  });

  it('does not leak the identity to the next user of the connection', async () => {
    await withCallerTransaction(pool, { userId: USER }, () => Promise.resolve(undefined));
    const client = await pool.connect();
    try {
      expect((await readIdentity(client)).user_id).toBeNull();
    } finally {
      client.release();
    }
  });

  it('validates the identity before touching the pool', async () => {
    const connect = vi.fn();
    await expect(
      withCallerTransaction({ connect }, { userId: '' }, () => Promise.resolve(1))
    ).rejects.toSatisfy(isConfigError);
    expect(connect).not.toHaveBeenCalled();
  });
});

describe('connection hygiene when ROLLBACK fails', () => {
  function fakePool(failOn?: string) {
    const release = vi.fn();
    const queries: string[] = [];
    const client = {
      query: vi.fn((text: string) => {
        queries.push(text.split(' ')[0] ?? text);
        if (failOn && text === failOn) return Promise.reject(new Error(`${failOn} failed`));
        return Promise.resolve({ rows: [], rowCount: 0 });
      }),
      release,
    };
    return { pool: { connect: () => Promise.resolve(client) } as unknown as pg.Pool, release, queries };
  }

  it('destroys the connection (release(err)) when the ROLLBACK itself fails, and rethrows the original error', async () => {
    const { pool: fake, release } = fakePool('ROLLBACK');
    await expect(
      withCallerTransaction(fake, { userId: USER }, () => Promise.reject(new Error('original')))
    ).rejects.toThrow('original');
    expect(release).toHaveBeenCalledTimes(1);
    expect(release.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });

  it('returns a healthy connection normally (release without an error)', async () => {
    const { pool: fake, release } = fakePool();
    await withCallerTransaction(fake, { userId: USER }, () => Promise.resolve(1));
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('rolls back and reuses the connection when work fails but ROLLBACK works', async () => {
    const { pool: fake, release, queries } = fakePool();
    await expect(
      withCallerTransaction(fake, { userId: USER }, () => Promise.reject(new Error('x')))
    ).rejects.toThrow('x');
    expect(queries).toContain('ROLLBACK');
    expect(release).toHaveBeenCalledWith(undefined);
  });

  it('withRowPolicyIdentity has the same hygiene', async () => {
    const { pool: fake, release } = fakePool('ROLLBACK');
    await expect(
      withRowPolicyIdentity(fake, { userId: USER, orgId: ORG }, () => Promise.reject(new Error('original')))
    ).rejects.toThrow('original');
    expect(release.mock.calls[0]?.[0]).toBeInstanceOf(Error);
  });
});
