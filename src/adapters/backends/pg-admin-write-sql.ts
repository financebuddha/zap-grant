import { createConfigError } from '@/shared/errors.js';
import { quoteIdent, quoteQualified } from '@/engine/schema-mapping.js';
import type { SchemaMapping } from '@/engine/schema-mapping.js';
import type { ConflictTargetOptions, ExtraColumns } from '@/engine/admin-repository.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function assertIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(label);
  }
  return value;
}

/** Validates every key of `extraColumns` as an identifier, returning parallel name/value arrays. */
export function splitExtraColumns(
  extraColumns: ExtraColumns | undefined,
  label: string
): { names: string[]; values: unknown[] } {
  const entries = Object.entries(extraColumns ?? {});
  const names = entries.map(([key]) => assertIdentifier(key, `${label}.extraColumns.${key}`));
  const values = entries.map(([, value]) => value);
  return { names, values };
}

/** Validates every entry of `conflictTarget`, defaulting to `[fallback]` when omitted. */
export function resolveConflictTarget(
  opts: ConflictTargetOptions | undefined,
  fallback: string,
  label: string
): string[] {
  const target = opts?.conflictTarget ?? [fallback];
  return target.map((col, i) => assertIdentifier(col, `${label}.conflictTarget[${String(i)}]`));
}

export function buildUpsertUserQuery(mapping: SchemaMapping): string {
  const u = mapping.users;
  const q = quoteIdent;
  const qt = (table: string) => quoteQualified(mapping.schema, table);
  return `
INSERT INTO ${qt(u.table)} (${q(u.id)}, ${q(u.email)}, ${q(u.name)}) VALUES ($1, $2, $3)
ON CONFLICT (${q(u.id)}) DO UPDATE SET ${q(u.email)} = EXCLUDED.${q(u.email)}, ${q(u.name)} = EXCLUDED.${q(u.name)}
RETURNING ${q(u.id)} AS id, ${q(u.email)} AS email, ${q(u.name)} AS name
`;
}

export function buildUpsertOrgQuery(mapping: SchemaMapping, extraColumnNames: string[] = []): string {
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

export function buildCreateRoleQuery(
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

export function buildCreateDepartmentQuery(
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

export function buildCreateModuleQuery(mapping: SchemaMapping, extraColumnNames: string[] = []): string {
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
