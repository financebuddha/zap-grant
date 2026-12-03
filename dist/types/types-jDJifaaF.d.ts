/** Injected logger; defaults to {@link noopLogger}. Never pass secrets or connection strings to it. */
interface Logger {
    debug(msg: string, meta?: Record<string, unknown>): void;
    warn(msg: string, meta?: Record<string, unknown>): void;
    error(msg: string, meta?: Record<string, unknown>): void;
}
declare const noopLogger: Logger;

/** An app-defined action name, e.g. 'read' | 'create' | 'update' | 'delete'. */
type Action = string;
/** The result of an allowed access check: whether it covers the whole org, and if not, which departments. */
interface Scope {
    orgId: string;
    wholeOrg: boolean;
    departmentIds: string[];
}
/** Input to {@link check} and {@link explain}. */
interface CheckInput {
    userId: string;
    orgId: string;
    module: string;
    action: Action;
}
type CheckResult = {
    allowed: true;
    scope: Scope;
} | {
    allowed: false;
};
/** Why a check denied, as reported by {@link explain}. */
type ExplainReason = 'no_assignment_in_org' | 'unknown_module' | 'no_grant_for_role_department' | 'action_not_granted';
type ExplainResult = {
    allowed: true;
    scope: Scope;
} | {
    allowed: false;
    reason: ExplainReason;
};
/**
 * How a protected table is scoped, in terms of its own column names.
 *
 * Either `{}` (unscoped shared data, no filter) or an org column with an
 * optional department column. A department column without an org column is
 * not a valid declaration: department ids alone cannot keep a whole-org user
 * inside their own org, so {@link scopeWhere} rejects it rather than
 * filtering on less than was declared.
 */
type TableScopeDeclaration = {
    org?: undefined;
    department?: undefined;
    nullDepartmentIsShared?: undefined;
} | {
    /** Column holding the org id. */
    org: string;
    /** Column holding the department id. Omit if the table has no department column. */
    department?: string;
    /** When true, a row with a null department is visible to any department-scoped user with module access, not only whole-org scope. */
    nullDepartmentIsShared?: boolean;
};
interface ScopeWhereResult {
    /** SQL boolean condition using the given alias and positional params starting at paramOffset. */
    sql: string;
    /** Parameter values to splice in at the offset passed to {@link scopeWhere}. */
    params: unknown[];
}

/**
 * The plain data an app passes into {@link enforce}. The library reads only
 * `userId` and `orgId`; it never reads headers, cookies, or sockets itself.
 */
interface EnforceContext {
    userId: string;
    orgId: string;
    [extra: string]: unknown;
}
/** Maps an app-defined endpoint key to the module/action it requires. */
type AccessMap = Record<string, [module: string, action: string]>;
interface EnforceOptions {
    logger?: Logger;
}

export { type AccessMap as A, type CheckInput as C, type ExplainResult as E, type Logger as L, type Scope as S, type TableScopeDeclaration as T, type CheckResult as a, type ScopeWhereResult as b, type EnforceOptions as c, type EnforceContext as d, type Action as e, type ExplainReason as f, noopLogger as n };
