# Module Field Catalog — Implementation Progress

Tracks `specs/module-field-catalog/requirements.md`/`design.md`/`tasks.md`.

## Status
- [x] All 7 tasks complete.

## Plan / slices

1. **[x] Catalog core** — `createModuleFieldCatalog` in
   `src/engine/module-field-catalog/catalog.ts`: validates identifiers,
   rejects duplicate `(moduleKey, fieldKey)` pairs, builds an immutable
   lookup. `test/module-field-catalog/catalog.test.ts` (10 tests).
2. **[x] Per-field column access grant** — `grantModuleColumnAccess` in
   `src/engine/module-field-catalog/admin.ts`.
3. **[x] Per-field row-value constraint grant** — `grantModuleRowConstraint`,
   rejects fields resolving to more than one table before any repo call.
4. **[x] Module-wide scope grant** — `grantModuleScope`, one dimension-only
   row policy per distinct table a module's catalog entries reference.
   `test/module-field-catalog/admin.test.ts` (10 tests, fake repos).
5. **[x] End-to-end integration against real Postgres** —
   `test/module-field-catalog/integration.test.ts` (3 tests): a grant made
   through the catalog layer is indistinguishable in enforcement from one
   made directly through `createColumnPolicy`/`createRowPolicy`.
6. **[x] Composability & public API surface** — barrel
   `src/engine/module-field-catalog/index.ts`; exported from `src/index.ts`.
   Full suite (234 tests), lint, typecheck, format all green.
7. **[x] Docs** — README section 10, CHANGELOG, this file, this feature's
   `integration.md`, pointer from `docs/Row & Column Security Integration.md`.

## Design decisions (confirmed)

- **Catalog is a plain in-process object, not a database table.** No
  migration, no repository, no runtime write path for anyone — the
  strongest available guarantee that admins can never redirect a field to
  an arbitrary table (`design.md`'s "Why no DB table" section).
- **Any field can be used for a column grant, a row constraint, both, or
  neither** — no distinction between "row-constrainable" and
  "column-maskable" at the catalog level (confirmed with the user; see
  Requirement 1.5). Registering a field only makes it eligible, never
  subjects it to, either mechanism.
- **`grantModuleRowConstraint` rejects cross-table field sets.** A single
  row policy's constraints always apply to exactly one table; mixing
  fields from two tables in one call is a configuration error, not a
  feature to build (`grantModuleScope` is the explicit multi-table path).
- **`grantModuleScope`'s return value is developer-facing, not
  admin-facing.** `RowPolicy[]` (including each one's `tableName`) is
  fine for internal application code to receive; the "admin never sees a
  table name" guarantee is about what the consuming app's own HTTP layer
  forwards to an admin UI, which this library has no control over and
  doesn't need to — see `design.md`.

## Log

- **Initial:** Brainstormed the module→table/column gap with the user
  across several turns; settled on a developer-registered catalog
  (read-only to admins) as the bridge, confirmed any field can serve both
  row and column purposes, drafted requirements/design/tasks.
- **Implementation (single pass):** Built catalog core + three admin grant
  functions + unit tests (20 tests, fake repos) — all green on the first
  pass except the integration test, which surfaced two real, separate
  issues:
  - **Test bug (mine):** the integration test connected as the Postgres
    superuser, which bypasses RLS regardless of `FORCE ROW LEVEL
    SECURITY` — same pitfall as earlier features in this repo. Fixed by
    adding the same `NOBYPASSRLS` app-role pattern already used elsewhere.
  - **Real design conflict:** `grantModuleScope`'s dimension-only row
    policies (zero constraints) were rejected outright by
    `validateAndNormalizeConstraints`'s pre-existing "at least one column
    constraint required" rule (from `specs/row-level-policies/`, already
    shipped, already tested). Confirmed with the user that this
    restriction was overly conservative — a dimension-only policy is
    vacuously satisfied by every row, a legitimate "this role/org/dept
    sees the whole table" case — and relaxed it, updating the one
    existing row-level-policies test that had asserted the old behavior.
  - Both fixes verified: full suite green (234 tests, up from 210),
    lint/typecheck/format clean.
