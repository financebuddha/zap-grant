# Design: Persisted module field catalog

Traces to `specs/module-field-catalog-persistence/requirements.md`. Section
numbers below reference requirement numbers (e.g. "R1.5" = Requirement 1,
criterion 5).

## Overview

Add a new persisted table, `zg_module_field_catalog`, managed through the
existing Drizzle schema-as-code + migration pipeline (R1.5) — the same path
`orgs`/`departments`/`modules`/`roles`/`grants`/`assignments` already take,
not the "generate SQL, apply manually" path used for row/column policies
(that path exists because enabling RLS/masking is a dangerous, rollout-order
sensitive operation on the *consumer's own tables*; a catalog row is inert
reference data with no such blast radius).

A new `ModuleFieldCatalogRepository` (R2) provides CRUD over that table, with
a Postgres implementation (R4) following the exact shape of
`createPgRowPolicyRepository`/`createPgColumnPolicyRepository`. Thin
pass-through admin functions (R2, R2.7) wrap the repository the same way
`createRowPolicy`/`updateRowPolicy`/etc. wrap `RowPolicyRepository`.

A new `loadModuleFieldCatalog(repo, filter?)` function (R3.2) fetches once
and builds an in-memory `ModuleFieldCatalog` — reusing the exact same
construction logic `createModuleFieldCatalog` already has — so every existing
consumer (`grantModuleColumnAccess`, `grantModuleRowConstraint`,
`grantModuleScope`) keeps working against the synchronous interface
unchanged (R3.1, R3.3). No new interface is introduced for `ModuleFieldCatalog`
itself.

**Alternative rejected:** making `ModuleFieldCatalog.resolve()` async and
pushing that through `grantModule*`. Rejected because it's a breaking change
to a public, documented interface for no behavioral gain — the catalog is
read-heavy/write-rare config, and a load-once snapshot matches how the
in-memory version already behaves (R3.3 already disallows live reflection of
later writes).

**Alternative considered and rejected:** collapsing `modules.id`/`modules.key`
into a single `key`-as-primary-key column (removing the surrogate `uuid id`
entirely). Rejected for this feature: it would be a breaking change to
already-public types (`AdminModule`, `AdminGrant`) and to the existing
`grants.module_id` column/FK, unrelated to this feature's additive goal.
Tracked as a possible separate, future spec — not part of this change.

## Public API

New exports from `src/index.ts`, all additive (no existing export changes):

```ts
// src/engine/module-field-catalog/policy-types.ts
export interface PersistedModuleFieldCatalogEntry {
  id: string;
  moduleKey: string;
  fieldKey: string;
  tableName: string;
  columnName: string;
}

export interface CreateModuleFieldCatalogEntryInput {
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
  /** Catalog table name. Defaults to `zg_module_field_catalog`. */
  catalogTable?: string;
}
```

```ts
// src/engine/module-field-catalog/catalog-admin.ts
// Deliberately named differently from admin.ts's existing grantModule*
// functions (which resolve business fields to a target policy action) —
// these instead manage the catalog's own rows. TSDoc on each repeats R2.7's
// no-role-gating note verbatim (see "Caller role" below).
export async function createModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  input: CreateModuleFieldCatalogEntryInput
): Promise<PersistedModuleFieldCatalogEntry>;

export async function updateModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  input: UpdateModuleFieldCatalogEntryInput
): Promise<PersistedModuleFieldCatalogEntry | null>;

export async function deleteModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  id: string
): Promise<boolean>;

export async function listModuleFieldCatalogEntries(
  repository: ModuleFieldCatalogRepository,
  filter?: ListModuleFieldCatalogEntriesFilter
): Promise<PersistedModuleFieldCatalogEntry[]>;

export async function getModuleFieldCatalogEntry(
  repository: ModuleFieldCatalogRepository,
  id: string
): Promise<PersistedModuleFieldCatalogEntry | null>;
```

```ts
// src/engine/module-field-catalog/catalog.ts (addition)
export async function loadModuleFieldCatalog(
  repository: ModuleFieldCatalogRepository,
  filter?: ListModuleFieldCatalogEntriesFilter
): Promise<ModuleFieldCatalog> {
  const entries = await repository.listEntries(filter);
  return createModuleFieldCatalog(entries);
}
```

