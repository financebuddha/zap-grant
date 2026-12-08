# Row-Level Policies (RLS) — Implementation Progress

Tracks implementation of `specs/row-level-policies/requirements.md` (not in this repository) step by step (implement → test → fix → test → next).

## Status legend
- [ ] Not started
- [~] In progress
- [x] Done (tests passing for the slice)

## Current step
**Step 7 complete.** Core RLS read-path implementation (Steps 1–7) is in place, tested, exported, and documented; follow-up hardening items remain (see plan/log).

## Plan / slices

1. **[x] DDL generation primitives (Req 1, initial slice)**
   - [x] Validate identifiers (allow-list `/^[a-zA-Z_][a-zA-Z0-9_]*$/`), rejected with `ConfigError`.
   - [x] `generateRowPolicyBaseSql(...)`: shared base SQL (policy storage table `zg_row_policies`, index, `zg_row_visible(...)`) using session GUCs `zapgrant.user_id`/`zapgrant.org_id`, resolving caller roles via core `assignments`. No auto-exec.
   - [x] `generateRowPolicyTableSql(...)`: per-table `ENABLE/FORCE ROW LEVEL SECURITY` + generic `FOR SELECT` policy delegating to `zg_row_visible(...)`. No auto-exec.
   - [x] Unit tests: `test/row-policies/sql.test.ts` (passing).
   - **Notes/TODO:** assumes core `assignments` in `public` (make schema/mapping configurable); constraint comparison semantics (jsonb types/nulls/encoding) may need refinement; helper function security/privileges TBD.
2. **[x] Policy data model & admin functions (Req 2, initial slice)**
   - [x] Defined policy shape/types: `RowPolicy`, constraints (`column -> allowed values[]`), inputs/filters, `RowPolicyRepository` interface (`src/engine/row-policies/policy-types.ts`).
   - [x] Identifier/constraint validation at write time (`src/engine/row-policies/validation.ts`) — table/column names validated; non-empty constraint set required.
   - [x] Plain admin functions: `createRowPolicy`, `updateRowPolicy`, `deleteRowPolicy`, `listRowPolicies`, `getRowPolicy` (`src/engine/row-policies/admin.ts`).
   - [x] Postgres repository adapter (data-only CRUD): `createPgRowPolicyRepository` (`src/adapters/backends/pg-row-policies.ts`).
   - [x] Integration tests: `test/row-policies/repository.test.ts` (passing against test DB).
   - **Notes/TODO:** no uniqueness constraint on policy rows yet (duplicate logical policies possible); update merges fields; public API/export and richer error normalization TBD.
3. **[x] Session identity propagation (Req 4, initial slice)**
   - [x] `setRowPolicyIdentity(db, { userId, orgId })`: binds identity via transaction-local `set_config('zapgrant.user_id'/'zapgrant.org_id', ..., true)` (must run within a transaction/unit of work).
   - [x] `withRowPolicyIdentity(pool, identity, work)`: helper that runs work in a transaction with identity bound, commits/rollbacks, releases client (prevents leakage on pooled reuse).
   - [x] Integration tests: `test/row-policies/session.test.ts` (visibility in-tx, no leakage after commit/rollback/error/pool reuse, input validation).
   - **Notes/TODO:** session GUC names configurable in helpers/types but base SQL generator currently fixed to defaults; export/API wiring TBD.
4. **[x] End-to-end RLS enforcement & default deny (Req 3, Req 5, initial slice)**
   - [x] Applied generated base + per-table DDL in tests, created policy rows, verified transparent filtering by column constraints.
   - [x] Verified default deny: no matching policy => zero rows; no session identity => zero rows.
   - [x] Verified non-matching role/org context denied, deleted policy ineffective on next query, and multi-constraint (all must match) behavior.
   - [x] Integration tests: `test/row-policies/enforcement.test.ts` (passing).
   - **Fixes/notes:** per-table policy now passes unqualified `table_name` to `zg_row_visible` to match stored policy `table_name`; enforcement tests run under a non-superuser `NOBYPASSRLS` role (superusers bypass RLS even with `FORCE`). Policy applicability is based on session identity/role+policy scope and row constraint matching (row-level org isolation must be expressed via constraints/policy data as appropriate). Constraint comparison semantics and privilege/function hardening still TBD.
