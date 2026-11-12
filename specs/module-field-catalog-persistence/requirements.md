# Requirements: Persisted module field catalog

## Introduction

`modules` is a first-class, persisted table (`CREATE TABLE "modules"`, referenced by
`grants`), but the module field catalog — the mapping that says *which real
`(tableName, columnName)` backs a module's business-facing `fieldKey`* — is
currently pure in-memory config, built once at process start via
`createModuleFieldCatalog(entries)` (`src/engine/module-field-catalog/catalog.ts`)
and never written to afterward. That's an inconsistency: a module can exist as a
database row with no catalog entries, and nothing enforces agreement between
the two, or lets an operator inspect/change a module's field mapping without a
code change and redeploy.

Consumers are the same audience as the rest of the admin surface
(`src/admin`, `src/engine/admin-repository.ts`, `src/engine/row-policies/admin.ts`,
`src/engine/column-policies/admin.ts`): application backends that embed
zap-grant and want to manage roles/grants/assignments/policies from their own
admin UI or scripts, backed by Postgres today.

This feature makes the module field catalog persisted and admin-manageable,
the same way grants and policies already are, while keeping the existing
in-memory `ModuleFieldCatalog` consumer-facing shape (`resolve`, `listFields`,
`tablesForModule`) so `grantModuleColumnAccess`/`grantModuleRowConstraint`/
`grantModuleScope` (`src/engine/module-field-catalog/admin.ts`) do not need to
change their signatures.

## Requirements

### Requirement 1: Catalog entries are stored, not just configured in code

**User story:** As an integrator, I want module field catalog entries stored
in the database and tied to a real `modules` row, so that a module's field
mapping survives process restarts and can't silently reference a module that
doesn't exist.

**Acceptance criteria**
1. WHEN a catalog entry is created THEN the library SHALL store `moduleId` (FK to `modules.id`), `fieldKey`, `tableName`, and `columnName` in a dedicated table (`zg_module_field_catalog`).
2. WHEN a catalog entry is created referencing a `moduleId` that does not exist in `modules` THEN the library SHALL reject it at the database level (foreign key constraint) and the repository call SHALL surface a typed error, not a raw driver error.
3. WHEN a catalog entry is created with a `(moduleId, fieldKey)` pair that already exists THEN the library SHALL reject it with a typed `DuplicateError`-style error rather than creating a second row.
4. WHEN `tableName` or `columnName` is not a valid SQL identifier THEN the library SHALL throw a `ConfigError` naming the offending field, matching the validation already done for row/column policies.
5. IF the schema for this table is applied THEN it SHALL be generated the same way `orgs`/`departments`/`modules`/`roles`/`grants`/`assignments` are — via `src/adapters/backends/pg-schema.ts` driving `drizzle-kit generate` into `migrations/` — not via the manual "review and paste into psql" SQL-string pattern used for row/column policies, because catalog rows are plain reference data with no RLS/privilege implications of their own.

### Requirement 2: Admin CRUD for catalog entries

**User story:** As an integrator, I want to create, update, remove, and list
a module's catalog entries through a repository interface, so that I can
build an admin UI for this the same way I already can for roles, grants, and
row/column policies.

