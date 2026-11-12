import { describe, expect, it } from 'vitest';
import { createModuleFieldCatalog } from '@/engine/module-field-catalog/catalog.js';
import { isConfigError } from '@/shared/errors.js';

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
