import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RemoveGrantInput,
  RevokeRoleInput,
  SetAssignmentActiveInput,
  SetGrantActiveInput,
  SetGrantsInput,
  SetUserAssignmentsActiveInput,
} from '@/admin/types.js';
import type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
import { matchesCheckRow } from '@/engine/repository.js';
import {
  createConfigError,
  createDuplicateAssignmentError,
  createInvalidReferenceError,
} from '@/shared/errors.js';

export interface FakeRole {
  id: string;
  name: string;
  isAdmin: boolean;
}

export interface FakeAssignment {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId: string | null;
}

export interface FakeGrant {
  roleId: string;
  departmentId: string;
  moduleKey: string;
  actions: string[];
}

export interface FakeDataset {
  roles: FakeRole[];
  assignments: FakeAssignment[];
  grants: FakeGrant[];
  modules: string[];
}

function assignmentKey(a: FakeAssignment): string {
  return `${a.userId}|${a.roleId}|${a.orgId}|${a.departmentId ?? 'null'}`;
}

/**
 * A standalone in-process {@link AccessRepository} test double — same logic
 * the library's own `pg` adapter implements against SQL, reimplemented in
 * plain JS for fast, dependency-free unit tests (not a public export of the
 * library; test-only).
 */
export class FakeAdapter implements AccessRepository {
  constructor(private readonly data: FakeDataset) {}