```ts
// src/adapters/backends/pg-module-field-catalog.ts
export function createPgModuleFieldCatalogRepository(
  db: PgQueryable,
  opts?: ModuleFieldCatalogStoreOptions
): ModuleFieldCatalogRepository;
```

### Module key, not module id (resolved — see chat history for the discarded alternatives)

The persisted entry is keyed by `moduleKey` (text), not `moduleId` (uuid).
This is possible because `modules.key` already carries a `UNIQUE` constraint
(`modules_key_unique`) — a Postgres foreign key can target any uniquely
constrained column, not only the primary key — so:

```sql
"module_key" text NOT NULL REFERENCES "modules"("key")
```

still gives full referential integrity (R1.2: you cannot register a catalog
entry for a module that doesn't exist) while making
`PersistedModuleFieldCatalogEntry` *already* the exact shape
`ModuleFieldCatalogEntry`/`createModuleFieldCatalog` expect. This eliminates
the id→key translation problem entirely: `loadModuleFieldCatalog` takes no
second parameter, no `Map`, no dependency on `AdminRepository` — it is a
three-line function (shown above).

Trade-off accepted: `grants.module_id` (uuid → `modules.id`) and
`zg_module_field_catalog.module_key` (text → `modules.key`) now reference
`modules` differently from each other. This is a pre-existing schema quirk
made slightly more visible (not introduced by this change — `modules`
already carries both a uuid id and a unique key today), and is strictly
preferable to either (a) a breaking change to `modules`/`grants`/`AdminModule`
to unify them, or (b) reintroducing an id→key lookup step into
`loadModuleFieldCatalog`.

### Caller role (R2.7)

Every exported function in `catalog-admin.ts` carries this TSDoc paragraph,
verbatim or near-verbatim:

> This library does not gate, check, or assume any particular caller role
> for this function — consistent with every other function on this admin
> surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
> etc.; none of them restrict by role). Deciding which role(s) in your own
> application — an "admin" role, a module-owner role, a seed/CI script, or
> any other role you define — may call this is entirely your application's
> responsibility.

No code enforces this (there is nothing to enforce) — it is documentation
only, matching R2.7 exactly.

## Architecture

```
src/engine/module-field-catalog/
  catalog.ts          # existing createModuleFieldCatalog + new loadModuleFieldCatalog
  admin.ts             # existing grantModule* (unchanged)
  catalog-admin.ts      # NEW: createModuleFieldCatalogEntry/update/delete/list/get
  policy-types.ts       # NEW: PersistedModuleFieldCatalogEntry, *Input, *Filter, Repository, StoreOptions
  index.ts              # add export * from catalog-admin.js, policy-types.js

src/adapters/backends/
  pg-schema.ts                    # add zgModuleFieldCatalog table
  pg-module-field-catalog.ts      # NEW: createPgModuleFieldCatalogRepository

migrations/
  0001_module_field_catalog.sql   # NEW, drizzle-kit generated
```

Layering stays functional-core/imperative-shell: `catalog-admin.ts` has no
I/O of its own (pure pass-through), `pg-module-field-catalog.ts` is the only
place SQL runs, `catalog.ts`'s `loadModuleFieldCatalog` composes the
repository call with the pure `createModuleFieldCatalog` builder.

## Configuration

`ModuleFieldCatalogStoreOptions` (`schema`, `catalogTable`) mirrors
`RowPolicyStoreOptions`/`ColumnPolicyStoreOptions` exactly — same defaults
pattern (`public` / `zg_module_field_catalog`), same identifier validation
(`assertStoreIdentifier`, reusing the existing `IDENTIFIER_PATTERN` regex
already duplicated across `pg-row-policies.ts`/`pg-column-policies.ts` — not
extracted to a shared helper in this change, to avoid an unrelated refactor
of working code).

## Data model

```sql
CREATE TABLE "zg_module_field_catalog" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "module_key" text NOT NULL REFERENCES "modules"("key"),
  "field_key" text NOT NULL,
  "table_name" text NOT NULL,
  "column_name" text NOT NULL,
  CONSTRAINT "zg_module_field_catalog_module_key_field_key_unique"
    UNIQUE ("module_key", "field_key")
);
```

Expressed in `pg-schema.ts` as:

