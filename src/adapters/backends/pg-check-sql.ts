import { quoteIdent, quoteQualified } from '@/engine/schema-mapping.js';
import type { SchemaMapping } from '@/engine/schema-mapping.js';

// --- SQL, moved from the former src/engine/queries.ts / src/admin/queries.ts ---
// (unchanged text; see specs/pluggable-adapters/legacy-reference/ for the
// pre-redesign originals). Postgres-adapter-internal now, not library-wide.

/**
 * ` AND a.<active>` when `assignments.active` is mapped, otherwise an empty
 * string, so an unmapped adapter's SQL never mentions the column (R6.4).
 * `lead` is the text put before `AND` (a space for inline use, or a newline).
 */
function assignmentActive(mapping: SchemaMapping, lead = ' '): string {
  const active = mapping.assignments.active;
  return active ? `${lead}AND a.${quoteIdent(active)}` : '';
}

/**
 * Candidate grant rows for the assignment's org ($2): with `grants.orgId`
 * mapped, a grant is a candidate when it is org-less or belongs to that org.
 * Any candidate "closes" the role (inheritance stops there). Empty when unmapped.
 */
function candidateGrantFilter(mapping: SchemaMapping, alias = 'g'): string {
  const org = mapping.grants.orgId;
  if (!org) return '';
  const col = `${alias}.${quoteIdent(org)}`;
  return `\n            AND (${col} IS NULL OR ${col} = $2)`;
}

/**
 * The one grant row that applies to a role in org $2: a candidate, minus the
 * org-less row when an org-specific row exists for the same
 * (role, department, module). Empty when `grants.orgId` is unmapped.
 */
function effectiveGrantFilter(mapping: SchemaMapping, alias = 'g'): string {
  const g = mapping.grants;
  const org = g.orgId;
  if (!org) return '';
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  const col = `${alias}.${q(org)}`;
  return `
                      AND (${col} IS NULL OR ${col} = $2)
                      AND (${col} IS NOT NULL OR NOT EXISTS (
                            SELECT 1 FROM ${qt(g.table)} g2
                            WHERE g2.${q(g.roleId)} = ${alias}.${q(g.roleId)}
                              AND g2.${q(g.departmentId)} = ${alias}.${q(g.departmentId)}
                              AND g2.${q(g.moduleId)} = ${alias}.${q(g.moduleId)}
                              AND g2.${q(org)} = $2))`;
}

/**
 * Shared `WITH RECURSIVE` role-closure fragment for `buildCheckQuery`/
 * `buildExplainRowsQuery`, implementing the role-inheritance override rule
 * (specs/role-inheritance): starting from each matching assignment row
 * (one `frontier` seed per assignment, keyed by `origin_role_id`), a
 * role's parents are only visited if that role has no `grants` row of its
 * own for the `(department, module)` pair being resolved — a role with its
 * own grant there is "closed" and contributes without expanding further on
 * that branch. Plain `UNION` (not `UNION ALL`) collapses branches that
 * reconverge on the same role at the same depth, so a diamond-shaped graph
 * doesn't re-expand both arms independently; `depth < 50` is the
 * read-time cycle/runaway-recursion backstop, independent of the
 * write-time cycle rejection in `pg-admin.ts`'s `addRoleParent`.
 * `isAdmin`'s whole-org bypass is deliberately NOT part of this closure —
 * it's read only from the directly assigned role in the final query below,
 * never inherited (role-inheritance R3.4).
 */
export function buildRoleClosureCte(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const g = mapping.grants;
  const m = mapping.modules;
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);

  return `
frontier AS (
  SELECT a.${q(a.roleId)} AS role_id, a.${q(a.roleId)} AS origin_role_id, a.${q(a.departmentId)} AS department_id, 0 AS depth
  FROM ${qt(a.table)} a
  WHERE a.${q(a.userId)} = $1 AND a.${q(a.orgId)} = $2 AND a.${q(a.departmentId)} IS NOT NULL${assignmentActive(mapping)}

  UNION

  SELECT rp.${q(rp.parentRoleId)}, f.origin_role_id, f.department_id, f.depth + 1
  FROM frontier f
  JOIN ${qt(rp.table)} rp ON rp.${q(rp.childRoleId)} = f.role_id
  WHERE NOT EXISTS (
          SELECT 1 FROM ${qt(g.table)} g
          WHERE g.${q(g.roleId)} = f.role_id
            AND g.${q(g.departmentId)} = f.department_id
            AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)${candidateGrantFilter(mapping)}
        )
    AND f.depth < 50
)`;
}

