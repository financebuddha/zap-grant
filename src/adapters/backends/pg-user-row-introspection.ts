import { createConfigError, createInvalidReferenceError } from '@/shared/errors.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import type { NormalizedUserRowPolicy } from '@/engine/user-row-policies/validation.js';

/** How a support column is stored, as saved in the policy table. */
export type StoredKind = 'scalar' | 'pg_array' | 'jsonb_array';

/** Column types with one stable text form on both sides of the comparison (Req 2.9). */
const COMPARABLE_TYPES = new Set([
  'text',
  'varchar',
  'bpchar',
  'uuid',
  'int2',
  'int4',
  'int8',
  'numeric',
  'bool',
]);

/**
 * Column types that can hold a user id: the bound id is a uuid, compared as its lowercase text form, so only these
 * can ever match it. Anything else (int, serial, bool, ...) would silently match no user, turning the policy into
 * "nobody has a record" — open or closed depending on `whenNoRecord`.
 */
const USER_ID_TYPES = new Set(['uuid', 'text', 'varchar']);

interface ColumnRef {
  /** Field reported in errors, e.g. `support.userColumn`. */
  field: string;
  /** Field reported when the table itself is missing, e.g. `support.table`. */
  tableField: string;
  schema: string;
  table: string;
  column: string;
}

interface CatalogRow {
  ord: string;
  table_exists: boolean;
  column_exists: boolean;
  typname: string | null;
  is_array: boolean | null;
  elem_typname: string | null;
}

/** The facts the repository needs about one named column. */
interface ColumnInfo {
  typname: string;
  isArray: boolean;
  elemTypname: string | null;
}

const P = 'userRowPolicy';

function columnRefs(p: NormalizedUserRowPolicy): ColumnRef[] {
  const s = p.support;
  const support = (field: string, column: string): ColumnRef => ({
    field: `${P}.support.${field}`,
    tableField: `${P}.support.table`,
    schema: s.schema,
    table: s.table,
    column,
  });
  const refs: ColumnRef[] = [
    {
      field: `${P}.targetColumn`,
      tableField: `${P}.table`,
      schema: p.table.schema,
      table: p.table.name,
      column: p.targetColumn,
    },
    support('userColumn', s.userColumn),
    support('valueColumn', s.valueColumn),
  ];
  if (s.keyColumn !== null) refs.push(support('keyColumn', s.keyColumn));
  if (s.scope !== null) refs.push(support('scope.column', s.scope.column));
  const j = p.junction;
  if (j !== null) {
    const junction = (field: string, column: string): ColumnRef => ({
      field: `${P}.junction.${field}`,
      tableField: `${P}.junction.table`,
      schema: j.schema,
      table: j.table,
      column,
    });
    refs.push(junction('userColumn', j.userColumn), junction('keyColumn', j.keyColumn));
  }
  return refs;
}

/** One catalog query for every named table/column; missing ones become `InvalidReferenceError`. */
async function lookupColumns(db: PgQueryable, refs: ColumnRef[]): Promise<ColumnInfo[]> {
  const { rows } = await db.query<CatalogRow>(
    `SELECT v.ord::text AS ord,
            c.oid IS NOT NULL AS table_exists,
            a.attnum IS NOT NULL AS column_exists,
            t.typname,
            t.typcategory = 'A' AS is_array,
            et.typname AS elem_typname
       FROM unnest($1::text[], $2::text[], $3::text[]) WITH ORDINALITY AS v(sch, tbl, col, ord)
       LEFT JOIN pg_catalog.pg_namespace n ON n.nspname = v.sch
       LEFT JOIN pg_catalog.pg_class c
              ON c.relnamespace = n.oid AND c.relname = v.tbl AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
       LEFT JOIN pg_catalog.pg_attribute a
              ON a.attrelid = c.oid AND a.attname = v.col AND a.attnum > 0 AND NOT a.attisdropped
       LEFT JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
       LEFT JOIN pg_catalog.pg_type et ON et.oid = t.typelem AND t.typcategory = 'A'
      ORDER BY v.ord`,
    [refs.map((r) => r.schema), refs.map((r) => r.table), refs.map((r) => r.column)]
  );
  return refs.map((ref, i) => {
    const row = rows[i];
    if (!row?.table_exists) throw createInvalidReferenceError(ref.tableField, `${ref.schema}.${ref.table}`);
    if (!row.column_exists || row.typname === null) {
      throw createInvalidReferenceError(ref.field, `${ref.schema}.${ref.table}.${ref.column}`);
    }
    return { typname: row.typname, isArray: row.is_array === true, elemTypname: row.elem_typname };
  });
}

/**
 * Resolves a declared kind against the column's real type: `'array'` becomes `pg_array` (a Postgres array) or
 * `jsonb_array` (a `jsonb` column); a mismatch is an `InvalidReferenceError` naming the column field.
 */
