# Tasks: Admin-UI gaps

Status: **Implemented** (stage 4 of 4). All tasks ticked; see `progress.md` for results and notes.

Rules (from `CLAUDE.md`): one task at a time, stop after each unless asked to
continue, tick a box only after `npm run typecheck` and `npm test` pass, and
leave the build and tests green after every task. Integration tests need the
test Postgres (`TEST_DATABASE_URL`, default `localhost:55432/access_control_test`).
Progress is tracked in `specs/admin-ui-gaps/progress.md` (the repo keeps phase
status per spec folder, not in `docs/PROGRESS.md`).

Order matters: refactor first, then opt-in plumbing, then one behaviour at a
time, then policy SQL, then admin helpers, then docs.

- [x] 0. Baseline and progress file
  - [x] 0.1 Confirm the test Postgres is reachable; run `npm run typecheck`, `npm test`, `npm run lint` and record the baseline counts in `specs/admin-ui-gaps/progress.md`
  - [x] 0.2 Create `specs/admin-ui-gaps/progress.md` with the task list and status
  - _Requirements: 6.1_

- [x] 1. Refactor only (no behaviour change)
  - [x] 1.1 Move the check / explain / closure / set-grants SQL builders out of `src/adapters/backends/pg.ts` into `src/adapters/backends/pg-check-sql.ts`; keep `createPgAdapter` and its exports
  - [x] 1.2 Move the list builders out of `src/adapters/backends/pg-admin.ts` into `src/adapters/backends/pg-admin-lists.ts`; keep `createPgAdminRepository` and its exports
  - [x] 1.3 Confirm every file is at or under about 300 lines or note the exception; full suite must pass with zero test edits
  - _Requirements: 6.1_

- [x] 2. Opt-in schema mapping
  - [x] 2.1 Add optional `assignments.active`, `grants.active`, `grants.orgId` to `SchemaMapping` / `PartialSchemaMapping` in `src/engine/schema-mapping.ts`; validate each against the identifier allow-list only when present
  - [x] 2.2 Export `ADMIN_UI_SCHEMA_MAPPING` (`active`, `active`, `org_id`); leave `DEFAULT_SCHEMA_MAPPING` unchanged
  - [x] 2.3 Forward `assignments.active` in `toRowPolicyCoreMapping`; add the optional `active` column to the row-policy and column-policy core mapping types
  - [x] 2.4 Unit tests: mapping off keeps defaults identical; mapping on validates identifiers and throws `ConfigError` naming the field
  - _Requirements: 6.4, 6.5, 3.7_

- [x] 3. Migration 0003
  - [x] 3.1 Update `src/adapters/backends/pg-schema.ts`: `active` on `assignments` and `grants`, nullable `org_id` (FK to `orgs`) on `grants`, replace the `grants` primary key with a unique constraint on (role, department, module, org) `NULLS NOT DISTINCT`
  - [x] 3.2 Run `npm run db:generate`; review the generated file, hand-append anything drizzle-kit cannot express, and keep it re-runnable
  - [x] 3.3 `freshTestPool` applies the new migration; run the full existing suite against an unmapped adapter to prove no change (existing rows active, org-less)
  - [x] 3.4 Migration test: applying `0003` over seeded `0000`–`0002` data keeps every row, sets `active = true` and `org_id = NULL`
  - _Requirements: 3.6, 4.5, 6.1, 6.4_

- [x] 4. Typed error
  - [x] 4.1 Add `DuplicateNameError` with `createDuplicateNameError` / `isDuplicateNameError` in `src/shared/errors.ts` (entity, name, `cause`)
  - [x] 4.2 Unit tests next to the existing error tests
  - _Requirements: 2.4_

- [x] 5. removeGrant (org-less)
  - [x] 5.1 Add `RemoveGrantInput`; add `removeGrant` to `AccessRepository`; implement in `src/adapters/backends/pg-access-mutations.ts` and wire into `createPgAdapter`
  - [x] 5.2 Public wrapper in `src/admin/admin.ts`; update `setGrants` TSDoc to point at it
  - [x] 5.3 Tests: returns true then false; `check` / `explain` afterwards show `no_grant_for_role_department`; `setGrants` with an empty list is unchanged
  - _Requirements: 1.1, 1.2, 1.3, 1.4_

- [x] 6. Assignment `active`
  - [x] 6.1 In `pg-check-sql.ts`: when `assignments.active` is mapped, add the filter to the closure seed, the `check` query, the `explain` rows query and `copyAssignments` (active source rows only)
  - [x] 6.2 Add `setAssignmentActive` and `setUserAssignmentsActive` to `AccessRepository`; implement in `pg-access-mutations.ts`; throw `ConfigError` naming `schemaMapping.assignments.active` when unmapped
  - [x] 6.3 Add `active` to `AdminAssignment` and `listAssignments` (always `true` when unmapped)
  - [x] 6.4 Public wrappers in `src/admin/admin.ts`
  - [x] 6.5 Tests: inactive ignored by `check` and `explain`; toggle returns true/false; user-wide toggle with and without `orgId` returns the row count; `assignRole` on an inactive row throws `DuplicateAssignmentError`; `copyAssignments` skips inactive rows; unmapped adapter unchanged
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.8, 3.9, 6.5_

