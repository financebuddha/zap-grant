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
