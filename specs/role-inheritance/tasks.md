# Tasks: Multi-parent role inheritance with grant overriding

Implementation plan for `specs/role-inheritance/{requirements,design}.md`.
One task at a time; `npm run typecheck` and `npm test` must pass before
checking a box.

- [x] 1. New error types
  - [x] 1.1 Add `CyclicRoleInheritanceError`/`createCyclicRoleInheritanceError`/`isCyclicRoleInheritanceError` to `src/shared/errors.ts`, following the existing `createXError`/`isXError` pattern (fields: `name`, `childRoleId`, `parentRoleId`)
  - [x] 1.2 Add `DuplicateRoleParentError`/`createDuplicateRoleParentError`/`isDuplicateRoleParentError` to `src/shared/errors.ts`, same convention (fields: `name`, `childRoleId`, `parentRoleId`, `cause`) — a distinct type from `CyclicRoleInheritanceError` since a duplicate edge is valid and non-cyclic, just already present
  - [x] 1.3 Unit tests in `test/errors.test.ts` for both new factory/guard pairs
  - _Requirements: 4.5, 5.1, 5.2_

- [x] 2. Schema + migration
  - [x] 2.1 Add `roleParents` Drizzle table to `src/adapters/backends/pg-schema.ts`: `zg_role_parents(child_role_id, parent_role_id)`, composite PK on both columns, both FK to `roles.id`, `CHECK (child_role_id <> parent_role_id)` named `zg_role_parents_no_self_reference`, per `design.md`'s "Data model" section
  - [x] 2.2 Run `npm run db:generate` to produce the new migration file under `migrations/`; review the generated SQL matches `design.md` exactly before committing it
  - [x] 2.3 Add `zg_role_parents` to the `DROP TABLE ... CASCADE` list in `test/helpers/test-db.ts` (same reason `zg_module_field_catalog` was added there: it must be dropped before `roles` on every test reset, or the migration's `CREATE TABLE` fails on the next run)
  - _Requirements: 1.1, 5.1_

- [x] 3. Schema mapping
  - [x] 3.1 Add a `roleParents: { table, childRoleId, parentRoleId }` section to `SchemaMapping` in `src/engine/schema-mapping.ts`, with defaults `{ table: 'zg_role_parents', childRoleId: 'child_role_id', parentRoleId: 'parent_role_id' }` in `DEFAULT_SCHEMA_MAPPING`, validated through the existing identifier-allow-list loop in `resolveSchemaMapping` (no special-casing needed — it already iterates every section generically)
  - [x] 3.2 Unit tests in `test/engine/schema-mapping.test.ts`: default `roleParents` mapping resolves correctly; an override is deep-merged; an invalid identifier in `roleParents` is rejected the same way an invalid identifier anywhere else is
  - _Requirements: 7.1_

- [x] 4. `AdminRepository`/`AdminAdmin` types
  - [x] 4.1 Add `AddRoleParentInput`/`RemoveRoleParentInput` to `src/admin/types.ts`
  - [x] 4.2 Add `addRoleParent`/`removeRoleParent`/`listRoleParents`/`listRoleAncestors` method signatures to the `AdminRepository` interface in `src/engine/admin-repository.ts` (no change to `AdminRole` itself — it already has `id`/`name`/`isAdmin`, which is all these methods return)
  - _Requirements: 2.1, 4.1, 4.2, 4.3, 4.4_

- [x] 5. Postgres admin repository implementation
  - [x] 5.1 In `src/adapters/backends/pg-admin.ts`, implement `listRoleParents(roleId)`: `SELECT` roles joined through `zg_role_parents` where `child_role_id = roleId`, returning direct parents only
  - [x] 5.2 Implement `listRoleAncestors(roleId)`: a breadth-first walk in application code using a plain `Set<string>` of visited role ids (per `design.md`'s "Write-time rejection" note — no SQL-recursion blowup concern here, this isn't the hot `check`/`explain` path), returning each ancestor once
  - [x] 5.3 Implement `addRoleParent({ childRoleId, parentRoleId })`: (a) look up the child role, reject with `createConfigError('roleParents.childRoleId')` if its `isAdmin` is `true`; (b) reject with `createCyclicRoleInheritanceError(childRoleId, parentRoleId)` if `childRoleId === parentRoleId`; (c) walk `parentRoleId`'s ancestor set (reusing 5.2's traversal) and reject with the same error if `childRoleId` appears in it; (d) otherwise `INSERT INTO zg_role_parents`, translating a primary-key (unique) violation — the exact edge already exists — into `createDuplicateRoleParentError(childRoleId, parentRoleId, cause)`, and a foreign-key violation into `createInvalidReferenceError`
  - [x] 5.4 Implement `removeRoleParent({ childRoleId, parentRoleId })`: plain `DELETE`, no cycle check needed (removing an edge can't create a cycle)
  - [x] 5.5 Repository contract tests in `test/role-inheritance/admin.test.ts` against the real Postgres adapter (via `test/helpers/test-db.ts`): add/remove edges; reject self-reference (R5.1); reject a direct 2-role cycle and a 3-role cycle (R5.2); reject a cycle introduced through a second parent in a diamond-adjacent shape; reject adding the exact same `(childRoleId, parentRoleId)` edge twice with `DuplicateRoleParentError` (R4.5); reject adding a parent to an admin role (R6.1), asserted to fail even when the proposed edge would otherwise be valid and non-cyclic; `listRoleParents` returns only direct parents; `listRoleAncestors` returns the full transitive set exactly once for a role reachable via two different paths (R2.2/R4.4)
  - _Requirements: 2.1, 2.2, 4.1, 4.2, 4.3, 4.4, 4.5, 5.1, 5.2, 6.1_

- [x] 6. Grant resolution: `buildCheckQuery`
  - [x] 6.1 Rewrite `buildCheckQuery` in `src/adapters/backends/pg.ts` to the recursive-CTE shape in `design.md`'s "Grant resolution" section: a `frontier` CTE seeded from `assignments` for the given user/org, recursing into `zg_role_parents` only for a role with no `grants` row for the resolved `(department, module)` pair (the override rule, R3.1/R3.2), using plain `UNION` (not `UNION ALL`) keyed on `(role_id, department_id, depth)` and a `depth < 50` counter — not a per-path `visited` array — per R5.3/R5.4's diamond-dedup fix
  - [x] 6.2 `isAdmin` in the final result is read only from the originally-assigned role (depth 0 in `frontier`), never from an ancestor, per R3.4
  - [x] 6.3 `findCheckRows` return shape (`CheckRow[]`) is unchanged; `check()`/`matchesCheckRow` (`src/engine/check.ts`, `src/engine/repository.ts`) require no code changes — confirm this by not touching either file
  - _Requirements: 1.2, 1.3, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 5.3, 5.4_

- [x] 7. Grant resolution: `buildExplainRowsQuery`
  - [x] 7.1 Apply the same recursive-CTE shape from task 6 to `buildExplainRowsQuery` in `src/adapters/backends/pg.ts`
  - [x] 7.2 `findExplainRows` return shape (`ExplainRow[]`) is unchanged; `explain()` (`src/engine/explain.ts`) requires no code changes — confirm this by not touching it
  - _Requirements: 1.2, 1.3, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4_

- [x] 8. Check/explain behavior tests
  - [x] 8.1 `test/role-inheritance/check.test.ts` against the real Postgres adapter: a role with no `zg_role_parents` rows produces output byte-identical to a pre-feature fixture (R1.2/R1.3); single-parent inheritance of an unoverridden grant (R2.1/R3.2); two-parent union when neither overrides (R2.1/R2.3); a child's own grant overriding (narrowing) a parent's broader grant for the same pair, asserting the parent's extra actions are **absent** (R3.1 — the one test to get exactly right); two parents each resolving transitively to a contribution, unioned (R3.3); a diamond graph where only the shared grandparent has a grant, asserting its actions appear exactly once (R2.2); an admin parent whose child has `isAdmin: false` does **not** get whole-org scope (R3.4)
  - [x] 8.2 `test/role-inheritance/explain.test.ts`: `explain()` allows (not `no_grant_for_role_department`) when the only path to a grant is through a parent; still reports that reason when no role in the reachable graph has a grant
  - [x] 8.3 `test/role-inheritance/performance.test.ts` (lightweight regression guard, not a benchmark, per R5.4): build a several-levels-deep graph where most roles have 2 parents (overlapping diamonds converging on one grant-holder) and assert the query completes in the same rough order of magnitude as a same-depth single-parent chain — catches a regression back to the rejected `UNION ALL`/per-path-array approach
  - _Requirements: 1.2, 1.3, 2.1, 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 5.4_

- [x] 9. Admin pass-through functions
  - [x] 9.1 Add `addRoleParent`/`removeRoleParent`/`listRoleParents`/`listRoleAncestors` to `src/admin/admin.ts`, each a thin pass-through to `AdminRepository` (same shape as `assignRole`/`setGrants`), each carrying the "no caller-role gating" TSDoc paragraph (R4.6)
  - [x] 9.2 Tests covering the pass-through behavior in `test/role-inheritance/admin-passthrough.test.ts`, using a fake `AdminRepository` test double rather than hitting Postgres again
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_

- [x] 10. Public exports
  - [x] 10.1 Update `src/index.ts`: export `addRoleParent`/`removeRoleParent`/`listRoleParents`/`listRoleAncestors` and `AddRoleParentInput`/`RemoveRoleParentInput` under the existing admin-functions section; the new error factories/guards need no new export line (already covered by the existing `export * from '@/shared/errors.js'`)
  - [x] 10.2 Extend `test/public-api.test.ts` asserting the new functions are present on the built entry point, and that both `createCyclicRoleInheritanceError`/`isCyclicRoleInheritanceError` and `createDuplicateRoleParentError`/`isDuplicateRoleParentError` round-trip correctly
  - _Requirements: 2.1, 4.1, 4.2, 4.3, 4.4_

- [x] 11. Docs
  - [x] 11.1 Add a `CHANGELOG.md` entry under "Added" describing the new `zg_role_parents` table, the four new admin functions, the override-not-union grant resolution rule, the admin-role restriction, and the diamond-safe traversal
  - [x] 11.2 Add a section to `README.md` (near the existing role/grant documentation) introducing role inheritance: how to declare a parent, the override rule (a role's own grant for a module is final), multiple parents, and that `isAdmin` is never inherited
  - _Requirements: all (documentation of the whole feature)_

- [x] 12. Final verification
  - [x] 12.1 `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm test` all pass
  - [x] 12.2 `npm pack --dry-run` shows the expected file list (new source files included, specs/tests excluded)
  - _Requirements: all_
