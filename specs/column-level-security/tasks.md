# Tasks: Column-level shared view (Postgres column masking)

Implementation plan for `requirements.md`/`design.md`. One task at a time;
mark `[x]` only after `npm run typecheck` and `npm test` pass. Mirrors the
row-level-policies implementation structure (`specs/row-level-policies/`)
for consistency — same file layout, same identity model, same test style.

- [x] 1. Base SQL generation primitives
  - [x] 1.1 `generateColumnPolicyBaseSql(opts?)` in
        `src/engine/column-policies/sql.ts`: generates `zg_column_policies`
        table (id, table_name, column_name, role_id NOT NULL, org_id NULL,
        department_id NULL) + index + `zg_column_visible(target_table,
        column_name)` function, reusing the same `RowPolicyCoreMapping`/
        `RowPolicySessionConfig` option shapes from
        `src/engine/row-policies/types.ts`. Pure, no DB execution;
        identifiers validated with the existing
        `/^[a-zA-Z_][a-zA-Z0-9_]*$/` pattern, rejected with `ConfigError`.
  - [x] 1.2 Unit tests: `test/column-policies/sql.test.ts` — valid output
        shape, invalid identifiers rejected, configurable schema/GUC names.
  - _Requirements: 1.4_

- [x] 2. Column-mask view generation
  - [x] 2.1 `generateColumnMaskViewSql(input)` in
        `src/engine/column-policies/sql.ts`: given `tableName`, `columns`,
        optional `exemptColumns`/`schema`/`viewName`/`policySchema`/
        `policyTable`, emits `CREATE VIEW <table>_secured WITH
        (security_invoker = true) AS SELECT ...` — exempt columns selected
        as-is, every other column wrapped in `CASE WHEN
        zg_column_visible(...) THEN <col> END AS <col>`. Pure, no DB
        execution; every identifier validated, rejected with `ConfigError`.
  - [x] 2.2 Unit tests (same file): exempt columns bypass masking in the
        generated SQL, masked columns reference `zg_column_visible`
        correctly, `security_invoker = true` present, default view name is
        `<table>_secured`, invalid table/column/view names rejected.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_

- [x] 3. Column-policy data model & admin functions
  - [x] 3.1 Types in `src/engine/column-policies/policy-types.ts`:
        `ColumnPolicy`, `CreateColumnPolicyInput`,
        `UpdateColumnPolicyInput`, `ListColumnPoliciesFilter`,
        `ColumnPolicyRepository`, `ColumnPolicyStoreOptions` — mirrors
        `src/engine/row-policies/policy-types.ts`'s shape minus the
        `constraints` field (column policies are role/org/department scope
        only, no per-value constraints).
  - [x] 3.2 Validation in `src/engine/column-policies/validation.ts`:
        reuses the identifier-validation approach from
        `src/engine/row-policies/validation.ts` for `tableName`/
        `columnName`.
  - [x] 3.3 Plain admin functions in `src/engine/column-policies/admin.ts`:
        `createColumnPolicy`, `updateColumnPolicy` (returns `null` if
        missing), `deleteColumnPolicy`, `listColumnPolicies`,
        `getColumnPolicy` — each a thin pass-through to a
        `ColumnPolicyRepository`, matching
        `src/engine/row-policies/admin.ts`'s pattern.
  - [x] 3.4 Postgres repository (data-only CRUD, no DDL):
        `createPgColumnPolicyRepository(db, opts?)` in
        `src/adapters/backends/pg-column-policies.ts`, mirrors
        `src/adapters/backends/pg-row-policies.ts`.
  - [x] 3.5 Integration tests: `test/column-policies/repository.test.ts` —
        create/get/list/update/delete against a real test DB; identifier
        validation at write time.
  - _Requirements: 2.1, 2.2, 2.3_

- [x] 4. End-to-end masking & default deny
  - [x] 4.1 `test/column-policies/enforcement.test.ts`: apply generated
        base + view SQL against a fixture table; verify a column with a
        matching role/org/department permission returns its real value;
        verify masking when no permission row matches, when zero rows are
        registered for that table/column at all, and when no caller
        identity is bound; verify exempt columns always return their real
        value; verify deleting a column-policy row re-masks on the next
        query.
  - [x] 4.2 Same file or a sibling test: combine with an active row-level
        policy on the same base table (`generateRowPolicyTableSql`) —
        confirm a query against `<table>_secured` gets both row filtering
        and column masking together in one result set.
  - _Requirements: 1.3, 3.1, 3.2, 3.3, 3.4, 4.1, 5.1, 5.2_

- [x] 5. Composability & public API surface
  - [x] 5.1 Barrel `src/engine/column-policies/index.ts` re-exporting the
        above modules, matching `src/engine/row-policies/index.ts`.
  - [x] 5.2 Export from `src/index.ts` (`generateColumnPolicyBaseSql`,
        `generateColumnMaskViewSql`, `createColumnPolicy`/
        `updateColumnPolicy`/`deleteColumnPolicy`/`listColumnPolicies`/
        `getColumnPolicy`, and their types) and from
        `src/adapters/backends/pg.ts` (`createPgColumnPolicyRepository`).
  - [x] 5.3 Run the full suite (`npm run typecheck`, `npm test`, `npm run
        lint`) and confirm existing `check`/`enforce`/row-level-policies
        suites are unaffected — no modifications to any existing module.
  - _Requirements: 4.2, 4.3_

- [x] 6. Hardening & docs
  - [x] 6.1 `README.md`: new subsection alongside the existing row-level
        policies section (section 8), showing one-time view generation +
        `createColumnPolicy` + querying `<table>_secured` with the same
        `withCallerIdentity`/`createIdentityAwarePool` already documented.
  - [x] 6.2 `CHANGELOG.md`: `Unreleased`/`Added` entry for the new exports.
  - [x] 6.3 `specs/column-level-security/progress.md`: step-by-step status
        log, mirroring `specs/row-level-policies/progress.md`'s format.
  - _Requirements: (documentation; no acceptance criteria of its own)_