- [x] 7. Grant `active`
  - [x] 7.1 In `pg-check-sql.ts`: when `grants.active` is mapped, an inactive own grant still closes the inheritance walk but contributes no actions (closure CTE, `granted`, `resolved`)
  - [x] 7.2 Add `setGrantActive` to `AccessRepository`; implement; `ConfigError` naming `schemaMapping.grants.active` when unmapped; keep `setGrants` leaving `active` untouched
  - [x] 7.3 Add `active` to `AdminGrant` and `listGrants`
  - [x] 7.4 Public wrapper; tests: inactive grant denies, blocks inheritance from a parent, `explain` reports `action_not_granted`, re-activating restores access, unmapped adapter unchanged
  - _Requirements: 3.1, 3.2, 3.4, 3.5, 6.5_

- [x] 8. Org-aware grants
  - [x] 8.1 Add optional `orgId` to `SetGrantsInput`, `RemoveGrantInput` and the `setGrantActive` input; use the four-column conflict target in `setGrants` only when `grants.orgId` is mapped; map the foreign-key violation to `InvalidReferenceError` (field `orgId`)
  - [x] 8.2 `removeGrant` and `setGrantActive` target the org-specific row when `orgId` is given and the org-less row otherwise
  - [x] 8.3 In `pg-check-sql.ts`: candidate grants are org-specific for the assignment's org or org-less; the org-specific row wins; the role is closed when any candidate exists (closure CTE, `granted`, `resolved`)
  - [x] 8.4 Add `orgId` / `orgName` to `AdminGrant` and `listGrants` (null when org-less or unmapped)
  - [x] 8.5 Tests: org-specific beats org-less in its org; org-less still applies in other orgs; neither means deny; org-specific plus inheritance; inactive org-specific overrides an active org-less grant; unmapped adapter unchanged
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

- [x] 9. Policy SQL honours inactive assignments
  - [x] 9.1 In `src/engine/row-policies/sql.ts` and `src/engine/column-policies/sql.ts`, add the `active` predicate to the assignment lookups only when the mapping carries the column
  - [x] 9.2 Tests in `test/row-policies` and `test/column-policies`: generated SQL with and without `active`; one enforcement test per kind showing an inactive assignment loses visibility
  - _Requirements: 3.7, 6.4_

- [x] 10. updateRole and updateDepartment
  - [x] 10.1 Add both to `AdminRepository`; implement in `src/adapters/backends/pg-admin-update.ts` (`UPDATE … RETURNING`, `null` when the id is missing, extra columns via the existing allow-list)
  - [x] 10.2 Map a unique violation on the name to `DuplicateNameError`; run `updateRole` under the existing role-parents advisory lock and throw `ConfigError` when promoting a role that has parents to admin
  - [x] 10.3 Public wrappers in `src/admin/admin.ts`; tests: rename, rename collision, missing id returns `null`, admin-with-parents rejected, assignments and grants keep working after a rename
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

- [x] 11. Extra columns on list functions
  - [x] 11.1 Add the optional `{ extraColumns?: string[] }` argument to the five list methods on `AdminRepository`; add `extra` to `AdminRole`, `AdminDepartment`, `AdminModule`, `AdminUser`, `AdminOrg`
  - [x] 11.2 Implement in `pg-admin-lists.ts` with identifier validation (`ConfigError` naming the field)
  - [x] 11.3 Tests: columns written through `extraColumns` on create are read back; invalid names rejected; omitted argument returns today's shape
  - _Requirements: 5.1, 5.2, 5.3_

- [x] 12. Public API and contract
  - [x] 12.1 Export every new function, input type and error from `src/index.ts` (and the pg entry where applicable) with TSDoc, params, thrown errors and `@example`
  - [x] 12.2 Extend `test/public-api.test.ts` so the built entry point covers every new export
  - _Requirements: 6.1_

- [x] 13. Regression under both mappings
  - [x] 13.1 Add a switch (test helper plus env var) so the existing suites can run with `ADMIN_UI_SCHEMA_MAPPING`; run the full suite twice, unmapped and mapped
  - _Requirements: 6.1, 6.2, 6.4_

- [x] 14. Docs, changelog and packaging
  - [x] 14.1 README: new functions, the opt-in mapping, the migration note including the `grants` primary-key change, and the `Config reference` entries
  - [x] 14.2 `CHANGELOG.md` under Unreleased as a minor release; call out the new interface methods
  - [x] 14.3 Add a short consumer note, `specs/admin-ui-gaps/consumer-migration.md`, showing the equivalent change for a TEXT-id schema such as shield-api's (documentation only; no change to shield-api)
  - [x] 14.4 `npm pack --dry-run` shows the expected files plus the new migration
  - _Requirements: 6.3_

- [x] 15. Final checks
  - [x] 15.1 `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, `npm run build`
  - [x] 15.2 Update `progress.md`, mark the three spec files `Implemented`; leave the version bump to the release script
  - _Requirements: 6.1–6.5_
