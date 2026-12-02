import type { Scope, TableScopeDeclaration, ScopeWhereResult } from '@/engine/types.js';
import { createConfigError } from '@/shared/errors.js';

/**
 * Builds the row-filter condition for a protected table from its scoping
 * declaration and the user's {@link Scope}. Column names come only from
 * `decl` (compile-time constants an app wrote), never from request input.
 *
 * @param scope The scope returned by {@link check} or {@link enforce}.
 * @param decl How the table is scoped: an org column with an optional department column, or `{}` for no filter.
 * @param alias The table alias used in the surrounding query, e.g. `'r'` for `... FROM marketing_reports r`.
 * @param paramOffset The next free positional parameter index (1-based) in the surrounding query.
 * @returns A SQL boolean condition and the params to splice in at `paramOffset`.
 * @throws {ConfigError} `field: 'scopeWhere.decl.org'` when `decl` declares a
 *   department (or `nullDepartmentIsShared`) without an org column, and
 *   `'scopeWhere.decl.org'` / `'scopeWhere.decl.department'` when a declared
 *   column name is empty. Only `{}` yields an unrestricted `TRUE`.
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
  assertSupportedDeclaration(decl);

  if (decl.org === undefined) {
    return { sql: 'TRUE', params: [] };
  }

  let offset = paramOffset;
  const params: unknown[] = [];

  const orgCond = `${alias}.${decl.org} = $${offset}`;
  params.push(scope.orgId);
  offset += 1;

  if (decl.department === undefined) {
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

/**
 * Fails closed on declarations the filter cannot honour. Checked at runtime
 * as well as in the type, since declarations often come from untyped config.
 */
function assertSupportedDeclaration(decl: TableScopeDeclaration): void {
  const { org, department, nullDepartmentIsShared } = decl as {
    org?: unknown;
    department?: unknown;
    nullDepartmentIsShared?: unknown;
  };

  if (org === undefined) {
    if (department !== undefined || nullDepartmentIsShared !== undefined) {
      throw createConfigError('scopeWhere.decl.org');
    }
    return;
  }
  if (typeof org !== 'string' || org === '') {
    throw createConfigError('scopeWhere.decl.org');
  }
  if (department !== undefined && (typeof department !== 'string' || department === '')) {
    throw createConfigError('scopeWhere.decl.department');
  }
}