5. **[x] Composability & public API surface (Req 6, initial slice)**
   - [x] Verified existing behavior unchanged (sample): `check`, `enforce`, `errors` tests passing alongside row-policies tests; no modifications to core access-control modules.
   - [x] Exported RLS APIs from main entry (`src/index.ts`): DDL generators, session identity helpers, policy admin functions, and related types. Exported `createPgRowPolicyRepository` from pg adapter entry (`src/adapters/backends/pg.ts`).
   - [x] Added internal barrel `src/engine/row-policies/index.ts`; `tsc --noEmit` passing.
   - **Notes/TODO:** APIs marked experimental/in-progress in source comment; README/CHANGELOG/docs polish and dedicated export path (if desired) still pending; broader full-suite regression recommended in CI.
6. **[x] Hardening & docs (initial pass)**
   - [x] Base SQL generation hardened: configurable core `assignments` schema/mapping and configurable session GUC names (`generateRowPolicyBaseSql` options), with tests.
   - [x] Docs updated: `README.md` (experimental RLS section), `CHANGELOG.md` (Unreleased), `specs/row-level-policies/integration.md` and `progress.md` kept in sync.
   - **Remaining/follow-up:** configurable core schema in all contexts, constraint comparison/type/null semantics refinement, function security/privilege guidance & generated grants hardening, policy uniqueness/precedence semantics if needed, richer error normalization, broader full-suite/CI regression, and final API stabilization.
7. **[x] Transparent pool-level identity propagation (Req 4, closes the zero-call-site-change gap)**
   - [x] `createIdentityAwarePool(pool, opts?)`: wraps a `pg.Pool` via `Proxy`, intercepting only `.query()`; every other method/property forwarded bound to the real pool so internal pool state never diverges (`src/engine/row-policies/async-pool.ts`).
   - [x] `withCallerIdentity(identity, fn)`: binds `{ userId, orgId }` via `AsyncLocalStorage` for the duration of `fn`; any query the wrapped pool runs inside `fn` (including nested async work) is transparently wrapped in `BEGIN; set_config(...); <query>; COMMIT`/`ROLLBACK` — no identity bound means the query passes straight through unchanged.
   - [x] Callback-style `query(text, cb)` rejected with `ConfigError` rather than silently skipping identity binding.
   - [x] Tests: `test/row-policies/async-pool.test.ts` (8 tests) — transparent pass-through, identity visible only inside `withCallerIdentity`, no leak afterward, no cross-contamination between concurrent calls with different identities, rollback-and-release on error, forwarding of non-query pool operations, callback-form rejection, invalid-identity rejection.
   - [x] Exported from `src/engine/row-policies/index.ts` and `src/index.ts`.
   - **Why this step exists:** `withRowPolicyIdentity` (Step 3) requires call sites touching a protected table to be rewritten to use the `client` it hands them — a real, call-site-level change across the app. This step adds the pool-level wrapper originally designed for "no application query changes" (Requirement 3.3): wrap the pool once at startup, bind identity once per request, and every existing `pool.query(...)` call elsewhere needs no edit at all. `withRowPolicyIdentity`/`setRowPolicyIdentity` remain available for code that wants an explicit client/transaction handle directly (e.g. an isolated script).

## Design decisions (evolving)

