import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgModuleFieldCatalogRepository } from '@/adapters/backends/pg-module-field-catalog.js';
import {
  createModuleFieldCatalogEntry,
  deleteModuleFieldCatalogEntry,
  getModuleFieldCatalogEntry,
  listModuleFieldCatalogEntries,
  updateModuleFieldCatalogEntry,
} from '@/engine/module-field-catalog/catalog-admin.js';
import { isConfigError, isDuplicateCatalogEntryError, isInvalidReferenceError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshTestPool();
});

afterAll(async () => {
  await pool.end();
});

const MODULE_KEY = 'email_management';

beforeEach(async () => {
  await pool.query('DELETE FROM zg_module_field_catalog');
  await pool.query('DELETE FROM modules');
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [randomUUID(), MODULE_KEY]);
});

describe('pg module field catalog repository (data-only CRUD)', () => {
  it('creates, gets, lists, updates, and deletes an entry', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool);

    const created = await createModuleFieldCatalogEntry(repo, {
      moduleKey: MODULE_KEY,
      fieldKey: 'name',
      tableName: 'contacts',
      columnName: 'full_name',
    });

    expect(created.id).toBeTruthy();
    expect(created.moduleKey).toBe(MODULE_KEY);
    expect(created.fieldKey).toBe('name');
    expect(created.tableName).toBe('contacts');
    expect(created.columnName).toBe('full_name');

    const fetched = await getModuleFieldCatalogEntry(repo, created.id);
    expect(fetched).toEqual(created);

    const listed = await listModuleFieldCatalogEntries(repo, { moduleKey: MODULE_KEY });
    expect(listed.map((e) => e.id)).toContain(created.id);

    const updated = await updateModuleFieldCatalogEntry(repo, {
      id: created.id,
      columnName: 'display_name',
    });
    expect(updated).not.toBeNull();
    expect(updated?.columnName).toBe('display_name');
    expect(updated?.tableName).toBe('contacts'); // unchanged

    const deleted = await deleteModuleFieldCatalogEntry(repo, created.id);
    expect(deleted).toBe(true);
    expect(await getModuleFieldCatalogEntry(repo, created.id)).toBeNull();
    expect(await deleteModuleFieldCatalogEntry(repo, created.id)).toBe(false);
  });

  it('lists every module when no filter is given', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool);
    await createModuleFieldCatalogEntry(repo, {
      moduleKey: MODULE_KEY,
      fieldKey: 'name',
      tableName: 'contacts',
      columnName: 'name',
    });
    const listed = await listModuleFieldCatalogEntries(repo);
    expect(listed.length).toBeGreaterThanOrEqual(1);
  });

  it('rejects a duplicate (moduleKey, fieldKey) pair', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool);
    await createModuleFieldCatalogEntry(repo, {
      moduleKey: MODULE_KEY,
      fieldKey: 'name',
      tableName: 'contacts',
      columnName: 'name',
    });

    await expect(
      createModuleFieldCatalogEntry(repo, {
        moduleKey: MODULE_KEY,
        fieldKey: 'name',
        tableName: 'contacts',
        columnName: 'other',
      })
    ).rejects.toSatisfy(isDuplicateCatalogEntryError);
  });

  it('rejects an unknown moduleKey', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool);
    await expect(
      createModuleFieldCatalogEntry(repo, {
        moduleKey: 'does-not-exist',
        fieldKey: 'name',
        tableName: 'contacts',
        columnName: 'name',
      })
    ).rejects.toSatisfy(isInvalidReferenceError);
  });

  it('rejects an invalid tableName/columnName identifier', async () => {
    const repo = createPgModuleFieldCatalogRepository(pool);
    await expect(
      createModuleFieldCatalogEntry(repo, {
        moduleKey: MODULE_KEY,
        fieldKey: 'name',
        tableName: 'bad-name',
        columnName: 'name',
      })
    ).rejects.toSatisfy(isConfigError);

    await expect(
      createModuleFieldCatalogEntry(repo, {
        moduleKey: MODULE_KEY,
        fieldKey: 'name',
        tableName: 'contacts',
        columnName: 'bad-col',
      })
    ).rejects.toSatisfy(isConfigError);
  });
});
