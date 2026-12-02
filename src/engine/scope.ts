import type { Scope, TableScopeDeclaration, ScopeWhereResult } from '@/engine/types.js';

/**
 * Builds the row-filter condition for a protected table from its scoping
 * declaration and the user's {@link Scope}. Column names come only from
 * `decl` (compile-time constants an app wrote), never from request input.
 *
 * @param scope The scope returned by {@link check} or {@link enforce}.
 * @param decl How the table is scoped: org and/or department columns, or `{}` for no filter.
 * @param alias The table alias used in the surrounding query, e.g. `'r'` for `... FROM marketing_reports r`.
 * @param paramOffset The next free positional parameter index (1-based) in the surrounding query.
 * @returns A SQL boolean condition and the params to splice in at `paramOffset`.
 * @example
 * const w = scopeWhere(scope, { org: 'org_id', department: 'department_id' }, 'r', 2);
 * db.query(`SELECT * FROM marketing_reports r WHERE r.org_id = $1 AND ${w.sql}`, [otherParam, ...w.params]);
 */
export function scopeWhere(
  scope: Scope,
  decl: TableScopeDeclaration,
  alias: string,
  paramOffset: number
): ScopeWhereResult {
  if (!decl.org) {
    return { sql: 'TRUE', params: [] };
  }

  let offset = paramOffset;
  const params: unknown[] = [];

  const orgCond = `${alias}.${decl.org} = $${offset}`;
  params.push(scope.orgId);
  offset += 1;

  if (!decl.department) {
    return { sql: `(${orgCond})`, params };
  }

  if (scope.wholeOrg) {
    return { sql: `(${orgCond})`, params };
  }

  const deptCond = `${alias}.${decl.department} = ANY($${offset})`;
  params.push(scope.departmentIds);

  const deptClause = decl.nullDepartmentIsShared
    ? `(${deptCond} OR ${alias}.${decl.department} IS NULL)`
    : `(${deptCond})`;

  return { sql: `(${orgCond} AND ${deptClause})`, params };
}