```ts
export const moduleFieldCatalog = pgTable(
  'zg_module_field_catalog',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    moduleKey: text('module_key')
      .notNull()
      .references(() => modules.key),
    fieldKey: text('field_key').notNull(),
    tableName: text('table_name').notNull(),
    columnName: text('column_name').notNull(),
  },
  (table) => [unique().on(table.moduleKey, table.fieldKey)]
);
```

`tableName`/`columnName` are validated as SQL identifiers at the repository
layer (R1.4), same `IDENTIFIER_PATTERN` as elsewhere — not as a DB
constraint, matching how row/column policy identifiers are validated
in-process rather than via a Postgres domain/check constraint.

## Error model

Reuses existing typed errors where the shape already fits, adds one new
narrow error type where it doesn't:

- **Duplicate `(module_key, field_key)`** (Postgres unique-violation,
  code `23505`, on `zg_module_field_catalog_module_key_field_key_unique`):
  a new `DuplicateCatalogEntryError` (`name`, `moduleKey`, `fieldKey`,
  `cause`), added to `src/shared/errors.ts` following the existing
  `createXError`/`isXError` convention (same shape-discipline as
  `DuplicateAssignmentError`, `InvalidReferenceError`, etc.). Reusing
  `DuplicateAssignmentError` here was considered and rejected — its fields
  (`userId`/`roleId`/`orgId`/`departmentId`) don't apply to a catalog
  duplicate, and widening it to a generic `conflict: Record<string, unknown>`
  bag would make every *existing* catch-site less specifically typed just to
  avoid adding one small file-local error. One new narrow error type is the
  cheaper, more correct option, consistent with how this file already has
  one error type per distinct situation.
- **Foreign-key violation** (code `23503`) on `module_key` → existing
  `createInvalidReferenceError('moduleKey', input.moduleKey, cause)` — reused
  as-is, shape already fits (R1.2).
- **Invalid `tableName`/`columnName`** → existing `createConfigError`
  (R1.4), reused as-is.

## Lifecycle

No new lifecycle concerns: `createPgModuleFieldCatalogRepository(db, opts)`
takes an already-connected `PgQueryable` (same `Pick<Pool,'query'> |
Pick<PoolClient,'query'>` as every other Postgres repository) — no
connection management, no timers, no singleton state. `loadModuleFieldCatalog`
is a one-shot async call; its returned `ModuleFieldCatalog` has the same
"built once, immutable snapshot" lifecycle `createModuleFieldCatalog`
already has.

## Packaging

No new entry points/subpaths. New symbols are added to the single `src/index.ts`
barrel like every other export. No new runtime dependency — reuses `node:crypto`
`randomUUID`, the already-devDependency `drizzle-orm`/`drizzle-kit` for schema
generation only (never a runtime import).

## Testing

- `test/module-field-catalog/catalog-admin.test.ts` — repository contract
  tests against the Postgres adapter (R5.1), mirroring
  `test/row-policies/repository.test.ts`: create/update/delete/list/get,
  duplicate `(moduleKey, fieldKey)` → `DuplicateCatalogEntryError`, unknown
  `moduleKey` → `InvalidReferenceError`, invalid identifier → `ConfigError`.
- `test/module-field-catalog/catalog.test.ts` (extend existing) — new cases
  for `loadModuleFieldCatalog`: given the same entries seeded both via
  `createModuleFieldCatalog` (in-memory) and via the Postgres repository,
  `resolve`/`listFields`/`tablesForModule` return identical results (R5.2).
- Existing `test/fixtures/fake-adapter.ts` is not modified (per prior-session
  convention) — the new repository contract test talks to the real Postgres
  adapter via the existing `test/helpers/test-db.ts`, same as
  `test/row-policies/repository.test.ts` already does.

## Compatibility

Entirely additive: new table, new migration, new exported types/functions,
one brand-new function (`loadModuleFieldCatalog`, three-argument-free).
`createModuleFieldCatalog`, `ModuleFieldCatalog`,
`grantModuleColumnAccess`/`grantModuleRowConstraint`/`grantModuleScope` are
untouched (R3.1). Ships as a **minor** version bump. `CHANGELOG.md` gets an
entry under "Added" (R5.3); no "Changed"/"Removed" entries needed.
