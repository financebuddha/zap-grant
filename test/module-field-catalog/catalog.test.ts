import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createModuleFieldCatalog, loadModuleFieldCatalog } from '@/engine/module-field-catalog/catalog.js';
import { createPgModuleFieldCatalogRepository } from '@/adapters/backends/pg-module-field-catalog.js';
import { createModuleFieldCatalogEntry } from '@/engine/module-field-catalog/catalog-admin.js';
import { isConfigError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

describe('createModuleFieldCatalog', () => {
  it('resolves fields to their real table/column', () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'email_management', fieldKey: 'name', tableName: 'table_b', columnName: 'name' },
      { moduleKey: 'email_management', fieldKey: 'age', tableName: 'table_c', columnName: 'age' },
    ]);
    expect(catalog.resolve('email_management', 'name')).toEqual({ tableName: 'table_b', columnName: 'name' });
    expect(catalog.resolve('email_management', 'age')).toEqual({ tableName: 'table_c', columnName: 'age' });
  });

  it('listFields returns field keys only — no table/column names anywhere in the shape', () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm', fieldKey: 'name', tableName: 'table_b', columnName: 'name' },
      { moduleKey: 'm', fieldKey: 'surname', tableName: 'table_b', columnName: 'surname' },
    ]);
    const fields = catalog.listFields('m');
    expect(fields).toEqual(['name', 'surname']);
    expect(JSON.stringify(fields)).not.toContain('table_b');
  });

  it('listFields returns an empty array for an unregistered module', () => {
    const catalog = createModuleFieldCatalog([]);
    expect(catalog.listFields('nope')).toEqual([]);
  });

  it('tablesForModule returns the distinct set of tables a module spans', () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm', fieldKey: 'name', tableName: 'table_b', columnName: 'name' },
      { moduleKey: 'm', fieldKey: 'surname', tableName: 'table_b', columnName: 'surname' },
      { moduleKey: 'm', fieldKey: 'age', tableName: 'table_c', columnName: 'age' },
    ]);
    expect(catalog.tablesForModule('m')).toEqual(['table_b', 'table_c']);
  });

  it('rejects an invalid tableName identifier at construction', () => {
    expect(() =>
      createModuleFieldCatalog([{ moduleKey: 'm', fieldKey: 'f', tableName: 'bad-name', columnName: 'c' }])
    ).toThrow();
    try {
      createModuleFieldCatalog([{ moduleKey: 'm', fieldKey: 'f', tableName: 'bad-name', columnName: 'c' }]);
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
    }
  });

  it('rejects an invalid columnName identifier at construction', () => {
    expect(() =>
      createModuleFieldCatalog([{ moduleKey: 'm', fieldKey: 'f', tableName: 't', columnName: 'bad-col' }])
    ).toThrow();
  });

  it('rejects a duplicate (moduleKey, fieldKey) pair at construction', () => {
    expect(() =>
      createModuleFieldCatalog([
        { moduleKey: 'm', fieldKey: 'f', tableName: 't1', columnName: 'c1' },
        { moduleKey: 'm', fieldKey: 'f', tableName: 't2', columnName: 'c2' },
      ])
    ).toThrow();
  });

  it('allows the same fieldKey under different moduleKeys', () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm1', fieldKey: 'f', tableName: 't1', columnName: 'c1' },
      { moduleKey: 'm2', fieldKey: 'f', tableName: 't2', columnName: 'c2' },
    ]);
    expect(catalog.resolve('m1', 'f')).toEqual({ tableName: 't1', columnName: 'c1' });
    expect(catalog.resolve('m2', 'f')).toEqual({ tableName: 't2', columnName: 'c2' });
  });

  it('allows one physical column to be registered under two different (moduleKey, fieldKey) pairs', () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm1', fieldKey: 'shared', tableName: 't', columnName: 'c' },
      { moduleKey: 'm2', fieldKey: 'alsoShared', tableName: 't', columnName: 'c' },
    ]);
    expect(catalog.resolve('m1', 'shared')).toEqual({ tableName: 't', columnName: 'c' });
    expect(catalog.resolve('m2', 'alsoShared')).toEqual({ tableName: 't', columnName: 'c' });
  });

  it('rejects resolving an unregistered field with a ConfigError', () => {
    const catalog = createModuleFieldCatalog([]);
    expect(() => catalog.resolve('m', 'nope')).toThrow();
    try {
      catalog.resolve('m', 'nope');
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
    }
  });
});

describe('loadModuleFieldCatalog', () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = await freshTestPool();
  });

  afterAll(async () => {
    await pool.end();
  });

  it('built from a seeded Postgres repository behaves identically to the in-memory catalog', async () => {
    const moduleKey = 'email_management';
    await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [randomUUID(), moduleKey]);

    const entries = [
      { moduleKey, fieldKey: 'name', tableName: 'contacts', columnName: 'name' },
      { moduleKey, fieldKey: 'age', tableName: 'profiles', columnName: 'age' },
    ];

    const inMemory = createModuleFieldCatalog(entries);

    const repo = createPgModuleFieldCatalogRepository(pool);
    for (const entry of entries) {
      await createModuleFieldCatalogEntry(repo, entry);
    }
    const persisted = await loadModuleFieldCatalog(repo);

    expect(persisted.resolve(moduleKey, 'name')).toEqual(inMemory.resolve(moduleKey, 'name'));
    expect(persisted.resolve(moduleKey, 'age')).toEqual(inMemory.resolve(moduleKey, 'age'));
    expect(new Set(persisted.listFields(moduleKey))).toEqual(new Set(inMemory.listFields(moduleKey)));
    expect(new Set(persisted.tablesForModule(moduleKey))).toEqual(
      new Set(inMemory.tablesForModule(moduleKey))
    );
  });
});
