import { createMemoryAdapter } from '@/adapters/backends/memory.js';
import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';
import type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';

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

/**
 * A thin test-only wrapper around {@link createMemoryAdapter} — same
 * in-memory `AccessRepository` the library ships, just named for backwards
 * compatibility with this test suite's existing `FakeAdapter`/`FakeDataset`
 * vocabulary. Delegates rather than reimplementing the same logic twice
 * (see specs/pluggable-adapters/tasks.md task 6.4).
 */
export class FakeAdapter implements AccessRepository {
  private readonly repository: AccessRepository;

  constructor(private readonly data: FakeDataset) {
    this.repository = createMemoryAdapter(data);
  }

  findCheckRows(userId: string, orgId: string, moduleKey: string, action: string): Promise<CheckRow[]> {
    return this.repository.findCheckRows(userId, orgId, moduleKey, action);
  }

  findExplainRows(userId: string, orgId: string, moduleKey: string): Promise<ExplainRow[]> {
    return this.repository.findExplainRows(userId, orgId, moduleKey);
  }

  moduleExists(moduleKey: string): Promise<boolean> {
    return this.repository.moduleExists(moduleKey);
  }

  assignRole(input: AssignRoleInput): Promise<void> {
    return this.repository.assignRole(input);
  }

  revokeRole(input: RevokeRoleInput): Promise<void> {
    return this.repository.revokeRole(input);
  }

  copyAssignments(input: CopyAssignmentsInput): Promise<void> {
    return this.repository.copyAssignments(input);
  }

  setGrants(input: SetGrantsInput): Promise<void> {
    return this.repository.setGrants(input);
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
