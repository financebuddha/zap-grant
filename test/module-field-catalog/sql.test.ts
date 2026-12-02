import { describe, expect, it } from 'vitest';
import { generateModuleFieldCatalogBaseSql } from '@/engine/module-field-catalog/sql.js';
import { isConfigError, type ConfigError } from '@/shared/errors.js';

describe('generateModuleFieldCatalogBaseSql', () => {
  it('generates the catalog table with defaults, matching PersistedModuleFieldCatalogEntry field-by-field', () => {
    const { sql } = generateModuleFieldCatalogBaseSql();
    // schema defaults to 'public', which quoteQualified leaves unqualified
    // (consistent with every other generator in this library).
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "module_field_catalog"');
    expect(sql).toContain('id uuid PRIMARY KEY DEFAULT gen_random_uuid()');
    expect(sql).toContain('module_key text NOT NULL');
    expect(sql).toContain('field_key text NOT NULL');
    expect(sql).toContain('table_name text NOT NULL');
    expect(sql).toContain('column_name text NOT NULL');
    expect(sql).toContain('UNIQUE (module_key, field_key)');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "module_field_catalog_module_key_idx"');
  });

  it('never executes anything — returns SQL text only', () => {
    const result = generateModuleFieldCatalogBaseSql();
    expect(Object.keys(result)).toEqual(['sql']);
    expect(typeof result.sql).toBe('string');
  });

  it('respects a custom schema and catalog table name', () => {
    const { sql } = generateModuleFieldCatalogBaseSql({ schema: 'zg_sec', catalogTable: 'custom_catalog' });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "zg_sec"."custom_catalog"');
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "custom_catalog_module_key_idx"');
    expect(sql).toContain('ON "zg_sec"."custom_catalog" (module_key)');
  });

  it('rejects an invalid schema identifier', () => {
    try {
      generateModuleFieldCatalogBaseSql({ schema: 'bad schema' });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('schema');
    }
  });

  it('rejects an invalid catalogTable identifier', () => {
    try {
      generateModuleFieldCatalogBaseSql({ catalogTable: 'bad-table' });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('catalogTable');
    }
  });
});
