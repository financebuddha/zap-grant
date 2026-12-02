import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import { check } from '@/engine/check.js';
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

async function grant(roleId: string, actions: string[], departmentId = DEPARTMENT) {
  const moduleRow = await pool.query<{ id: string }>('SELECT id FROM modules WHERE key = $1', [MODULE]);
  const moduleRowFirst = moduleRow.rows[0];
  if (!moduleRowFirst) throw new Error('module not found');
  await pool.query(
    'INSERT INTO grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4)',
    [roleId, departmentId, moduleRowFirst.id, actions]
  );
}

async function assign(userId: string, roleId: string, departmentId: string | null = DEPARTMENT) {
  await pool.query('INSERT INTO users (id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
    [userId, roleId, ORG, departmentId]
  );
}

describe('role inheritance: grant resolution', () => {
  it('a role with no role_parents rows behaves exactly as before (no inheritance)', async () => {
    const r = await role('plain');
    await grant(r.id, ['read']);
    const user = randomUUID();
    await assign(user, r.id);

    const allowed = await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' });
    expect(allowed.allowed).toBe(true);
    const denied = await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'write' });
    expect(denied.allowed).toBe(false);
  });

  it('a child role with no grant of its own inherits a single parent grant', async () => {
    const parent = await role('parent');
    const child = await role('child');
    await grant(parent.id, ['read']);
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const user = randomUUID();
    await assign(user, child.id);

    const result = await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' });
    expect(result.allowed).toBe(true);
  });

  it('two parents, neither overridden by the child, union their actions', async () => {
    const child = await role('child');
    const p1 = await role('p1');
    const p2 = await role('p2');
    await grant(p1.id, ['read']);
    await grant(p2.id, ['write']);
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: p1.id });
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: p2.id });

    const user = randomUUID();
    await assign(user, child.id);

    expect(
      (await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' })).allowed
    ).toBe(true);
    expect(
      (await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'write' })).allowed
    ).toBe(true);
  });

  it("a child's own grant overrides (narrows) a parent's broader grant for the same pair", async () => {
    const parent = await role('parent');
    const child = await role('child');
    await grant(parent.id, ['read', 'write', 'delete']);
    await grant(child.id, ['read']); // narrower — this is final for this (department, module)
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const user = randomUUID();
    await assign(user, child.id);

    expect(
      (await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' })).allowed
    ).toBe(true);
    // The parent's extra actions must NOT leak through — the override, confirmed by absence.
    expect(
      (await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'write' })).allowed
    ).toBe(false);
    expect(
      (await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'delete' })).allowed
    ).toBe(false);
  });

  it('a diamond graph resolves the shared grandparent once, not duplicated', async () => {
    const r = await role('r');
    const p1 = await role('p1');
    const p2 = await role('p2');
    const g = await role('g');
    await grant(g.id, ['read']);
    await admin.addRoleParent({ childRoleId: r.id, parentRoleId: p1.id });
    await admin.addRoleParent({ childRoleId: r.id, parentRoleId: p2.id });
    await admin.addRoleParent({ childRoleId: p1.id, parentRoleId: g.id });
    await admin.addRoleParent({ childRoleId: p2.id, parentRoleId: g.id });

    const user = randomUUID();
    await assign(user, r.id);

    const result = await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' });
    expect(result.allowed).toBe(true);
    if (result.allowed) {
      expect(result.scope.departmentIds).toEqual([DEPARTMENT]);
    }
  });

  it('isAdmin is not inherited: an admin parent does not make a non-admin child whole-org', async () => {
    const parent = await role('parent', true);
    const child = await role('child', false);
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const user = randomUUID();
    await assign(user, child.id, null);

    const result = await check(repository, { userId: user, orgId: ORG, module: MODULE, action: 'read' });
    expect(result.allowed).toBe(false);
  });
});
