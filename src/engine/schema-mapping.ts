import { readFileSync } from 'node:fs';
import { createConfigError } from '@/shared/errors.js';

/**
 * Maps the library's own core tables to a consumer's pre-existing
 * table/column names. Lets an app adopt this library against tables it
 * already has, with no renaming required.
 *
 * `users` is only consulted by {@link AdminRepository} (listing/upserting
 * users for display, or before `assignRole` for a user it's never seen) —
 * `AccessRepository`'s `check`/`explain`/`assignRole`/etc. never read a
 * user's email/name, only the `userId` string already in `assignments`, so
 * this mapping has no effect on them.
 */
export interface SchemaMapping {
  /**
   * Postgres schema containing every table below. Defaults to `public`.
   * When set to anything else, every generated SQL statement
   * schema-qualifies its table references (e.g. `"zg_core"."organizations"`)
   * instead of relying on the connection's `search_path`.
   */
  schema?: string;
  orgs: { table: string; id: string; name: string };
  departments: { table: string; id: string; name: string };
  modules: { table: string; id: string; key: string };
  roles: { table: string; id: string; name: string; isAdmin: string };
  grants: {
    table: string;
    roleId: string;
    departmentId: string;
    moduleId: string;
    actions: string;
    /**
     * Optional. Boolean column that switches a grant off without deleting it.
     * When omitted, no generated SQL mentions it (see `ADMIN_UI_SCHEMA_MAPPING`).
     */
    active?: string;
    /**
     * Optional. Nullable org column that scopes a grant to one org; a null value
     * means the grant applies in every org. When omitted, grants are org-less.
     */
    orgId?: string;
  };
  assignments: {
    table: string;
    userId: string;
    roleId: string;
    orgId: string;
    departmentId: string;
    /**
     * Optional. Boolean column that switches an assignment off without deleting
     * it. When omitted, no generated SQL mentions it.
     */
    active?: string;
  };
  users: { table: string; id: string; email: string; name: string };
  roleParents: { table: string; childRoleId: string; parentRoleId: string };
}

/** Only the tables/columns that differ from {@link DEFAULT_SCHEMA_MAPPING} need to be given. */
export type PartialSchemaMapping = {
  [K in keyof SchemaMapping]?: Partial<SchemaMapping[K]>;
};

export const DEFAULT_SCHEMA_MAPPING: SchemaMapping = {
  schema: 'public',
  orgs: { table: 'orgs', id: 'id', name: 'name' },
  departments: { table: 'departments', id: 'id', name: 'name' },
  modules: { table: 'modules', id: 'id', key: 'key' },
  roles: { table: 'roles', id: 'id', name: 'name', isAdmin: 'is_admin' },
  grants: {
    table: 'grants',
    roleId: 'role_id',
    departmentId: 'department_id',
    moduleId: 'module_id',
    actions: 'actions',
  },
  assignments: {
    table: 'assignments',
    userId: 'user_id',
    roleId: 'role_id',
    orgId: 'org_id',
    departmentId: 'department_id',
  },
  users: { table: 'users', id: 'id', email: 'email', name: 'name' },
  roleParents: { table: 'role_parents', childRoleId: 'child_role_id', parentRoleId: 'parent_role_id' },
};

/**
 * Partial mapping that turns on the three optional admin-UI columns
 * (`assignments.active`, `grants.active`, `grants.orgId`) with their default
 * names. Use it for a database that applied migration `0003`. It is opt-in:
 * {@link DEFAULT_SCHEMA_MAPPING} does not set them, so a database that never
 * applied that migration keeps working.
 *
 * @example
 * const repository = createPgAdapter(pool, ADMIN_UI_SCHEMA_MAPPING);
 * const withSchema = { ...ADMIN_UI_SCHEMA_MAPPING, schema: 'access' };
 */
export const ADMIN_UI_SCHEMA_MAPPING: PartialSchemaMapping = {
  assignments: { active: 'active' },
  grants: { active: 'active', orgId: 'org_id' },
};

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertValidIdentifier(fieldPath: string, value: unknown): void {
  // typeof first: RegExp.test coerces, so `true` (e.g. from JSON config) would pass as a column named "true".
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(`schemaMapping.${fieldPath} (${JSON.stringify(value)})`);
  }
}

