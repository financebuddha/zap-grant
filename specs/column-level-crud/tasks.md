# Tasks: Column-level write permission check (revised)

Implementation plan for the revised `requirements.md`/`design.md`. Replaces
the discarded `INSTEAD OF` trigger task breakdown entirely.

- [x] 1. Discard the `INSTEAD OF` trigger implementation
  - [x] 1.1 Removed `generateColumnMaskWriteSql`, `ColumnMaskWriteSqlOptions`,
        and its helpers (`resolveViewCommon`, `buildReadMaskedSelectList`)
        from `src/engine/column-policies/sql.ts`.
  - [x] 1.2 Removed its test suite from `test/column-policies/sql.test.ts`.
  - [x] 1.3 Removed its exports from `src/index.ts`.
  - _Reason: confirmed data-loss and RETURNING bugs, plus an unresolvable
    privilege-model contradiction — see `requirements.md`'s "Status"._

- [x] 2. Write-permission check function
  - [x] 2.1 `assertColumnsWritable(db, { tableName, columns }, opts?)` in
        `src/engine/column-policies/write-guard.ts`: validates identifiers,
        queries `zg_column_writable(table, col)` per supplied column via
        `unnest($2::text[])`, throws `ForbiddenError` naming denied
        columns if any fails.
  - [x] 2.2 Integration tests: `test/column-policies/write-guard.test.ts` —
        default-deny with no policy, allowed with `canWrite: true`, denied
        with `canWrite: false`, denied when any of several columns fails,
        omitted columns never checked, denied for non-matching role,
        invalid identifiers, empty columns list.
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 4.1, 4.2_

- [x] 3. Composability & public API surface
  - [x] 3.1 Exported from `src/engine/column-policies/index.ts` and
        `src/index.ts` (`assertColumnsWritable`,
        `AssertColumnsWritableOptions`).
  - [x] 3.2 No changes to `ColumnPolicy`/`createColumnPolicy`/etc. — reuses
        the existing `canWrite` field as-is.
  - [x] 3.3 Full suite (`npm run typecheck`, `npm test`, `npm run lint`,
        `npm run format:check`) green, including existing row/column
        read-masking suites unaffected.
  - _Requirements: 2.1, 2.2, 2.3, 3.1, 3.2_

- [x] 4. Docs
  - [x] 4.1 `README.md`: addition to section 9 showing `assertColumnsWritable`
        immediately before a plain `UPDATE`/`INSERT`, and the "re-read
        through `<table>_secured` for masked `RETURNING`" pattern.
  - [x] 4.2 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [x] 4.3 `specs/column-level-crud/progress.md`: discard-and-replace
        decision and final implementation status logged.
  - _Requirements: (documentation; no acceptance criteria of its own)_
