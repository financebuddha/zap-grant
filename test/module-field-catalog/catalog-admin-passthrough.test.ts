/* eslint-disable @typescript-eslint/unbound-method -- asserting on repository-interface mock calls via vi.fn() */
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  createModuleFieldCatalogEntry,
  deleteModuleFieldCatalogEntry,
  getModuleFieldCatalogEntry,
  listModuleFieldCatalogEntries,
  updateModuleFieldCatalogEntry,
} from '@/engine/module-field-catalog/catalog-admin.js';
import type {
  ModuleFieldCatalogRepository,
  PersistedModuleFieldCatalogEntry,
} from '@/engine/module-field-catalog/policy-types.js';

function fakeRepo(): ModuleFieldCatalogRepository & {
  [K in keyof ModuleFieldCatalogRepository]: ReturnType<typeof vi.fn>;
} {
  return {
    createEntry: vi.fn(
      (input) => Promise.resolve({ id: randomUUID(), ...input }) as Promise<PersistedModuleFieldCatalogEntry>
    ),
    updateEntry: vi.fn(() => Promise.resolve(null)),
    deleteEntry: vi.fn(() => Promise.resolve(true)),
    listEntries: vi.fn(() => Promise.resolve([])),
    getEntry: vi.fn(() => Promise.resolve(null)),
  };
}

describe('module field catalog admin pass-through functions', () => {
  it('createModuleFieldCatalogEntry delegates to repository.createEntry', async () => {
    const repo = fakeRepo();
    const input = { moduleKey: 'm', fieldKey: 'f', tableName: 't', columnName: 'c' };
    const result = await createModuleFieldCatalogEntry(repo, input);
    expect(repo.createEntry).toHaveBeenCalledWith(input);
    expect(result).toMatchObject(input);
  });

  it('updateModuleFieldCatalogEntry delegates to repository.updateEntry', async () => {
    const repo = fakeRepo();
    const input = { id: 'x', tableName: 't2' };
    await updateModuleFieldCatalogEntry(repo, input);
    expect(repo.updateEntry).toHaveBeenCalledWith(input);
  });

  it('deleteModuleFieldCatalogEntry delegates to repository.deleteEntry', async () => {
    const repo = fakeRepo();
    const result = await deleteModuleFieldCatalogEntry(repo, 'x');
    expect(repo.deleteEntry).toHaveBeenCalledWith('x');
    expect(result).toBe(true);
  });

  it('listModuleFieldCatalogEntries delegates to repository.listEntries', async () => {
    const repo = fakeRepo();
    const filter = { moduleKey: 'm' };
    await listModuleFieldCatalogEntries(repo, filter);
    expect(repo.listEntries).toHaveBeenCalledWith(filter);
  });

  it('getModuleFieldCatalogEntry delegates to repository.getEntry', async () => {
    const repo = fakeRepo();
    await getModuleFieldCatalogEntry(repo, 'x');
    expect(repo.getEntry).toHaveBeenCalledWith('x');
  });
});
