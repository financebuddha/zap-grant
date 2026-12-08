import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { freshTestPool } from './helpers/test-db.js';

const pool = await freshTestPool();

afterAll(async () => {
  await pool.end();
});

describe('001_init.sql', () => {
  it('creates all six library-owned tables', async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name = ANY($1)`,
      [['orgs', 'departments', 'modules', 'roles', 'grants', 'assignments']]
    );
    const names = rows.map((r) => r.table_name).sort();
    expect(names).toEqual(['assignments', 'departments', 'grants', 'modules', 'orgs', 'roles']);
  });

  it('rejects a duplicate assignment row via UNIQUE NULLS NOT DISTINCT', async () => {
    const userId = randomUUID();
    const roleId = randomUUID();
    const orgId = randomUUID();

    await pool.query('INSERT INTO users (id) VALUES ($1)', [userId]);
    await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [orgId, 'Apple']);
    await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, $3)', [roleId, 'head', false]);

    const insertDuplicate = () =>
      pool.query(
        'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, NULL)',
        [userId, roleId, orgId]
      );

    await insertDuplicate();
    await expect(insertDuplicate()).rejects.toThrow(/duplicate key value/i);
  });
});
