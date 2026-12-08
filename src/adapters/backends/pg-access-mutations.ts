import type {
  RemoveGrantInput,
  SetAssignmentActiveInput,
  SetGrantActiveInput,
  SetGrantsInput,
  SetUserAssignmentsActiveInput,
} from '@/admin/types.js';
import { createConfigError, createInvalidReferenceError } from '@/shared/errors.js';
import { isForeignKeyViolation, parseForeignKeyDetail } from '@/adapters/backends/pg-errors.js';
import { quoteIdent, quoteQualified } from '@/engine/schema-mapping.js';
import type { SchemaMapping } from '@/engine/schema-mapping.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';

/**
 * ` AND <org> IS NOT DISTINCT FROM $n` when `grants.orgId` is mapped (a null
 * `orgId` targets the org-less row), otherwise nothing. An `orgId` given
 * without the mapping is a caller error (R6.5), not something to ignore.
 */
function grantOrgCondition(mapping: SchemaMapping, orgId: string | null | undefined, param: number): string {
  const org = mapping.grants.orgId;
  if (org === undefined) {
    if (orgId !== undefined && orgId !== null) throw createConfigError('schemaMapping.grants.orgId');
    return '';
  }
  return `\n  AND ${quoteIdent(org)} IS NOT DISTINCT FROM $${String(param)}`;
}

export function buildRemoveGrantQuery(mapping: SchemaMapping, orgId?: string | null): string {
  const g = mapping.grants;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
DELETE FROM ${qt(g.table)}
WHERE ${q(g.roleId)} = $1 AND ${q(g.departmentId)} = $2 AND ${q(g.moduleId)} = $3${grantOrgCondition(mapping, orgId, 4)}
`;
}

export function buildSetGrantActiveQuery(
  mapping: SchemaMapping,
  activeColumn: string,
  orgId?: string | null
): string {
  const g = mapping.grants;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
UPDATE ${qt(g.table)} SET ${q(activeColumn)} = $4
WHERE ${q(g.roleId)} = $1 AND ${q(g.departmentId)} = $2 AND ${q(g.moduleId)} = $3${grantOrgCondition(mapping, orgId, 5)}
`;
}

/**
 * Upsert for `setGrants`. With `grants.orgId` mapped the conflict target is the
 * four-column unique constraint (NULLS NOT DISTINCT, so the org-less row is a
 * single row too). Unmapped, the statement must not mention the org column
 * (R6.4) and must work whether or not migration 0003 was applied;
 * `ON CONFLICT (role, department, module)` cannot do that, because after 0003
 * no unique constraint covers exactly those columns. So the unmapped form is
 * update-then-insert in one statement; `ON CONFLICT DO NOTHING` (no target)
 * absorbs the rare race where two callers insert the same new pair at once,
 * leaving one writer's value.
 */
export function buildSetGrantsQuery(mapping: SchemaMapping): string {
  const g = mapping.grants;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  if (g.orgId !== undefined) {
    return `
INSERT INTO ${qt(g.table)} (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.actions)}, ${q(g.orgId)})
VALUES ($1, $2, $3, $4, $5)
ON CONFLICT (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.orgId)})
DO UPDATE SET ${q(g.actions)} = EXCLUDED.${q(g.actions)}
`;
  }
  return `
WITH updated AS (
  UPDATE ${qt(g.table)} SET ${q(g.actions)} = $4
  WHERE ${q(g.roleId)} = $1 AND ${q(g.departmentId)} = $2 AND ${q(g.moduleId)} = $3
  RETURNING 1
)
INSERT INTO ${qt(g.table)} (${q(g.roleId)}, ${q(g.departmentId)}, ${q(g.moduleId)}, ${q(g.actions)})
SELECT $1, $2, $3, $4
WHERE NOT EXISTS (SELECT 1 FROM updated)
ON CONFLICT DO NOTHING
`;
}

export function buildSetAssignmentActiveQuery(mapping: SchemaMapping, activeColumn: string): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
UPDATE ${qt(a.table)} SET ${q(activeColumn)} = $5
WHERE ${q(a.userId)} = $1 AND ${q(a.roleId)} = $2 AND ${q(a.orgId)} = $3
  AND ${q(a.departmentId)} IS NOT DISTINCT FROM $4
