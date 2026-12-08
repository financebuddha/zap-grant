import type { Pool, PoolClient } from 'pg';
import type { AssignRoleInput, CopyAssignmentsInput, RevokeRoleInput } from '@/admin/types.js';
import { resolveSchemaMapping } from '@/engine/schema-mapping.js';
import type { PartialSchemaMapping } from '@/engine/schema-mapping.js';
import type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
import {
  createConfigError,
  createDuplicateAssignmentError,
  createInvalidReferenceError,
} from '@/shared/errors.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
  parseForeignKeyDetail,
} from '@/adapters/backends/pg-errors.js';
import { createPgAccessMutations } from '@/adapters/backends/pg-access-mutations.js';
import {
  buildAssignRoleQuery,
  buildCheckQuery,
  buildCopyAssignmentsQuery,
  buildExplainRowsQuery,
  buildModuleExistsQuery,
  buildRevokeRoleQuery,
} from '@/adapters/backends/pg-check-sql.js';

/** Either a `pg` Pool or a single Client/PoolClient — anything with a compatible `.query`. */
export type PgQueryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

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
 * import { createPgAdapter } from 'zap-grant/adapters/backends/pg';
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
    ...createPgAccessMutations(pool, mapping),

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
  };
}

export { createPgAdminRepository } from '@/adapters/backends/pg-admin.js';
export { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
export { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
export { createPgUserRowPolicyRepository } from '@/adapters/backends/pg-user-row-policies.js';
export type { UserRowPolicyStoreOptions } from '@/engine/user-row-policies/policy-types.js';
export { createPgModuleFieldCatalogRepository } from '@/adapters/backends/pg-module-field-catalog.js';
