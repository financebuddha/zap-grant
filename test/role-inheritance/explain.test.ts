import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import { explain } from '@/engine/explain.js';
import { freshTestPool, testSchemaMapping } from '../helpers/test-db.js';

let pool: pg.Pool;
let repository: AccessRepository;
let admin: AdminRepository;

const ORG = randomUUID();
const MODULE = 'digital_marketing';
const DEPARTMENT = randomUUID();

beforeAll(async () => {
  pool = await freshTestPool();
  repository = createPgAdapter(pool, testSchemaMapping());
  admin = createPgAdminRepository(pool, testSchemaMapping());
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Acme']);
  await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [DEPARTMENT, 'tech']);
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [randomUUID(), MODULE]);
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM assignments');
  await pool.query('DELETE FROM grants');
  await pool.query('DELETE FROM role_parents');
  await pool.query('DELETE FROM roles');
});

async function role(name: string, isAdmin = false) {
  return admin.createRole(name, isAdmin);
}

async function grant(roleId: string, actions: string[]) {
  const moduleRow = await pool.query<{ id: string }>('SELECT id FROM modules WHERE key = $1', [MODULE]);
  const moduleRowFirst = moduleRow.rows[0];
  if (!moduleRowFirst) throw new Error('module not found');
  await pool.query(
    'INSERT INTO grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4)',
    [roleId, DEPARTMENT, moduleRowFirst.id, actions]
  );
}

async function assign(userId: string, roleId: string) {
  await pool.query('INSERT INTO users (id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
    [userId, roleId, ORG, DEPARTMENT]
  );
}

describe('role inheritance: explain', () => {
  it('allows (not no_grant_for_role_department) when the only path to a grant is through a parent', async () => {
    const parent = await role('parent');
    const child = await role('child');
    await grant(parent.id, ['read']);
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const user = randomUUID();
    await assign(user, child.id);

    const result = await explain(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' });
    expect(result.allowed).toBe(true);
  });

  it('still reports no_grant_for_role_department when no role in the reachable graph has a grant', async () => {
    const parent = await role('parent');
    const child = await role('child');
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const user = randomUUID();
    await assign(user, child.id);

    const result = await explain(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' });
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe('no_grant_for_role_department');
    }
  });

  it('reports action_not_granted when an inherited grant exists but lacks the action', async () => {
    const parent = await role('parent');
    const child = await role('child');
    await grant(parent.id, ['read']);
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const user = randomUUID();
    await assign(user, child.id);

    const result = await explain(repository, { userId: user, orgId: ORG, module: MODULE, action: 'write' });
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe('action_not_granted');
    }
  });
});
