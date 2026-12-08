import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import {
  assignRole,
  copyAssignments,
  setAssignmentActive,
  setGrants,
  setUserAssignmentsActive,
} from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import { explain } from '@/engine/explain.js';
import { ADMIN_UI_SCHEMA_MAPPING } from '@/engine/schema-mapping.js';
import { isConfigError, isDuplicateAssignmentError } from '@/shared/errors.js';
import { createWorld, type World } from '../helpers/admin-ui-world.js';

let w: World;

beforeAll(async () => {
  w = await createWorld(ADMIN_UI_SCHEMA_MAPPING);
});
afterAll(async () => {
  await w.close();
});

async function scenario() {
  const orgId = await w.org();
  const departmentId = await w.dept();
  const mod = await w.mod();
  const roleId = await w.role();
  const userId = await w.user();
  await setGrants(w.repository, { roleId, departmentId, moduleId: mod.id, actions: ['read'] });
  await assignRole(w.repository, { userId, roleId, orgId, departmentId });
  return {
    orgId,
    departmentId,
    mod,
    roleId,
    userId,
    input: { userId, orgId, module: mod.key, action: 'read' },
  };
}

async function activeOf(userId: string): Promise<boolean[]> {
  const { rows } = await w.pool.query<{ active: boolean }>(
    'SELECT active FROM assignments WHERE user_id = $1 ORDER BY created_at, role_id',
    [userId]
  );
  return rows.map((r) => r.active);
}

describe('assignment active flag (mapped)', () => {
  it('new assignments are active by default and listAssignments reports it', async () => {
    const s = await scenario();
    const rows = (await w.admin.listAssignments()).filter((r) => r.userId === s.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.active).toBe(true);
  });

  it('an inactive assignment is ignored by check and explain; reactivating restores access', async () => {
    const s = await scenario();
    const key = { userId: s.userId, roleId: s.roleId, orgId: s.orgId, departmentId: s.departmentId };
    expect((await check(w.repository, s.input)).allowed).toBe(true);

    expect(await setAssignmentActive(w.repository, { ...key, active: false })).toBe(true);
    expect(await check(w.repository, s.input)).toEqual({ allowed: false });
    expect(await explain(w.repository, s.input)).toEqual({ allowed: false, reason: 'no_assignment_in_org' });
    const listed = (await w.admin.listAssignments()).filter((r) => r.userId === s.userId);
    expect(listed[0]?.active).toBe(false);

    expect(await setAssignmentActive(w.repository, { ...key, active: true })).toBe(true);
    expect((await check(w.repository, s.input)).allowed).toBe(true);
    expect((await explain(w.repository, s.input)).allowed).toBe(true);
  });

  it('returns false when no assignment matches', async () => {
    const s = await scenario();
    const ghostRole = await w.role();
    expect(
      await setAssignmentActive(w.repository, {
        userId: s.userId,
        roleId: ghostRole,
        orgId: s.orgId,
        departmentId: s.departmentId,
        active: false,
      })
    ).toBe(false);
  });

  it('matches the department exactly, including null for a whole-org assignment', async () => {
    const orgId = await w.org();
    const adminRole = await w.role('admin-' + orgId, true);
    const mod = await w.mod();
    const userId = await w.user();
    await assignRole(w.repository, { userId, roleId: adminRole, orgId, departmentId: null });
    const input = { userId, orgId, module: mod.key, action: 'read' };
    expect((await check(w.repository, input)).allowed).toBe(true);

    await setAssignmentActive(w.repository, { userId, roleId: adminRole, orgId, active: false });
    expect(await check(w.repository, input)).toEqual({ allowed: false });
  });

  it('an inactive assignment does not pull in inherited grants through its role', async () => {
    const s = await scenario();
    const child = await w.role();
    const userId = await w.user();
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: s.roleId });
    await assignRole(w.repository, { userId, roleId: child, orgId: s.orgId, departmentId: s.departmentId });
    const input = { userId, orgId: s.orgId, module: s.mod.key, action: 'read' };
    expect((await check(w.repository, input)).allowed).toBe(true);

    await setAssignmentActive(w.repository, {
      userId,
      roleId: child,
      orgId: s.orgId,
      departmentId: s.departmentId,
      active: false,
    });
    expect(await check(w.repository, input)).toEqual({ allowed: false });
  });

  it('setUserAssignmentsActive flips every assignment, optionally limited to one org', async () => {
    const userId = await w.user();
    const [orgA, orgB, dept] = [await w.org(), await w.org(), await w.dept()];
    const [r1, r2] = [await w.role(), await w.role()];
    await assignRole(w.repository, { userId, roleId: r1, orgId: orgA, departmentId: dept });
    await assignRole(w.repository, { userId, roleId: r2, orgId: orgA, departmentId: dept });
    await assignRole(w.repository, { userId, roleId: r1, orgId: orgB, departmentId: dept });
    const bystander = await w.user();
    await assignRole(w.repository, { userId: bystander, roleId: r1, orgId: orgA, departmentId: dept });

    expect(await setUserAssignmentsActive(w.repository, { userId, orgId: orgA, active: false })).toBe(2);
    const rows = await w.pool.query<{ org_id: string; active: boolean }>(
      'SELECT org_id, active FROM assignments WHERE user_id = $1',
      [userId]
    );
    expect(rows.rows.filter((r) => r.org_id === orgA).every((r) => !r.active)).toBe(true);
    expect(rows.rows.filter((r) => r.org_id === orgB).every((r) => r.active)).toBe(true);
    expect(await activeOf(bystander)).toEqual([true]);

    expect(await setUserAssignmentsActive(w.repository, { userId, active: false })).toBe(3);
    expect((await activeOf(userId)).every((a) => !a)).toBe(true);
    expect(await setUserAssignmentsActive(w.repository, { userId, active: true })).toBe(3);
    expect((await activeOf(userId)).every((a) => a)).toBe(true);
    expect(await setUserAssignmentsActive(w.repository, { userId: await w.user(), active: false })).toBe(0);
  });

  it('assignRole on an inactive assignment throws DuplicateAssignmentError', async () => {
    const s = await scenario();
    const key = { userId: s.userId, roleId: s.roleId, orgId: s.orgId, departmentId: s.departmentId };
    await setAssignmentActive(w.repository, { ...key, active: false });
    await expect(assignRole(w.repository, key)).rejects.toSatisfy(isDuplicateAssignmentError);
  });

  it('copyAssignments copies only active source assignments, and copies are active', async () => {
    const orgId = await w.org();
    const dept = await w.dept();
    const [r1, r2] = [await w.role(), await w.role()];
    const from = await w.user();
    const to = await w.user();
    await assignRole(w.repository, { userId: from, roleId: r1, orgId, departmentId: dept });
    await assignRole(w.repository, { userId: from, roleId: r2, orgId, departmentId: dept });
    await setAssignmentActive(w.repository, {
      userId: from,
      roleId: r2,
      orgId,
      departmentId: dept,
      active: false,
    });

    await copyAssignments(w.repository, { fromUserId: from, toUserId: to });
    const { rows } = await w.pool.query<{ role_id: string; active: boolean }>(
      'SELECT role_id, active FROM assignments WHERE user_id = $1',
      [to]
    );
    expect(rows).toEqual([{ role_id: r1, active: true }]);
  });

  // The org filter used to compare both sides as text, so an org id in another letter case matched nothing:
  // "deactivate the user in this org" returned 0 and left them active, and copyAssignments copied nothing.
  describe('an org id in a different letter case (same uuid)', () => {
    it('setUserAssignmentsActive still matches, and check() denies afterwards', async () => {
      const s = await scenario();
      const upper = s.orgId.toUpperCase();
      expect(upper).not.toBe(s.orgId);

      expect(
        await setUserAssignmentsActive(w.repository, { userId: s.userId, orgId: upper, active: false })
      ).toBe(1);
      expect(await check(w.repository, s.input)).toEqual({ allowed: false });

      expect(
        await setUserAssignmentsActive(w.repository, { userId: s.userId, orgId: upper, active: true })
      ).toBe(1);
      expect((await check(w.repository, s.input)).allowed).toBe(true);
    });

    it('copyAssignments limited to that org still copies', async () => {
      const s = await scenario();
      const to = await w.user();
      await copyAssignments(w.repository, {
        fromUserId: s.userId,
        toUserId: to,
        orgId: s.orgId.toUpperCase(),
      });
      expect((await check(w.repository, { ...s.input, userId: to })).allowed).toBe(true);
    });

    it('a different org id still matches nothing', async () => {
      const s = await scenario();
      const otherOrg = await w.org();
      expect(
        await setUserAssignmentsActive(w.repository, {
          userId: s.userId,
          orgId: otherOrg.toUpperCase(),
          active: false,
        })
      ).toBe(0);
      expect((await check(w.repository, s.input)).allowed).toBe(true);
    });
  });
});

