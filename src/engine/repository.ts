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
 * named operations, not SQL text, so any backend can implement it. The
 * shipped implementation is `createPgAdapter` from
 * `zap-grant/adapters/backends/pg`; `test/adapters/repository.contract.ts`
 * is the behavioral contract a new implementation should pass.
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
  /**
   * Copies assignments, skipping any that would duplicate one the target user already has.
   * With `schemaMapping.assignments.active` mapped, only the source's active assignments are copied.
   */
  copyAssignments(input: CopyAssignmentsInput): Promise<void>;
  /**
   * Inserts or replaces the actions a role may perform on a module in a
   * department (in one org when `input.orgId` is given). Leaves `active` untouched.
   * @throws {ConfigError} naming `schemaMapping.grants.orgId` if `input.orgId` is given but that column is not mapped.
   * @throws {InvalidReferenceError} if `input.orgId` references a missing org (field `orgId`).
   */
  setGrants(input: SetGrantsInput): Promise<void>;
  /**
   * Deletes the grant row for (role, department, module). Returns `true` if a
   * row was removed, `false` if none existed (not an error). Afterwards `check`
   * and `explain` treat the pair as having no grant. With `input.orgId` it
   * targets the org-specific row; without it, the org-less row.
   * @throws {ConfigError} naming `schemaMapping.grants.orgId` if `input.orgId` is given but that column is not mapped.
   */
  removeGrant(input: RemoveGrantInput): Promise<boolean>;
  /**
   * Switches one assignment on or off without deleting it. Returns `true` if a
   * row matched (even if it already had that value), else `false`. Inactive
   * assignments are ignored by `check` and `explain`.
   * @throws {ConfigError} naming `schemaMapping.assignments.active` if that column is not mapped.
   */
  setAssignmentActive(input: SetAssignmentActiveInput): Promise<boolean>;
  /**
   * Switches every assignment of a user on or off (optionally limited to one
   * org), which is how "deactivate a user" is expressed without touching the
   * app-owned users table. Returns the number of assignments matched.
   * @throws {ConfigError} naming `schemaMapping.assignments.active` if that column is not mapped.
   */
  setUserAssignmentsActive(input: SetUserAssignmentsActiveInput): Promise<number>;
  /**
   * Switches one grant on or off without deleting it. An inactive grant still
   * counts as the role's own grant (it blocks inheritance and the org-less
   * fallback) but contributes no actions. Returns `true` if a row matched.
   * @throws {ConfigError} naming `schemaMapping.grants.active` if that column is not mapped,
   *   or `schemaMapping.grants.orgId` if `input.orgId` is given but that column is not mapped.
   */
  setGrantActive(input: SetGrantActiveInput): Promise<boolean>;
}

/**
 * The allow/deny predicate for one assignment row in {@link AccessRepository.findCheckRows}:
 * true if the role is a whole-org admin assigned with no department, or the
 * matching grant (if any) includes the requested action. For a backend that
 * evaluates this in application code rather than in a query (the `pg`
 * adapter encodes it in its SQL `WHERE` clause), so the formula is written
 * once, not re-derived per adapter.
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
