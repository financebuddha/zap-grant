# Tasks: Extensible admin-repository entity helpers

One task at a time; mark `[x]` only after `npm run typecheck` and `npm test`
pass.

- [x] 1. Extra-columns support
  - [x] 1.1 Add `extraColumns?: Record<string, string | number | boolean | null>`
        parameter to `upsertOrg`, `createDepartment`, `createModule`,
        `createRole` in `src/engine/admin-repository.ts` (interface) and
        `src/adapters/backends/pg-admin.ts` (`buildUpsertOrgQuery`,
        `buildCreateDepartmentQuery`, `buildCreateModuleQuery`,
        `buildCreateRoleQuery`): append each key/value to the generated
        `INSERT`/`UPDATE` column and parameter lists, validating each key
        with the existing identifier allow-list. Added `ExtraColumns`/
        `ExtraColumnValue`/`ConflictTargetOptions` types; local
        `assertIdentifier`/`splitExtraColumns`/`resolveConflictTarget`
        helpers in `pg-admin.ts` (consistent with this codebase's
        per-module local-identifier-validator convention).
  - [x] 1.2 Unit/contract tests in
        `test/adapters/pg.admin-repository.extra-columns.test.ts`:
        no-extra-columns case produces byte-identical SQL to before this
        change (full regression suite still passes unmodified); extra
        columns appear correctly against a real NOT NULL business column;
        invalid extra-column key throws `ConfigError`.
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 2. Configurable conflict target
  - [x] 2.1 Add `opts?: { conflictTarget?: string[] }` to `createDepartment`
        and `createRole`; default to today's single-column target
        (`[mapping.departments.name]` / `[mapping.roles.name]`) when
        omitted; validate each `conflictTarget` entry with the identifier
        allow-list.
  - [x] 2.2 Tests: default (no `opts`) produces byte-identical SQL
        (confirmed via full regression suite); custom `conflictTarget`
        appears in `ON CONFLICT` and correctly upserts against a composite
        unique constraint; invalid identifier in `conflictTarget` throws
        `ConfigError`.
  - _Requirements: 2.1, 2.2, 2.3_

- [x] 3. Contract test against a realistic custom schema
  - [x] 3.1 Fixture tables (`orgs2`, `departments2`, `roles2`, `modules2`)
        with an extra `NOT NULL` column and a composite unique constraint
        (mirroring `org_code`/`dept_code` from the integration notes);
        integration tests confirm `upsertOrg`/`createDepartment`/
        `createRole`/`createModule` now succeed end-to-end against them
        using `extraColumns`/`conflictTarget`.
  - _Requirements: 1.1, 2.1_

- [x] 4. Documentation
  - [x] 4.1 Updated TSDoc on `upsertOrg`/`createDepartment`/`createModule`/
        `createRole` in `src/engine/admin-repository.ts` stating the exact
        default columns/conflict target and pointing to
        `extraColumns`/`conflictTarget` for schemas that don't match.
  - [x] 4.2 `README.md`: added "Extra required columns and non-default
        uniqueness" subsection under section 7, showing `extraColumns` +
        `conflictTarget` usage for all three affected helpers.
  - [x] 4.3 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [x] 4.4 Full suite green: `npm run typecheck` (clean), `npm test`
        (314/314 passing — zero existing tests needed changes), `npm run
        lint` (clean).
  - _Requirements: 3.1_
