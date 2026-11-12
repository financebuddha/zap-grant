# Tasks: Created/updated metadata via column defaults + one trigger

Implementation plan for `specs/audit-metadata/{requirements,design}.md`.
One task at a time; `npm run typecheck` and `npm test` must pass before
checking a box. Read surfaces (`AdminRole`/`RowPolicy`/etc.) are explicitly
left unchanged in this pass — see `design.md`'s "Open question."

- [x] 1. Shared SQL helpers
  - [x] 1.1 Add a small internal helper in `src/engine/row-policies/sql.ts` that renders the `zg_current_caller_id()` function definition SQL (parameterized by schema + the existing `session.userIdGuc` option)
  - [x] 1.2 Add a sibling helper rendering the `zg_set_audit_columns()` trigger function definition SQL (parameterized by schema only — no GUC name needed directly, it calls `zg_current_caller_id()`)
  - [x] 1.3 Add a helper rendering the four `ALTER TABLE ... ADD COLUMN` statements + `CREATE TRIGGER` for a given table name (used per-table below)
  - _Requirements: 1.1, 2.1, 2.4, 4.3_

- [x] 2. Row/column-policy base SQL generators
  - [x] 2.1 `generateRowPolicyBaseSql`: append the two shared function definitions (1.1/1.2) and the per-table audit columns/trigger (1.3) for `row_policies` itself to the returned SQL
  - [x] 2.2 `generateColumnPolicyBaseSql`: same — append the two shared function definitions (idempotent `CREATE OR REPLACE`, per design.md's "Function ownership") and the per-table audit columns/trigger for `column_policies`
  - [x] 2.3 Update `test/row-policies/sql.test.ts`/`test/column-policies/sql.test.ts`: assert the new columns, both function definitions, and the `CREATE TRIGGER` statement appear in the generated SQL
  - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3, 4.2, 4.3, 5.1 (partial, SQL-shape only)_

- [x] 3. Drizzle schema + migration (core + role_parents + module_field_catalog)
  - [x] 3.1 Add the four `auditColumns` (per design.md's "Data model") to every table in `src/adapters/backends/pg-schema.ts`: `orgs`, `departments`, `modules`, `roles`, `grants`, `assignments`, `roleParents`, `moduleFieldCatalog`
  - [x] 3.2 Run `npm run db:generate`; review the generated `ALTER TABLE ... ADD COLUMN` statements match design.md's "Data model" section
  - [x] 3.3 Hand-append to the generated migration file: the `zg_current_caller_id()`/`zg_set_audit_columns()` function definitions (reuse 1.1/1.2's SQL text) and one `CREATE TRIGGER zg_audit_columns BEFORE UPDATE ON <table> ...` per table, for all 8 Drizzle-managed tables — mirroring the existing hand-maintained-DDL precedent at the bottom of `migrations/0000_init.sql`
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.4, 2.5, 4.1, 4.3_

- [x] 4. Test harness
  - [x] 4.1 Confirm `test/helpers/test-db.ts`'s `freshTestPool()` applies the new migration automatically (it already applies every `.sql` file under `migrations/` in order) — no code change expected, just a sanity check
  - _Requirements: none new — infrastructure check_

- [x] 5. Trigger-behavior tests (real Postgres)
  - [x] 5.1 New `test/audit-metadata/trigger-behavior.test.ts`: insert into `roles` with no `zapgrant.user_id` GUC bound → `created_by`/`updated_by` both `NULL`, `created_at`/`updated_at` both set and equal
  - [x] 5.2 Insert inside an identity-bound session (`withRowPolicyIdentity`/`SET LOCAL "zapgrant.user_id"`) → `created_by`/`updated_by` both equal the bound id
  - [x] 5.3 Update that row inside a session bound to a *different* id → `updated_by` becomes the new id, `updated_at` advances past the original `created_at`, `created_by`/`created_at` are unchanged
  - [x] 5.4 Attempt an `UPDATE` that explicitly tries to set `created_at`/`created_by` to different values → trigger overwrites them back to the original values (proves immutability, not just "usually unchanged")
  - [x] 5.5 Repeat 5.1–5.3 against one feature table outside core (`module_field_catalog` or `role_parents`) and one manually-generated table (`row_policies` or `column_policies`) to prove the shared trigger function behaves identically across both DDL paths
  - _Requirements: 1.2, 1.3, 2.2, 2.3, 5.1_

- [x] 6. Docs
  - [x] 6.1 Add a `CHANGELOG.md` entry under **Added** (not Breaking/Changed) per R5.2
  - [x] 6.2 Add a short `README.md` section showing that wrapping admin writes in `withCallerIdentity` (already documented for row-level policies) is sufficient to get `created_by`/`updated_by` populated, with no other code change — per R5.3
  - _Requirements: 5.2, 5.3_

- [x] 7. Final verification
  - [x] 7.1 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` all pass
  - [x] 7.2 Confirm zero existing test needed modification beyond the SQL-shape assertions in task 2.3 — a concrete check that Requirement 3 ("no function signature changes anywhere") actually held
  - _Requirements: all_
