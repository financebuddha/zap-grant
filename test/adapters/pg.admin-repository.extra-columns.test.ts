import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgAdminRepository } from '@/adapters/backends/pg-admin.js';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Proves admin-repository-extensibility: a schema with its own required
 * business columns (org_code NOT NULL, dept_code NOT NULL composite-unique
 * with org_id) — previously broke upsertOrg/createDepartment outright —
 * now works via extraColumns/conflictTarget.
 */
let pool: pg.Pool;
const orgId = randomUUID();

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });
  await pool.query('DROP TABLE IF EXISTS departments2, orgs2, roles2, modules2 CASCADE');
  await pool.query(`
    CREATE TABLE orgs2 (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      org_code text NOT NULL
    )
  `);
  await pool.query(`
    CREATE TABLE departments2 (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL REFERENCES orgs2 (id),
      name text NOT NULL,
      dept_code text NOT NULL,
      UNIQUE (org_id, dept_code)
    )
  `);
  await pool.query(`
    CREATE TABLE roles2 (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL REFERENCES orgs2 (id),
      name text NOT NULL,
      is_admin boolean NOT NULL DEFAULT false,
      UNIQUE (org_id, name)
    )
  `);
  await pool.query(`
    CREATE TABLE modules2 (
      id uuid PRIMARY KEY,
      key text NOT NULL UNIQUE,
      display_name text NOT NULL
    )
  `);
});

afterAll(async () => {
  await pool.query('DROP TABLE IF EXISTS departments2, orgs2, roles2, modules2 CASCADE');
  await pool.end();
});

describe('upsertOrg with extraColumns', () => {
  it('succeeds against a NOT NULL extra column the minimal helper would otherwise violate', async () => {
    const admin = createPgAdminRepository(pool, { orgs: { table: 'orgs2' } });
    const org = await admin.upsertOrg(orgId, 'Acme', { org_code: 'ACME' });
    expect(org).toEqual({ id: orgId, name: 'Acme' });

    const row = await pool.query('SELECT org_code FROM orgs2 WHERE id = $1', [orgId]);
    expect(row.rows[0]).toEqual({ org_code: 'ACME' });
  });

  it('rejects an invalid extra-column identifier', async () => {
    const admin = createPgAdminRepository(pool, { orgs: { table: 'orgs2' } });
    try {
      await admin.upsertOrg(randomUUID(), 'Bad', { 'bad col': 'x' });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('upsertOrg.extraColumns');
    }
  });
});

describe('createDepartment with extraColumns + conflictTarget', () => {
  it('succeeds against a composite unique constraint the default single-column conflict target would mismatch', async () => {
    const admin = createPgAdminRepository(pool, { departments: { table: 'departments2' } });
    const dept = await admin.createDepartment(
      'Marketing',
      { org_id: orgId, dept_code: 'MKT' },
      { conflictTarget: ['org_id', 'dept_code'] }
    );
    expect(dept.name).toBe('Marketing');

    // Second call with the same (org_id, dept_code) upserts in place, not a duplicate-key error.
    const dept2 = await admin.createDepartment(
      'Marketing Dept',
      { org_id: orgId, dept_code: 'MKT' },
      { conflictTarget: ['org_id', 'dept_code'] }
    );
    expect(dept2.name).toBe('Marketing Dept');

    const rows = await pool.query('SELECT dept_code FROM departments2 WHERE org_id = $1', [orgId]);
    expect(rows.rows).toHaveLength(1);
  });

  it('rejects an invalid conflictTarget identifier', async () => {
    const admin = createPgAdminRepository(pool, { departments: { table: 'departments2' } });
    try {
      await admin.createDepartment(
        'Sales',
        { org_id: orgId, dept_code: 'SAL' },
        { conflictTarget: ['org_id; DROP TABLE departments2;--'] }
      );
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('createDepartment.conflictTarget');
    }
  });
});

describe('createRole with extraColumns + conflictTarget', () => {
  it('succeeds against a per-org-unique role name the default global conflict target would mismatch', async () => {
    const admin = createPgAdminRepository(pool, { roles: { table: 'roles2' } });
    const role = await admin.createRole(
      'manager',
      false,
      { org_id: orgId },
      { conflictTarget: ['org_id', 'name'] }
    );
    expect(role).toEqual({ id: role.id, name: 'manager', isAdmin: false });

    // Same name, same org: upserts in place rather than violating a global unique constraint.
    const roleAgain = await admin.createRole(
      'manager',
      true,
      { org_id: orgId },
      { conflictTarget: ['org_id', 'name'] }
    );
    expect(roleAgain.isAdmin).toBe(true);

    const rows = await pool.query('SELECT name FROM roles2 WHERE org_id = $1', [orgId]);
    expect(rows.rows).toHaveLength(1);
  });
});

describe('createModule with extraColumns', () => {
  it('succeeds against a NOT NULL extra column the minimal helper would otherwise violate', async () => {
    const admin = createPgAdminRepository(pool, { modules: { table: 'modules2' } });
    const module = await admin.createModule('billing', { display_name: 'Billing' });
    expect(module).toEqual({ id: module.id, key: 'billing' });

    const row = await pool.query('SELECT display_name FROM modules2 WHERE key = $1', ['billing']);
    expect(row.rows[0]).toEqual({ display_name: 'Billing' });
  });
});