/**
 * Deep-merges a partial override over {@link DEFAULT_SCHEMA_MAPPING}, then
 * validates every resulting table/column name against a strict identifier
 * allow-list, since these names are spliced directly into SQL text.
 *
 * @throws {ConfigError} Naming the offending field, if any identifier fails validation.
 * @example
 * const mapping = resolveSchemaMapping({ orgs: { table: 'companies', name: 'company_name' } });
 */
export function resolveSchemaMapping(partial: PartialSchemaMapping = {}): SchemaMapping {
  const resolved: SchemaMapping = {
    schema: partial.schema ?? DEFAULT_SCHEMA_MAPPING.schema,
    orgs: { ...DEFAULT_SCHEMA_MAPPING.orgs, ...partial.orgs },
    departments: { ...DEFAULT_SCHEMA_MAPPING.departments, ...partial.departments },
    modules: { ...DEFAULT_SCHEMA_MAPPING.modules, ...partial.modules },
    roles: { ...DEFAULT_SCHEMA_MAPPING.roles, ...partial.roles },
    grants: { ...DEFAULT_SCHEMA_MAPPING.grants, ...partial.grants },
    assignments: { ...DEFAULT_SCHEMA_MAPPING.assignments, ...partial.assignments },
    users: { ...DEFAULT_SCHEMA_MAPPING.users, ...partial.users },
    roleParents: { ...DEFAULT_SCHEMA_MAPPING.roleParents, ...partial.roleParents },
  };

  assertValidIdentifier('schema', resolved.schema ?? 'public');

  // Every property of every table shape in SchemaMapping (other than `schema`,
  // validated above) is a string, except the optional admin-UI columns, which
  // may be absent; the cast reflects that without a second assertion inside
  // the inner loop.
  for (const [tableKey, columns] of Object.entries(resolved) as [
    string,
    Record<string, string | undefined>,
  ][]) {
    if (tableKey === 'schema') continue;
    for (const [columnKey, value] of Object.entries(columns)) {
      // Optional mapping fields (active, orgId) are validated only when present.
      if (value === undefined) continue;
      assertValidIdentifier(`${tableKey}.${columnKey}`, value);
    }
  }

  return resolved;
}

/** Double-quotes a validated SQL identifier (escaping an embedded `"`, defense in depth). */
export function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

/**
 * Qualifies `table` with `schema`, unless `schema` is `public` or omitted —
 * in which case the output is identical to {@link quoteIdent}'s, preserving
 * today's unqualified SQL for consumers who never set a custom schema.
 */
export function quoteQualified(schema: string | undefined, table: string): string {
  if (!schema || schema === 'public') return quoteIdent(table);
  return `${quoteIdent(schema)}.${quoteIdent(table)}`;
}

/**
 * Reads a JSON file at `path` as a {@link PartialSchemaMapping} and resolves
 * it via {@link resolveSchemaMapping} — same deep-merge-onto-defaults and
 * identifier validation, just sourced from a file instead of an inline
 * object. Never scans the filesystem or looks for a conventional filename;
 * `path` must always be supplied explicitly by the caller.
 *
 * @throws {ConfigError} naming `path` if the file is missing/unreadable, is
 *   not valid JSON, or resolves to an invalid identifier anywhere.
 * @example
 * const mapping = loadSchemaMappingFromFile('./zapgrant.schema.json');
 */
export function loadSchemaMappingFromFile(path: string): SchemaMapping {
  let raw: string;
  try {
    raw = readFileSync(path, 'utf8');
  } catch {
    throw createConfigError(`schemaMapping (file: ${path}, not found or unreadable)`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw createConfigError(`schemaMapping (file: ${path}, invalid JSON)`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw createConfigError(`schemaMapping (file: ${path}, expected a JSON object)`);
  }

  return resolveSchemaMapping(parsed);
}
