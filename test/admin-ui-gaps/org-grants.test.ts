import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import { assignRole, removeGrant, setGrantActive, setGrants } from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import { explain } from '@/engine/explain.js';
import { ADMIN_UI_SCHEMA_MAPPING } from '@/engine/schema-mapping.js';
import { isConfigError, isInvalidReferenceError } from '@/shared/errors.js';
import { randomUUID } from 'node:crypto';
import { createWorld, type World } from '../helpers/admin-ui-world.js';

let w: World;

beforeAll(async () => {
  w = await createWorld(ADMIN_UI_SCHEMA_MAPPING);
});
afterAll(async () => {
  await w.close();
});

/** One role in one department/module, with a user assigned in two different orgs. */
async function scenario() {
  const [orgA, orgB] = [await w.org('A-' + randomUUID()), await w.org('B-' + randomUUID())];
  const departmentId = await w.dept();
  const mod = await w.mod();
  const roleId = await w.role();
  const userId = await w.user();
  await assignRole(w.repository, { userId, roleId, orgId: orgA, departmentId });
  await assignRole(w.repository, { userId, roleId, orgId: orgB, departmentId });
  const key = { roleId, departmentId, moduleId: mod.id };
  const can = async (orgId: string, action: string) =>
    (await check(w.repository, { userId, orgId, module: mod.key, action })).allowed;
  const why = (orgId: string, action: string) =>
    explain(w.repository, { userId, orgId, module: mod.key, action });
  return { orgA, orgB, departmentId, mod, roleId, userId, key, can, why };
}