export function buildCheckQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const r = mapping.roles;
  const m = mapping.modules;
  const g = mapping.grants;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);

  return `
WITH RECURSIVE ${buildRoleClosureCte(mapping)},
granted AS (
  SELECT DISTINCT f.origin_role_id, f.department_id
  FROM frontier f
  JOIN ${qt(g.table)} g ON g.${q(g.roleId)} = f.role_id
                      AND g.${q(g.departmentId)} = f.department_id
                      AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)${effectiveGrantFilter(mapping)}
  WHERE $4 = ANY (g.${q(g.actions)})${g.active ? ` AND g.${q(g.active)}` : ''}
)
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin
FROM ${qt(a.table)} a
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${qt(m.table)} m ON m.${q(m.key)} = $3
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2${assignmentActive(mapping, '\n  ')}
  AND (
    (r.${q(r.isAdmin)} AND a.${q(a.departmentId)} IS NULL)
    OR EXISTS (
         SELECT 1 FROM granted gr
         WHERE gr.origin_role_id = a.${q(a.roleId)} AND gr.department_id = a.${q(a.departmentId)}
       )
  )
`;
}

/**
 * Body of the `resolved` CTE for `explain`: the union of actions per
 * (assignment role, department). With `grants.active` mapped, an inactive
 * effective grant still yields a row, with an empty action list, so `explain`
 * reports `action_not_granted` rather than `no_grant_for_role_department`.
 * An active grant with an empty list keeps today's behaviour (no row).
 */
function buildResolvedSelect(mapping: SchemaMapping): string {
  const g = mapping.grants;
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  const join = `FROM frontier f
  JOIN ${qt(g.table)} g ON g.${q(g.roleId)} = f.role_id
                      AND g.${q(g.departmentId)} = f.department_id
                      AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)${effectiveGrantFilter(mapping)}`;
  if (!g.active) {
    return `  SELECT f.origin_role_id, f.department_id, array_agg(DISTINCT act) AS actions
  ${join}
  CROSS JOIN LATERAL unnest(g.${q(g.actions)}) AS act
  GROUP BY f.origin_role_id, f.department_id`;
  }
  const active = `g.${q(g.active)}`;
  return `  SELECT f.origin_role_id, f.department_id,
         COALESCE(array_agg(DISTINCT act) FILTER (WHERE act IS NOT NULL), ARRAY[]::text[]) AS actions
  ${join}
  LEFT JOIN LATERAL unnest(g.${q(g.actions)}) AS act ON ${active}
  WHERE NOT ${active} OR cardinality(g.${q(g.actions)}) > 0
  GROUP BY f.origin_role_id, f.department_id`;
}

export function buildExplainRowsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const r = mapping.roles;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);

  return `
WITH RECURSIVE ${buildRoleClosureCte(mapping)},
resolved AS (
${buildResolvedSelect(mapping)}
)
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin, res.actions AS actions
FROM ${qt(a.table)} a
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
LEFT JOIN resolved res ON res.origin_role_id = a.${q(a.roleId)} AND res.department_id = a.${q(a.departmentId)}
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2${assignmentActive(mapping, '\n  ')}
`;
}

export function buildModuleExistsQuery(mapping: SchemaMapping): string {
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(m.id)} AS id FROM ${qt(m.table)} WHERE ${q(m.key)} = $1`;
}

export function buildAssignRoleQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
INSERT INTO ${qt(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
VALUES ($1, $2, $3, $4)
`;
}

export function buildRevokeRoleQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
DELETE FROM ${qt(a.table)}
WHERE ${q(a.userId)} = $1 AND ${q(a.roleId)} = $2 AND ${q(a.orgId)} = $3
  AND ${q(a.departmentId)} IS NOT DISTINCT FROM $4
`;
}

export function buildCopyAssignmentsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  // $3 (the optional orgId filter) needs an explicit cast for Postgres to
  // infer its type at all in this "$3 IS NULL OR column = $3" shape — but
  // hardcoding ::uuid (as a prior version of this query did) broke any
  // consumer whose orgId column isn't uuid (e.g. a schemaMapping pointing at
  // a `text` column storing an external id like a Clerk org id): comparing
  // `text_col = $3::uuid` fails outright, and even when $3 is null the cast
  // itself throws on a non-uuid-shaped string before NULL-ness is ever
  // checked. So $3::text only answers "is there a filter?", and the same org
  // id bound again as $4 (untyped) is compared in the column's own type, like
  // check() does: a uuid column matches any letter case of the same uuid, a
  // text column still matches exactly. (Comparing both sides as ::text copied
  // nothing, silently, when the uuid's case differed.)
  return `
INSERT INTO ${qt(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
SELECT $2, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)}
FROM ${qt(a.table)}
WHERE ${q(a.userId)} = $1
  AND ($3::text IS NULL OR ${q(a.orgId)} = $4)${a.active ? `\n  AND ${q(a.active)}` : ''}
ON CONFLICT DO NOTHING
`;
}
