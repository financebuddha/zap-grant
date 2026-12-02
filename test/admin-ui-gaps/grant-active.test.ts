import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import { assignRole, setGrantActive, setGrants } from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import { explain } from '@/engine/explain.js';
import { ADMIN_UI_SCHEMA_MAPPING } from '@/engine/schema-mapping.js';
import { isConfigError } from '@/shared/errors.js';
import { createWorld, type World } from '../helpers/admin-ui-world.js';

let w: World;

beforeAll(async () => {
  w = await createWorld(ADMIN_UI_SCHEMA_MAPPING);
});
afterAll(async () => {
  await w.close();
});

async function scenario(actions = ['read']) {
  const orgId = await w.org();
  const departmentId = await w.dept();
  const mod = await w.mod();
  const roleId = await w.role();
  const userId = await w.user();
  await setGrants(w.repository, { roleId, departmentId, moduleId: mod.id, actions });
  await assignRole(w.repository, { userId, roleId, orgId, departmentId });
  const input = { userId, orgId, module: mod.key, action: 'read' };
  const key = { roleId, departmentId, moduleId: mod.id };
  return { orgId, departmentId, mod, roleId, userId, input, key };
}

describe('grant active flag (mapped)', () => {
  it('new grants are active and listGrants reports it', async () => {
    const s = await scenario();
    const row = (await w.admin.listGrants()).find((g) => g.roleId === s.roleId);
    expect(row).toMatchObject({ active: true, orgId: null, orgName: null, actions: ['read'] });
  });

  it('an inactive grant denies, explain says action_not_granted, and re-activating restores access', async () => {
    const s = await scenario();
    expect((await check(w.repository, s.input)).allowed).toBe(true);

    expect(await setGrantActive(w.repository, { ...s.key, active: false })).toBe(true);
    expect(await check(w.repository, s.input)).toEqual({ allowed: false });
    expect(await explain(w.repository, s.input)).toEqual({ allowed: false, reason: 'action_not_granted' });
    expect((await w.admin.listGrants()).find((g) => g.roleId === s.roleId)?.active).toBe(false);

    expect(await setGrantActive(w.repository, { ...s.key, active: true })).toBe(true);
    expect((await check(w.repository, s.input)).allowed).toBe(true);
    expect((await explain(w.repository, s.input)).allowed).toBe(true);
  });

  it('returns false when no grant matches', async () => {
    const s = await scenario();
    const other = await w.mod();
    expect(await setGrantActive(w.repository, { ...s.key, moduleId: other.id, active: false })).toBe(false);
  });

  it('an inactive grant still blocks inheritance from a parent', async () => {
    const s = await scenario(['read']);
    // child role has its own grant for the same pair; the parent's active grant must not leak through
    const child = await w.role();
    const userId = await w.user();
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: s.roleId });
    await setGrants(w.repository, { ...s.key, roleId: child, actions: ['update'] });
    await assignRole(w.repository, { userId, roleId: child, orgId: s.orgId, departmentId: s.departmentId });
    const input = { userId, orgId: s.orgId, module: s.mod.key, action: 'read' };
    expect((await check(w.repository, input)).allowed).toBe(false); // own grant is final

    await setGrantActive(w.repository, { ...s.key, roleId: child, active: false });
    expect(await check(w.repository, input)).toEqual({ allowed: false });
    expect(await explain(w.repository, input)).toEqual({ allowed: false, reason: 'action_not_granted' });
    // and with no own grant at all, inheritance does apply (control)
    await w.repository.removeGrant({ ...s.key, roleId: child });
    expect((await check(w.repository, input)).allowed).toBe(true);
  });

  it('setGrants on an existing grant leaves active untouched', async () => {
    const s = await scenario();
    await setGrantActive(w.repository, { ...s.key, active: false });
    await setGrants(w.repository, { ...s.key, actions: ['read', 'update'] });
    const row = (await w.admin.listGrants()).find((g) => g.roleId === s.roleId);
    expect(row).toMatchObject({ active: false, actions: ['read', 'update'] });
    expect(await check(w.repository, s.input)).toEqual({ allowed: false });
  });

  it('an active grant with an empty action list keeps explaining as no_grant_for_role_department', async () => {
    const s = await scenario([]);
    expect(await explain(w.repository, s.input)).toEqual({
      allowed: false,
      reason: 'no_grant_for_role_department',
    });
  });

  it('unions actions across inherited grants and ignores inactive ones in the union', async () => {
    const s = await scenario(['read']);
    const a = await w.role();
    const b = await w.role();
    const child = await w.role();
    const userId = await w.user();
    await setGrants(w.repository, { ...s.key, roleId: a, actions: ['update'] });
    await setGrants(w.repository, { ...s.key, roleId: b, actions: ['read'] });
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: a });
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: b });
    await assignRole(w.repository, { userId, roleId: child, orgId: s.orgId, departmentId: s.departmentId });
    const input = { userId, orgId: s.orgId, module: s.mod.key, action: 'read' };
    expect((await check(w.repository, input)).allowed).toBe(true);
    await setGrantActive(w.repository, { ...s.key, roleId: b, active: false });
    expect(await check(w.repository, input)).toEqual({ allowed: false });
    expect((await check(w.repository, { ...input, action: 'update' })).allowed).toBe(true);
  });
});

describe('grant active flag (unmapped adapter)', () => {
  it('setGrantActive throws ConfigError naming schemaMapping.grants.active', async () => {
    const s = await scenario();
    const err = await setGrantActive(createPgAdapter(w.pool), { ...s.key, active: false }).catch(
      (e: unknown) => e
    );
    expect(isConfigError(err)).toBe(true);
    expect((err as { field: string }).field).toBe('schemaMapping.grants.active');
  });

  it('ignores the column entirely: an inactive row still grants, listGrants says active: true', async () => {
    const s = await scenario();
    await w.pool.query('UPDATE grants SET active = false WHERE role_id = $1', [s.roleId]);
    expect((await check(createPgAdapter(w.pool), s.input)).allowed).toBe(true);
    const row = (await createPgAdminRepository(w.pool).listGrants()).find((g) => g.roleId === s.roleId);
    expect(row).toMatchObject({ active: true, orgId: null, orgName: null });
    await w.pool.query('UPDATE grants SET active = true WHERE role_id = $1', [s.roleId]);
  });
});
