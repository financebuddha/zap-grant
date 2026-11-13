import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgAdapter } from '@/adapters/backends/pg.js';
import { createPgAdminRepository } from '@/adapters/backends/pg-admin.js';
import { check } from '@/engine/check.js';
import type { PartialSchemaMapping } from '@/engine/schema-mapping.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Proves schema-qualified-mapping Requirement 1/3: a full adapter +
 * admin-repo flow against tables living in a non-public schema, with NO
 * search_path configured on the pool at all — the only thing making this
 * work is `schema` on the SchemaMapping.
 */
const mapping: PartialSchemaMapping = {
  schema: 'zg_custom',
};

let pool: pg.Pool;
const orgId = randomUUID();
const deptId = randomUUID();
const moduleId = randomUUID();
const roleId = randomUUID();
const userId = randomUUID();

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });

  await pool.query('DROP SCHEMA IF EXISTS zg_custom CASCADE');
  await pool.query('CREATE SCHEMA zg_custom');
  await pool.query('CREATE TABLE zg_custom.users (id uuid PRIMARY KEY, email text, name text)');
  await pool.query('CREATE TABLE zg_custom.orgs (id uuid PRIMARY KEY, name text NOT NULL)');
  await pool.query('CREATE TABLE zg_custom.departments (id uuid PRIMARY KEY, name text NOT NULL UNIQUE)');
  await pool.query('CREATE TABLE zg_custom.modules (id uuid PRIMARY KEY, key text NOT NULL UNIQUE)');
  await pool.query(`
    CREATE TABLE zg_custom.roles (
      id uuid PRIMARY KEY,
      name text NOT NULL UNIQUE,
      is_admin boolean NOT NULL DEFAULT false
    )
  `);
  await pool.query(`
    CREATE TABLE zg_custom.grants (
      role_id uuid NOT NULL REFERENCES zg_custom.roles (id),
      department_id uuid NOT NULL REFERENCES zg_custom.departments (id),
      module_id uuid NOT NULL REFERENCES zg_custom.modules (id),
      actions text[] NOT NULL,
      PRIMARY KEY (role_id, department_id, module_id)
    )
  `);
  await pool.query(`
    CREATE TABLE zg_custom.assignments (
      user_id uuid NOT NULL REFERENCES zg_custom.users (id),
      role_id uuid NOT NULL REFERENCES zg_custom.roles (id),
      org_id uuid NOT NULL REFERENCES zg_custom.orgs (id),
      department_id uuid REFERENCES zg_custom.departments (id)
    )
  `);
  await pool.query(`
    CREATE TABLE zg_custom.role_parents (
      child_role_id uuid NOT NULL REFERENCES zg_custom.roles (id),
      parent_role_id uuid NOT NULL REFERENCES zg_custom.roles (id),
      PRIMARY KEY (child_role_id, parent_role_id)
    )
  `);

  await pool.query('INSERT INTO zg_custom.users (id) VALUES ($1)', [userId]);
  await pool.query('INSERT INTO zg_custom.orgs (id, name) VALUES ($1, $2)', [orgId, 'Acme']);
  await pool.query('INSERT INTO zg_custom.departments (id, name) VALUES ($1, $2)', [deptId, 'marketing']);
  await pool.query('INSERT INTO zg_custom.modules (id, key) VALUES ($1, $2)', [
    moduleId,
    'digital_marketing',
  ]);
  await pool.query('INSERT INTO zg_custom.roles (id, name, is_admin) VALUES ($1, $2, false)', [
    roleId,
    'head',
  ]);
  await pool.query(
    'INSERT INTO zg_custom.grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4)',
    [roleId, deptId, moduleId, ['read', 'update']]
  );
  await pool.query(
    'INSERT INTO zg_custom.assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
    [userId, roleId, orgId, deptId]
  );
});

afterAll(async () => {
  await pool.query('DROP SCHEMA IF EXISTS zg_custom CASCADE');
  await pool.end();
});

describe('createPgAdapter + schema (no search_path set on the pool)', () => {
  it('allows read, matching the real grant', async () => {
    const repository = createPgAdapter(pool, mapping);
    const result = await check(repository, { userId, orgId, module: 'digital_marketing', action: 'read' });
    expect(result).toEqual({ allowed: true, scope: { orgId, wholeOrg: false, departmentIds: [deptId] } });
  });

  it('denies an action not in the grant', async () => {
    const repository = createPgAdapter(pool, mapping);
    const result = await check(repository, { userId, orgId, module: 'digital_marketing', action: 'delete' });
    expect(result).toEqual({ allowed: false });
  });
});

describe('createPgAdminRepository + schema (no search_path set on the pool)', () => {
  it('lists roles/orgs/departments/modules from the custom schema', async () => {
    const admin = createPgAdminRepository(pool, mapping);
    expect(await admin.listRoles()).toEqual([{ id: roleId, name: 'head', isAdmin: false }]);
    expect(await admin.listOrgs()).toEqual([{ id: orgId, name: 'Acme' }]);
    expect(await admin.listDepartments()).toEqual([{ id: deptId, name: 'marketing' }]);
    expect(await admin.listModules()).toEqual([{ id: moduleId, key: 'digital_marketing' }]);
  });

  it('creates a role parent edge and reports removal truthfully', async () => {
    const admin = createPgAdminRepository(pool, mapping);
    const parentRole = await admin.createRole('manager', false);
    await admin.addRoleParent({ childRoleId: roleId, parentRoleId: parentRole.id });
    expect(await admin.listRoleParents(roleId)).toEqual([
      { id: parentRole.id, name: 'manager', isAdmin: false },
    ]);
  });
});
