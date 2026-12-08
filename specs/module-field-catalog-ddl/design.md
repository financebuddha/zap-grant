# Design: DDL generator for the module field catalog table

## Overview

Add `generateModuleFieldCatalogBaseSql`, following the exact pattern of
`generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`: a pure function in
a new `src/engine/module-field-catalog/sql.ts` module that returns
`CREATE TABLE IF NOT EXISTS ...` + supporting index SQL as a string, never
executing it. Column shape is derived directly from
`PersistedModuleFieldCatalogEntry` (`id`, `module_key`, `field_key`,
`table_name`, `column_name`), with a unique constraint on
`(module_key, field_key)` matching `createPgModuleFieldCatalogRepository`'s
existing `DuplicateCatalogEntryError` behavior (confirmed in
`pg-module-field-catalog.ts`).

**Alternatives rejected:**

- **Auto-create the table from inside `createPgModuleFieldCatalogRepository`
  on first use.** Rejected — every other persisted object in this library
  (row-policy table, column-policy table) is created via a developer-applied
  migration, never by the library at runtime; doing this differently for
  the catalog table would be an inconsistent, surprising exception.
- **Bake the DDL into `createPgModuleFieldCatalogRepository`'s module as a
  comment/string constant instead of an exported function.** Rejected —
  not callable/testable the same way as the other two generators, and
  wouldn't support `schema`/`viewSchema`-style options consistently.

## Public API

```ts
// src/engine/module-field-catalog/sql.ts
interface ModuleFieldCatalogBaseSqlOptions {
  schema?: string;        // defaults to 'public', reuses ModuleFieldCatalogStoreOptions shape
  catalogTable?: string;  // defaults to 'module_field_catalog'
}

function generateModuleFieldCatalogBaseSql(
  opts?: ModuleFieldCatalogBaseSqlOptions
): RowPolicySqlResult; // { sql } — reuses the existing result shape
```

Exported from `src/engine/module-field-catalog/index.ts` and from the
`zap-grant` root (`src/index.ts`), alongside
`createPgModuleFieldCatalogRepository`'s existing exports.

## Architecture

```
generateModuleFieldCatalogBaseSql({ schema: 'zg_sec', catalogTable: 'module_field_catalog' })
  qualifiedTable = quoteQualified(schema, catalogTable)
  → CREATE TABLE IF NOT EXISTS "zg_sec"."module_field_catalog" (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      module_key text NOT NULL,
      field_key text NOT NULL,
      table_name text NOT NULL,
      column_name text NOT NULL,
      UNIQUE (module_key, field_key)
    );
    CREATE INDEX IF NOT EXISTS "module_field_catalog_module_key_idx"
      ON "zg_sec"."module_field_catalog" (module_key);
```

Reuses `quoteIdent`/`quoteQualified` (from `schema-qualified-mapping`, once
landed — otherwise `quoteIdent` alone, qualifying manually, consistent with
`generateRowPolicyBaseSql`'s current `${q(schema)}.${q(policyTable)}`
pattern) and the existing identifier-validation discipline: `schema`/
`catalogTable` validated with `IDENTIFIER_PATTERN`, rejected via
`ConfigError`.

## Configuration

No new top-level config object — `ModuleFieldCatalogBaseSqlOptions` mirrors
the existing `ModuleFieldCatalogStoreOptions` shape (`schema`,
`catalogTable`) already used by `createPgModuleFieldCatalogRepository`, so a
consumer configures schema/table name once conceptually and can pass the
same values to both the generator and the repository factory.

## Error model

- `createConfigError('moduleFieldCatalog.schema')` /
  `createConfigError('moduleFieldCatalog.catalogTable')` — invalid
  identifiers, same `ConfigError` factory used by the row/column-policy
  generators.
- No new error classes.

## Lifecycle

Pure, synchronous, no DB execution — called once at migration-authoring
time, same lifecycle as `generateRowPolicyBaseSql`/
`generateColumnPolicyBaseSql`.

## Packaging

No new entry point; ships from the existing `zap-grant` root export.

## Testing

- **Unit (`test/module-field-catalog/sql.test.ts`):** default output shape
  (table + unique constraint + index matches `PersistedModuleFieldCatalogEntry`
  field-by-field); custom `schema`/`catalogTable`; invalid identifiers throw
  `ConfigError`; function never executes anything (returns `{ sql }` only).
- **Integration (real Postgres, existing catalog repo suite):** apply the
  generated SQL as a migration, then run `createPgModuleFieldCatalogRepository`'s
  existing CRUD tests unmodified against it — confirms generated DDL and
  existing repository code agree with no manual schema edits
  (Requirement 2.2).

## Compatibility

Purely additive — new exported function, no changes to
`PersistedModuleFieldCatalogEntry`, `ModuleFieldCatalogRepository`, or
`createPgModuleFieldCatalogRepository`. Consumers who already hand-wrote
their own DDL (today's only option) are unaffected; they may optionally
switch to the generated SQL.