- **Postgres-only**, additive to existing model (Req 6 / out of scope).
- **No DDL on policy data changes:** per-table DB policy must be generic and evaluate against a shared policy-data table + session GUCs at query time.
- **Session identity:** transaction-local settings (e.g. via `set_config(..., true)` / `SET LOCAL` semantics) bound per logical unit of work to satisfy Req 4.2 (no leakage on pooled reuse). Exact GUC names TBD in implementation.
- **Policy storage:** shared table for row policies (table name, role, optional org/dept scope, column→allowed-values constraints). Exact schema/constraint encoding (normalized vs JSONB) TBD; must support "one or more column-name/allowed-values constraints" and evaluation in generated policy.
- **Identifier safety:** all generated/spliced identifiers validated with the same allow-list discipline as `schemaMapping` (`/^[a-zA-Z_][a-zA-Z0-9_]*$/`), rejected with `ConfigError`.

## Log

- **Initial:** Created progress and integration docs; starting Step 1 (DDL generation primitives).
- **Step 1 (initial slice, done):** Added `src/engine/row-policies/{types,sql}.ts` with `generateRowPolicyBaseSql` and `generateRowPolicyTableSql` (pure, no DB execution, identifier-validated). Added `test/row-policies/sql.test.ts` — all passing. Shared base creates `zg_row_policies` and `zg_row_visible(...)`; per-table enables/forces RLS and installs generic `FOR SELECT` policy. Not yet exported in public API.
- **Step 2 (initial slice, done):** Added policy model/types (`policy-types.ts`), validation (`validation.ts`), admin functions (`admin.ts`), and pg repository (`src/adapters/backends/pg-row-policies.ts`) for data-only CRUD on `zg_row_policies`. Added `test/row-policies/repository.test.ts` — all passing. Identifier validation enforced at write time (Req 2.3). Not yet exported in public API.
- **Step 3 (initial slice, done):** Added session identity helpers (`src/engine/row-policies/session.ts`, defaults in `sql-defaults.ts`): `setRowPolicyIdentity` (transaction-local `set_config`) and `withRowPolicyIdentity` (scoped tx wrapper). Added `test/row-policies/session.test.ts` — all passing; confirms no leakage after commit/rollback/error. Not yet exported in public API.
- **Step 4 (initial slice, done):** Added `test/row-policies/enforcement.test.ts` (end-to-end with generated DDL, policy data, session identity, and non-superuser role) — all passing for transparent filtering, default deny, no-identity deny, role/org mismatch, delete-takes-effect, and multi-constraint matching. Fixed target table name passed to `zg_row_visible` (unqualified) to align with stored policy names. Not yet exported in public API.
- **Step 5 (initial slice, done):** Exported RLS APIs from main package and pg adapter (`createPgRowPolicyRepository`), added `src/engine/row-policies/index.ts`. Verified typecheck and composability with existing `check`/`enforce`/`errors` tests (no core behavior changes).
- **Step 6 (initial pass, done):** Hardened base SQL generation (configurable core `assignments` schema + session GUCs) with tests; updated README/CHANGELOG and RLS integration/progress docs. Row-policies suite and typecheck passing.
- **Validation pass (2026-11-10):** Removed a stray untracked `src/index.js` compile artifact that broke `npm run lint`; `lint`, `typecheck`, and full test suite (157 tests) re-verified green. Confirmed and documented (in `integration.md`) that `role_id` staying mandatory — rather than nullable like `org_id`/`department_id` — is a deliberate, confirmed decision tied to the assignments-join identity model, not an oversight; revisit only if usage shows a real need for a role-less policy.
- **Step 7 (done):** Added `createIdentityAwarePool`/`withCallerIdentity` (`src/engine/row-policies/async-pool.ts`) and `test/row-policies/async-pool.test.ts` (8 tests, all passing). Closes the gap identified during the validation pass: without this, adopting RLS required editing every call site touching a protected table to use `withRowPolicyIdentity`'s `client`. Updated `README.md` (section 8) and `integration.md` (step 3) to present this as the recommended integration path, keeping `setRowPolicyIdentity`/`withRowPolicyIdentity` documented as the lower-level alternative for explicit client/transaction use. Full suite (165 tests), lint, and typecheck green.
