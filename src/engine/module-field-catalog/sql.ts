import { createConfigError } from '@/shared/errors.js';
import { quoteQualified } from '@/engine/schema-mapping.js';
import type { RowPolicySqlResult } from '@/engine/row-policies/types.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(label);
  }
  return value;
}

function quoteIdent(identifier: string): string {
  // identifier must already be validated; escape " as defense in depth
  return `"${identifier.replace(/"/g, '""')}"`;
}

export interface ModuleFieldCatalogBaseSqlOptions {
  /** Schema containing the catalog table. Defaults to `public`. Matches {@link ModuleFieldCatalogStoreOptions}. */
  schema?: string;
  /** Catalog table name. Defaults to `module_field_catalog`. Matches {@link ModuleFieldCatalogStoreOptions}. */
  catalogTable?: string;
}

/**
 * Generates `CREATE TABLE IF NOT EXISTS ...` SQL for the module field
 * catalog table — `id`, `module_key`, `field_key` (unique together),
 * `table_name`, `column_name` — matching {@link PersistedModuleFieldCatalogEntry}
 * field-by-field, plus a lookup index on `module_key`. Mirrors
 * `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`'s pattern for the
 * other two policy subsystems: the returned SQL is for developer review and
 * manual application, never executed by the library itself.
 *
 * @throws {ConfigError} if `schema` or `catalogTable` is not a valid identifier.
 * @example
 * const { sql } = generateModuleFieldCatalogBaseSql({ schema: 'zg_sec' });
 */
export function generateModuleFieldCatalogBaseSql(
  opts: ModuleFieldCatalogBaseSqlOptions = {}
): RowPolicySqlResult {
  const schema = assertIdentifier(opts.schema ?? 'public', 'moduleFieldCatalog.base.schema');
  const catalogTable = assertIdentifier(
    opts.catalogTable ?? 'module_field_catalog',
    'moduleFieldCatalog.base.catalogTable'
  );
  const q = quoteIdent;
  const qualifiedTable = quoteQualified(schema, catalogTable);

  const sql = `-- zap-grant module field catalog: shared/base table (review and apply manually)
CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_key text NOT NULL,
  field_key text NOT NULL,
  table_name text NOT NULL,
  column_name text NOT NULL,
  UNIQUE (module_key, field_key)
);

CREATE INDEX IF NOT EXISTS ${q(`${catalogTable}_module_key_idx`)}
  ON ${qualifiedTable} (module_key);
`;

  return { sql };
}
