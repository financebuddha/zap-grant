import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testDatabaseUrl } from './helpers/test-db.js';

// Applies 0000-0002, seeds rows, then applies 0003 over them (specs/admin-ui-gaps Task 3.4).
const migrationsDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const read = (name: string) => readFileSync(path.join(migrationsDir, name), 'utf8');

const pool = new pg.Pool({ connectionString: testDatabaseUrl(), max: 1 });
const ids = {
  user: randomUUID(),
  role: randomUUID(),
  dept: randomUUID(),
  mod: randomUUID(),
  org: randomUUID(),
};

beforeAll(async () => {
  await pool.query(
    'DROP TABLE IF EXISTS assignments, grants, role_parents, module_field_catalog, roles, modules, departments, orgs, users CASCADE'
  );
  await pool.query('CREATE TABLE users (id uuid PRIMARY KEY, email text, name text)');
  for (const f of ['0000_init.sql', '0001_gifted_proudstar.sql', '0002_wooden_logan.sql']) {
    await pool.query(read(f));
  }
  await pool.query('INSERT INTO users (id) VALUES ($1)', [ids.user]);
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ids.org, 'Apple']);
  await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [ids.role, 'head']);
  await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [ids.dept, 'Marketing']);
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [ids.mod, 'campaigns']);
  await pool.query('INSERT INTO grants (role_id, department_id, module_id, actions) VALUES ($1,$2,$3,$4)', [
    ids.role,
    ids.dept,
    ids.mod,
    ['read', 'update'],
  ]);
  await pool.query('INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1,$2,$3,$4)', [
    ids.user,
    ids.role,
    ids.org,
    ids.dept,
  ]);
  await pool.query(read('0003_admin_ui_gaps.sql'));
});

afterAll(async () => {
  await pool.end();
});

describe('migration 0003 over seeded 0000-0002 data', () => {
  it('keeps every row, active and org-less', async () => {
    const grants = await pool.query<{ active: boolean; org_id: string | null; actions: string[] }>(
      'SELECT active, org_id, actions FROM grants'
    );
    expect(grants.rows).toEqual([{ active: true, org_id: null, actions: ['read', 'update'] }]);
    const assignments = await pool.query<{ active: boolean }>('SELECT active FROM assignments');
    expect(assignments.rows).toEqual([{ active: true }]);
  });

  it('is re-runnable', async () => {
    await expect(pool.query(read('0003_admin_ui_gaps.sql'))).resolves.toBeDefined();
    const { rows } = await pool.query('SELECT 1 FROM grants');
    expect(rows).toHaveLength(1);
  });

  it('rejects a second org-less grant for the same pair, but allows an org-specific one', async () => {
    const insert = (orgId: string | null) =>
      pool.query(
        'INSERT INTO grants (role_id, department_id, module_id, actions, org_id) VALUES ($1,$2,$3,$4,$5)',
        [ids.role, ids.dept, ids.mod, ['read'], orgId]
      );
    await expect(insert(null)).rejects.toThrow(/duplicate key value/i);
    await expect(insert(ids.org)).resolves.toBeDefined();
    await expect(insert(ids.org)).rejects.toThrow(/duplicate key value/i);
  });

  it('enforces the foreign key on grants.org_id', async () => {
    await expect(
      pool.query(
        'INSERT INTO grants (role_id, department_id, module_id, actions, org_id) VALUES ($1,$2,$3,$4,$5)',
        [ids.role, ids.dept, ids.mod, ['read'], randomUUID()]
      )
    ).rejects.toThrow(/foreign key/i);
  });
});

describe('migration 0003 in a non-public schema', () => {
  const alt = 'zg_alt_0003';

  it('applies, and re-applies, through search_path alone', async () => {
    const client = await pool.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${alt} CASCADE`);
      await client.query(`CREATE SCHEMA ${alt}`);
      await client.query(`SET search_path TO ${alt}`);
      await client.query('CREATE TABLE orgs (id uuid PRIMARY KEY)');
      await client.query('CREATE TABLE assignments (user_id uuid)');
      await client.query(
        `CREATE TABLE grants (role_id uuid, department_id uuid, module_id uuid, actions text[],
           CONSTRAINT grants_role_id_department_id_module_id_pk PRIMARY KEY (role_id, department_id, module_id))`
      );
      await client.query(read('0003_admin_ui_gaps.sql'));
      await client.query(read('0003_admin_ui_gaps.sql'));
      const { rows } = await client.query<{ conname: string; schema: string }>(
        `SELECT conname, n.nspname AS schema FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace
         WHERE conrelid = 'grants'::regclass AND conname LIKE 'grants_%' ORDER BY conname`
      );
      expect(rows.map((r) => r.schema)).toEqual([alt, alt]);
      expect(rows.map((r) => r.conname)).toEqual([
        'grants_org_id_orgs_id_fk',
        'grants_role_id_department_id_module_id_org_id_unique',
      ]);
    } finally {
      await client.query('SET search_path TO DEFAULT');
      await client.query(`DROP SCHEMA IF EXISTS ${alt} CASCADE`);
      client.release();
    }
  });
});
