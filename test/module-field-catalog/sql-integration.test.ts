import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { generateModuleFieldCatalogBaseSql } from '@/engine/module-field-catalog/sql.js';
import { createPgModuleFieldCatalogRepository } from '@/adapters/backends/pg-module-field-catalog.js';
import { isDuplicateCatalogEntryError } from '@/shared/errors.js';
import { testDatabaseUrl } from '../helpers/test-db.js';

/**
 * Proves module-field-catalog-ddl: the generated DDL and the existing
 * data-only repository agree with no manual schema edits, including the
 * (module_key, field_key) unique constraint the repository's
 * DuplicateCatalogEntryError path depends on.
 */
let pool: pg.Pool;

beforeAll(async () => {
  pool = new pg.Pool({ connectionString: testDatabaseUrl() });
  await pool.query('DROP TABLE IF EXISTS generated_module_field_catalog CASCADE');
  await pool.query(generateModuleFieldCatalogBaseSql({ catalogTable: 'generated_module_field_catalog' }).sql);
});

afterAll(async () => {
  await pool.query('DROP TABLE IF EXISTS generated_module_field_catalog CASCADE');
  await pool.end();
});

describe('createPgModuleFieldCatalogRepository against generateModuleFieldCatalogBaseSql output', () => {
  it('creates, lists, updates, and deletes entries', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool, {
      catalogTable: 'generated_module_field_catalog',
    });

    const entry = await repo.createEntry({
      moduleKey: 'billing',
      fieldKey: 'amount',
      tableName: 'invoices',
      columnName: 'amount_cents',
    });
    expect(entry).toMatchObject({ moduleKey: 'billing', fieldKey: 'amount', tableName: 'invoices' });

    const listed = await repo.listEntries({ moduleKey: 'billing' });
    expect(listed).toHaveLength(1);

    const updated = await repo.updateEntry({ id: entry.id, columnName: 'amount_in_cents' });
    expect(updated?.columnName).toBe('amount_in_cents');

    const deleted = await repo.deleteEntry(entry.id);
    expect(deleted).toBe(true);
  });

  it('throws DuplicateCatalogEntryError on a repeated (module_key, field_key) pair', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool, {
      catalogTable: 'generated_module_field_catalog',
    });
    await repo.createEntry({
      moduleKey: 'billing',
      fieldKey: 'total',
      tableName: 'invoices',
      columnName: 'total_cents',
    });
    try {
      await repo.createEntry({
        moduleKey: 'billing',
        fieldKey: 'total',
        tableName: 'invoices',
        columnName: 'other_column',
      });
      expect.unreachable();
    } catch (err) {
      expect(isDuplicateCatalogEntryError(err)).toBe(true);
    }
  });
});
