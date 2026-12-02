import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assignRole, copyAssignments, revokeRole, setGrants } from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import { explain } from '@/engine/explain.js';
import type { AccessRepository } from '@/engine/repository.js';
import {
  isDuplicateAssignmentError,
  isInvalidReferenceError,
  type DuplicateAssignmentError,
} from '@/shared/errors.js';

/**
 * Opaque IDs for the blueprint scenario matrix (docs/RBAC Blueprint.md
 * section 6), seeded by each adapter's own `setup()` in whatever ID format
 * that backend needs (UUIDs for Postgres's FK-constrained schema, arbitrary
 * strings for Mongo/memory) — the test bodies below never assume a format.
 */
export interface ContractFixtureIds {
  orgApple: string;
  orgBanana: string;
  deptMarketing: string;
  deptTech: string;
  /** The business key `check()`/`explain()` match against (Postgres: `modules.key`, a text column — distinct from `modules.id`). */
  moduleDigitalMarketing: string;
  /** The same module, but in whatever shape `setGrants`'s `moduleId` needs (Postgres: the real `modules.id` uuid, which is NOT the same value as the business key above). Identical to `moduleDigitalMarketing` on Mongo/memory, which don't distinguish id from key. */
  moduleIdDigitalMarketing: string;
  /** An unregistered module *business key* — valid shape for `check()`/`explain()`'s `module` param (matched against a text key on Postgres), not for `setGrants`'s `moduleId`. */
  moduleUnknown: string;
  /** A syntactically-valid id in whatever format the backend needs, guaranteed never seeded as a real role. */
  roleUnknown: string;
  /** A syntactically-valid *moduleId* (Postgres: a real uuid shape, since `setGrants`'s `moduleId` maps to `modules.id`, not `modules.key`), guaranteed never seeded as a real module. */
  moduleIdUnknown: string;
  roleHead: string;
  roleTrainee: string;
  roleMember: string;
  roleAdmin: string;
  userA: string;
  userB: string;
  userA7: string;
  userAA: string;
  userAAA: string;
  userX: string;
  userY: string;
  userZ: string;
  /** A user with no assignments anywhere, for the admin-ops tests to assign/revoke on without disturbing the matrix. */
  userNew: string;
}

export interface ContractFixture {
  repository: AccessRepository;
  ids: ContractFixtureIds;
}

/**
 * Runs the same behavioral contract against any {@link AccessRepository}
 * implementation, seeded with the blueprint scenario matrix. Every shipped
 * adapter (`pg`, `mongo`, `memory`) is wired into this exact suite — not
 * three independently-written test files — so "identical behavior across
 * backends" (Requirement 2.4) is an enforced property, not a hope.
 *
 * @param name Adapter name, used only in the `describe` title.
 * @param setup Seeds the backend with the blueprint matrix, returns the repository and the IDs it used.
 * @param teardown Optional cleanup (closing a pool, dropping a database, etc.), run once after all tests.
 */
