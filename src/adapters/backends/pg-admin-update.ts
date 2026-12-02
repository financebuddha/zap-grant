import { quoteIdent, quoteQualified } from '@/engine/schema-mapping.js';
import type { SchemaMapping } from '@/engine/schema-mapping.js';
import type { AdminDepartment, AdminRepository, AdminRole } from '@/engine/admin-repository.js';
import type { UpdateDepartmentInput, UpdateRoleInput } from '@/admin/types.js';
import { createConfigError, createDuplicateNameError } from '@/shared/errors.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import { isUniqueViolation } from '@/adapters/backends/pg-errors.js';
import { buildGetRoleQuery, withRoleParentsWriteLock } from '@/adapters/backends/pg-admin-role-parents.js';
import { splitExtraColumns } from '@/adapters/backends/pg-admin-write-sql.js';

interface RoleRow {
  id: string;
  name: string;
  is_admin: boolean;
}

const toRole = (r: RoleRow): AdminRole => ({ id: r.id, name: r.name, isAdmin: r.is_admin });

/**
 * `UPDATE table SET col = $2, ... WHERE id = $1 RETURNING ...`. `setColumns` are
 * already-validated column names; their values are `$2..$n` in order.
 */
function buildUpdateQuery(qualifiedTable: string, idColumn: string, setColumns: string[], returning: string) {
  const q = quoteIdent;
  const set = setColumns.map((c, i) => `${q(c)} = $${String(i + 2)}`).join(', ');
  return `UPDATE ${qualifiedTable} SET ${set} WHERE ${q(idColumn)} = $1 RETURNING ${returning}`;
}

export function buildUpdateRoleQuery(mapping: SchemaMapping, setColumns: string[]): string {
  const r = mapping.roles;
  const q = quoteIdent;
  return buildUpdateQuery(
    quoteQualified(mapping.schema, r.table),
    r.id,
    setColumns,
    `${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin`
  );
}

export function buildUpdateDepartmentQuery(mapping: SchemaMapping, setColumns: string[]): string {
  const d = mapping.departments;
  const q = quoteIdent;
  return buildUpdateQuery(
    quoteQualified(mapping.schema, d.table),
    d.id,
    setColumns,
    `${q(d.id)} AS id, ${q(d.name)} AS name`
  );
}

export function buildGetDepartmentQuery(mapping: SchemaMapping): string {
  const d = mapping.departments;
  const q = quoteIdent;
  return `SELECT ${q(d.id)} AS id, ${q(d.name)} AS name FROM ${quoteQualified(mapping.schema, d.table)} WHERE ${q(d.id)} = $1`;
}

function buildRoleHasParentsQuery(mapping: SchemaMapping): string {
  const rp = mapping.roleParents;
  return `SELECT 1 FROM ${quoteQualified(mapping.schema, rp.table)} WHERE ${quoteIdent(rp.childRoleId)} = $1 LIMIT 1`;
}

/**
 * Rejects extra-column keys that name a column this function manages itself
 * (the id, the name, `isAdmin`). Otherwise `extraColumns: { is_admin: true }`
 * would bypass the has-parents check, `{ name: ... }` would be assigned twice
 * (a raw "multiple assignments" error), and `{ id: ... }` would rewrite the key
 * that assignments and grants reference.
 */
function assertNoManagedColumns(names: string[], managed: string[], label: string): void {
  for (const n of names) {
    if (managed.includes(n))
      throw createConfigError(`${label}.extraColumns.${n} (managed column; use its own field)`);
  }
}

/** Column names listed in a Postgres unique-violation `detail` ("Key (a, b)=(...) already exists."). */
function violatedColumns(err: unknown): string[] | null {
  if (typeof err !== 'object' || err === null || !('detail' in err) || typeof err.detail !== 'string') {
    return null;
  }
  const match = /Key \(([^)]+)\)=/.exec(err.detail);
  return match?.[1] ? match[1].split(',').map((c) => c.trim().replace(/^"|"$/g, '')) : null;
}

