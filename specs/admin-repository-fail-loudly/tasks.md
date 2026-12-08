# Tasks: Loud removal results for `removeRoleParent`/`revokeRole`

One task at a time; mark `[x]` only after `npm run typecheck` and `npm test`
pass.

- [x] 1. `removeRoleParent` returns `boolean`
  - [x] 1.1 Changed `AdminRepository.removeRoleParent` signature to
        `Promise<boolean>` in `src/engine/admin-repository.ts`.
  - [x] 1.2 Updated `src/adapters/backends/pg-admin.ts` to capture the
        `DELETE` result and `return (result.rowCount ?? 0) > 0;`.
  - [x] 1.3 Updated the public wrapper in `src/admin/admin.ts` to return
        `Promise<boolean>` and forward the repository's result.
  - [x] 1.4 Tests in `test/role-inheritance/admin.test.ts` (real Postgres):
        removing an existing edge returns `true`; removing a nonexistent
        edge returns `false` with no throw; a second removal of the same
        edge returns `false`. Also updated the mock-based pass-through
        test in `test/role-inheritance/admin-passthrough.test.ts`.
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 2. `revokeRole` returns `boolean`
  - [x] 2.1 Changed `AccessRepository.revokeRole` signature to
        `Promise<boolean>` in `src/engine/repository.ts`.
  - [x] 2.2 Updated `src/adapters/backends/pg.ts` to capture the `DELETE`
        result and `return (result.rowCount ?? 0) > 0;`.
  - [x] 2.3 Updated the public wrapper in `src/admin/admin.ts` to return
        `Promise<boolean>` and forward the repository's result.
  - [x] 2.4 Tests in `test/adapters/repository.contract.ts` (shared pg
        contract suite): revoking an existing assignment returns `true`;
        revoking a nonexistent/already-revoked tuple returns `false` with
        no throw.
  - _Requirements: 2.1, 2.2, 2.3_

- [x] 3. Documentation & breaking-change bookkeeping
  - [x] 3.1 Updated TSDoc on both public wrapper functions
        (`src/admin/admin.ts`) and both interface methods
        (`src/engine/admin-repository.ts`, `src/engine/repository.ts`) to
        document the new `boolean` return value.
  - [x] 3.2 `CHANGELOG.md`: `Unreleased`/`Changed` entry documenting the
        `Promise<void>` → `Promise<boolean>` signature change for both
        functions, per CLAUDE.md's versioning rule.
  - [x] 3.3 `README.md`: checked for example snippets showing
        `await removeRoleParent(...)`/`await revokeRole(...)` — none
        capture or display the return value, so no example needed updating.
  - [x] 3.4 Full suite green: `npm run typecheck` (clean after fixing one
        test fixture — `test/fixtures/fake-adapter.ts`'s `revokeRole` mock
        — and one inline mock in
        `test/role-inheritance/admin-passthrough.test.ts` — the only two
        internal call sites that assumed a `void` return), `npm test`
        (338/338 passing), `npm run lint` (clean).
  - _Requirements: 3.1_