**Acceptance criteria**
1. WHEN `createEntry` is called with a valid `{ moduleId, fieldKey, tableName, columnName }` THEN the library SHALL return the created entry including its generated `id`.
2. WHEN `updateEntry` is called with an `id` and a new `tableName`/`columnName` THEN the library SHALL update the stored row and return the updated entry, or `null` if no entry with that `id` exists.
3. WHEN `deleteEntry` is called with an `id` THEN the library SHALL remove the row and return `true`, or return `false` if no entry with that `id` existed.
4. WHEN `listEntries` is called with an optional `{ moduleId }` filter THEN the library SHALL return every matching entry.
5. WHEN `getEntry` is called with an `id` THEN the library SHALL return the entry or `null`.
6. IF no `moduleId` filter is given to `listEntries` THEN the library SHALL return entries for every module.
7. IF these CRUD functions are exported THEN their TSDoc SHALL state explicitly that the library does not gate, check, or assume any particular caller role for them — same as every other function on this admin surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`, etc., none of which restrict by role today). Deciding who in the integrator's own app (an "admin" role, a module-owner role, a CI/seed script, or any other role the integrator defines) may call them is entirely the integrator's responsibility; this library has no authz-of-its-own-API layer anywhere, by design, and this feature does not introduce one.

### Requirement 3: Existing in-memory catalog consumers keep working unchanged

**User story:** As an integrator who already calls `createModuleFieldCatalog`
with a static array, I want that code path to keep working after this
change, so that adopting persistence is opt-in, not a breaking migration.

**Acceptance criteria**
1. WHEN `createModuleFieldCatalog(entries)` is called with a plain array (today's API) THEN the library SHALL continue to build an in-memory `ModuleFieldCatalog` exactly as it does today, with no behavior change.
2. WHEN a new `loadModuleFieldCatalog(repo, filter?)` function is called THEN the library SHALL fetch entries from the repository and return an object implementing the exact same `ModuleFieldCatalog` interface (`resolve`, `listFields`, `tablesForModule`) — synchronous reads, built once from a snapshot — so `grantModuleColumnAccess`/`grantModuleRowConstraint`/`grantModuleScope` require no code change to accept either source.
3. WHEN the persisted catalog changes after `loadModuleFieldCatalog` already returned a snapshot THEN the library SHALL NOT silently reflect those changes in the existing snapshot — the caller must explicitly reload (e.g. call `loadModuleFieldCatalog` again) to see updates. No cache invalidation, polling, or background refresh is implemented.

### Requirement 4: Postgres adapter implementation

**User story:** As an integrator using the shipped Postgres adapter, I want a
`PgModuleFieldCatalogRepository` (or equivalent), so that I don't have to
hand-write the SQL this feature needs.

**Acceptance criteria**
1. WHEN the Postgres adapter is used THEN the library SHALL provide a repository implementation satisfying Requirement 2's interface, following the same connection/pooling conventions as `src/adapters/backends/pg-row-policies.ts` and `pg-column-policies.ts`.
2. WHEN any repository method receives a driver-level error (e.g. constraint violation) THEN the library SHALL translate it into one of this library's existing typed error classes (reusing `src/shared/errors.ts`), never leaking a raw `pg` error.

### Requirement 5: Tests and docs

**User story:** As a maintainer, I want this feature covered the same way
existing persistence features are, so regressions are caught before release.

**Acceptance criteria**
1. WHEN this feature ships THEN there SHALL be unit tests for the repository contract against the shipped Postgres adapter (mirroring `test/row-policies/repository.test.ts` / `test/column-policies/repository.test.ts`).
2. WHEN this feature ships THEN there SHALL be a test proving `loadModuleFieldCatalog` output behaves identically to `createModuleFieldCatalog` output for equivalent data (same `resolve`/`listFields`/`tablesForModule` results).
3. WHEN this feature ships THEN `CHANGELOG.md` SHALL document the new exports and the new migration, and `README.md`'s module-field-catalog section SHALL mention the persisted option alongside the existing in-memory one.

## Out of scope

- Any change to the existing `ModuleFieldCatalog` interface shape or to `grantModuleColumnAccess`/`grantModuleRowConstraint`/`grantModuleScope`'s public signatures.
- Automatic cache invalidation, live reload, or subscription to catalog changes.
- A non-Postgres (Mongo, in-memory testing adapter aside) repository implementation — the `test/fixtures/fake-adapter.ts` in-memory fake used by unit tests is in scope as the usual testing double, a shipped Mongo adapter is not.
- Any UI (the interactive `scripts/playground` is a separate, already-shipped concern and is not part of this spec).
- Enforcing that every `modules` row has at least one catalog entry, or vice versa — existence of one without the other remains valid (e.g. a module can be registered before its fields are mapped).
