/** A single stored module field catalog entry (Req 1, Req 2). */
export interface PersistedModuleFieldCatalogEntry {
  id: string;
  /** Business-facing module key, FK to `modules.key`. */
  moduleKey: string;
  /** Business-facing field key, unique together with `moduleKey`. */
  fieldKey: string;
  /** Real table name this field lives on (validated identifier). */
  tableName: string;
  /** Real column name this field lives on (validated identifier). */
  columnName: string;
}

export interface CreateModuleFieldCatalogEntryInput {
  /**
   * Must reference an existing module's `key` column, NOT its `id` — unlike
   * every other admin FK in this library (`grants.roleId`, `roleParents.*`,
   * etc.), which reference `id`. Passing a module `id` here throws
   * `InvalidReferenceError`.
   */
  moduleKey: string;
  fieldKey: string;
  tableName: string;
  columnName: string;
}

export interface UpdateModuleFieldCatalogEntryInput {
  id: string;
  tableName?: string;
  columnName?: string;
}

export interface ListModuleFieldCatalogEntriesFilter {
  moduleKey?: string;
}

/** Data-only read/write access to stored module field catalog entries (no DDL). */
export interface ModuleFieldCatalogRepository {
  createEntry(input: CreateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry>;
  updateEntry(input: UpdateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry | null>;
  deleteEntry(id: string): Promise<boolean>;
  listEntries(filter?: ListModuleFieldCatalogEntriesFilter): Promise<PersistedModuleFieldCatalogEntry[]>;
  getEntry(id: string): Promise<PersistedModuleFieldCatalogEntry | null>;
}

export interface ModuleFieldCatalogStoreOptions {
  /** Schema containing the catalog table. Defaults to `public`. */
  schema?: string;
  /** Catalog table name. Defaults to `module_field_catalog`. */
  catalogTable?: string;
}
