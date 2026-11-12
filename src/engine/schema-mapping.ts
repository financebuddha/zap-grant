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
  orgs: { table: string; id: string; name: string };
  departments: { table: string; id: string; name: string };
  modules: { table: string; id: string; key: string };
  roles: { table: string; id: string; name: string; isAdmin: string };
  grants: { table: string; roleId: string; departmentId: string; moduleId: string; actions: string };
  assignments: { table: string; userId: string; roleId: string; orgId: string; departmentId: string };
  users: { table: string; id: string; email: string; name: string };
  roleParents: { table: string; childRoleId: string; parentRoleId: string };
}

/** Only the tables/columns that differ from {@link DEFAULT_SCHEMA_MAPPING} need to be given. */
export type PartialSchemaMapping = {
  [K in keyof SchemaMapping]?: Partial<SchemaMapping[K]>;
};

export const DEFAULT_SCHEMA_MAPPING: SchemaMapping = {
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
  roleParents: { table: 'zg_role_parents', childRoleId: 'child_role_id', parentRoleId: 'parent_role_id' },
};

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertValidIdentifier(fieldPath: string, value: string): void {
  if (!IDENTIFIER_PATTERN.test(value)) {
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
    orgs: { ...DEFAULT_SCHEMA_MAPPING.orgs, ...partial.orgs },
    departments: { ...DEFAULT_SCHEMA_MAPPING.departments, ...partial.departments },
    modules: { ...DEFAULT_SCHEMA_MAPPING.modules, ...partial.modules },
    roles: { ...DEFAULT_SCHEMA_MAPPING.roles, ...partial.roles },
    grants: { ...DEFAULT_SCHEMA_MAPPING.grants, ...partial.grants },
    assignments: { ...DEFAULT_SCHEMA_MAPPING.assignments, ...partial.assignments },
    users: { ...DEFAULT_SCHEMA_MAPPING.users, ...partial.users },
    roleParents: { ...DEFAULT_SCHEMA_MAPPING.roleParents, ...partial.roleParents },
  };

  // Every property of every table shape in SchemaMapping is a string; the cast reflects
  // that without needing a second assertion inside the inner loop.
  for (const [tableKey, columns] of Object.entries(resolved) as [string, Record<string, string>][]) {
    for (const [columnKey, value] of Object.entries(columns)) {
      assertValidIdentifier(`${tableKey}.${columnKey}`, value);
    }
  }

  return resolved;
}

/** Double-quotes a validated SQL identifier (escaping an embedded `"`, defense in depth). */
export function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}
