import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgAdapter } from '#adapters/pg.js';
import { check } from '#engine/check.js';
import type { PartialSchemaMapping } from '#engine/schema-mapping.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Proves Requirement 10 against a REAL Postgres database with tables the
 * consumer already had under their own names — no renaming, just a mapping.
 */
const mapping: PartialSchemaMapping = {
  orgs: { table: 'companies', name: 'company_name' },
  departments: { table: 'teams' },
  modules: { table: 'feature_modules', key: 'slug' },
  roles: { table: 'user_roles', isAdmin: 'is_super_admin' },
  grants: { table: 'role_grants' },
  assignments: { table: 'role_assignments', userId: 'account_id' },
};

let pool: pg.Pool;
const orgId = randomUUID();
const deptId = randomUUID();
const moduleId = randomUUID();
const roleId = randomUUID();
const userId = randomUUID();

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });

  await pool.query(`
    DROP TABLE IF EXISTS role_assignments, role_grants, user_roles, feature_modules, teams, companies, accounts CASCADE
  `);
  await pool.query('CREATE TABLE accounts (id uuid PRIMARY KEY)');
  await pool.query('CREATE TABLE companies (id uuid PRIMARY KEY, company_name text NOT NULL)');
  await pool.query('CREATE TABLE teams (id uuid PRIMARY KEY, name text NOT NULL UNIQUE)');
  await pool.query('CREATE TABLE feature_modules (id uuid PRIMARY KEY, slug text NOT NULL UNIQUE)');
  await pool.query(`
    CREATE TABLE user_roles (
      id uuid PRIMARY KEY,
      name text NOT NULL UNIQUE,
      is_super_admin boolean NOT NULL DEFAULT false
    )
  `);
  await pool.query(`
    CREATE TABLE role_grants (
      role_id uuid NOT NULL REFERENCES user_roles (id),
      department_id uuid NOT NULL REFERENCES teams (id),
      module_id uuid NOT NULL REFERENCES feature_modules (id),
      actions text[] NOT NULL,
      PRIMARY KEY (role_id, department_id, module_id)
    )
  `);
  await pool.query(`
    CREATE TABLE role_assignments (
      account_id uuid NOT NULL REFERENCES accounts (id),
      role_id uuid NOT NULL REFERENCES user_roles (id),
      org_id uuid NOT NULL REFERENCES companies (id),
      department_id uuid REFERENCES teams (id)
    )
  `);

  await pool.query('INSERT INTO accounts (id) VALUES ($1)', [userId]);
  await pool.query('INSERT INTO companies (id, company_name) VALUES ($1, $2)', [orgId, 'Acme']);
  await pool.query('INSERT INTO teams (id, name) VALUES ($1, $2)', [deptId, 'marketing']);
  await pool.query('INSERT INTO feature_modules (id, slug) VALUES ($1, $2)', [moduleId, 'digital_marketing']);
  await pool.query('INSERT INTO user_roles (id, name, is_super_admin) VALUES ($1, $2, false)', [
    roleId,
    'head',
  ]);
  await pool.query(
    'INSERT INTO role_grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4)',
    [roleId, deptId, moduleId, ['read', 'update']]
  );
  await pool.query(
    'INSERT INTO role_assignments (account_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
    [userId, roleId, orgId, deptId]
  );
});

afterAll(async () => {
  await pool.end();
});

describe('createPgAdapter + schemaMapping against pre-existing, differently-named tables', () => {
  it('allows read, matching the real grant', async () => {
    const adapter = createPgAdapter(pool);
    const result = await check(
      adapter,
      { userId, orgId, module: 'digital_marketing', action: 'read' },
      mapping
    );
    expect(result).toEqual({ allowed: true, scope: { orgId, wholeOrg: false, departmentIds: [deptId] } });
  });

  it('denies an action not in the grant', async () => {
    const adapter = createPgAdapter(pool);
    const result = await check(
      adapter,
      { userId, orgId, module: 'digital_marketing', action: 'delete' },
      mapping
    );
    expect(result).toEqual({ allowed: false });
  });
});