describe('org-aware grants (mapped)', () => {
  it('an org-specific grant takes precedence over the org-less one in its org, and replaces it', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read', 'update'] }); // org-less
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA });

    expect(await s.can(s.orgA, 'read')).toBe(true);
    expect(await s.can(s.orgA, 'update')).toBe(false); // not a union: the org row wins
    expect(await s.why(s.orgA, 'update')).toEqual({ allowed: false, reason: 'action_not_granted' });
  });

  it('the org-less grant still applies in other orgs', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read', 'update'] });
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA });
    expect(await s.can(s.orgB, 'update')).toBe(true);
  });

  it('with neither an org-specific grant for the org nor an org-less one, access is denied', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA });
    expect(await s.can(s.orgA, 'read')).toBe(true);
    expect(await s.can(s.orgB, 'read')).toBe(false);
    expect(await s.why(s.orgB, 'read')).toEqual({ allowed: false, reason: 'no_grant_for_role_department' });
  });

  it('org-specific grants close a role against inheritance only in their own org', async () => {
    const s = await scenario();
    const parent = await w.role();
    await setGrants(w.repository, { ...s.key, roleId: parent, actions: ['read', 'update'] }); // org-less parent
    await w.admin.addRoleParent({ childRoleId: s.roleId, parentRoleId: parent });
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA }); // child, org A only

    expect(await s.can(s.orgA, 'update')).toBe(false); // child is closed in A
    expect(await s.can(s.orgA, 'read')).toBe(true);
    expect(await s.can(s.orgB, 'update')).toBe(true); // in B the child has no candidate -> inherits
  });

  it('a parent can supply an org-specific grant of its own through inheritance', async () => {
    const s = await scenario();
    const parent = await w.role();
    await w.admin.addRoleParent({ childRoleId: s.roleId, parentRoleId: parent });
    await setGrants(w.repository, { ...s.key, roleId: parent, actions: ['read'], orgId: s.orgA });
    expect(await s.can(s.orgA, 'read')).toBe(true);
    expect(await s.can(s.orgB, 'read')).toBe(false);
  });

  it('an inactive org-specific grant overrides an active org-less grant in its org only', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read'] });
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA });
    await setGrantActive(w.repository, { ...s.key, orgId: s.orgA, active: false });

    expect(await s.can(s.orgA, 'read')).toBe(false);
    expect(await s.why(s.orgA, 'read')).toEqual({ allowed: false, reason: 'action_not_granted' });
    expect(await s.can(s.orgB, 'read')).toBe(true);

    await setGrantActive(w.repository, { ...s.key, orgId: s.orgA, active: true });
    expect(await s.can(s.orgA, 'read')).toBe(true);
  });

  it('setGrants with an orgId upserts one row per org; the org-less row is a single row too', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read'] });
    await setGrants(w.repository, { ...s.key, actions: ['read', 'update'] });
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA });
    await setGrants(w.repository, { ...s.key, actions: ['delete'], orgId: s.orgA });
    const { rows } = await w.pool.query<{ org_id: string | null; actions: string[] }>(
      'SELECT org_id, actions FROM grants WHERE role_id = $1 ORDER BY org_id NULLS FIRST',
      [s.roleId]
    );
    expect(rows).toEqual([
      { org_id: null, actions: ['read', 'update'] },
      { org_id: s.orgA, actions: ['delete'] },
    ]);
  });

  it('removeGrant and setGrantActive target the org-specific row when orgId is given, else the org-less row', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read'] });
    await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: s.orgA });

    // no orgId -> org-less only
    expect(await setGrantActive(w.repository, { ...s.key, active: false })).toBe(true);
    expect(await s.can(s.orgB, 'read')).toBe(false);
    expect(await s.can(s.orgA, 'read')).toBe(true);
    await setGrantActive(w.repository, { ...s.key, active: true });

    // orgId -> that org's row only; then the org-less one applies in A again
    expect(await removeGrant(w.repository, { ...s.key, orgId: s.orgA })).toBe(true);
    expect(await removeGrant(w.repository, { ...s.key, orgId: s.orgA })).toBe(false);
    expect(await s.can(s.orgA, 'read')).toBe(true); // org-less fallback
    expect(await removeGrant(w.repository, s.key)).toBe(true);
    expect(await s.can(s.orgA, 'read')).toBe(false);
  });

  it('a missing orgId references throws InvalidReferenceError naming orgId', async () => {
    const s = await scenario();
    const err = await setGrants(w.repository, { ...s.key, actions: ['read'], orgId: randomUUID() }).catch(
      (e: unknown) => e
    );
    expect(isInvalidReferenceError(err)).toBe(true);
    expect((err as { field: string }).field).toBe('orgId');
  });

  it('listGrants carries orgId and orgName (null when org-less)', async () => {
    const s = await scenario();
    await setGrants(w.repository, { ...s.key, actions: ['read'] });
    await setGrants(w.repository, { ...s.key, actions: ['update'], orgId: s.orgA });
    const rows = (await w.admin.listGrants()).filter((g) => g.roleId === s.roleId);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ orgId: null, orgName: null, actions: ['read'] });
    expect(rows[1]).toMatchObject({ orgId: s.orgA, actions: ['update'] });
    expect(rows[1]?.orgName).toMatch(/^A-/);
  });
});

describe('org-aware grants (unmapped adapter)', () => {
  it('rejects an orgId with ConfigError naming schemaMapping.grants.orgId', async () => {
    const s = await scenario();
    const repo = createPgAdapter(w.pool);
    for (const call of [
      () => repo.setGrants({ ...s.key, actions: ['read'], orgId: s.orgA }),
      () => repo.removeGrant({ ...s.key, orgId: s.orgA }),
      () => repo.setGrantActive({ ...s.key, orgId: s.orgA, active: false }),
    ]) {
      const err = await call().catch((e: unknown) => e);
      expect(isConfigError(err)).toBe(true);
    }
    const err = await repo.setGrants({ ...s.key, actions: ['read'], orgId: s.orgA }).catch((e: unknown) => e);
    expect((err as { field: string }).field).toBe('schemaMapping.grants.orgId');
  });

  it('an explicit null orgId is the same as none, and listGrants reports orgId null', async () => {
    const s = await scenario();
    const repo = createPgAdapter(w.pool);
    await repo.setGrants({ ...s.key, actions: ['read'], orgId: null });
    expect(
      (await check(repo, { userId: s.userId, orgId: s.orgA, module: s.mod.key, action: 'read' })).allowed
    ).toBe(true);
    const row = (await createPgAdminRepository(w.pool).listGrants()).find((g) => g.roleId === s.roleId);
    expect(row).toMatchObject({ orgId: null, orgName: null });
  });
});
