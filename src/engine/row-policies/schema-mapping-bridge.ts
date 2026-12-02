import type { SchemaMapping } from '@/engine/schema-mapping.js';
import type { RowPolicyCoreMapping } from '@/engine/row-policies/types.js';

export interface ToRowPolicyCoreMappingOptions {
  /** Schema containing the mapped `assignments`/`roles` tables. Defaults to `public`. */
  schema?: string;
}

/**
 * Derives the `assignments`/`roles` mapping used by
 * `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`'s `core` option
 * from an existing {@link SchemaMapping} (the same mapping already passed to
 * `createPgAdapter`/`createPgAdminRepository`), so a consumer with a custom
 * `schemaMapping` configures their `assignments`/`roles` table and column
 * names once, not twice.
 *
 * Without this, a custom `schemaMapping` and the row/column-policy base SQL
 * generators are two independent config shapes — nothing keeps them in
 * sync, so a renamed `assignments` table configured only for `createPgAdapter`
 * would leave the generated RLS/masking SQL silently pointing at the
 * library's *default* `assignments` table/column names instead.
 *
 * `mapping.schema` (if set) flows through automatically, so a consumer who
 * already set `schema` on their `SchemaMapping` doesn't need to repeat it
 * here too. An explicit `opts.schema` always wins over `mapping.schema`
 * when both are given.
 *
 * @example
 * const schemaMapping = resolveSchemaMapping({ assignments: { table: 'role_assignments' } });
 * const repository = createPgAdapter(pool, schemaMapping);
 * const { sql } = generateRowPolicyBaseSql({ core: toRowPolicyCoreMapping(schemaMapping) });
 */
export function toRowPolicyCoreMapping(
  mapping: SchemaMapping,
  opts: ToRowPolicyCoreMappingOptions = {}
): RowPolicyCoreMapping {
  const schema = opts.schema ?? mapping.schema;
  return {
    assignments: {
      schema,
      table: mapping.assignments.table,
      userId: mapping.assignments.userId,
      roleId: mapping.assignments.roleId,
      orgId: mapping.assignments.orgId,
      departmentId: mapping.assignments.departmentId,
      // Only forwarded when mapped, so unmapped consumers get unchanged SQL.
      ...(mapping.assignments.active !== undefined ? { active: mapping.assignments.active } : {}),
    },
    roles: {
      schema,
      table: mapping.roles.table,
      id: mapping.roles.id,
    },
  };
}
