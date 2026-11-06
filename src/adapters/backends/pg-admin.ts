import { randomUUID } from 'node:crypto';
import { quoteIdent, resolveSchemaMapping } from '@/engine/schema-mapping.js';
import type { PartialSchemaMapping, SchemaMapping } from '@/engine/schema-mapping.js';
import type {
  AdminAssignment,
  AdminDepartment,
  AdminGrant,
  AdminModule,
  AdminOrg,
  AdminRepository,
  AdminRole,
  AdminUser,
} from '@/engine/admin-repository.js';
import { createConfigError } from '@/shared/errors.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';

function buildListRolesQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const q = quoteIdent;
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin FROM ${q(r.table)} ORDER BY ${q(r.name)}`;
}

function buildListDepartmentsQuery(mapping: SchemaMapping): string {
  const d = mapping.departments;
  const q = quoteIdent;
  return `SELECT ${q(d.id)} AS id, ${q(d.name)} AS name FROM ${q(d.table)} ORDER BY ${q(d.name)}`;
}

function buildListModulesQuery(mapping: SchemaMapping): string {
  const m = mapping.modules;
  const q = quoteIdent;
  return `SELECT ${q(m.id)} AS id, ${q(m.key)} AS key FROM ${q(m.table)} ORDER BY ${q(m.key)}`;
}

function buildListUsersQuery(mapping: SchemaMapping): string {
  const u = mapping.users;
  const q = quoteIdent;
  return `SELECT ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name FROM ${q(u.table)} ORDER BY ${q(u.id)}`;
}

function buildListOrgsQuery(mapping: SchemaMapping): string {
  const o = mapping.orgs;
  const q = quoteIdent;
  return `SELECT ${q(o.id)} AS id, ${q(o.name)} AS name FROM ${q(o.table)} ORDER BY ${q(o.name)}`;
}

function buildListAssignmentsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const u = mapping.users;
  const r = mapping.roles;
  const o = mapping.orgs;
  const d = mapping.departments;
  const q = quoteIdent;
  return `