  private findGrant(roleId: string, departmentId: string | null, moduleKey: string): FakeGrant | undefined {
    if (departmentId === null) return undefined;
    return this.data.grants.find(
      (g) => g.roleId === roleId && g.departmentId === departmentId && g.moduleKey === moduleKey
    );
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async findCheckRows(userId: string, orgId: string, moduleKey: string, action: string): Promise<CheckRow[]> {
    if (!this.data.modules.includes(moduleKey)) return [];

    const rows: CheckRow[] = [];
    for (const a of this.data.assignments) {
      if (a.userId !== userId || a.orgId !== orgId) continue;
      const role = this.data.roles.find((r) => r.id === a.roleId);
      if (!role) continue;

      const grant = this.findGrant(a.roleId, a.departmentId, moduleKey);
      if (matchesCheckRow({ isAdmin: role.isAdmin, departmentId: a.departmentId }, grant, action)) {
        rows.push({ departmentId: a.departmentId, isAdmin: role.isAdmin });
      }
    }
    return rows;
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async findExplainRows(userId: string, orgId: string, moduleKey: string): Promise<ExplainRow[]> {
    const rows: ExplainRow[] = [];
    for (const a of this.data.assignments) {
      if (a.userId !== userId || a.orgId !== orgId) continue;
      const role = this.data.roles.find((r) => r.id === a.roleId);
      if (!role) continue;
      const grant = this.findGrant(a.roleId, a.departmentId, moduleKey);
      rows.push({ departmentId: a.departmentId, isAdmin: role.isAdmin, actions: grant?.actions ?? null });
    }
    return rows;
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async moduleExists(moduleKey: string): Promise<boolean> {
    return this.data.modules.includes(moduleKey);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async assignRole(input: AssignRoleInput): Promise<void> {
    if (!this.data.roles.some((r) => r.id === input.roleId)) {
      throw createInvalidReferenceError('roleId', input.roleId);
    }
    const next: FakeAssignment = {
      userId: input.userId,
      roleId: input.roleId,
      orgId: input.orgId,
      departmentId: input.departmentId ?? null,
    };
    if (this.data.assignments.some((a) => assignmentKey(a) === assignmentKey(next))) {
      throw createDuplicateAssignmentError(next);
    }
    this.data.assignments.push(next);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async revokeRole(input: RevokeRoleInput): Promise<boolean> {
    const departmentId = input.departmentId ?? null;
    let removed = false;
    for (let i = this.data.assignments.length - 1; i >= 0; i -= 1) {
      const a = this.data.assignments[i];
      if (
        a?.userId === input.userId &&
        a.roleId === input.roleId &&
        a.orgId === input.orgId &&
        a.departmentId === departmentId
      ) {
        this.data.assignments.splice(i, 1);
        removed = true;
      }
    }
    return removed;
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async copyAssignments(input: CopyAssignmentsInput): Promise<void> {
    const orgId = input.orgId ?? null;
    for (const a of this.data.assignments.filter(
      (a) => a.userId === input.fromUserId && (orgId === null || a.orgId === orgId)
    )) {
      const next: FakeAssignment = { ...a, userId: input.toUserId };
      if (!this.data.assignments.some((x) => assignmentKey(x) === assignmentKey(next))) {
        this.data.assignments.push(next);
      }
    }
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async setGrants(input: SetGrantsInput): Promise<void> {
    if (!this.data.roles.some((r) => r.id === input.roleId)) {
      throw createInvalidReferenceError('roleId', input.roleId);
    }
    if (!this.data.modules.includes(input.moduleId)) {
      throw createInvalidReferenceError('moduleId', input.moduleId);
    }
    const existing = this.data.grants.find(
      (g) =>
        g.roleId === input.roleId && g.departmentId === input.departmentId && g.moduleKey === input.moduleId
    );
    if (existing) {
      existing.actions = input.actions;
    } else {
      this.data.grants.push({
        roleId: input.roleId,
        departmentId: input.departmentId,
        moduleKey: input.moduleId,
        actions: input.actions,
      });
    }
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
  async removeGrant(input: RemoveGrantInput): Promise<boolean> {
    const i = this.data.grants.findIndex(
      (g) =>
        g.roleId === input.roleId && g.departmentId === input.departmentId && g.moduleKey === input.moduleId
    );
    if (i < 0) return false;
    this.data.grants.splice(i, 1);
    return true;
  }

  // The active flag is a Postgres-adapter feature (opt-in via schemaMapping); this
  // in-memory double models the unmapped adapter, which rejects it the same way.
  setAssignmentActive(_input: SetAssignmentActiveInput): Promise<boolean> {
    return Promise.reject(createConfigError('schemaMapping.assignments.active'));
  }

  setUserAssignmentsActive(_input: SetUserAssignmentsActiveInput): Promise<number> {
    return Promise.reject(createConfigError('schemaMapping.assignments.active'));
  }

  setGrantActive(_input: SetGrantActiveInput): Promise<boolean> {
    return Promise.reject(createConfigError('schemaMapping.grants.active'));
  }
}

export const ORG_APPLE = 'org-apple';
export const ORG_BANANA = 'org-banana';
export const DEPT_MARKETING = 'dept-marketing';
export const DEPT_TECH = 'dept-tech';
export const MODULE_DIGITAL_MARKETING = 'digital_marketing';
export const MODULE_UNKNOWN = 'unregistered_module';

export const ROLE_HEAD = 'role-head';
export const ROLE_TRAINEE = 'role-trainee';
export const ROLE_MEMBER = 'role-member';
export const ROLE_ADMIN = 'role-admin';

export const USER_A = 'user-a';
export const USER_B = 'user-b';
export const USER_AA = 'user-aa';
export const USER_AAA = 'user-aaa';
export const USER_X = 'user-x';
export const USER_Y = 'user-y';
export const USER_Z = 'user-z';
/** A distinct user for scenario #7, which needs assignments in two orgs — kept separate from USER_A so scenario #3 ("no assignment in Banana") stays unambiguous. */
export const USER_A7 = 'user-a7';

/** The blueprint's scenario-matrix dataset (section 6): same grants and roles for every scenario test. */
export function scenarioDataset(): FakeDataset {
  return {
    modules: [MODULE_DIGITAL_MARKETING],
    roles: [
      { id: ROLE_HEAD, name: 'head', isAdmin: false },
      { id: ROLE_TRAINEE, name: 'trainee', isAdmin: false },
      { id: ROLE_MEMBER, name: 'member', isAdmin: false },
      { id: ROLE_ADMIN, name: 'admin', isAdmin: true },
    ],
    grants: [
      {
        roleId: ROLE_HEAD,
        departmentId: DEPT_MARKETING,
        moduleKey: MODULE_DIGITAL_MARKETING,
        actions: ['read', 'create', 'update', 'delete'],
      },
      {
        roleId: ROLE_TRAINEE,
        departmentId: DEPT_MARKETING,
        moduleKey: MODULE_DIGITAL_MARKETING,
        actions: ['read'],
      },
    ],
    assignments: [
      { userId: USER_A, roleId: ROLE_HEAD, orgId: ORG_APPLE, departmentId: DEPT_MARKETING },
      { userId: USER_B, roleId: ROLE_HEAD, orgId: ORG_BANANA, departmentId: DEPT_MARKETING },
      { userId: USER_AA, roleId: ROLE_MEMBER, orgId: ORG_APPLE, departmentId: DEPT_TECH },
      { userId: USER_AAA, roleId: ROLE_TRAINEE, orgId: ORG_APPLE, departmentId: DEPT_MARKETING },
      { userId: USER_X, roleId: ROLE_ADMIN, orgId: ORG_APPLE, departmentId: null },
      { userId: USER_A7, roleId: ROLE_HEAD, orgId: ORG_APPLE, departmentId: DEPT_MARKETING },
      { userId: USER_A7, roleId: ROLE_TRAINEE, orgId: ORG_BANANA, departmentId: DEPT_MARKETING },
      { userId: USER_Y, roleId: ROLE_ADMIN, orgId: ORG_APPLE, departmentId: DEPT_MARKETING },
    ],
  };
}
