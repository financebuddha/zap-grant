import {
  buildAssignRoleQuery,
  buildCopyAssignmentsQuery,
  buildRevokeRoleQuery,
  buildSetGrantsQuery,
} from '#admin/queries.js';
import { buildCheckQuery, buildExplainRowsQuery, buildModuleExistsQuery } from '#engine/queries.js';
import { resolveSchemaMapping } from '#engine/schema-mapping.js';
import type { PartialSchemaMapping } from '#engine/schema-mapping.js';
import type { DbAdapter } from '#shared/types.js';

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
 * An in-memory {@link DbAdapter} seeded from plain data, standing in for
 * Postgres in unit tests. Dispatches on the exact query text produced by
 * the real builder functions in `src/engine/queries.ts`/`src/admin/queries.ts`
 * for the SAME mapping the test passed to `check`/`explain`/the admin
 * functions — so it only ever exercises real, mapping-aware SQL the library
 * builds, including custom `schemaMapping` overrides.
 */
export class FakeAdapter implements DbAdapter {
  private readonly checkQuery: string;
  private readonly explainRowsQuery: string;
  private readonly moduleExistsQuery: string;
  private readonly assignRoleQuery: string;
  private readonly revokeRoleQuery: string;
  private readonly copyAssignmentsQuery: string;
  private readonly setGrantsQuery: string;

  constructor(
    private readonly data: FakeDataset,
    schemaMapping?: PartialSchemaMapping
  ) {
    const mapping = resolveSchemaMapping(schemaMapping);
    this.checkQuery = buildCheckQuery(mapping);
    this.explainRowsQuery = buildExplainRowsQuery(mapping);
    this.moduleExistsQuery = buildModuleExistsQuery(mapping);
    this.assignRoleQuery = buildAssignRoleQuery(mapping);
    this.revokeRoleQuery = buildRevokeRoleQuery(mapping);
    this.copyAssignmentsQuery = buildCopyAssignmentsQuery(mapping);
    this.setGrantsQuery = buildSetGrantsQuery(mapping);
  }

  // eslint-disable-next-line @typescript-eslint/require-await -- synchronous fake implementing an async DbAdapter
  async query<Row = Record<string, unknown>>(sql: string, params: unknown[]): Promise<Row[]> {
    switch (sql) {
      case this.checkQuery:
        return this.runCheck(params) as Row[];
      case this.explainRowsQuery:
        return this.runExplainRows(params) as Row[];
      case this.moduleExistsQuery:
        return this.runModuleExists(params) as Row[];
      case this.assignRoleQuery:
        return this.runAssign(params);
      case this.revokeRoleQuery:
        return this.runRevoke(params);
      case this.copyAssignmentsQuery:
        return this.runCopy(params);
      case this.setGrantsQuery:
        return this.runSetGrants(params);
      default:
        throw new Error(`FakeAdapter: unrecognized query:\n${sql}`);
    }
  }

  private findGrant(roleId: string, departmentId: string | null, moduleKey: string): FakeGrant | undefined {
    if (departmentId === null) return undefined;
    return this.data.grants.find(
      (g) => g.roleId === roleId && g.departmentId === departmentId && g.moduleKey === moduleKey
    );
  }

  private runCheck(params: unknown[]): { department_id: string | null; is_admin: boolean }[] {
    const [userId, orgId, moduleKey, action] = params as [string, string, string, string];
    if (!this.data.modules.includes(moduleKey)) return [];

    const rows: { department_id: string | null; is_admin: boolean }[] = [];
    for (const a of this.data.assignments) {
      if (a.userId !== userId || a.orgId !== orgId) continue;
      const role = this.data.roles.find((r) => r.id === a.roleId);
      if (!role) continue;

      const grant = this.findGrant(a.roleId, a.departmentId, moduleKey);
      const wholeOrgAdmin = role.isAdmin && a.departmentId === null;
      const actionGranted = grant?.actions.includes(action) ?? false;

      if (wholeOrgAdmin || actionGranted) {
        rows.push({ department_id: a.departmentId, is_admin: role.isAdmin });
      }
    }
    return rows;
  }

  private runExplainRows(
    params: unknown[]
  ): { department_id: string | null; is_admin: boolean; actions: string[] | null }[] {
    const [userId, orgId, moduleKey] = params as [string, string, string];
    const rows: { department_id: string | null; is_admin: boolean; actions: string[] | null }[] = [];
    for (const a of this.data.assignments) {
      if (a.userId !== userId || a.orgId !== orgId) continue;
      const role = this.data.roles.find((r) => r.id === a.roleId);
      if (!role) continue;
      const grant = this.findGrant(a.roleId, a.departmentId, moduleKey);
      rows.push({ department_id: a.departmentId, is_admin: role.isAdmin, actions: grant?.actions ?? null });
    }
    return rows;
  }

  private runModuleExists(params: unknown[]): { id: string }[] {
    const [moduleKey] = params as [string];
    return this.data.modules.includes(moduleKey) ? [{ id: moduleKey }] : [];
  }

  private runAssign(params: unknown[]): never[] {
    const [userId, roleId, orgId, departmentId] = params as [string, string, string, string | null];
    const next: FakeAssignment = { userId, roleId, orgId, departmentId };
    if (this.data.assignments.some((a) => assignmentKey(a) === assignmentKey(next))) {
      throw new Error('duplicate key value violates unique constraint');
    }
    this.data.assignments.push(next);
    return [];
  }

  private runRevoke(params: unknown[]): never[] {
    const [userId, roleId, orgId, departmentId] = params as [string, string, string, string | null];
    this.data.assignments = this.data.assignments.filter(
      (a) =>
        !(a.userId === userId && a.roleId === roleId && a.orgId === orgId && a.departmentId === departmentId)
    );
    return [];
  }

  private runCopy(params: unknown[]): never[] {
    const [fromUserId, toUserId, orgId] = params as [string, string, string | null];
    for (const a of this.data.assignments.filter(
      (a) => a.userId === fromUserId && (orgId === null || a.orgId === orgId)
    )) {
      const next: FakeAssignment = { ...a, userId: toUserId };
      if (!this.data.assignments.some((x) => assignmentKey(x) === assignmentKey(next))) {
        this.data.assignments.push(next);
      }
    }
    return [];
  }

  private runSetGrants(params: unknown[]): never[] {
    const [roleId, departmentId, moduleKey, actions] = params as [string, string, string, string[]];
    const existing = this.data.grants.find(
      (g) => g.roleId === roleId && g.departmentId === departmentId && g.moduleKey === moduleKey
    );
    if (existing) {
      existing.actions = actions;
    } else {
      this.data.grants.push({ roleId, departmentId, moduleKey, actions });
    }
    return [];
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
