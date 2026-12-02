import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgAdapter } from '@/adapters/backends/pg.js';
import { copyAssignments } from '@/admin/admin.js';
import { isInvalidReferenceError } from '@/shared/errors.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Regression test for a real bug: `copyAssignments` hardcoded a `$3::uuid`
 * cast on its optional `orgId` filter, which threw `invalid input syntax
 * for type uuid` for any consumer whose `userId`/`orgId` columns are `text`
 * holding an external id (e.g. shield-api's `authz` schema, which stores
 * Clerk's own ids — "user_2NxLk...", "org_2NxLk..." — directly instead of
 * generating uuids). Only the `orgId: null` case ever worked before the fix.
 */
let pool: pg.Pool;
const userA = 'user_a';
const userB = 'user_b';
const orgA = 'org_a';
const orgB = 'org_b';
const roleId = randomUUID();

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });

  await pool.query('DROP TABLE IF EXISTS assignments, roles, users CASCADE');
  await pool.query('CREATE TABLE users (id text PRIMARY KEY)');
  await pool.query(
    'CREATE TABLE roles (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, is_admin boolean NOT NULL DEFAULT false)'
  );
  await pool.query(`
    CREATE TABLE assignments (
      user_id text NOT NULL REFERENCES users (id),
      role_id uuid NOT NULL REFERENCES roles (id),
      org_id text NOT NULL,
      department_id uuid
    )
  `);

  await pool.query('INSERT INTO users (id) VALUES ($1), ($2)', [userA, userB]);
  await pool.query('INSERT INTO roles (id, name) VALUES ($1, $2)', [roleId, 'head']);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, NULL), ($1, $2, $4, NULL)',
    [userA, roleId, orgA, orgB]
  );
});

afterAll(async () => {
  await pool.end();
});

describe('copyAssignments against text-typed userId/orgId columns', () => {
  it('copies only the assignment matching a non-null orgId filter', async () => {
    const repository = createPgAdapter(pool);
    await copyAssignments(repository, { fromUserId: userA, toUserId: userB, orgId: orgA });

    const { rows } = await pool.query('SELECT org_id FROM assignments WHERE user_id = $1', [userB]);
    expect(rows).toEqual([{ org_id: orgA }]);
  });

  it('copies every assignment when orgId is omitted', async () => {
    await pool.query('DELETE FROM assignments WHERE user_id = $1', [userB]);
    const repository = createPgAdapter(pool);
    await copyAssignments(repository, { fromUserId: userA, toUserId: userB });

    const { rows } = await pool.query('SELECT org_id FROM assignments WHERE user_id = $1 ORDER BY org_id', [
      userB,
    ]);
    expect(rows).toEqual([{ org_id: orgA }, { org_id: orgB }]);
  });

  it('throws InvalidReferenceError, not a raw driver error, when toUserId does not exist', async () => {
    const repository = createPgAdapter(pool);
    const err = await copyAssignments(repository, {
      fromUserId: userA,
      toUserId: 'user_does_not_exist',
    }).catch((e: unknown) => e);
    expect(isInvalidReferenceError(err)).toBe(true);
  });
});
