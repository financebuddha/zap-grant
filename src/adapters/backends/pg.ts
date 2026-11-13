import type { Pool, PoolClient } from 'pg';
import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';
import { quoteIdent, quoteQualified, resolveSchemaMapping } from '@/engine/schema-mapping.js';
import type { PartialSchemaMapping, SchemaMapping } from '@/engine/schema-mapping.js';
import type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
import {
  createConfigError,
  createDuplicateAssignmentError,
  createInvalidReferenceError,
} from '@/shared/errors.js';

/** Either a `pg` Pool or a single Client/PoolClient — anything with a compatible `.query`. */
export type PgQueryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';

function pgErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_UNIQUE_VIOLATION;
}

function isForeignKeyViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION;
}

/**
 * Postgres's `detail` message for a FK violation looks like
 * `Key (role_id)=(...) is not present in table "roles".` — parse the column
 * name and offending value out of it so {@link InvalidReferenceError} can
 * name the field, same discipline as the unique-violation case. Falls back
 * to an unparsed field name if the driver ever changes this format; the
 * original error is always attached as `cause` either way.
 */
function parseForeignKeyDetail(err: unknown): { field: string; value: string } | null {
  if (typeof err !== 'object' || err === null || !('detail' in err) || typeof err.detail !== 'string') {
    return null;
  }
  const match = /Key \(([^)]+)\)=\(([^)]+)\)/.exec(err.detail);
  if (!match?.[1] || !match[2]) return null;
  return { field: match[1], value: match[2] };
}

// --- SQL, moved from the former src/engine/queries.ts / src/admin/queries.ts ---
// (unchanged text; see specs/pluggable-adapters/legacy-reference/ for the
// pre-redesign originals). Postgres-adapter-internal now, not library-wide.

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
function buildRoleClosureCte(mapping: SchemaMapping): string {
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
  WHERE a.${q(a.userId)} = $1 AND a.${q(a.orgId)} = $2 AND a.${q(a.departmentId)} IS NOT NULL

  UNION

  SELECT rp.${q(rp.parentRoleId)}, f.origin_role_id, f.department_id, f.depth + 1
  FROM frontier f
  JOIN ${qt(rp.table)} rp ON rp.${q(rp.childRoleId)} = f.role_id
  WHERE NOT EXISTS (
          SELECT 1 FROM ${qt(g.table)} g
          WHERE g.${q(g.roleId)} = f.role_id
            AND g.${q(g.departmentId)} = f.department_id
            AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)
        )
    AND f.depth < 50
)`;
}

function buildCheckQuery(mapping: SchemaMapping): string {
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
                      AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)
  WHERE $4 = ANY (g.${q(g.actions)})
)
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin
FROM ${qt(a.table)} a
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${qt(m.table)} m ON m.${q(m.key)} = $3
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2
  AND (
    (r.${q(r.isAdmin)} AND a.${q(a.departmentId)} IS NULL)
    OR EXISTS (
         SELECT 1 FROM granted gr
         WHERE gr.origin_role_id = a.${q(a.roleId)} AND gr.department_id = a.${q(a.departmentId)}
       )
  )
`;
}

function buildExplainRowsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const r = mapping.roles;
  const m = mapping.modules;
  const g = mapping.grants;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);

  return `
WITH RECURSIVE ${buildRoleClosureCte(mapping)},
resolved AS (
  SELECT f.origin_role_id, f.department_id, array_agg(DISTINCT act) AS actions
  FROM frontier f
  JOIN ${qt(g.table)} g ON g.${q(g.roleId)} = f.role_id
                      AND g.${q(g.departmentId)} = f.department_id
                      AND g.${q(g.moduleId)} = (SELECT ${q(m.id)} FROM ${qt(m.table)} WHERE ${q(m.key)} = $3)
  CROSS JOIN LATERAL unnest(g.${q(g.actions)}) AS act
  GROUP BY f.origin_role_id, f.department_id
)
SELECT a.${q(a.departmentId)} AS department_id, r.${q(r.isAdmin)} AS is_admin, res.actions AS actions
FROM ${qt(a.table)} a
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
LEFT JOIN resolved res ON res.origin_role_id = a.${q(a.roleId)} AND res.department_id = a.${q(a.departmentId)}
WHERE a.${q(a.userId)} = $1
  AND a.${q(a.orgId)}  = $2
`;
}

function buildModuleExistsQuery(mapping: SchemaMapping): string {
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(m.id)} AS id FROM ${qt(m.table)} WHERE ${q(m.key)} = $1`;
}

function buildAssignRoleQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
INSERT INTO ${qt(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
VALUES ($1, $2, $3, $4)
`;
}

function buildRevokeRoleQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
DELETE FROM ${qt(a.table)}
WHERE ${q(a.userId)} = $1 AND ${q(a.roleId)} = $2 AND ${q(a.orgId)} = $3
  AND ${q(a.departmentId)} IS NOT DISTINCT FROM $4
