import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';

/** One matching assignment row for {@link check}: null department means whole-org. */
export interface CheckRow {
  departmentId: string | null;
  isAdmin: boolean;
}

/** One assignment row for {@link explain}, with grant context; `actions` is null if no grant exists for that role/department/module. */
export interface ExplainRow {
  departmentId: string | null;
  isAdmin: boolean;
  actions: string[] | null;
}

/**
 * What `check()`/`explain()`/the admin functions need from a backend —
 * named operations, not SQL text, so any backend (SQL, NoSQL, in-memory)
 * can implement it. See `zap-grant/adapters/pg`, `/mongo`, `/memory` for
 * reference implementations.
 */
export interface AccessRepository {
  /** Rows for {@link check}: one per matching assignment for the given user/org/module/action. */
  findCheckRows(userId: string, orgId: string, moduleKey: string, action: string): Promise<CheckRow[]>;
  /** Every assignment row for the user/org/module, with grant context, for {@link explain} to classify a deny reason. No action filter. */
  findExplainRows(userId: string, orgId: string, moduleKey: string): Promise<ExplainRow[]>;
  moduleExists(moduleKey: string): Promise<boolean>;
  /** @throws {DuplicateAssignmentError} if this exact (user, role, org, department) assignment already exists. */
  assignRole(input: AssignRoleInput): Promise<void>;
  /** Removes the assignment if it exists. Returns `true` if a row was actually removed, `false` if no matching assignment existed (not an error). */
  revokeRole(input: RevokeRoleInput): Promise<boolean>;
  /** Copies assignments, skipping any that would duplicate one the target user already has. */
  copyAssignments(input: CopyAssignmentsInput): Promise<void>;
  /** Inserts or replaces the actions a role may perform on a module in a department. */
  setGrants(input: SetGrantsInput): Promise<void>;
}

/**
 * The allow/deny predicate for one assignment row in {@link AccessRepository.findCheckRows}:
 * true if the role is a whole-org admin assigned with no department, or the
 * matching grant (if any) includes the requested action. Shared by adapters
 * that evaluate this in application code (e.g. `memory`, `mongo`) rather
 * than encoding it in a query (e.g. `pg`'s SQL `WHERE` clause) — pulled out
 * so the formula is written once, not re-derived per adapter.
 */
export function matchesCheckRow(
  row: { isAdmin: boolean; departmentId: string | null },
  grant: { actions: string[] } | undefined,
  action: string
): boolean {
  const wholeOrgAdmin = row.isAdmin && row.departmentId === null;
  const actionGranted = grant?.actions.includes(action) ?? false;
  return wholeOrgAdmin || actionGranted;
}
