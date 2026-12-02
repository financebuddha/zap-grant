import { randomUUID } from 'node:crypto';
import { resolveSchemaMapping } from '@/engine/schema-mapping.js';
import type { PartialSchemaMapping } from '@/engine/schema-mapping.js';
import type {
  AdminAssignment,
  AdminDepartment,
  AdminGrant,
  AdminModule,
  AdminOrg,
  AdminRepository,
  AdminRole,
  AdminUser,
  ConflictTargetOptions,
  ExtraColumns,
  ListOptions,
} from '@/engine/admin-repository.js';
import type { AddRoleParentInput, RemoveRoleParentInput } from '@/admin/types.js';
import {
  createConfigError,
  createCyclicRoleInheritanceError,
  createDuplicateRoleParentError,
  createInvalidReferenceError,
} from '@/shared/errors.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import { isForeignKeyViolation, isUniqueViolation } from '@/adapters/backends/pg-errors.js';
import { createPgAdminUpdates } from '@/adapters/backends/pg-admin-update.js';
import {
  buildAddRoleParentQuery,
  buildGetRoleQuery,
  buildListRoleParentsQuery,
  buildRemoveRoleParentQuery,
  fetchRoleAncestors,
  withRoleParentsWriteLock,
} from '@/adapters/backends/pg-admin-role-parents.js';
import {
  buildCreateDepartmentQuery,
  buildCreateModuleQuery,
  buildCreateRoleQuery,
  buildUpsertOrgQuery,
  buildUpsertUserQuery,
  resolveConflictTarget,
  splitExtraColumns,
} from '@/adapters/backends/pg-admin-write-sql.js';
import {
  buildListAssignmentsQuery,
  buildListDepartmentsQuery,
  buildListGrantsQuery,
  buildListModulesQuery,
  buildListOrgsQuery,
  buildListRolesQuery,
  buildListUsersQuery,
  resolveListExtraColumns,
  resolveListOrderBy,
  withExtra,
} from '@/adapters/backends/pg-admin-lists.js';

interface RoleRow {
  id: string;
  name: string;
  is_admin: boolean;
}

/**
 * Wraps a `pg` `Pool` (or `Client`/`PoolClient`) into an {@link AdminRepository} —
 * list/create/upsert access to the reference data `check`/`assignRole`/`setGrants`
 * point at (roles, departments, modules, users, orgs), plus joined listings
 * for an admin UI. A separate factory from {@link createPgAdapter} since this
 * is a different job (admin backoffice reads/writes, not access checks), but
 * takes the same `schemaMapping` shape so both point at the same tables.
 *
 * `roles`/`departments`/`modules` ids are generated here (`crypto.randomUUID()`),
 * not left to a database default — the library's own migration declares
 * those columns `NOT NULL` with no default, so every write path that creates
 * one of these rows supplies its own id, consistently.
 *
 * @param pool A `pg` `Pool`, `Client`, or `PoolClient`.
 * @param schemaMapping Optional table/column name overrides — same shape `createPgAdapter` takes.
 * @throws {ConfigError} If `pool` is missing.
 * @example
 * const admin = createPgAdminRepository(pool);
 * const roles = await admin.listRoles();
 */
