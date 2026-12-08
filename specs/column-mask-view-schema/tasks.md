# Tasks: Independent view schema for generated column-mask views

One task at a time; mark `[x]` only after `npm run typecheck` and `npm test`
pass.

- [x] 1. `viewSchema` option
  - [x] 1.1 Add `viewSchema?: string` to `ColumnMaskViewSqlOptions` in
        `src/engine/column-policies/sql.ts`; validate with the existing
        identifier allow-list (same path as `schema`/`policySchema`).
  - [x] 1.2 In `generateColumnMaskViewSql`, change `qualifiedView` to use
        `viewSchema ?? schema` while `qualifiedTarget` continues to use
        `schema` unchanged.
  - [x] 1.3 Unit tests in `test/column-policies/sql.test.ts`: `viewSchema`
        omitted → byte-identical output (regression, confirmed by full
        suite passing unmodified); `viewSchema` set → view qualified
        differently from `FROM` target; invalid `viewSchema` → `ConfigError`;
        `security_invoker = true` present in both cases.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1_

- [x] 2. Contract coverage
  - [x] 2.1 Two-schema fixture (`biz`, `biz_read`) in
        `test/column-policies/view-schema.test.ts` against a real
        Postgres test DB: applies generated SQL with `schema: 'biz'`,
        `viewSchema: 'biz_read'`; confirms the view exists only in
        `biz_read` (via `information_schema.views`) and returns correctly
        masked/unmasked data reading from `biz.widgets`, including the
        no-identity-bound default-deny case.
  - _Requirements: 2.1, 2.2_

- [x] 3. Documentation
  - [x] 3.1 TSDoc on `ColumnMaskViewSqlOptions.viewSchema` and
        `generateColumnMaskViewSql`'s existing comment context, with an
        example showing a two-schema setup.
  - [x] 3.2 `README.md`: added a note in the column-masking section (9)
        showing the view can be placed in a schema separate from the base
        table via `viewSchema`.
  - [x] 3.3 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [x] 3.4 Full suite green: `npm run typecheck` (clean), `npm test`
        (320/320 passing, zero existing tests modified), `npm run lint`
        (clean).
  - _Requirements: (documentation; no acceptance criteria of its own)_
