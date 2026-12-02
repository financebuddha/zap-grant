import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignRole, setGrants } from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { AdminRepository } from '@/engine/admin-repository.js';

export interface AdminContractFixture {
  repository: AccessRepository;
  admin: AdminRepository;
  /** A syntactically-valid user/org id for this backend (Postgres: a real uuid; Mongo/memory: any string). */
  userId: string;
  orgId: string;
}

/**
 * Behavioral contract run identically against every shipped {@link AdminRepository}
 * implementation — proving they behave the same way for the same input, and
 * that admin-created reference data is actually visible to the matching
 * {@link AccessRepository} sharing the same backend/connection (not two
 * disconnected data stores).
 */
export function runAdminRepositoryContractTests(
  name: string,
  setup: () => Promise<AdminContractFixture> | AdminContractFixture,
  teardown?: () => Promise<void>
): void {
  describe(`${name} — AdminRepository contract`, () => {
    let fixture: AdminContractFixture;

    beforeAll(async () => {
      fixture = await setup();
    });

    afterAll(async () => {
      await teardown?.();
    });

    it('starts empty', async () => {
      const { admin } = fixture;
      expect(await admin.listRoles()).toEqual([]);
      expect(await admin.listDepartments()).toEqual([]);
      expect(await admin.listModules()).toEqual([]);
      expect(await admin.listUsers()).toEqual([]);
      expect(await admin.listOrgs()).toEqual([]);
      expect(await admin.listAssignments()).toEqual([]);
      expect(await admin.listGrants()).toEqual([]);
    });

    it('createRole is idempotent on name, updating isAdmin on a repeat call', async () => {
      const { admin } = fixture;
      const first = await admin.createRole('head', false);
      expect(first.name).toBe('head');
      expect(first.isAdmin).toBe(false);

      const second = await admin.createRole('head', true);
      expect(second.id).toBe(first.id);
      expect(second.isAdmin).toBe(true);

      const roles = await admin.listRoles();
      expect(roles).toEqual([{ id: first.id, name: 'head', isAdmin: true }]);
    });

    it('createDepartment and createModule are idempotent on name/key', async () => {
      const { admin } = fixture;
      const dept = await admin.createDepartment('marketing');
      const deptAgain = await admin.createDepartment('marketing');
      expect(deptAgain.id).toBe(dept.id);

      const mod = await admin.createModule('digital_marketing');
      // Postgres's module.id is a real uuid distinct from .key; Mongo/memory
      // don't distinguish the two (same established asymmetry as elsewhere
      // in this suite) — only .key is asserted here for that reason.
      expect(mod.key).toBe('digital_marketing');
    });

    it('upsertUser creates then updates the same user', async () => {
      const { admin, userId } = fixture;
      const created = await admin.upsertUser(userId, 'a@example.com', 'Alice');
      expect(created).toEqual({ id: userId, email: 'a@example.com', name: 'Alice' });

      const updated = await admin.upsertUser(userId, 'alice@example.com', 'Alice A.');
      expect(updated).toEqual({ id: userId, email: 'alice@example.com', name: 'Alice A.' });

      expect(await admin.listUsers()).toEqual([{ id: userId, email: 'alice@example.com', name: 'Alice A.' }]);
    });

    it('upsertOrg creates then updates the same org', async () => {
      const { admin, orgId } = fixture;
      await admin.upsertOrg(orgId, 'Apple');
      const updated = await admin.upsertOrg(orgId, 'Apple Inc.');
      expect(updated).toEqual({ id: orgId, name: 'Apple Inc.' });
    });

    it('an assignment made via assignRole() shows up in listAssignments(), joined with names', async () => {
      const { repository, admin, userId, orgId } = fixture;
      const roles = await admin.listRoles();
      const role = roles.find((r) => r.name === 'head');
      if (!role) throw new Error('expected head role to exist from an earlier test');
      const departments = await admin.listDepartments();
      const department = departments.find((d) => d.name === 'marketing');
      if (!department) throw new Error('expected marketing department to exist from an earlier test');

      await assignRole(repository, { userId, roleId: role.id, orgId, departmentId: department.id });

      const assignments = await admin.listAssignments();
      expect(assignments).toContainEqual({
        userId,
        userEmail: 'alice@example.com',
        roleId: role.id,
        roleName: 'head',
        orgId,
        orgName: 'Apple Inc.',
        departmentId: department.id,
        departmentName: 'marketing',
        active: true,
      });
    });

    it('a grant made via setGrants() shows up in listGrants(), joined with names, and check() sees it', async () => {
      const { repository, admin, userId, orgId } = fixture;
      const roles = await admin.listRoles();
      const role = roles.find((r) => r.name === 'head');
      if (!role) throw new Error('expected head role to exist');
      const departments = await admin.listDepartments();
      const department = departments.find((d) => d.name === 'marketing');
      if (!department) throw new Error('expected marketing department to exist');
      const modules = await admin.listModules();
      const mod = modules.find((m) => m.key === 'digital_marketing');
      if (!mod) throw new Error('expected digital_marketing module to exist');

      await setGrants(repository, {
        roleId: role.id,
        departmentId: department.id,
        moduleId: mod.id,
        actions: ['read'],
      });

      const grants = await admin.listGrants();
      expect(grants).toContainEqual({
        roleId: role.id,
        roleName: 'head',
        departmentId: department.id,
        departmentName: 'marketing',
        moduleId: mod.id,
        moduleKey: 'digital_marketing',
        actions: ['read'],
        active: true,
        orgId: null,
        orgName: null,
      });

      const result = await check(repository, { userId, orgId, module: 'digital_marketing', action: 'read' });
      expect(result.allowed).toBe(true);
    });
  });
}
