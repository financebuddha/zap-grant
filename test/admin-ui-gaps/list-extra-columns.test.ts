import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import { isConfigError } from '@/shared/errors.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

let pool: pg.Pool;
let admin: AdminRepository;
const TABLES = ['orgs4', 'departments4', 'roles4', 'modules4', 'users4'];

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });
  await pool.query(`DROP TABLE IF EXISTS ${TABLES.join(', ')} CASCADE`);
  await pool.query('CREATE TABLE orgs4 (id uuid PRIMARY KEY, name text NOT NULL, org_code text NOT NULL)');
  await pool.query(
    'CREATE TABLE departments4 (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, dept_code text NOT NULL)'
  );
  await pool.query(
    'CREATE TABLE roles4 (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, is_admin boolean NOT NULL DEFAULT false, label text)'
  );
  await pool.query(
    'CREATE TABLE modules4 (id uuid PRIMARY KEY, key text NOT NULL UNIQUE, display_name text NOT NULL, sort_order int)'
  );
  await pool.query('CREATE TABLE users4 (id uuid PRIMARY KEY, email text, name text, phone text)');
  admin = createPgAdminRepository(pool, {
    orgs: { table: 'orgs4' },
    departments: { table: 'departments4' },
    roles: { table: 'roles4' },
    modules: { table: 'modules4' },
    users: { table: 'users4' },
  });
});

afterAll(async () => {
  await pool.query(`DROP TABLE IF EXISTS ${TABLES.join(', ')} CASCADE`);
  await pool.end();
});

describe('list functions read back extra columns', () => {
  it('listModules returns display_name written through createModule', async () => {
    await admin.createModule('campaigns', { display_name: 'Campaigns', sort_order: 3 });
    const rows = await admin.listModules({ extraColumns: ['display_name', 'sort_order'] });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ key: 'campaigns', extra: { display_name: 'Campaigns', sort_order: 3 } });
  });

  it('listOrgs returns org_code written through upsertOrg', async () => {
    await admin.upsertOrg(randomUUID(), 'Acme', { org_code: 'ACME' });
    const rows = await admin.listOrgs({ extraColumns: ['org_code'] });
    expect(rows[0]).toMatchObject({ name: 'Acme', extra: { org_code: 'ACME' } });
  });

  it('listDepartments returns dept_code written through createDepartment', async () => {
    await admin.createDepartment('Ops', { dept_code: 'OPS' });
    const rows = await admin.listDepartments({ extraColumns: ['dept_code'] });
    expect(rows[0]).toMatchObject({ name: 'Ops', extra: { dept_code: 'OPS' } });
  });

  it('listRoles returns label written through createRole', async () => {
    await admin.createRole('head', false, { label: 'Head of dept' });
    const rows = await admin.listRoles({ extraColumns: ['label'] });
    expect(rows[0]).toMatchObject({ name: 'head', isAdmin: false, extra: { label: 'Head of dept' } });
  });

  it('listUsers returns phone', async () => {
    const id = randomUUID();
    await pool.query('INSERT INTO users4 (id, email, name, phone) VALUES ($1,$2,$3,$4)', [
      id,
      'a@x.test',
      'A',
      '555',
    ]);
    const rows = await admin.listUsers({ extraColumns: ['phone'] });
    expect(rows[0]).toEqual({ id, email: 'a@x.test', name: 'A', extra: { phone: '555' } });
  });

  it('a null value comes back as null, and an extra column named like a base column does not clobber it', async () => {
    await pool.query("UPDATE roles4 SET label = NULL WHERE name = 'head'");
    const [role] = await admin.listRoles({ extraColumns: ['label', 'name', 'id'] });
    expect(role?.extra).toMatchObject({ label: null });
    expect(role?.name).toBe('head');
    expect(role?.extra?.name).toBe('head');
  });

  it('duplicate names are tolerated', async () => {
    const [m] = await admin.listModules({ extraColumns: ['display_name', 'display_name'] });
    expect(Object.keys(m?.extra ?? {})).toEqual(['display_name']);
  });
});

describe('validation and the unchanged default', () => {
  it.each([
    ['listRoles', (a: AdminRepository) => a.listRoles({ extraColumns: ['bad name'] })],
    ['listDepartments', (a: AdminRepository) => a.listDepartments({ extraColumns: ['x; DROP TABLE y'] })],
    ['listModules', (a: AdminRepository) => a.listModules({ extraColumns: ['1col'] })],
    ['listUsers', (a: AdminRepository) => a.listUsers({ extraColumns: ['a-b'] })],
    ['listOrgs', (a: AdminRepository) => a.listOrgs({ extraColumns: [''] })],
  ])('%s rejects an invalid name with ConfigError naming the field', async (name, call) => {
    const err = await call(admin).catch((e: unknown) => e);
    expect(isConfigError(err)).toBe(true);
    expect((err as { field: string }).field).toContain(`${name}.extraColumns`);
  });

  it('an unknown but well-formed column surfaces the database error rather than being swallowed', async () => {
    await expect(admin.listModules({ extraColumns: ['no_such_column'] })).rejects.toThrow(/no_such_column/);
  });

  it("omitting the argument (or passing an empty list) returns exactly today's shape, with no extra key", async () => {
    for (const rows of [
      await admin.listModules(),
      await admin.listModules({}),
      await admin.listModules({ extraColumns: [] }),
    ]) {
      expect(rows[0]).toEqual({ id: expect.any(String) as string, key: 'campaigns' });
      expect(rows[0]).not.toHaveProperty('extra');
    }
    expect((await admin.listRoles())[0]).toEqual({
      id: expect.any(String) as string,
      name: 'head',
      isAdmin: false,
    });
  });
});
