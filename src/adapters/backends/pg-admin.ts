import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { quoteIdent, quoteQualified, resolveSchemaMapping } from '@/engine/schema-mapping.js';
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
  ConflictTargetOptions,
  ExtraColumns,
} from '@/engine/admin-repository.js';
import type { AddRoleParentInput, RemoveRoleParentInput } from '@/admin/types.js';
import {
  createConfigError,
  createCyclicRoleInheritanceError,
  createDuplicateRoleParentError,
  createInvalidReferenceError,
} from '@/shared/errors.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';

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

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(label);
  }
  return value;
}

/** Validates every key of `extraColumns` as an identifier, returning parallel name/value arrays. */
function splitExtraColumns(
  extraColumns: ExtraColumns | undefined,
  label: string
): { names: string[]; values: unknown[] } {
  const entries = Object.entries(extraColumns ?? {});
  const names = entries.map(([key]) => assertIdentifier(key, `${label}.extraColumns.${key}`));
  const values = entries.map(([, value]) => value);
  return { names, values };
}

/** Validates every entry of `conflictTarget`, defaulting to `[fallback]` when omitted. */
function resolveConflictTarget(
  opts: ConflictTargetOptions | undefined,
  fallback: string,
  label: string
): string[] {
  const target = opts?.conflictTarget ?? [fallback];
  return target.map((col, i) => assertIdentifier(col, `${label}.conflictTarget[${String(i)}]`));
}

function buildListRolesQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin FROM ${qt(r.table)} ORDER BY ${q(r.name)}`;
}

function buildListDepartmentsQuery(mapping: SchemaMapping): string {
  const d = mapping.departments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(d.id)} AS id, ${q(d.name)} AS name FROM ${qt(d.table)} ORDER BY ${q(d.name)}`;
}

function buildListModulesQuery(mapping: SchemaMapping): string {
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(m.id)} AS id, ${q(m.key)} AS key FROM ${qt(m.table)} ORDER BY ${q(m.key)}`;
}

function buildListUsersQuery(mapping: SchemaMapping): string {
  const u = mapping.users;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name FROM ${qt(u.table)} ORDER BY ${q(u.id)}`;
}

function buildListOrgsQuery(mapping: SchemaMapping): string {
  const o = mapping.orgs;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(o.id)} AS id, ${q(o.name)} AS name FROM ${qt(o.table)} ORDER BY ${q(o.name)}`;
}

function buildListAssignmentsQuery(mapping: SchemaMapping): string {
  const a = mapping.assignments;
  const u = mapping.users;
  const r = mapping.roles;
  const o = mapping.orgs;
  const d = mapping.departments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
SELECT a.${q(a.userId)} AS user_id, u.${q(u.email)} AS user_email,
       a.${q(a.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       a.${q(a.orgId)} AS org_id, o.${q(o.name)} AS org_name,
       a.${q(a.departmentId)} AS department_id, d.${q(d.name)} AS department_name
FROM ${qt(a.table)} a
JOIN ${qt(u.table)} u ON u.${q(u.id)} = a.${q(a.userId)}
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${qt(o.table)} o ON o.${q(o.id)} = a.${q(a.orgId)}
LEFT JOIN ${qt(d.table)} d ON d.${q(d.id)} = a.${q(a.departmentId)}
ORDER BY u.${q(u.email)}, o.${q(o.name)}, r.${q(r.name)}
`;
}

