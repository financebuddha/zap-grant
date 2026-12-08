# Tasks: DDL generator for the module field catalog table

One task at a time; mark `[x]` only after `npm run typecheck` and `npm test`
pass.

- [x] 1. Base SQL generator
  - [x] 1.1 Created `src/engine/module-field-catalog/sql.ts`:
        `generateModuleFieldCatalogBaseSql(opts?)` returning
        `CREATE TABLE IF NOT EXISTS <schema>.<catalogTable> (id, module_key,
        field_key, table_name, column_name, UNIQUE (module_key, field_key))`
        plus a lookup index on `module_key`; options default to
        `schema: 'public'`, `catalogTable: 'module_field_catalog'`,
        matching `ModuleFieldCatalogStoreOptions`. Pure, no DB execution;
        `schema`/`catalogTable` validated with the existing identifier
        allow-list, rejected via `ConfigError`.
  - [x] 1.2 Unit tests in `test/module-field-catalog/sql.test.ts`: default
        output shape matches `PersistedModuleFieldCatalogEntry` field-by-
        field; custom schema/table name; invalid identifiers throw
        `ConfigError`; never executes anything (returns `{ sql }` only).
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 2. Schema-qualification consistency
  - [x] 2.1 Used `quoteQualified` from `src/engine/schema-mapping.js` (the
        `schema-qualified-mapping` feature, already landed) so this
        generator's schema handling is consistent with the rest of the
        library.
  - _Requirements: 2.1_

- [x] 3. Integration with existing repository
  - [x] 3.1 `test/module-field-catalog/sql-integration.test.ts`: applies
        the generated SQL as a migration against a real Postgres test DB,
        then runs `createPgModuleFieldCatalogRepository`'s create/list/
        update/delete flow and the `DuplicateCatalogEntryError` path on
        the `(module_key, field_key)` unique constraint — confirms
        generated DDL and the existing repository agree.
  - _Requirements: 2.2_

- [x] 4. Export & documentation
  - [x] 4.1 Barrel-exported from `src/engine/module-field-catalog/index.ts`
        and from `src/index.ts` (`generateModuleFieldCatalogBaseSql`,
        `ModuleFieldCatalogBaseSqlOptions`).
  - [x] 4.2 `README.md`: added this generator alongside the persisted
        module-field-catalog docs in section 10.
  - [x] 4.3 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [x] 4.4 Full suite green: `npm run typecheck` (clean), `npm test`
        (327/327 passing), `npm run lint` (clean).
  - _Requirements: (documentation; no acceptance criteria of its own)_
