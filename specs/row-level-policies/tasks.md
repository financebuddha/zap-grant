# Tasks: Write-path enforcement + role separation (Requirements 7 & 8)

Implementation plan for `specs/row-level-policies/{requirements,design}.md`'s
new Requirements 7 & 8. One task at a time; `npm run typecheck` and
`npm test` must pass before checking a box.

- [x] 1. Generated SQL fix
  - [x] 1.1 In `src/engine/row-policies/sql.ts`'s `generateRowPolicyTableSql`: drop `FORCE ROW LEVEL SECURITY` from the generated `ALTER TABLE`; change the generated policy from `FOR SELECT ... USING (...)` to `FOR ALL ... USING (...) WITH CHECK (...)`, reusing the same `zg_row_visible` call for both clauses
  - [x] 1.2 Update the function's TSDoc: add the role-separation warning (design.md's "Role separation" section) and extend the existing "Rollout safety" remark to cover writes, not just reads
  - _Requirements: 7.1, 8.1_

- [x] 2. Tests
  - [x] 2.1 Update `test/row-policies/sql.test.ts`'s existing assertions to the new `FOR ALL`/`WITH CHECK`/no-`FORCE` SQL shape
  - [x] 2.2 Add to `test/row-policies/enforcement.test.ts`: INSERT accepted/rejected by policy constraints (R7.2); UPDATE rejected when the existing row isn't visible, and when the new row wouldn't be (R7.3, both halves); DELETE accepted/rejected by visibility (R7.4); a role with zero matching policies denied all four commands (R7.5); a connection using the table owner role, with no identity bound at all, unaffected by any policy for all four commands (R8.3/R8.4)
  - _Requirements: 7.2, 7.3, 7.4, 7.5, 8.3, 8.4_

- [x] 3. Docs
  - [x] 3.1 Add a prominent warning near the top of `README.md` (before the quickstart) telling integrators to provision a dedicated, non-owner Postgres role for the app's runtime connection before adopting row-level policies — reusing design.md's wording
  - [x] 3.2 Add a `CHANGELOG.md` entry under **Fixed** (not Added) describing the writes-silently-broken defect, the fix, and the remediation SQL for anyone who already applied the old generated SQL
  - _Requirements: 8.2, 8.5_

- [x] 4. Final verification
  - [x] 4.1 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` all pass
  - _Requirements: all_