describe('assignment active flag (unmapped adapter)', () => {
  const unmapped = () => ({
    repository: createPgAdapter(w.pool),
    admin: createPgAdminRepository(w.pool),
  });

  it('setAssignmentActive and setUserAssignmentsActive throw ConfigError naming the mapping field', async () => {
    const s = await scenario();
    const { repository } = unmapped();
    const err1 = await setAssignmentActive(repository, {
      userId: s.userId,
      roleId: s.roleId,
      orgId: s.orgId,
      active: false,
    }).catch((e: unknown) => e);
    expect(isConfigError(err1)).toBe(true);
    expect((err1 as { field: string }).field).toBe('schemaMapping.assignments.active');
    const err2 = await setUserAssignmentsActive(repository, { userId: s.userId, active: false }).catch(
      (e: unknown) => e
    );
    expect(isConfigError(err2)).toBe(true);
    expect((err2 as { field: string }).field).toBe('schemaMapping.assignments.active');
  });

  it('listAssignments reports active: true and check ignores the column entirely', async () => {
    const s = await scenario();
    await w.pool.query('UPDATE assignments SET active = false WHERE user_id = $1', [s.userId]);
    const { repository, admin } = unmapped();
    // unmapped = org-unaware of the flag: behaviour is exactly what it was before the migration
    expect((await check(repository, s.input)).allowed).toBe(true);
    const rows = (await admin.listAssignments()).filter((r) => r.userId === s.userId);
    expect(rows[0]?.active).toBe(true);
    await w.pool.query('UPDATE assignments SET active = true WHERE user_id = $1', [s.userId]);
  });
});
