import { quoteIdent, quoteQualified } from '@/engine/schema-mapping.js';
import type { SchemaMapping } from '@/engine/schema-mapping.js';
import type { ListOptions } from '@/engine/admin-repository.js';
import { assertIdentifier } from '@/adapters/backends/pg-admin-write-sql.js';
import { createConfigError } from '@/shared/errors.js';

/** Prefix reserved for extra-column aliases, so an extra column named `id` or `name` cannot collide with the base columns. */
const EXTRA_PREFIX = 'extra__';

/** Validates `opts.extraColumns` against the identifier allow-list; returns the de-duplicated names. */
export function resolveListExtraColumns(opts: ListOptions | undefined, label: string): string[] {
  const names = (opts?.extraColumns ?? []).map((c) => assertIdentifier(c, `${label}.extraColumns.${c}`));
  return [...new Set(names)];
}

/** `alias` qualifies the column in a joined query, where `created_at` etc. exist on several tables. */
function extraSelect(names: string[], alias?: string): string {
  const col = (c: string) => (alias ? `${alias}.${quoteIdent(c)}` : quoteIdent(c));
  return names.map((c) => `, ${col(c)} AS ${quoteIdent(EXTRA_PREFIX + c)}`).join('');
}

/** Validated `opts.orderBy`; undefined when none was given. */
export function resolveListOrderBy(
  opts: ListOptions | undefined,
  label: string
): { column: string; direction: 'ASC' | 'DESC' } | undefined {
  const o = opts?.orderBy;
  if (!o) return undefined;
  const column = assertIdentifier(o.column, `${label}.orderBy.column`);
  // Typed as 'asc' | 'desc', but plain JS callers can pass anything.
  const direction: string | undefined = o.direction;
  if (direction !== undefined && direction !== 'asc' && direction !== 'desc') {
    throw createConfigError(`${label}.orderBy.direction`);
  }
  return { column, direction: direction === 'desc' ? 'DESC' : 'ASC' };
}

/** `ORDER BY` prefix for the requested sort (empty when none): nulls last, before the list's default order. */
function orderByPrefix(
  order: { column: string; direction: 'ASC' | 'DESC' } | undefined,
  alias?: string
): string {
  if (!order) return '';
  const col = alias ? `${alias}.${quoteIdent(order.column)}` : quoteIdent(order.column);
  return `${col} ${order.direction} NULLS LAST, `;
}

/**
 * Adds an `extra` object to a list row when extra columns were requested. With
 * none requested the base row is returned untouched, so an omitted argument
 * gives exactly today's shape (R5.3).
 */
export function withExtra<T extends object>(
  base: T,
  raw: Record<string, unknown>,
  names: string[]
): T & { extra?: Record<string, unknown> } {
  if (names.length === 0) return base;
  return { ...base, extra: Object.fromEntries(names.map((n) => [n, raw[EXTRA_PREFIX + n]])) };
}

export function buildListRolesQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
  const r = mapping.roles;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(r.id)} AS id, ${q(r.name)} AS name, ${q(r.isAdmin)} AS is_admin${extraSelect(extra)} FROM ${qt(r.table)} ORDER BY ${orderByPrefix(order)}${q(r.name)}`;
}

export function buildListDepartmentsQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
  const d = mapping.departments;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(d.id)} AS id, ${q(d.name)} AS name${extraSelect(extra)} FROM ${qt(d.table)} ORDER BY ${orderByPrefix(order)}${q(d.name)}`;
}

export function buildListModulesQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
  const m = mapping.modules;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(m.id)} AS id, ${q(m.key)} AS key${extraSelect(extra)} FROM ${qt(m.table)} ORDER BY ${orderByPrefix(order)}${q(m.key)}`;
}

export function buildListUsersQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
  const u = mapping.users;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name${extraSelect(extra)} FROM ${qt(u.table)} ORDER BY ${orderByPrefix(order)}${q(u.id)}`;
}

export function buildListOrgsQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
  const o = mapping.orgs;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `SELECT ${q(o.id)} AS id, ${q(o.name)} AS name${extraSelect(extra)} FROM ${qt(o.table)} ORDER BY ${orderByPrefix(order)}${q(o.name)}`;
}

export function buildListAssignmentsQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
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
       a.${q(a.departmentId)} AS department_id, d.${q(d.name)} AS department_name,
       ${a.active ? `a.${q(a.active)}` : 'true'} AS active${extraSelect(extra, 'a')}
FROM ${qt(a.table)} a
JOIN ${qt(u.table)} u ON u.${q(u.id)} = a.${q(a.userId)}
JOIN ${qt(r.table)} r ON r.${q(r.id)} = a.${q(a.roleId)}
JOIN ${qt(o.table)} o ON o.${q(o.id)} = a.${q(a.orgId)}
LEFT JOIN ${qt(d.table)} d ON d.${q(d.id)} = a.${q(a.departmentId)}
ORDER BY ${orderByPrefix(order, 'a')}u.${q(u.email)}, o.${q(o.name)}, r.${q(r.name)}
`;
}

export function buildListGrantsQuery(
  mapping: SchemaMapping,
  extra: string[] = [],
  order?: { column: string; direction: 'ASC' | 'DESC' }
): string {
  const g = mapping.grants;
  const r = mapping.roles;
  const d = mapping.departments;
  const m = mapping.modules;
  const o = mapping.orgs;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
SELECT g.${q(g.roleId)} AS role_id, r.${q(r.name)} AS role_name,
       g.${q(g.departmentId)} AS department_id, d.${q(d.name)} AS department_name,
       g.${q(g.moduleId)} AS module_id, m.${q(m.key)} AS module_key,
       g.${q(g.actions)} AS actions,
       ${g.active ? `g.${q(g.active)}` : 'true'} AS active,
       ${g.orgId ? `g.${q(g.orgId)}` : 'NULL'} AS org_id,
       ${g.orgId ? `o.${q(o.name)}` : 'NULL'} AS org_name${extraSelect(extra, 'g')}
FROM ${qt(g.table)} g
JOIN ${qt(r.table)} r ON r.${q(r.id)} = g.${q(g.roleId)}
JOIN ${qt(d.table)} d ON d.${q(d.id)} = g.${q(g.departmentId)}
JOIN ${qt(m.table)} m ON m.${q(m.id)} = g.${q(g.moduleId)}${g.orgId ? `\nLEFT JOIN ${qt(o.table)} o ON o.${q(o.id)} = g.${q(g.orgId)}` : ''}
ORDER BY ${orderByPrefix(order, 'g')}r.${q(r.name)}, d.${q(d.name)}, m.${q(m.key)}${g.orgId ? `, o.${q(o.name)} NULLS FIRST` : ''}
`;
}