export function runRepositoryContractTests(
  name: string,
  setup: () => Promise<ContractFixture>,
  teardown?: (fixture: ContractFixture) => Promise<void>
): void {
  describe(`${name} — AccessRepository contract`, () => {
    let fixture: ContractFixture;

    beforeAll(async () => {
      fixture = await setup();
    });

    afterAll(async () => {
      if (teardown) await teardown(fixture);
    });

    describe('check() — blueprint scenarios #1-10', () => {
      it('#1 head in own org: read allowed, scope marketing', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({
          allowed: true,
          scope: { orgId: ids.orgApple, wholeOrg: false, departmentIds: [ids.deptMarketing] },
        });
      });

      it('#2 same role, other org: update allowed', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userB,
          orgId: ids.orgBanana,
          module: ids.moduleDigitalMarketing,
          action: 'update',
        });
        expect(result.allowed).toBe(true);
      });

      it('#3 head asks for another org: denied, no assignment there', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userA,
          orgId: ids.orgBanana,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false });
      });

      it('#4 other department: denied, no grant for member in tech', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userAA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false });
      });

      it('#5 trainee, view only: read allowed, update denied', async () => {
        const { repository, ids } = fixture;
        const read = await check(repository, {
          userId: ids.userAAA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(read.allowed).toBe(true);
        const update = await check(repository, {
          userId: ids.userAAA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'update',
        });
        expect(update).toEqual({ allowed: false });
      });

      it('#6 org admin: whole-org scope in own org, denied in another org', async () => {
        const { repository, ids } = fixture;
        const inApple = await check(repository, {
          userId: ids.userX,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'delete',
        });
        expect(inApple).toEqual({
          allowed: true,
          scope: { orgId: ids.orgApple, wholeOrg: true, departmentIds: [] },
        });
        const inBanana = await check(repository, {
          userId: ids.userX,
          orgId: ids.orgBanana,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(inBanana).toEqual({ allowed: false });
      });

      it('#7 multiple roles in multiple orgs', async () => {
        const { repository, ids } = fixture;
        const updateApple = await check(repository, {
          userId: ids.userA7,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'update',
        });
        expect(updateApple.allowed).toBe(true);
        const updateBanana = await check(repository, {
          userId: ids.userA7,
          orgId: ids.orgBanana,
          module: ids.moduleDigitalMarketing,
          action: 'update',
        });
        expect(updateBanana).toEqual({ allowed: false });
        const readBanana = await check(repository, {
          userId: ids.userA7,
          orgId: ids.orgBanana,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(readBanana.allowed).toBe(true);
      });

      it('#8 admin role scoped to one department: denied, admin only applies org-wide', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userY,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'update',
        });
        expect(result).toEqual({ allowed: false });
      });

      it('#9 no assignments: denied', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userZ,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false });
      });

      it('#10 unknown module: denied', async () => {
        const { repository, ids } = fixture;
        const result = await check(repository, {
          userId: ids.userA,
          orgId: ids.orgApple,
          module: ids.moduleUnknown,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false });
      });
    });

    describe('explain() — every deny reason', () => {
      it('unknown_module', async () => {
        const { repository, ids } = fixture;
        const result = await explain(repository, {
          userId: ids.userA,
          orgId: ids.orgApple,
          module: ids.moduleUnknown,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false, reason: 'unknown_module' });
      });

      it('no_assignment_in_org', async () => {
        const { repository, ids } = fixture;
        const result = await explain(repository, {
          userId: ids.userZ,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false, reason: 'no_assignment_in_org' });
      });

      it('no_grant_for_role_department', async () => {
        const { repository, ids } = fixture;
        const result = await explain(repository, {
          userId: ids.userAA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({ allowed: false, reason: 'no_grant_for_role_department' });
      });

      it('action_not_granted', async () => {
        const { repository, ids } = fixture;
        const result = await explain(repository, {
          userId: ids.userAAA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'delete',
        });
        expect(result).toEqual({ allowed: false, reason: 'action_not_granted' });
      });

      it('allow carries the same scope as check()', async () => {
        const { repository, ids } = fixture;
        const result = await explain(repository, {
          userId: ids.userA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result).toEqual({
          allowed: true,
          scope: { orgId: ids.orgApple, wholeOrg: false, departmentIds: [ids.deptMarketing] },
        });
      });
    });

    describe('admin operations', () => {
      it('assignRole: a new assignment becomes visible to check()', async () => {
        const { repository, ids } = fixture;
        await assignRole(repository, {
          userId: ids.userNew,
          roleId: ids.roleHead,
          orgId: ids.orgApple,
          departmentId: ids.deptMarketing,
        });
        const result = await check(repository, {
          userId: ids.userNew,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result.allowed).toBe(true);
      });

      it('assignRole: rejects an exact duplicate with DuplicateAssignmentError naming the assignment', async () => {
        const { repository, ids } = fixture;
        let caught: unknown;
        try {
          await assignRole(repository, {
            userId: ids.userNew,
            roleId: ids.roleHead,
            orgId: ids.orgApple,
            departmentId: ids.deptMarketing,
          });
        } catch (err) {
          caught = err;
        }
        expect(isDuplicateAssignmentError(caught)).toBe(true);
        expect((caught as DuplicateAssignmentError).assignment).toEqual({
          userId: ids.userNew,
          roleId: ids.roleHead,
          orgId: ids.orgApple,
          departmentId: ids.deptMarketing,
        });
      });

      it('assignRole: rejects a nonexistent roleId with InvalidReferenceError', async () => {
        const { repository, ids } = fixture;
        await expect(
          assignRole(repository, {
            userId: ids.userNew,
            roleId: ids.roleUnknown,
            orgId: ids.orgApple,
            departmentId: ids.deptMarketing,
          })
        ).rejects.toSatisfy(isInvalidReferenceError);
      });

      it('setGrants: rejects a nonexistent roleId with InvalidReferenceError', async () => {
        const { repository, ids } = fixture;
        await expect(
          setGrants(repository, {
            roleId: ids.roleUnknown,
            departmentId: ids.deptMarketing,
            moduleId: ids.moduleIdDigitalMarketing,
            actions: ['read'],
          })
        ).rejects.toSatisfy(isInvalidReferenceError);
      });

      it('setGrants: rejects a nonexistent moduleId with InvalidReferenceError', async () => {
        const { repository, ids } = fixture;
        await expect(
          setGrants(repository, {
            roleId: ids.roleHead,
            departmentId: ids.deptMarketing,
            moduleId: ids.moduleIdUnknown,
            actions: ['read'],
          })
        ).rejects.toSatisfy(isInvalidReferenceError);
      });

      it('revokeRole: removes the assignment and returns true', async () => {
        const { repository, ids } = fixture;
        const removed = await revokeRole(repository, {
          userId: ids.userNew,
          roleId: ids.roleHead,
          orgId: ids.orgApple,
          departmentId: ids.deptMarketing,
        });
        expect(removed).toBe(true);
        const result = await check(repository, {
          userId: ids.userNew,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result.allowed).toBe(false);
      });

      it('revokeRole: returns false for an assignment that never existed, not an error', async () => {
        const { repository, ids } = fixture;
        const removed = await revokeRole(repository, {
          userId: ids.userNew,
          roleId: ids.roleHead,
          orgId: ids.orgApple,
          departmentId: ids.deptMarketing,
        });
        expect(removed).toBe(false);
      });

      it('copyAssignments: copies from an existing user, skipping duplicates', async () => {
        const { repository, ids } = fixture;
        await copyAssignments(repository, {
          fromUserId: ids.userA,
          toUserId: ids.userNew,
          orgId: ids.orgApple,
        });
        const result = await check(repository, {
          userId: ids.userNew,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result.allowed).toBe(true);
        // Re-running must not throw even though the copy now duplicates an existing assignment.
        await copyAssignments(repository, {
          fromUserId: ids.userA,
          toUserId: ids.userNew,
          orgId: ids.orgApple,
        });
      });

      it('setGrants: changes what a role can do, visible immediately', async () => {
        const { repository, ids } = fixture;
        await setGrants(repository, {
          roleId: ids.roleMember,
          departmentId: ids.deptTech,
          moduleId: ids.moduleIdDigitalMarketing,
          actions: ['read'],
        });
        const result = await check(repository, {
          userId: ids.userAA,
          orgId: ids.orgApple,
          module: ids.moduleDigitalMarketing,
          action: 'read',
        });
        expect(result.allowed).toBe(true);
      });
    });
  });
}
