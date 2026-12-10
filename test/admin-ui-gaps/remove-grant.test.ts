import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { check } from '@/engine/check.js';
import { explain } from '@/engine/explain.js';
import { removeGrant, setGrants, assignRole } from '@/admin/admin.js';
import { createWorld, type World } from '../helpers/admin-ui-world.js';

let w: World;

beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

async function scenario() {
  const [orgId, departmentId, mod, roleId, userId] = [
    await w.org(),
    await w.dept(),
    await w.mod(),
    await w.role(),
    await w.user(),
  ];
  await setGrants(w.repository, { roleId, departmentId, moduleId: mod.id, actions: ['read'] });
  await assignRole(w.repository, { userId, roleId, orgId, departmentId });
  const input = { userId, orgId, module: mod.key, action: 'read' };
  return { orgId, departmentId, mod, roleId, userId, input };
}

describe('removeGrant (org-less)', () => {
  it('deletes an existing grant and returns true, then false when nothing is left', async () => {
    const s = await scenario();
    const key = { roleId: s.roleId, departmentId: s.departmentId, moduleId: s.mod.id };

    expect(await removeGrant(w.repository, key)).toBe(true);
    const left = await w.pool.query('SELECT 1 FROM grants WHERE role_id = $1', [s.roleId]);
    expect(left.rowCount).toBe(0);
    expect(await removeGrant(w.repository, key)).toBe(false);
  });

  it('makes check deny and explain report no_grant_for_role_department', async () => {
    const s = await scenario();
    expect((await check(w.repository, s.input)).allowed).toBe(true);

    await removeGrant(w.repository, {
      roleId: s.roleId,
      departmentId: s.departmentId,
      moduleId: s.mod.id,
    });

    expect(await check(w.repository, s.input)).toEqual({ allowed: false });
    expect(await explain(w.repository, s.input)).toEqual({
      allowed: false,
      reason: 'no_grant_for_role_department',
    });
  });

  it('does not touch other roles, departments or modules', async () => {
    const s = await scenario();
    const otherMod = await w.mod();
    await setGrants(w.repository, {
      roleId: s.roleId,
      departmentId: s.departmentId,
      moduleId: otherMod.id,
      actions: ['read'],
    });
    await removeGrant(w.repository, { roleId: s.roleId, departmentId: s.departmentId, moduleId: s.mod.id });
    const rows = await w.pool.query('SELECT module_id FROM grants WHERE role_id = $1', [s.roleId]);
    expect(rows.rows).toEqual([{ module_id: otherMod.id }]);
  });

  it('leaves setGrants with an empty list unchanged: it keeps a row with no actions', async () => {
    const s = await scenario();
    await setGrants(w.repository, {
      roleId: s.roleId,
      departmentId: s.departmentId,
      moduleId: s.mod.id,
      actions: [],
    });
    const rows = await w.pool.query<{ actions: string[] }>('SELECT actions FROM grants WHERE role_id = $1', [
      s.roleId,
    ]);
    expect(rows.rows).toEqual([{ actions: [] }]);
    // existing behaviour, unchanged: the empty list grants nothing
    expect(await check(w.repository, s.input)).toEqual({ allowed: false });
  });
});