SELECT a.${q(a.userId)} AS user_id, u.${q(u.email)} AS user_email,
       a.${q(a.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       a.${q(a.orgId)} AS org_id, o.${q(o.name)} AS org_name,
       a.${q(a.departmentId)} AS department_id, d.${q(d.name)} AS department_name
FROM ${q(a.table)} a
JOIN ${q(u.table)} u ON u.${q(u.id)} = a.${q(a.userId)}
JOIN ${q(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${q(o.table)} o ON o.${q(o.id)} = a.${q(a.orgId)}
LEFT JOIN ${q(d.table)} d ON d.${q(d.id)} = a.${q(a.departmentId)}
ORDER BY u.${q(u.email)}, o.${q(o.name)}, r.${q(r.name)}
`;
}

function buildListGrantsQuery(mapping: SchemaMapping): string {
  const g = mapping.grants;
  const r = mapping.roles;
  const d = mapping.departments;
  const m = mapping.modules;
  const q = quoteIdent;
  return `
SELECT g.${q(g.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       g.${q(g.departmentId)} AS department_id, d.${q(d.name)} AS department_name,
       g.${q(g.moduleId)} AS module_id, m.${q(m.key)} AS module_key,
       g.${q(g.actions)} AS actions
FROM ${q(g.table)} g
JOIN ${q(r.table)} r ON r.${q(r.id)} = g.${q(g.roleId)}
JOIN ${q(d.table)} d ON d.${q(d.id)} = g.${q(g.departmentId)}
JOIN ${q(m.table)} m ON m.${q(m.id)} = g.${q(g.moduleId)}
ORDER BY r.${q(r.name)}, d.${q(d.name)}, m.${q(m.key)}
`;
}

function buildUpsertUserQuery(mapping: SchemaMapping): string {
  const u = mapping.users;
  const q = quoteIdent;
  return `
INSERT INTO ${q(u.table)} (${q(u.id)}, ${q(u.email)}, ${q(u.name)}) VALUES ($1, $2, $3)
ON CONFLICT (${q(u.id)}) DO UPDATE SET ${q(u.email)} = EXCLUDED.${q(u.email)}, ${q(u.name)} = EXCLUDED.${q(u.name)}
RETURNING ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name
`;
}

function buildUpsertOrgQuery(mapping: SchemaMapping): string {
  const o = mapping.orgs;
  const q = quoteIdent;
  return `
INSERT INTO ${q(o.table)} (${q(o.id)}, ${q(o.name)}) VALUES ($1, $2)
ON CONFLICT (${q(o.id)}) DO UPDATE SET ${q(o.name)} = EXCLUDED.${q(o.name)}
RETURNING ${q(o.id)} AS id, ${q(o.name)} AS name
`;
}

function buildCreateRoleQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const q = quoteIdent;
  return `
INSERT INTO ${q(r.table)} (${q(r.id)}, ${q(r.name)}, ${q(r.isAdmin)}) VALUES ($1, $2, $3)
ON CONFLICT (${q(r.name)}) DO UPDATE SET ${q(r.isAdmin)} = EXCLUDED.${q(r.isAdmin)}
RETURNING ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin
`;
}

function buildCreateDepartmentQuery(mapping: SchemaMapping): string {
  const d = mapping.departments;
  const q = quoteIdent;
  return `
INSERT INTO ${q(d.table)} (${q(d.id)}, ${q(d.name)}) VALUES ($1, $2)
ON CONFLICT (${q(d.name)}) DO UPDATE SET ${q(d.name)} = EXCLUDED.${q(d.name)}
RETURNING ${q(d.id)} AS id, ${q(d.name)} AS name
`;
}

function buildCreateModuleQuery(mapping: SchemaMapping): string {
  const m = mapping.modules;
  const q = quoteIdent;
  return `
INSERT INTO ${q(m.table)} (${q(m.id)}, ${q(m.key)}) VALUES ($1, $2)
ON CONFLICT (${q(m.key)}) DO UPDATE SET ${q(m.key)} = EXCLUDED.${q(m.key)}
RETURNING ${q(m.id)} AS id, ${q(m.key)} AS key
`;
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
    async listRoles(): Promise<AdminRole[]> {
      const result = await pool.query(buildListRolesQuery(mapping));
      return (result.rows as { id: string; name: string; is_admin: boolean }[]).map((r) => ({
        id: r.id,
        name: r.name,
        isAdmin: r.is_admin,
      }));
    },

    async listDepartments(): Promise<AdminDepartment[]> {
      const result = await pool.query(buildListDepartmentsQuery(mapping));
      return result.rows as AdminDepartment[];
    },

    async listModules(): Promise<AdminModule[]> {
      const result = await pool.query(buildListModulesQuery(mapping));
      return result.rows as AdminModule[];
    },

    async listUsers(): Promise<AdminUser[]> {
      const result = await pool.query(buildListUsersQuery(mapping));
      return result.rows as AdminUser[];
    },

    async listOrgs(): Promise<AdminOrg[]> {
      const result = await pool.query(buildListOrgsQuery(mapping));
      return result.rows as AdminOrg[];
    },

    async listAssignments(): Promise<AdminAssignment[]> {
      const result = await pool.query(buildListAssignmentsQuery(mapping));
      return (
        result.rows as {
          user_id: string;
          user_email: string | null;
          role_id: string;
          role_name: string;
          org_id: string;
          org_name: string;
          department_id: string | null;
          department_name: string | null;
        }[]
      ).map((r) => ({
        userId: r.user_id,
        userEmail: r.user_email,
        roleId: r.role_id,
        roleName: r.role_name,
        orgId: r.org_id,
        orgName: r.org_name,
        departmentId: r.department_id,
        departmentName: r.department_name,
      }));
    },

    async listGrants(): Promise<AdminGrant[]> {
      const result = await pool.query(buildListGrantsQuery(mapping));
      return (
        result.rows as {
          role_id: string;
          role_name: string;
          department_id: string;
          department_name: string;
          module_id: string;
          module_key: string;
          actions: string[];
        }[]
      ).map((r) => ({
        roleId: r.role_id,
        roleName: r.role_name,
        departmentId: r.department_id,
        departmentName: r.department_name,
        moduleId: r.module_id,
        moduleKey: r.module_key,
        actions: r.actions,
      }));
    },

    async upsertUser(id, email, name): Promise<AdminUser> {
      const result = await pool.query(buildUpsertUserQuery(mapping), [id, email, name]);
      return result.rows[0] as AdminUser;
    },

    async upsertOrg(id, name): Promise<AdminOrg> {
      const result = await pool.query(buildUpsertOrgQuery(mapping), [id, name]);
      return result.rows[0] as AdminOrg;
    },

    async createRole(name, isAdmin): Promise<AdminRole> {
      const result = await pool.query(buildCreateRoleQuery(mapping), [randomUUID(), name, isAdmin]);
      const row = result.rows[0] as { id: string; name: string; is_admin: boolean };
      return { id: row.id, name: row.name, isAdmin: row.is_admin };
    },

    async createDepartment(name): Promise<AdminDepartment> {
      const result = await pool.query(buildCreateDepartmentQuery(mapping), [randomUUID(), name]);
      return result.rows[0] as AdminDepartment;
    },

    async createModule(key): Promise<AdminModule> {
      const result = await pool.query(buildCreateModuleQuery(mapping), [randomUUID(), key]);
      return result.rows[0] as AdminModule;
    },
  };
}