`;
}

function buildCopyAssignmentsQuery(mapping: SchemaMapping): string {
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
  // checked. Casting both sides to ::text works for any column type the
  // mapping could reasonably point orgId at.
  return `
INSERT INTO ${qt(a.table)} (${q(a.userId)}, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)})
SELECT $2, ${q(a.roleId)}, ${q(a.orgId)}, ${q(a.departmentId)}
FROM ${qt(a.table)}
WHERE ${q(a.userId)} = $1
  AND ($3::text IS NULL OR ${q(a.orgId)}::text = $3::text)
ON CONFLICT DO NOTHING
`;
}

function buildSetGrantsQuery(mapping: SchemaMapping): string {
  const g = mapping.grants;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
INSERT INTO ${qt(g.table)} (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.actions)})
VALUES ($1, $2, $3, $4)
ON CONFLICT (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)})
DO UPDATE SET ${q(g.actions)} = EXCLUDED.${q(g.actions)}
`;
}

/**
 * Wraps a `pg` `Pool` (or `Client`/`PoolClient`) supplied by the consumer
 * into an {@link AccessRepository}. This is the only file in the library
 * that imports `pg`; `pg` is a peer dependency, not a runtime dependency of
 * core.
 *
 * The library never creates, pools, or owns the connection — the consumer
 * constructs it and is responsible for closing it.
 *
 * @param pool A `pg` `Pool`, `Client`, or `PoolClient`.
 * @param schemaMapping Optional table/column name overrides for pre-existing tables. Omit to use the default names.
 * @throws {ConfigError} If `pool` is missing.
 * @example
 * import { Pool } from 'pg';
 * import { createPgAdapter } from 'zap-grant/adapters/pg';
 * const repository = createPgAdapter(new Pool({ connectionString: process.env.DATABASE_URL }));
 */
export function createPgAdapter(pool: PgQueryable, schemaMapping?: PartialSchemaMapping): AccessRepository {
  // TS sees `pool` as always truthy here, but a JS (non-TS) caller can pass
  // undefined/null at runtime — this guard is for them, per Requirement 2.3.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!pool) {
    throw createConfigError('pool');
  }

  const mapping = resolveSchemaMapping(schemaMapping);

  return {
    async findCheckRows(userId, orgId, moduleKey, action): Promise<CheckRow[]> {
      const result = await pool.query(buildCheckQuery(mapping), [userId, orgId, moduleKey, action]);
      return (result.rows as { department_id: string | null; is_admin: boolean }[]).map((row) => ({
        departmentId: row.department_id,
        isAdmin: row.is_admin,
      }));
    },

    async findExplainRows(userId, orgId, moduleKey): Promise<ExplainRow[]> {
      const result = await pool.query(buildExplainRowsQuery(mapping), [userId, orgId, moduleKey]);
      return (
        result.rows as { department_id: string | null; is_admin: boolean; actions: string[] | null }[]
      ).map((row) => ({
        departmentId: row.department_id,
        isAdmin: row.is_admin,
        actions: row.actions,
      }));
    },

    async moduleExists(moduleKey): Promise<boolean> {
      const result = await pool.query(buildModuleExistsQuery(mapping), [moduleKey]);
      return result.rows.length > 0;
    },

    async assignRole(input: AssignRoleInput): Promise<void> {
      try {
        await pool.query(buildAssignRoleQuery(mapping), [
          input.userId,
          input.roleId,
          input.orgId,
          input.departmentId ?? null,
        ]);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw createDuplicateAssignmentError(
            {
              userId: input.userId,
              roleId: input.roleId,
              orgId: input.orgId,
              departmentId: input.departmentId ?? null,
            },
            err
          );
        }
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          throw createInvalidReferenceError(detail?.field ?? '(unknown)', detail?.value, err);
        }
        throw err;
      }
    },

    async revokeRole(input: RevokeRoleInput): Promise<boolean> {
      const result = await pool.query(buildRevokeRoleQuery(mapping), [
        input.userId,
        input.roleId,
        input.orgId,
        input.departmentId ?? null,
      ]);
      return (result.rowCount ?? 0) > 0;
    },

    async copyAssignments(input: CopyAssignmentsInput): Promise<void> {
      try {
        await pool.query(buildCopyAssignmentsQuery(mapping), [
          input.fromUserId,
          input.toUserId,
          input.orgId ?? null,
        ]);
      } catch (err) {
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          throw createInvalidReferenceError(detail?.field ?? '(unknown)', detail?.value, err);
        }
        throw err;
      }
    },

    async setGrants(input: SetGrantsInput): Promise<void> {
      try {
        await pool.query(buildSetGrantsQuery(mapping), [
          input.roleId,
          input.departmentId,
          input.moduleId,
          input.actions,
        ]);
      } catch (err) {
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          throw createInvalidReferenceError(detail?.field ?? '(unknown)', detail?.value, err);
        }
        throw err;
      }
    },
  };
}

export { createPgAdminRepository } from '@/adapters/backends/pg-admin.js';
export { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
export { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
export { createPgModuleFieldCatalogRepository } from '@/adapters/backends/pg-module-field-catalog.js';
