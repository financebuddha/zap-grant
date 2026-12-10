# Column-Level Masking (Shared View) — Implementation Progress

Tracks implementation of `specs/column-level-security/requirements.md` step
by step (implement → test → fix → test → next). Mirrors
`specs/row-level-policies/progress.md`'s format.

## Status legend
- [ ] Not started
- [~] In progress
- [x] Done (tests passing for the slice)

## Current step
**All 6 tasks complete (initial pass).** Core column-masking implementation
is in place, tested, exported, and documented.

## Plan / slices

1. **[x] Base SQL generation primitives (Req 1.4)**
   - [x] `generateColumnPolicyBaseSql(...)` in
     `src/engine/column-policies/sql.ts`: shared base SQL (policy storage
     table `zg_column_policies`, index, `zg_column_visible(target_table,
     target_column)`), reusing `RowPolicyCoreMapping`/`RowPolicySessionConfig`
     from `src/engine/row-policies/types.ts` as-is. No auto-exec.
   - [x] Unit tests: `test/column-policies/sql.test.ts` (passing).

2. **[x] Column-mask view generation (Req 1.1, 1.2, 1.3, 1.4, 1.5)**
   - [x] `generateColumnMaskViewSql(...)`: `CREATE OR REPLACE VIEW
     <table>_secured WITH (security_invoker = true) AS SELECT ...` — exempt
     columns pass through unmasked, every other column wrapped in `CASE
     WHEN zg_column_visible(...) THEN <col> END AS <col>`. Base table never
     modified. No auto-exec.
   - [x] Unit tests (same file as above, passing).

3. **[x] Column-policy data model & admin functions (Req 2)**
   - [x] Types (`ColumnPolicy`, `CreateColumnPolicyInput`,
     `UpdateColumnPolicyInput`, `ListColumnPoliciesFilter`,
     `ColumnPolicyRepository`) in
     `src/engine/column-policies/policy-types.ts` — no `constraints` field
     (column policies are role/org/department scope only, unlike row
     policies' value constraints).
   - [x] Identifier validation at write time
     (`src/engine/column-policies/validation.ts`).
   - [x] Plain admin functions: `createColumnPolicy`, `updateColumnPolicy`,
     `deleteColumnPolicy`, `listColumnPolicies`, `getColumnPolicy`
     (`src/engine/column-policies/admin.ts`).
   - [x] Postgres repository (data-only CRUD):
     `createPgColumnPolicyRepository`
     (`src/adapters/backends/pg-column-policies.ts`).
   - [x] Integration tests: `test/column-policies/repository.test.ts`
     (passing).

4. **[x] End-to-end masking & default deny (Req 3, Req 5)**
   - [x] Verified masked-by-default (no policy row, or zero rows for that
     table/column at all) → `NULL`; no identity bound → `NULL`.
   - [x] Verified matching role/org reveals the real value; non-matching
     role/org stays masked.
   - [x] Verified exempt columns are always visible regardless of policy.
   - [x] Verified deleting a column policy re-masks on the next query.
   - [x] Verified composition with an active row-level policy on the same
     base table: row filtering and column masking both apply together on
     one query against the view (via `security_invoker = true`).
   - [x] Integration tests: `test/column-policies/enforcement.test.ts` (7
     tests, passing, under a non-superuser `NOBYPASSRLS` role).

5. **[x] Composability & public API surface (Req 4.2, 4.3)**
   - [x] Verified existing behavior unchanged: full suite (check/enforce/
     row-policies/async-pool/etc.) passing alongside column-policies tests;
     no modifications to any existing module.
   - [x] Identity resolution reuses row-level-policies' mechanism
     (`withCallerIdentity`/`createIdentityAwarePool`/`withRowPolicyIdentity`)
     — no second identity-binding system (Req 4.3).
   - [x] Exported from `src/index.ts` (generators, admin functions, types)
     and `src/adapters/backends/pg.ts` (`createPgColumnPolicyRepository`).
   - [x] Added internal barrel `src/engine/column-policies/index.ts`;
     `tsc --noEmit` passing.

6. **[x] Hardening & docs (initial pass)**
   - [x] Docs updated: `README.md` (section 9, alongside row-level
     policies' section 8), `CHANGELOG.md` (Unreleased/Added), this file.
   - **Remaining/follow-up:** configurable core schema in all contexts
     (currently mirrors row-level-policies' TBD items), function
     security/privilege guidance & generated grants hardening, policy
     uniqueness/precedence semantics if needed, richer error normalization,
     broader full-suite/CI regression, final API stabilization — same
     open items as `specs/row-level-policies/progress.md`, since this
     feature deliberately reuses that feature's conventions throughout.

## Design decisions (confirmed)

- **Postgres-only**, additive to existing model (Req 4.2 / out of scope).
- **No DDL on column-permission data changes:** the view is generic and
  evaluates against a shared policy-data table + session GUCs at query
  time, exactly like row-level policies' `zg_row_visible`.
- **NULL-masking, not column omission** — a single shared view requires a
  fixed column list; true per-caller omission would need one view per role,
  regenerated via DDL on every permission change. Confirmed tradeoff, see
  `requirements.md`'s "Out of scope".
- **`role_id` mandatory** on column policies, matching the row-level-policies
  decision (`specs/row-level-policies/integration.md`'s "Identity model") —
  same assignments-join resolution, not a trusted session-asserted role.
- **Reuses row-level-policies' identity propagation as-is** — no second
  `AsyncLocalStorage`/GUC mechanism; `RowPolicyCoreMapping`/
  `RowPolicySessionConfig` types are imported directly rather than
  duplicated.

## Log

- **Initial:** Created requirements/design/tasks docs after brainstorming
  the NULL-masking vs. column-omission tradeoff with the user; NULL-masking
  with zero DDL ever confirmed as the chosen direction.
- **Tasks 1–2 (done):** Added `src/engine/column-policies/sql.ts` with
  `generateColumnPolicyBaseSql`/`generateColumnMaskViewSql` (pure, no DB
  execution, identifier-validated, reusing row-policies' option types).
  Added `test/column-policies/sql.test.ts` (14 tests) — all passing.
- **Task 3 (done):** Added policy model/types, validation, admin functions,
  and pg repository for data-only CRUD on `zg_column_policies`. Added
  `test/column-policies/repository.test.ts` (4 tests) — all passing.
- **Task 4 (done):** Added `test/column-policies/enforcement.test.ts` (7
  tests, real Postgres, non-superuser role) — masked-by-default, no-identity
  deny, matching/non-matching role-org, exempt columns, policy deletion
  re-masking, and composition with an active row-level policy all verified.
- **Task 5 (done):** Exported all column-policies APIs from `src/index.ts`
  and `createPgColumnPolicyRepository` from `src/adapters/backends/pg.ts`;
  added `src/engine/column-policies/index.ts` barrel. Full suite (190
  tests), lint, and typecheck green.
- **Task 6 (done):** Updated `README.md` (new section 9), `CHANGELOG.md`,
  and this progress doc.
