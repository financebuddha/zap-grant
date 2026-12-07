# Design review P0 fixes: tasks

Tasks are added per requirement as each one is picked up. Requirements without
a section here have not been broken down yet.

- [ ] 4. `scopeWhere` fails loudly on bad input
  - [x] 4.1 Make `TableScopeDeclaration` a union (`{}` or `{ org, department?, nullDepartmentIsShared? }`) in `src/engine/types.ts` so a department-only declaration is a compile error
  - [x] 4.2 Throw `ConfigError` (`scopeWhere.decl.org` / `scopeWhere.decl.department`) in `src/engine/scope.ts` for department or `nullDepartmentIsShared` without `org`, and for empty column names; only `{}` returns `TRUE`
  - [x] 4.3 Regression tests in `test/scope.test.ts`: department-only (trainee and whole-org scope), untyped JSON input, `nullDepartmentIsShared`-only, empty names, `{}` still `TRUE`; `@ts-expect-error` covers the type rejection
  - [x] 4.4 README config reference and quickstart note, CHANGELOG entry
  - [ ] 4.5 Validate `alias`, `decl.org`, `decl.department` against the identifier pattern and quote them (`src/shared/identifiers.ts`)
  - [ ] 4.6 Reject a non-positive-integer `paramOffset`
  - [ ] 4.7 Postgres test: `wholeOrg: false` with empty `departmentIds` matches no rows
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

- [x] 9. Policy SQL and assignment filters fail closed (PR #4 library review)
  - [x] 9.1 Whole-row reference `to_jsonb(<table>.*)` in `src/engine/row-policies/sql.ts` and `src/engine/user-row-policies/sql-table.ts`
  - [x] 9.2 `zg_row_visible` treats a constraint on a missing column as violated (`row_data ? col`, `COALESCE(..., false)`) in `src/engine/row-policies/sql.ts`
  - [x] 9.3 User id column type check (`uuid`, `text`, `varchar`, arrays, `jsonb`; support column only without a junction) in `src/adapters/backends/pg-user-row-introspection.ts`; case-insensitive user match in `src/engine/user-row-policies/sql-functions.ts`
  - [x] 9.4 Org filter compared in the column's own type in `buildSetUserAssignmentsActiveQuery` and `buildCopyAssignmentsQuery` (org id bound twice), callers in `pg-access-mutations.ts` and `pg.ts`
  - [x] 9.5 Regression tests: `test/row-policies/fail-closed.test.ts`, `test/user-row-policies/fail-closed.test.ts`, the user id type cases in `test/user-row-policies/repository.test.ts`, the letter-case cases in `test/admin-ui-gaps/assignment-active.test.ts`; each fails on the pre-fix code
  - [x] 9.6 CHANGELOG entry
  - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_