`;
}

export function buildSetUserAssignmentsActiveQuery(mapping: SchemaMapping, activeColumn: string): string {
  const a = mapping.assignments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  // The org id is bound twice: $2::text only answers "is there a filter?", and $4 (untyped) is compared in the
  // column's own type, like check() does. A uuid column then matches any letter case of the same uuid; a text
  // column (e.g. an external provider's org id) still matches exactly. Comparing both sides as ::text matched nothing when the
  // case differed, so a "deactivate" silently left the user active (see copyAssignments too).
  return `
UPDATE ${qt(a.table)} SET ${q(activeColumn)} = $3
WHERE ${q(a.userId)} = $1 AND ($2::text IS NULL OR ${q(a.orgId)} = $4)
`;
}

/** The mapped column, or a ConfigError naming the mapping field a caller needs to set (R6.5). */
function requireMapped(column: string | undefined, field: string): string {
  if (column === undefined) throw createConfigError(`schemaMapping.${field}`);
  return column;
}

type MutationMethods = Pick<
  AccessRepository,
  'setGrants' | 'removeGrant' | 'setGrantActive' | 'setAssignmentActive' | 'setUserAssignmentsActive'
>;

/**
 * The `AccessRepository` mutations added by specs/admin-ui-gaps, kept out of
 * `pg.ts` to respect the module size rule. `createPgAdapter` spreads these into
 * the repository it returns.
 */
export function createPgAccessMutations(pool: PgQueryable, mapping: SchemaMapping): MutationMethods {
  return {
    async setGrants(input: SetGrantsInput): Promise<void> {
      const mapped = mapping.grants.orgId !== undefined;
      if (!mapped && input.orgId !== undefined && input.orgId !== null) {
        throw createConfigError('schemaMapping.grants.orgId');
      }
      const params: unknown[] = [input.roleId, input.departmentId, input.moduleId, input.actions];
      if (mapped) params.push(input.orgId ?? null);
      try {
        await pool.query(buildSetGrantsQuery(mapping), params);
      } catch (err) {
        if (isForeignKeyViolation(err)) {
          const detail = parseForeignKeyDetail(err);
          // The org column is named by the caller's input field, not by its column name.
          const field = detail?.field === mapping.grants.orgId ? 'orgId' : (detail?.field ?? '(unknown)');
          throw createInvalidReferenceError(field, detail?.value, err);
        }
        throw err;
      }
    },

    async removeGrant(input: RemoveGrantInput): Promise<boolean> {
      const params: unknown[] = [input.roleId, input.departmentId, input.moduleId];
      if (mapping.grants.orgId !== undefined) params.push(input.orgId ?? null);
      const result = await pool.query(buildRemoveGrantQuery(mapping, input.orgId), params);
      return (result.rowCount ?? 0) > 0;
    },

    async setGrantActive(input: SetGrantActiveInput): Promise<boolean> {
      const column = requireMapped(mapping.grants.active, 'grants.active');
      const params: unknown[] = [input.roleId, input.departmentId, input.moduleId, input.active];
      if (mapping.grants.orgId !== undefined) params.push(input.orgId ?? null);
      const result = await pool.query(buildSetGrantActiveQuery(mapping, column, input.orgId), params);
      return (result.rowCount ?? 0) > 0;
    },

    async setAssignmentActive(input: SetAssignmentActiveInput): Promise<boolean> {
      const column = requireMapped(mapping.assignments.active, 'assignments.active');
      const result = await pool.query(buildSetAssignmentActiveQuery(mapping, column), [
        input.userId,
        input.roleId,
        input.orgId,
        input.departmentId ?? null,
        input.active,
      ]);
      return (result.rowCount ?? 0) > 0;
    },

    async setUserAssignmentsActive(input: SetUserAssignmentsActiveInput): Promise<number> {
      const column = requireMapped(mapping.assignments.active, 'assignments.active');
      const result = await pool.query(buildSetUserAssignmentsActiveQuery(mapping, column), [
        input.userId,
        input.orgId ?? null,
        input.active,
        input.orgId ?? null,
      ]);
      return result.rowCount ?? 0;
    },
  };
}
