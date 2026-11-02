/**
 * Every SQL string the access-check engine runs is built here, nowhere
 * else, so the access rules can be read and pasted into psql in one place.
 * Mutation SQL (assign/revoke/copy/setGrants) lives in
 * `../admin/queries.ts` — a separate bounded concern, not read-path logic.
 *
 * Table/column names come from a resolved {@link SchemaMapping} (Requirement
 * 10) so a consumer's pre-existing tables don't need renaming. Every
 * identifier is quoted and was already validated by
 * {@link resolveSchemaMapping} before it reaches here — never raw
 * request/user input. Result columns are aliased back to the library's
 * internal names (`department_id`, `is_admin`, `actions`) regardless of the
 * mapped column names, so `check.ts`/`explain.ts`'s row-parsing stays
 * unchanged.
 */
import { quoteIdent } from './schema-mapping.js';
import type { SchemaMapping } from './schema-mapping.js';

/**
 * The access check from docs/RBAC Blueprint.md section 3.
 * Params, in order: $1 userId, $2 orgId, $3 module key, $4 action.
 *
 * Returns one row per matching assignment: `department_id` (null = whole org)
 * and `is_admin`. No rows means deny.
 */
export function buildCheckQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const r = mapping.roles;
  const m = mapping.modules;
  const g = mapping.grants;
  const q = quoteIdent;

  return `
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin
FROM ${q(a.table)} a
JOIN ${q(r.table)} r       ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${q(m.table)} m       ON m.${q(m.key)} = $3
LEFT JOIN ${q(g.table)} g  ON g.${q(g.roleId)} = a.${q(a.roleId)}
                          AND g.${q(g.departmentId)} = a.${q(a.departmentId)}
                          AND g.${q(g.moduleId)} = m.${q(m.id)}
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2
  AND ((r.${q(r.isAdmin)} AND a.${q(a.departmentId)} IS NULL) OR $4 = ANY (g.${q(g.actions)}))
`;
}

/**
 * All of the user's assignment rows in an org, with grant context, used by
 * {@link explain} to classify why a request was denied.
 * Params, in order: $1 userId, $2 orgId, $3 module key.
 */
export function buildExplainRowsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const r = mapping.roles;
  const m = mapping.modules;
  const g = mapping.grants;
  const q = quoteIdent;

  return `
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin, g.${q(g.actions)} AS actions
FROM ${q(a.table)} a
JOIN ${q(r.table)} r        ON r.${q(r.id)} = a.${q(a.roleId)}
LEFT JOIN ${q(m.table)} m   ON m.${q(m.key)} = $3
LEFT JOIN ${q(g.table)} g   ON g.${q(g.roleId)} = a.${q(a.roleId)}
                           AND g.${q(g.departmentId)} = a.${q(a.departmentId)}
                           AND g.${q(g.moduleId)} = m.${q(m.id)}
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2
`;
}

/** Params, in order: $1 moduleKey. Returns one row if the module is registered. */
export function buildModuleExistsQuery(mapping: SchemaMapping): string {
  const m = mapping.modules;
  const q = quoteIdent;
  return `SELECT ${q(m.id)} AS id FROM ${q(m.table)} WHERE ${q(m.key)} = $1`;
}