function resolveKind(declared: 'scalar' | 'array', info: ColumnInfo, ref: ColumnRef): StoredKind {
  const value = `${ref.schema}.${ref.table}.${ref.column}`;
  if (declared === 'scalar') {
    if (info.isArray) throw createInvalidReferenceError(ref.field, value);
    return 'scalar';
  }
  if (info.isArray) return 'pg_array';
  if (info.typname === 'jsonb') return 'jsonb_array';
  throw createInvalidReferenceError(ref.field, value);
}

function assertComparable(typname: string | null, field: string): void {
  if (typname === null || !COMPARABLE_TYPES.has(typname)) throw createConfigError(field);
}

function assertUserIdType(typname: string | null, field: string): void {
  if (typname === null || !USER_ID_TYPES.has(typname)) throw createConfigError(field);
}

/** Resolved storage kinds for a policy that passed every catalog check. */
export interface ResolvedKinds {
  userKind: StoredKind;
  valueKind: StoredKind;
}

/**
 * Checks a normalized policy against the database catalog: every named table and column exists (Req 2.3, 2.4, 10.7),
 * declared kinds match real types (Req 10.6), and the compared columns have a comparable type (Req 2.9). Returns the
 * resolved storage kinds.
 *
 * @throws {InvalidReferenceError} for a missing table/column or a kind mismatch.
 * @throws {ConfigError} for a target, value or array-element type that cannot be compared as text, or a user (or
 *   junction user) column whose type cannot hold a user id (only `uuid`, `text`, `varchar`, their arrays, or `jsonb`).
 */
export async function checkPolicyAgainstCatalog(
  db: PgQueryable,
  p: NormalizedUserRowPolicy
): Promise<ResolvedKinds> {
  const refs = columnRefs(p);
  const info = await lookupColumns(db, refs);
  const [target, user, value] = [info[0], info[1], info[2]] as [ColumnInfo, ColumnInfo, ColumnInfo];
  const [targetRef, userRef, valueRef] = [refs[0], refs[1], refs[2]] as [ColumnRef, ColumnRef, ColumnRef];

  assertComparable(target.isArray ? null : target.typname, targetRef.field);
  const userKind = resolveKind(p.support.userKind, user, userRef);
  // With a junction, the user is matched through the junction's user column; support.userColumn is not compared.
  if (p.junction === null && userKind === 'scalar') assertUserIdType(user.typname, userRef.field);
  if (p.junction === null && userKind === 'pg_array') assertUserIdType(user.elemTypname, userRef.field);
  if (p.junction !== null) {
    // columnRefs ends with the junction's userColumn then keyColumn. The junction user is compared as one value,
    // so an array column there could never match a user.
    const [junctionUser] = [info[refs.length - 2]] as [ColumnInfo];
    assertUserIdType(junctionUser.isArray ? null : junctionUser.typname, `${P}.junction.userColumn`);
  }
  const valueKind = resolveKind(p.support.valueKind, value, valueRef);
  if (valueKind === 'scalar') assertComparable(value.typname, valueRef.field);
  if (valueKind === 'pg_array') assertComparable(value.elemTypname, valueRef.field);
  return { userKind, valueKind };
}

interface PolicyTablesRow {
  id: string;
  protected_table: string;
  support_table: string;
  junction_table: string | null;
}

/**
 * Rejects a policy whose evaluation could recurse (Req 2.10): its support or junction table is a protected table of a
 * stored policy (or its own protected table), or its protected table is a support or junction table of a stored
 * policy. `excludeId` leaves out the policy being updated.
 *
 * @throws {ConfigError} naming `userRowPolicy.support.table`, `userRowPolicy.junction.table` or `userRowPolicy.table`.
 */
export async function checkNoRecursion(
  db: PgQueryable,
  policyTable: string,
  p: NormalizedUserRowPolicy,
  excludeId: string | null
): Promise<void> {
  const key = (schema: string, table: string): string => `${schema}.${table}`;
  const target = key(p.table.schema, p.table.name);
  const support = key(p.support.schema, p.support.table);
  const junction = p.junction ? key(p.junction.schema, p.junction.table) : null;

  if (support === target) throw createConfigError(`${P}.support.table`);
  if (junction === target) throw createConfigError(`${P}.junction.table`);

  const { rows } = await db.query<PolicyTablesRow>(
    `SELECT id::text AS id,
            table_schema || '.' || table_name AS protected_table,
            support_schema || '.' || support_table AS support_table,
            CASE WHEN junction_table IS NULL THEN NULL ELSE junction_schema || '.' || junction_table END
              AS junction_table
       FROM ${policyTable}
      WHERE $1::uuid IS NULL OR id <> $1::uuid`,
    [excludeId]
  );
  const protectedTables = new Set(rows.map((r) => r.protected_table));
  const helperTables = new Set(rows.flatMap((r) => [r.support_table, r.junction_table ?? '']));
  if (protectedTables.has(support)) throw createConfigError(`${P}.support.table`);
  if (junction !== null && protectedTables.has(junction)) throw createConfigError(`${P}.junction.table`);
  if (helperTables.has(target)) throw createConfigError(`${P}.table`);
}