export function createPgAdminRepository(
  pool: PgQueryable,
  schemaMapping?: PartialSchemaMapping
): AdminRepository {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!pool) {
    throw createConfigError('pool');
  }

  const mapping = resolveSchemaMapping(schemaMapping);

  return {
    ...createPgAdminUpdates(pool, mapping),

    async listRoles(opts?: ListOptions): Promise<AdminRole[]> {
      const extra = resolveListExtraColumns(opts, 'listRoles');
      const result = await pool.query(
        buildListRolesQuery(mapping, extra, resolveListOrderBy(opts, 'listRoles'))
      );
      return (result.rows as (RoleRow & Record<string, unknown>)[]).map((r) =>
        withExtra({ id: r.id, name: r.name, isAdmin: r.is_admin }, r, extra)
      );
    },

    async listDepartments(opts?: ListOptions): Promise<AdminDepartment[]> {
      const extra = resolveListExtraColumns(opts, 'listDepartments');
      const result = await pool.query(
        buildListDepartmentsQuery(mapping, extra, resolveListOrderBy(opts, 'listDepartments'))
      );
      return (result.rows as (AdminDepartment & Record<string, unknown>)[]).map((r) =>
        withExtra({ id: r.id, name: r.name }, r, extra)
      );
    },

    async listModules(opts?: ListOptions): Promise<AdminModule[]> {
      const extra = resolveListExtraColumns(opts, 'listModules');
      const result = await pool.query(
        buildListModulesQuery(mapping, extra, resolveListOrderBy(opts, 'listModules'))
      );
      return (result.rows as (AdminModule & Record<string, unknown>)[]).map((r) =>
        withExtra({ id: r.id, key: r.key }, r, extra)
      );
    },

    async listUsers(opts?: ListOptions): Promise<AdminUser[]> {
      const extra = resolveListExtraColumns(opts, 'listUsers');
      const result = await pool.query(
        buildListUsersQuery(mapping, extra, resolveListOrderBy(opts, 'listUsers'))
      );
      return (result.rows as (AdminUser & Record<string, unknown>)[]).map((r) =>
        withExtra({ id: r.id, email: r.email, name: r.name }, r, extra)
      );
    },

    async listOrgs(opts?: ListOptions): Promise<AdminOrg[]> {
      const extra = resolveListExtraColumns(opts, 'listOrgs');
      const result = await pool.query(
        buildListOrgsQuery(mapping, extra, resolveListOrderBy(opts, 'listOrgs'))
      );
      return (result.rows as (AdminOrg & Record<string, unknown>)[]).map((r) =>
        withExtra({ id: r.id, name: r.name }, r, extra)
      );
    },

    async listAssignments(opts?: ListOptions): Promise<AdminAssignment[]> {
      const extra = resolveListExtraColumns(opts, 'listAssignments');
      const result = await pool.query(
        buildListAssignmentsQuery(mapping, extra, resolveListOrderBy(opts, 'listAssignments'))
      );
      return (
        result.rows as (Record<string, unknown> & {
          user_id: string;
          user_email: string | null;
          role_id: string;
          role_name: string;
          org_id: string;
          org_name: string;
          department_id: string | null;
          department_name: string | null;
          active: boolean;
        })[]
      ).map((r) =>
        withExtra(
          {
            userId: r.user_id,
            userEmail: r.user_email,
            roleId: r.role_id,
            roleName: r.role_name,
            orgId: r.org_id,
            orgName: r.org_name,
            departmentId: r.department_id,
            departmentName: r.department_name,
            active: r.active,
          },
          r,
          extra
        )
      );
    },

    async listGrants(opts?: ListOptions): Promise<AdminGrant[]> {
      const extra = resolveListExtraColumns(opts, 'listGrants');
      const result = await pool.query(
        buildListGrantsQuery(mapping, extra, resolveListOrderBy(opts, 'listGrants'))
      );
      return (
        result.rows as (Record<string, unknown> & {
          role_id: string;
          role_name: string;
          department_id: string;
          department_name: string;
          module_id: string;
          module_key: string;
          actions: string[];
          active: boolean;
          org_id: string | null;
          org_name: string | null;
        })[]
      ).map((r) =>
        withExtra(
          {
            roleId: r.role_id,
            roleName: r.role_name,
            departmentId: r.department_id,
            departmentName: r.department_name,
            moduleId: r.module_id,
            moduleKey: r.module_key,
            actions: r.actions,
            active: r.active,
            orgId: r.org_id,
            orgName: r.org_name,
          },
          r,
          extra
        )
      );
    },

    async upsertUser(id, email, name): Promise<AdminUser> {
      const result = await pool.query(buildUpsertUserQuery(mapping), [id, email, name]);
      return result.rows[0] as AdminUser;
    },

    async upsertOrg(id, name, extraColumns?: ExtraColumns): Promise<AdminOrg> {
      const { names, values } = splitExtraColumns(extraColumns, 'upsertOrg');
      const result = await pool.query(buildUpsertOrgQuery(mapping, names), [id, name, ...values]);
      return result.rows[0] as AdminOrg;
    },

    async createRole(
      name,
      isAdmin,
      extraColumns?: ExtraColumns,
      opts?: ConflictTargetOptions
    ): Promise<AdminRole> {
      const { names, values } = splitExtraColumns(extraColumns, 'createRole');
      const conflictTarget = resolveConflictTarget(opts, mapping.roles.name, 'createRole');
      const result = await pool.query(buildCreateRoleQuery(mapping, names, conflictTarget), [
        randomUUID(),
        name,
        isAdmin,
        ...values,
      ]);
      const row = result.rows[0] as { id: string; name: string; is_admin: boolean };
      return { id: row.id, name: row.name, isAdmin: row.is_admin };
    },

    async createDepartment(
      name,
      extraColumns?: ExtraColumns,
      opts?: ConflictTargetOptions
    ): Promise<AdminDepartment> {
      const { names, values } = splitExtraColumns(extraColumns, 'createDepartment');
      const conflictTarget = resolveConflictTarget(opts, mapping.departments.name, 'createDepartment');
      const result = await pool.query(buildCreateDepartmentQuery(mapping, names, conflictTarget), [
        randomUUID(),
        name,
        ...values,
      ]);
      return result.rows[0] as AdminDepartment;
    },

    async createModule(key, extraColumns?: ExtraColumns): Promise<AdminModule> {
      const { names, values } = splitExtraColumns(extraColumns, 'createModule');
      const result = await pool.query(buildCreateModuleQuery(mapping, names), [randomUUID(), key, ...values]);
      return result.rows[0] as AdminModule;
    },

    async listRoleParents(roleId): Promise<AdminRole[]> {
      const result = await pool.query(buildListRoleParentsQuery(mapping), [roleId]);
      return (result.rows as { id: string; name: string; is_admin: boolean }[]).map((r) => ({
        id: r.id,
        name: r.name,
        isAdmin: r.is_admin,
      }));
    },

    async listRoleAncestors(roleId): Promise<AdminRole[]> {
      return fetchRoleAncestors(pool, mapping, roleId);
    },

    async addRoleParent(input: AddRoleParentInput): Promise<void> {
      const { childRoleId, parentRoleId } = input;

      await withRoleParentsWriteLock(pool, mapping, async (db) => {
        const childResult = await db.query(buildGetRoleQuery(mapping), [childRoleId]);
        const childRow = childResult.rows[0] as { id: string; name: string; is_admin: boolean } | undefined;
        if (!childRow) {
          throw createInvalidReferenceError('childRoleId', childRoleId);
        }
        if (childRow.is_admin) {
          throw createConfigError('roleParents.childRoleId');
        }

        if (childRoleId === parentRoleId) {
          throw createCyclicRoleInheritanceError(childRoleId, parentRoleId);
        }

        const parentAncestors = await fetchRoleAncestors(db, mapping, parentRoleId);
        if (parentAncestors.some((r) => r.id === childRoleId)) {
          throw createCyclicRoleInheritanceError(childRoleId, parentRoleId);
        }

        try {
          await db.query(buildAddRoleParentQuery(mapping), [childRoleId, parentRoleId]);
        } catch (err) {
          if (isUniqueViolation(err)) {
            throw createDuplicateRoleParentError(childRoleId, parentRoleId, err);
          }
          if (isForeignKeyViolation(err)) {
            throw createInvalidReferenceError('parentRoleId', parentRoleId, err);
          }
          throw err;
        }
      });
    },

    async removeRoleParent(input: RemoveRoleParentInput): Promise<boolean> {
      const result = await pool.query(buildRemoveRoleParentQuery(mapping), [
        input.childRoleId,
        input.parentRoleId,
      ]);
      return (result.rowCount ?? 0) > 0;
    },
  };
}