/**
 * Re-throws a unique violation as {@link DuplicateNameError} only when the
 * violated constraint covers the name column; a clash on an extra column (or
 * anything else) is rethrown as is, so the caller is never told a free name is taken.
 * If the driver gives no detail, relabel only when no extra columns were written,
 * since then the name is the only column that could have clashed.
 */
function rethrowDuplicateName(
  err: unknown,
  entity: string,
  name: string | undefined,
  nameColumn: string,
  hadExtras: boolean
): never {
  if (isUniqueViolation(err) && name !== undefined) {
    const cols = violatedColumns(err);
    if (cols ? cols.includes(nameColumn) : !hadExtras) throw createDuplicateNameError(entity, name, err);
  }
  throw err;
}

type UpdateMethods = Pick<AdminRepository, 'updateRole' | 'updateDepartment'>;

/**
 * `updateRole` / `updateDepartment`, kept out of `pg-admin.ts` to respect the
 * module size rule; `createPgAdminRepository` spreads these into its result.
 */
export function createPgAdminUpdates(pool: PgQueryable, mapping: SchemaMapping): UpdateMethods {
  return {
    async updateRole(input: UpdateRoleInput): Promise<AdminRole | null> {
      const r = mapping.roles;
      const extra = splitExtraColumns(input.extraColumns, 'updateRole');
      assertNoManagedColumns(extra.names, [r.id, r.name, r.isAdmin], 'updateRole');
      const setColumns: string[] = [];
      const values: unknown[] = [];
      if (input.name !== undefined) {
        setColumns.push(r.name);
        values.push(input.name);
      }
      if (input.isAdmin !== undefined) {
        setColumns.push(r.isAdmin);
        values.push(input.isAdmin);
      }
      setColumns.push(...extra.names);
      values.push(...extra.values);

      const run = async (db: PgQueryable): Promise<AdminRole | null> => {
        try {
          const result =
            setColumns.length === 0
              ? await db.query(buildGetRoleQuery(mapping), [input.id])
              : await db.query(buildUpdateRoleQuery(mapping, setColumns), [input.id, ...values]);
          const row = result.rows[0] as RoleRow | undefined;
          return row ? toRole(row) : null;
        } catch (err) {
          return rethrowDuplicateName(err, 'role', input.name, r.name, extra.names.length > 0);
        }
      };

      // Only promoting to admin races with addRoleParent, so only that takes the lock
      // (and its own transaction). Renames and demotions run directly on the connection,
      // which leaves a caller's surrounding transaction alone.
      if (input.isAdmin !== true) return run(pool);
      return withRoleParentsWriteLock(pool, mapping, async (db) => {
        const parents = await db.query(buildRoleHasParentsQuery(mapping), [input.id]);
        if (parents.rows.length > 0) {
          // same rule addRoleParent enforces from the other side: an admin role cannot have a parent
          throw createConfigError(
            'updateRole.isAdmin (role has parents; an admin role cannot have a parent)'
          );
        }
        return run(db);
      });
    },

    async updateDepartment(input: UpdateDepartmentInput): Promise<AdminDepartment | null> {
      const d = mapping.departments;
      const extra = splitExtraColumns(input.extraColumns, 'updateDepartment');
      assertNoManagedColumns(extra.names, [d.id, d.name], 'updateDepartment');
      const setColumns: string[] = [];
      const values: unknown[] = [];
      if (input.name !== undefined) {
        setColumns.push(d.name);
        values.push(input.name);
      }
      setColumns.push(...extra.names);
      values.push(...extra.values);

      try {
        const result =
          setColumns.length === 0
            ? await pool.query(buildGetDepartmentQuery(mapping), [input.id])
            : await pool.query(buildUpdateDepartmentQuery(mapping, setColumns), [input.id, ...values]);
        return (result.rows[0] as AdminDepartment | undefined) ?? null;
      } catch (err) {
        return rethrowDuplicateName(err, 'department', input.name, d.name, extra.names.length > 0);
      }
    },
  };
}
