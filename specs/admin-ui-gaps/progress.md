# Progress: Admin-UI gaps

Spec: `requirements.md`, `design.md`, `tasks.md` in this folder.

## Baseline (before any change, 2026-11-30)

Test Postgres: `ac-test-pg` (postgres:16-alpine) on `localhost:55432`, started with the command in `CONTRIBUTING.md`.

| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| `npm test` | 45 files, 290 tests, all passing |
| `npm run lint` | clean |
| `npx prettier --check .` | clean |

## Task status

| # | Task | Status |
|---|---|---|
| 0 | Baseline and progress file | done |
| 1 | Refactor only (no behaviour change) | done |
| 2 | Opt-in schema mapping | done |
| 3 | Migration 0003 | done |
| 4 | Typed error | done |
| 5 | removeGrant (org-less) | done |
| 6 | Assignment `active` | done |
| 7 | Grant `active` | done |
| 8 | Org-aware grants | done |
| 9 | Policy SQL honours inactive assignments | done |
| 10 | updateRole and updateDepartment | done |
| 11 | Extra columns on list functions | done |
| 12 | Public API and contract | done |
| 13 | Regression under both mappings | done |
| 14 | Docs, changelog and packaging | done |
| 15 | Final checks | done |

## Final results (2026-11-30)

| Check | Result |
|---|---|
| `npm run lint` | clean |
| `npm run format:check` | clean |
| `npm run typecheck` | clean |
| `npm test` (unmapped) | 56 files, 404 tests, all passing |
| `npm run test:mapped` (`ADMIN_UI_SCHEMA_MAPPING`) | 56 files, 404 tests, all passing |
| `npm run build` | succeeds (ESM, CJS, types) |
| `npm run test:coverage` | 95.8% lines, 88.6% branches (thresholds 85/80) |
| `npm pack --dry-run --ignore-scripts` | 35 files: the previous set plus `migrations/0003_admin_ui_gaps.sql`; no specs or tests |

Baseline was 45 files / 290 tests. The version bump is left to the release script.

## Notes

- **Design correction (Task 3.3).** The design said an unmapped `setGrants` keeps the
  old `ON CONFLICT (role, department, module)` target. After migration `0003` no
  unique constraint covers exactly those columns, so that statement failed against a
  migrated database (4 existing tests). A partial index cannot fix it, because
  inferring it needs `WHERE org_id IS NULL` in the SQL, which would mention an
  unmapped column (R6.4). The unmapped form is now one `WITH updated AS (UPDATE ...)
  INSERT ... WHERE NOT EXISTS ... ON CONFLICT DO NOTHING` statement. `design.md`
  (Configuration) and the changelog record this. Side effect: an unmapped adapter
  must not be pointed at a database that holds org-specific grants.
- **Existing tests edited (additive fields only).** `test/adapters/admin-repository.contract.ts`
  now expects `active` on assignments and `active` / `orgId` / `orgName` on grants.
  `QuerySpyAdapter` in `test/enforce.test.ts`, `FakeAdapter`, and the mock in
  `test/role-inheritance/admin-passthrough.test.ts` gained the new interface methods
  (the type-level break the design accepted). Task 1 itself needed zero test edits.
- **Suites switched by the regression flag (Task 13):** the ones on the library's default
  tables (`pg.contract`, `pg.admin-repository`, `role-inheritance/*`, the default-schema
  row and column policy suites, `module-field-catalog/integration`, `audit-metadata`).
  Suites on their own custom tables (`pg.custom-*`, `pg.text-ids`, `extra-columns`,
  `view-schema`, `location`) have no new columns and stay unmapped. CI runs both modes.
- **`explain` and empty grants.** An *active* grant with an empty action list still
  reports `no_grant_for_role_department` (unchanged). Only an *inactive* grant reports
  `action_not_granted`, via a `LEFT JOIN LATERAL` in the mapped `resolved` CTE.
- **Counts.** `setUserAssignmentsActive` returns rows matched, including rows already
  in that state (same convention as `setAssignmentActive` returning `true` on a match).
  *Reason:* R3.3 says "rows changed", which is ambiguous. Counting matches keeps one
  rule across both functions, and a repeat call stays predictable: "deactivate user"
  twice returns the same number rather than 0 the second time.
- **`FakeAdapter`** rejects the active-flag methods with `ConfigError`; it models an
  unmapped adapter. *Reason:* the fake has no `active` data, and failing loudly (as the
  real unmapped adapter does) is safer than silently pretending to support it.
- **Module size exceptions (about 300 lines).** `pg.ts` (358) and `pg-admin.ts` (557) are
  now 162 and 299 lines. The rest stay over, each for a stated reason:
  - `src/engine/column-policies/sql.ts` (335, was 330) and `src/engine/row-policies/sql.ts`
    (305, was 300): already at or over the limit before this change, and each gained only a
    few lines for the optional `active` predicate. Splitting generated-SQL templates is a
    separate refactor with its own risk to the policy tests, outside this spec.
  - `src/shared/errors.ts` (333): a flat list of independent error factories and guards,
    one per error type; `DuplicateNameError` followed the existing pattern. Splitting
    would scatter the public error surface across files for no readability gain.
  - `src/admin/admin.ts` (307): one thin wrapper per exported function, and CLAUDE.md
    requires TSDoc with params, throws and an example on every export, so the length is
    documentation.
- **Why the regression flag skips some suites.** Suites on custom tables lack the new
  columns, so mapping them would fail for a reason unrelated to the library.
- **Why `0003` is hand-edited after `db:generate`.** drizzle-kit emits plain `ADD COLUMN`
  and `ADD CONSTRAINT`, which fail on a second run; R6.1 requires re-runnable migrations.
- **Not verified against a real consumer.** No consumer schema was migrated as part of this
  spec; consumers with their own tables apply the equivalent change themselves.

## Review fixes (2026-11-30, after a whole-`src` code review)

- **Managed extra columns.** `updateRole` / `updateDepartment` now reject `extraColumns`
  keys equal to the mapped id, name or `isAdmin` column (`ConfigError` naming the field).
  *Reason:* `{ is_admin: true }` bypassed the has-parents check, `{ name }` was assigned
  twice, and `{ id }` could rewrite the key that assignments and grants reference.
- **Accurate `DuplicateNameError`.** Only raised when the violated constraint covers the
  name column (read from the driver's `detail`). A clash on an extra column is rethrown
  as is. *Reason:* the old code told the caller a free name was taken. With no `detail`,
  it relabels only if no extra columns were written.
- **No transaction for plain renames.** `updateRole` takes the role-parents lock (and its
  own `BEGIN`/`COMMIT`) only when promoting to admin. *Reason:* it is the only change that
  races with `addRoleParent`, and an unconditional transaction committed a caller's
  surrounding transaction early.
- **Smaller items, now done.** `isDuplicateNameError` has TSDoc with `@param`, `@returns` and
  an `@example`. The `copyAssignments` TSDoc (public wrapper and `AccessRepository`) says that
  with `assignments.active` mapped only active source rows are copied, so copying from a fully
  deactivated user copies nothing and reports nothing. *Reason:* an admin would otherwise be
  surprised by a silent empty copy. Migration `0003` no longer hardcodes `public`: the guards
  use `'grants'::regclass` and the foreign key references `"orgs"`, both resolved through
  `search_path`. *Reason:* a consumer with tables in another schema got an error from the
  guard. A test applies and re-applies the file in a non-`public` schema.