function buildListGrantsQuery(mapping: SchemaMapping): string {
  const g = mapping.grants;
  const r = mapping.roles;
  const d = mapping.departments;
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
SELECT g.${q(g.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       g.${q(g.departmentId)} AS department_id, d.${q(d.name)} AS department_name,
       g.${q(g.moduleId)} AS module_id, m.${q(m.key)} AS module_key,
       g.${q(g.actions)} AS actions
FROM ${qt(g.table)} g
JOIN ${qt(r.table)} r ON r.${q(r.id)} = g.${q(g.roleId)}
JOIN ${qt(d.table)} d ON d.${q(d.id)} = g.${q(g.departmentId)}
JOIN ${qt(m.table)} m ON m.${q(m.id)} = g.${q(g.moduleId)}
ORDER BY r.${q(r.name)}, d.${q(d.name)}, m.${q(m.key)}
`;
}

function buildUpsertUserQuery(mapping: SchemaMapping): string {
  const u = mapping.users;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
INSERT INTO ${qt(u.table)} (${q(u.id)}, ${q(u.email)}, ${q(u.name)}) VALUES ($1, $2, $3)
ON CONFLICT (${q(u.id)}) DO UPDATE SET ${q(u.email)} = EXCLUDED.${q(u.email)}, ${q(u.name)} = EXCLUDED.${q(u.name)}
RETURNING ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name
`;
}

function buildUpsertOrgQuery(mapping: SchemaMapping, extraColumnNames: string[] = []): string {
  const o = mapping.orgs;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  const columns = [o.id, o.name, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(o.name)} = EXCLUDED.${q(o.name)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`),
  ].join(', ');
  return `
INSERT INTO ${qt(o.table)} (${columns.map(q).join(', ')}) VALUES (${placeholders.join(', ')})
ON CONFLICT (${q(o.id)}) DO UPDATE SET ${updateSet}
RETURNING ${q(o.id)} AS id, ${q(o.name)} AS name
`;
}

function buildCreateRoleQuery(
  mapping: SchemaMapping,
  extraColumnNames: string[] = [],
  conflictTarget: string[] = [mapping.roles.name]
): string {
  const r = mapping.roles;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  const columns = [r.id, r.name, r.isAdmin, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(r.isAdmin)} = EXCLUDED.${q(r.isAdmin)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`),
  ].join(', ');
  return `
INSERT INTO ${qt(r.table)} (${columns.map(q).join(', ')}) VALUES (${placeholders.join(', ')})
ON CONFLICT (${conflictTarget.map(q).join(', ')}) DO UPDATE SET ${updateSet}
RETURNING ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin
`;
}

function buildCreateDepartmentQuery(
  mapping: SchemaMapping,
  extraColumnNames: string[] = [],
  conflictTarget: string[] = [mapping.departments.name]
): string {
  const d = mapping.departments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  const columns = [d.id, d.name, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(d.name)} = EXCLUDED.${q(d.name)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`),
  ].join(', ');
  return `
INSERT INTO ${qt(d.table)} (${columns.map(q).join(', ')}) VALUES (${placeholders.join(', ')})
ON CONFLICT (${conflictTarget.map(q).join(', ')}) DO UPDATE SET ${updateSet}
RETURNING ${q(d.id)} AS id, ${q(d.name)} AS name
`;
}

function buildCreateModuleQuery(mapping: SchemaMapping, extraColumnNames: string[] = []): string {
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  const columns = [m.id, m.key, ...extraColumnNames];
  const placeholders = columns.map((_, i) => `$${i + 1}`);
  const updateSet = [
    `${q(m.key)} = EXCLUDED.${q(m.key)}`,
    ...extraColumnNames.map((c) => `${q(c)} = EXCLUDED.${q(c)}`),
  ].join(', ');
  return `
INSERT INTO ${qt(m.table)} (${columns.map(q).join(', ')}) VALUES (${placeholders.join(', ')})
ON CONFLICT (${q(m.key)}) DO UPDATE SET ${updateSet}
RETURNING ${q(m.id)} AS id, ${q(m.key)} AS key
`;
}

function buildGetRoleQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin FROM ${qt(r.table)} WHERE ${q(r.id)} = $1`;
}

function buildListRoleParentsQuery(mapping: SchemaMapping): string {
  const r = mapping.roles;
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
SELECT r.${q(r.id)} AS id, r.${q(r.name)} AS name, r.${q(r.isAdmin)} AS is_admin
FROM ${qt(rp.table)} rp
JOIN ${qt(r.table)} r ON r.${q(r.id)} = rp.${q(rp.parentRoleId)}
WHERE rp.${q(rp.childRoleId)} = $1
ORDER BY r.${q(r.name)}
`;
}

function buildAddRoleParentQuery(mapping: SchemaMapping): string {
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `INSERT INTO ${qt(rp.table)} (${q(rp.childRoleId)}, ${q(rp.parentRoleId)}) VALUES ($1, $2)`;
}

function buildRemoveRoleParentQuery(mapping: SchemaMapping): string {
  const rp = mapping.roleParents;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `DELETE FROM ${qt(rp.table)} WHERE ${q(rp.childRoleId)} = $1 AND ${q(rp.parentRoleId)} = $2`;
}

async function fetchRoleAncestors(
  db: PgQueryable,
  mapping: SchemaMapping,
  roleId: string
): Promise<AdminRole[]> {
  const visited = new Set<string>([roleId]);
  const ancestors: AdminRole[] = [];
  let frontier = [roleId];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      const result = await db.query(buildListRoleParentsQuery(mapping), [id]);
      for (const r of result.rows as { id: string; name: string; is_admin: boolean }[]) {
        if (visited.has(r.id)) continue;
        visited.add(r.id);
        ancestors.push({ id: r.id, name: r.name, isAdmin: r.is_admin });
        next.push(r.id);
      }
    }
    frontier = next;
  }
  return ancestors;
}

/**
 * Runs `fn` inside a transaction, serialized against every other concurrent
 * `addRoleParent` call via a transaction-scoped advisory lock keyed on the
 * role-parents table name — not row locks, since the thing being protected
 * (acyclicity of the whole graph) isn't expressible as a lock on any fixed
 * set of rows. Without this, two concurrent `addRoleParent` calls could
 * each read the graph before the other's edge exists, each pass their own
 * cycle check, and then both insert — closing a cycle despite each call
 * individually rejecting it (a TOCTOU race between the ancestor walk and
 * the `INSERT`). Serializing writers is cheap here: this is an
 * admin-operation-rate path, not the hot `check`/`explain` read path.
 *
 * If `pool` is a real `Pool`, a dedicated client is checked out for the
 * duration so `BEGIN`/the lock/the work/`COMMIT` all run on the same
 * connection; if `pool` is already a single connection (a `Client` or
 * `PoolClient` the caller handed us directly), the transaction runs
 * directly on it instead of trying to check out a second connection from
 * something that isn't a pool.
 */
async function withRoleParentsWriteLock<T>(
  pool: PgQueryable,
  mapping: SchemaMapping,
  fn: (db: PgQueryable) => Promise<T>
): Promise<T> {
  const maybePool = pool as Partial<Pool>;
  const ownsClient = typeof maybePool.connect === 'function';
  const client: PgQueryable = ownsClient ? await (pool as Pool).connect() : pool;

  try {
    await client.query('BEGIN');
    try {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [mapping.roleParents.table]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    }
  } finally {
    if (ownsClient) (client as PoolClient).release();
  }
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
