# Tasks: Persisted module field catalog

Implementation plan for `specs/module-field-catalog-persistence/{requirements,design}.md`.
One task at a time; `npm run typecheck` and `npm test` must pass before checking
a box.

- [x] 1. New error type
  - [x] 1.1 Add `DuplicateCatalogEntryError`/`createDuplicateCatalogEntryError`/`isDuplicateCatalogEntryError` to `src/shared/errors.ts`, following the existing `createXError`/`isXError` pattern (fields: `name`, `moduleKey`, `fieldKey`, `cause`)
  - [x] 1.2 Unit tests in `test/errors.test.ts` for the new factory/guard
  - _Requirements: 1.3, 4.2_

- [x] 2. Schema + migration
  - [x] 2.1 Add `moduleFieldCatalog` Drizzle table to `src/adapters/backends/pg-schema.ts` (`module_key text REFERENCES modules(key)`, `unique(module_key, field_key)`), per `design.md`'s "Data model" section
  - [x] 2.2 Run `npm run db:generate` to produce the new migration file under `migrations/`; review the generated SQL matches `design.md` exactly before committing it
  - _Requirements: 1.1, 1.2, 1.5_

- [x] 3. Repository types
  - [x] 3.1 Create `src/engine/module-field-catalog/policy-types.ts`: `PersistedModuleFieldCatalogEntry`, `CreateModuleFieldCatalogEntryInput`, `UpdateModuleFieldCatalogEntryInput`, `ListModuleFieldCatalogEntriesFilter`, `ModuleFieldCatalogRepository`, `ModuleFieldCatalogStoreOptions`
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

- [x] 4. Postgres repository implementation
  - [x] 4.1 Create `src/adapters/backends/pg-module-field-catalog.ts`: `createPgModuleFieldCatalogRepository(db, opts?)` implementing `createEntry`/`updateEntry`/`deleteEntry`/`listEntries`/`getEntry`, mirroring `pg-row-policies.ts`'s structure (`assertStoreIdentifier`, `resolveStore`, row-mapping helper)
  - [x] 4.2 Validate `fieldKey`/`moduleKey` as non-empty strings and `tableName`/`columnName` as SQL identifiers (`ConfigError` on failure); translate unique-violation (`23505`) to `DuplicateCatalogEntryError` and foreign-key-violation (`23503`) to `InvalidReferenceError('moduleKey', ...)`
  - [x] 4.3 Repository contract tests in `test/module-field-catalog/catalog-admin.test.ts` against the real Postgres adapter (via `test/helpers/test-db.ts`): create/update/delete/list/get, duplicate pair, unknown `moduleKey`, invalid identifier
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 4.1, 4.2, 5.1_

- [x] 5. Admin pass-through functions
  - [x] 5.1 Create `src/engine/module-field-catalog/catalog-admin.ts`: `createModuleFieldCatalogEntry`/`updateModuleFieldCatalogEntry`/`deleteModuleFieldCatalogEntry`/`listModuleFieldCatalogEntries`/`getModuleFieldCatalogEntry`, each a thin pass-through to the repository (same shape as `row-policies/admin.ts`), each with the R2.7 "no caller-role gating" TSDoc paragraph
  - [x] 5.2 Tests covering the pass-through behavior (can reuse a fake `ModuleFieldCatalogRepository` test double rather than hitting Postgres again)
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.7_

- [x] 6. `loadModuleFieldCatalog`
  - [x] 6.1 Add `loadModuleFieldCatalog(repository, filter?)` to `src/engine/module-field-catalog/catalog.ts`, delegating to `repository.listEntries(filter)` then `createModuleFieldCatalog(entries)`
  - [x] 6.2 Test in `test/module-field-catalog/catalog.test.ts`: seed identical entries via `createModuleFieldCatalog` (in-memory) and via a seeded Postgres repository, assert `resolve`/`listFields`/`tablesForModule` return identical results for both
  - _Requirements: 3.1, 3.2, 3.3, 5.2_

- [x] 7. Public exports
  - [x] 7.1 Update `src/engine/module-field-catalog/index.ts` to re-export `catalog-admin.js` and `policy-types.js`
  - [x] 7.2 Update `src/index.ts`: export the new types/functions under the existing "Module field catalog" section; export the new error factory/guard alongside the existing ones from `@/shared/errors.js` (already re-exported via `export * from '@/shared/errors.js'`, so no change needed there beyond adding the new symbols to that file)
  - [x] 7.3 Add/extend a contract test (e.g. in `test/public-api.test.ts`) asserting the new exports are present on the built entry point
  - _Requirements: 2.1–2.6, 3.2, 4.1_

- [x] 8. Docs
  - [x] 8.1 Add a `CHANGELOG.md` entry under "Added" describing the new table, repository, admin functions, and `loadModuleFieldCatalog`
  - [x] 8.2 Update `README.md`'s module-field-catalog section to mention the persisted option alongside the existing in-memory `createModuleFieldCatalog` example
  - _Requirements: 5.3_

- [x] 9. Final verification
  - [x] 9.1 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` all pass
  - [x] 9.2 `npm pack --dry-run` shows the expected file list (new source files included, specs/tests excluded)
  - _Requirements: all_
