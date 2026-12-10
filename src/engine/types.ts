/** An app-defined action name, e.g. 'read' | 'create' | 'update' | 'delete'. */
export type Action = string;

/** The result of an allowed access check: whether it covers the whole org, and if not, which departments. */
export interface Scope {
  orgId: string;
  wholeOrg: boolean;
  departmentIds: string[];
}

/** Input to {@link check} and {@link explain}. */
export interface CheckInput {
  userId: string;
  orgId: string;
  module: string;
  action: Action;
}

export type CheckResult = { allowed: true; scope: Scope } | { allowed: false };

/** Why a check denied, as reported by {@link explain}. */
export type ExplainReason =
  'no_assignment_in_org' | 'unknown_module' | 'no_grant_for_role_department' | 'action_not_granted';

export type ExplainResult = { allowed: true; scope: Scope } | { allowed: false; reason: ExplainReason };

/**
 * How a protected table is scoped, in terms of its own column names.
 *
 * Either `{}` (unscoped shared data, no filter) or an org column with an
 * optional department column. A department column without an org column is
 * not a valid declaration: department ids alone cannot keep a whole-org user
 * inside their own org, so {@link scopeWhere} rejects it rather than
 * filtering on less than was declared.
 */
export type TableScopeDeclaration =
  | {
      org?: undefined;
      department?: undefined;
      nullDepartmentIsShared?: undefined;
    }
  | {
      /** Column holding the org id. */
      org: string;
      /** Column holding the department id. Omit if the table has no department column. */
      department?: string;
      /** When true, a row with a null department is visible to any department-scoped user with module access, not only whole-org scope. */
      nullDepartmentIsShared?: boolean;
    };

export interface ScopeWhereResult {
  /** SQL boolean condition using the given alias and positional params starting at paramOffset. */
  sql: string;
  /** Parameter values to splice in at the offset passed to {@link scopeWhere}. */
  params: unknown[];
}
