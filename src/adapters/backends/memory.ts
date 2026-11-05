import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';
import type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
import { matchesCheckRow } from '@/engine/repository.js';
import { DuplicateAssignmentError, InvalidReferenceError } from '@/shared/errors.js';

export interface MemoryRole {
  id: string;
  name: string;
  isAdmin: boolean;
}

export interface MemoryAssignment {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId: string | null;
}

export interface MemoryGrant {
  roleId: string;
  departmentId: string;
  moduleKey: string;
  actions: string[];
}

/** The in-memory adapter's data, mutated in place by admin operations — read it back any time to inspect current state. */
export interface MemorySeedData {
  roles?: MemoryRole[];
  assignments?: MemoryAssignment[];
  grants?: MemoryGrant[];
  modules?: string[];
}

function assignmentKey(a: MemoryAssignment): string {
  return `${a.userId}|${a.roleId}|${a.orgId}|${a.departmentId ?? 'null'}`;
}

/**
 * An in-process {@link AccessRepository} with no external dependency —
 * suitable for prototyping before a real database exists, or for tests.
 * Data lives only in the returned object for the process lifetime; nothing
 * is persisted.
 *
 * @param seed Optional starting roles/assignments/grants/modules. Mutated in place by admin operations.
 * @example
 * const repository = createMemoryAdapter({
 *   modules: ['digital_marketing'],
 *   roles: [{ id: 'role-head', name: 'head', isAdmin: false }],
 *   grants: [{ roleId: 'role-head', departmentId: 'dept-marketing', moduleKey: 'digital_marketing', actions: ['read'] }],
 *   assignments: [{ userId: 'user-a', roleId: 'role-head', orgId: 'org-apple', departmentId: 'dept-marketing' }],
 * });
 */
export function createMemoryAdapter(seed: MemorySeedData = {}): AccessRepository {
  const data = {
    roles: seed.roles ?? [],
    assignments: seed.assignments ?? [],
    grants: seed.grants ?? [],
    modules: seed.modules ?? [],
  };

  function findGrant(
    roleId: string,
    departmentId: string | null,
    moduleKey: string
  ): MemoryGrant | undefined {
    if (departmentId === null) return undefined;
    return data.grants.find(
      (g) => g.roleId === roleId && g.departmentId === departmentId && g.moduleKey === moduleKey
    );
  }

  return {
    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async findCheckRows(userId, orgId, moduleKey, action): Promise<CheckRow[]> {
      if (!data.modules.includes(moduleKey)) return [];

      const rows: CheckRow[] = [];
      for (const a of data.assignments) {
        if (a.userId !== userId || a.orgId !== orgId) continue;
        const role = data.roles.find((r) => r.id === a.roleId);
        if (!role) continue;

        const grant = findGrant(a.roleId, a.departmentId, moduleKey);
        if (matchesCheckRow({ isAdmin: role.isAdmin, departmentId: a.departmentId }, grant, action)) {
          rows.push({ departmentId: a.departmentId, isAdmin: role.isAdmin });
        }
      }
      return rows;
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async findExplainRows(userId, orgId, moduleKey): Promise<ExplainRow[]> {
      const rows: ExplainRow[] = [];
      for (const a of data.assignments) {
        if (a.userId !== userId || a.orgId !== orgId) continue;
        const role = data.roles.find((r) => r.id === a.roleId);
        if (!role) continue;
        const grant = findGrant(a.roleId, a.departmentId, moduleKey);
        rows.push({ departmentId: a.departmentId, isAdmin: role.isAdmin, actions: grant?.actions ?? null });
      }
      return rows;
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async moduleExists(moduleKey): Promise<boolean> {
      return data.modules.includes(moduleKey);
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async assignRole(input: AssignRoleInput): Promise<void> {
      if (!data.roles.some((r) => r.id === input.roleId)) {
        throw new InvalidReferenceError('roleId', input.roleId);
      }

      const next: MemoryAssignment = {
        userId: input.userId,
        roleId: input.roleId,
        orgId: input.orgId,
        departmentId: input.departmentId ?? null,
      };
      if (data.assignments.some((a) => assignmentKey(a) === assignmentKey(next))) {
        throw new DuplicateAssignmentError(next);
      }
      data.assignments.push(next);
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async revokeRole(input: RevokeRoleInput): Promise<void> {
      const departmentId = input.departmentId ?? null;
      // Mutate in place (not `data.assignments = data.assignments.filter(...)`)
      // so the array reference stays stable for anyone holding onto the
      // original seed object (e.g. the playground reuses this adapter's
      // internals and expects live mutation visibility).
      for (let i = data.assignments.length - 1; i >= 0; i -= 1) {
        const a = data.assignments[i];
        if (
          a?.userId === input.userId &&
          a.roleId === input.roleId &&
          a.orgId === input.orgId &&
          a.departmentId === departmentId
        ) {
          data.assignments.splice(i, 1);
        }
      }
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async copyAssignments(input: CopyAssignmentsInput): Promise<void> {
      const orgId = input.orgId ?? null;
      for (const a of data.assignments.filter(
        (a) => a.userId === input.fromUserId && (orgId === null || a.orgId === orgId)
      )) {
        const next: MemoryAssignment = { ...a, userId: input.toUserId };
        if (!data.assignments.some((x) => assignmentKey(x) === assignmentKey(next))) {
          data.assignments.push(next);
        }
      }
    },

    // eslint-disable-next-line @typescript-eslint/require-await -- synchronous store implementing an async interface
    async setGrants(input: SetGrantsInput): Promise<void> {
      if (!data.roles.some((r) => r.id === input.roleId)) {
        throw new InvalidReferenceError('roleId', input.roleId);
      }
      if (!data.modules.includes(input.moduleId)) {
        throw new InvalidReferenceError('moduleId', input.moduleId);
      }

      const existing = data.grants.find(
        (g) =>
          g.roleId === input.roleId && g.departmentId === input.departmentId && g.moduleKey === input.moduleId
      );
      if (existing) {
        existing.actions = input.actions;
      } else {
        data.grants.push({
          roleId: input.roleId,
          departmentId: input.departmentId,
          moduleKey: input.moduleId,
          actions: input.actions,
        });
      }
    },
  };
}
