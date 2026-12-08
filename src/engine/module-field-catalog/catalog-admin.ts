import type {
  CreateModuleFieldCatalogEntryInput,
  ListModuleFieldCatalogEntriesFilter,
  ModuleFieldCatalogRepository,
  PersistedModuleFieldCatalogEntry,
  UpdateModuleFieldCatalogEntryInput,
} from '@/engine/module-field-catalog/policy-types.js';

/**
 * Creates a module field catalog entry (data-only, no DDL).
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
export async function createModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  input: CreateModuleFieldCatalogEntryInput
): Promise<PersistedModuleFieldCatalogEntry> {
  return repository.createEntry(input);
}

/**
 * Updates a module field catalog entry by id (data-only, no DDL). Returns
 * null if not found.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
export async function updateModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  input: UpdateModuleFieldCatalogEntryInput
): Promise<PersistedModuleFieldCatalogEntry | null> {
  return repository.updateEntry(input);
}

/**
 * Deletes a module field catalog entry by id (data-only, no DDL). Returns
 * true if deleted.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
export async function deleteModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  id: string
): Promise<boolean> {
  return repository.deleteEntry(id);
}

/**
 * Lists module field catalog entries, optionally filtered by `moduleKey`.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
export async function listModuleFieldCatalogEntries(
  repository: ModuleFieldCatalogRepository,
  filter?: ListModuleFieldCatalogEntriesFilter
): Promise<PersistedModuleFieldCatalogEntry[]> {
  return repository.listEntries(filter);
}

/**
 * Gets a single module field catalog entry by id.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
export async function getModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  id: string
): Promise<PersistedModuleFieldCatalogEntry | null> {
  return repository.getEntry(id);
}
