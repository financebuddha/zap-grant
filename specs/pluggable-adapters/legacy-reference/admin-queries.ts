/**
 * Every SQL string the admin (assign/revoke/copy/setGrants) surface runs is
 * built here, nowhere else. Read-path SQL (check/explain) lives in
 * `../engine/queries.ts` — a separate bounded concern.
 *
 * Table/column names come from a resolved `SchemaMapping` (Requirement 10),
 * same discipline as `engine/queries.ts`: every identifier is quoted and was
 * already validated before it reaches here.
 */
import { quoteIdent } from '#engine/schema-mapping.js';
import type { SchemaMapping } from '#engine/schema-mapping.js';

/** Params, in order: $1 userId, $2 roleId, $3 orgId, $4 departmentId (nullable). */
export function buildAssignRoleQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  return `
INSERT INTO ${q(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
VALUES ($1, $2, $3, $4)
`;
}

/** Params, in order: $1 userId, $2 roleId, $3 orgId, $4 departmentId (nullable, matched with IS NOT DISTINCT FROM). */
export function buildRevokeRoleQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  return `
DELETE FROM ${q(a.table)}
WHERE ${q(a.userId)} = $1 AND ${q(a.roleId)} = $2 AND ${q(a.orgId)} = $3
  AND ${q(a.departmentId)} IS NOT DISTINCT FROM $4
`;
}

/** Params, in order: $1 fromUserId, $2 toUserId, $3 orgId (nullable — null copies all orgs). */
export function buildCopyAssignmentsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  return `
INSERT INTO ${q(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
SELECT $2, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)}
FROM ${q(a.table)}
WHERE ${q(a.userId)} = $1
  AND ($3::uuid IS NULL OR ${q(a.orgId)} = $3)
ON CONFLICT DO NOTHING
`;
}

/** Params, in order: $1 roleId, $2 departmentId, $3 moduleId, $4 actions (text[]). */
export function buildSetGrantsQuery(mapping: SchemaMapping): string {
  const g = mapping.grants;
  const q = quoteIdent;
  return `
INSERT INTO ${q(g.table)} (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.actions)})
VALUES ($1, $2, $3, $4)
ON CONFLICT (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)})
DO UPDATE SET ${q(g.actions)} = EXCLUDED.${q(g.actions)}
`;
}
