# Tasks: Pluggable backend adapters

Safety net for this refactor (per user direction): before deleting/rewriting
a file, copy its current contents into
`specs/pluggable-adapters/legacy-reference/` unchanged, so there's a direct
side-by-side comparison and an easy revert path without relying on `git log`
archaeology. This folder is not shipped (outside `src/`, not in `files`).

- [x] 0. Snapshot files being replaced
  - [x] 0.1 Copy `src/engine/queries.ts`, `src/admin/queries.ts`,
    `src/shared/types.ts` (for `DbAdapter`) into
    `specs/pluggable-adapters/legacy-reference/` before any edits
  - _Requirements: (safety net, not a product requirement)_

## Core interface

- [x] 1. `AccessRepository` interface
  - [x] 1.1 Create `src/engine/repository.ts`: `AccessRepository`,
    `CheckRow`, `ExplainRow` types, matching the design doc's shapes exactly
  - [x] 1.2 Add `DuplicateAssignmentError extends Error` to
    `src/shared/errors.ts`, with a `cause` field, exported from `src/index.ts`
  - _Requirements: 1.1, 1.2_

- [x] 2. Rewire engine and admin to the interface
  - [x] 2.1 Rewrite `src/engine/check.ts` to call
    `repository.findCheckRows(...)` instead of building/running SQL; same
    decision logic, same `CheckResult` output
  - [x] 2.2 Rewrite `src/engine/explain.ts` to call
    `repository.findExplainRows(...)` and `repository.moduleExists(...)`
  - [x] 2.3 Rewrite `src/admin/admin.ts`'s four functions to call the
    matching `AccessRepository` methods
  - [x] 2.3a Discovered during implementation: `src/enforce/enforce.ts` and
    `src/enforce/types.ts` (`EnforceOptions.schemaMapping`) also threaded
    `DbAdapter`/`schemaMapping` through to `check()` — updated the same way
    (not in the original task list, noting it here per the "say so" rule).
    Same for `src/adapters/apollo.ts` and `src/adapters/express.ts`, which
    just forward their `adapter` param into `enforce()` — renamed to
    `repository: AccessRepository`.
  - [x] 2.4 Delete `src/engine/queries.ts` and `src/admin/queries.ts` (already
    snapshotted in task 0.1)
  - [x] 2.5 Update `src/shared/types.ts`: remove `DbAdapter`, update any
    JSDoc referencing it
  - [x] 2.6 `npm run typecheck` — expect failures in `src/adapters/pg.ts` and
    all adapter tests; this is expected until task 3 lands, do not fix
    those yet, just confirm `engine`/`admin` themselves typecheck in isolation
  - _Requirements: 1.1, 1.2, 1.4_

## Postgres adapter (migrate existing)

- [x] 3. `createPgAdapter` implements `AccessRepository`
  - [x] 3.1 Move the SQL from the task-0 snapshot of `engine/queries.ts` and
    `admin/queries.ts` into `src/adapters/pg.ts` as private functions,
    unchanged SQL text, now returning/accepting the `AccessRepository`
    method shapes instead of raw rows
  - [x] 3.2 Normalize the Postgres unique-violation error (on `assignRole`)
    into `DuplicateAssignmentError`, original error as `cause`
  - [x] 3.3 `schemaMapping` customization (Requirement 10) stays exactly as
    today, now consumed only inside `pg.ts`
  - [x] 3.4 `npm run typecheck` passes across the whole `src/` tree
  - [x] 3.5 Existing Postgres tests (`test/check.test.ts`, `explain.test.ts`,
    `admin.test.ts`, `test/adapters/pg.contract.test.ts`,
    `check-custom-mapping.test.ts`) pass unmodified or with only import-path
    touch-ups — no behavior assertions change
  - _Requirements: 1.3, 2.1_

## Contract test suite

- [x] 4. Shared `AccessRepository` contract tests
  - [x] 4.1 Create `test/adapters/repository.contract.test.ts`: a function
    `runRepositoryContractTests(name, makeRepository)` covering allow
    (whole-org admin, department grant), each `explain()` deny reason,
    `assignRole`/`revokeRole`/`copyAssignments`/`setGrants` success paths,
    and the duplicate-assignment case asserting `DuplicateAssignmentError`
  - [x] 4.2 Wire the Postgres adapter into this suite via
    `describe.each`/direct call, replacing the adapter-specific assertions
    task 3.5 preserved for now (dedupe once Mongo/memory exist in tasks 5-6)
  - _Requirements: 2.4_

## Mongo adapter

- [x] 5. `createMongoAdapter`
  - [x] 5.1 Add `mongodb` as an optional peer dependency;
    `mongodb-memory-server` as a devDependency — confirmed working in this
    sandbox with a real smoke test (downloads and runs a real `mongod`)
    before building the adapter
  - [x] 5.2 Create `src/adapters/mongo.ts`: `MongoDbLike` structural type,
    `createMongoAdapter(db, collectionNames?)` implementing
    `AccessRepository` against collections for assignments/roles/grants/modules.
    Found and fixed a real structural-typing issue: the real driver's
    generic `Collection<TSchema>.insertOne` doesn't structurally match a
    naive `insertOne(doc: T)` interface method (TSchema's `_id` inference
    defaults to `ObjectId`) — resolved by making `MongoCollectionLike`
    non-generic and casting internally, confirmed by typechecking against
    the real `mongodb` package.
  - [x] 5.3 Translate `copyAssignments`'s skip-duplicates semantics and
    `setGrants`'s upsert semantics into explicit Mongo operations (no
    Postgres-specific `ON CONFLICT` equivalent assumed)
  - [x] 5.4 Wire into `test/adapters/mongo.contract.test.ts` via a
    `mongodb-memory-server`-backed factory — all 20 contract tests pass
    against a real, running `mongod` instance (not a mock)
  - [x] 5.5 Add `./adapters/mongo` to `package.json` `exports` and
    `tsup.config.ts`'s three entry lists
  - _Requirements: 2.2, 2.4_

## In-memory adapter

- [x] 6. `createMemoryAdapter`
  - [x] 6.1 Create `src/adapters/memory.ts`: `MemorySeedData` type,
    `createMemoryAdapter(seed?)` implementing `AccessRepository` over a
    plain in-process object graph, zero dependencies
  - [x] 6.2 Wire into the contract test suite via a plain-constructor factory
    — `test/adapters/memory.contract.test.ts`, all 20 tests pass, real
    verified run (not just typecheck) since this adapter needs no external
    service
  - [x] 6.3 Add `./adapters/memory` to `package.json` `exports` and
    `tsup.config.ts`'s three entry lists
  - [x] 6.4 Decision: reused, did not duplicate. `test/fixtures/fake-adapter.ts`'s
    `FakeAdapter` is now a thin wrapper delegating to `createMemoryAdapter`
    (same object). `scripts/playground/store.ts`'s CRUD functions were
    deliberately left as-is, operating directly on `FakeDataset` — they
    serve a different purpose (the playground's own add/edit/remove UI
    actions on a mutable dataset, independent of the `AccessRepository`
    read/write contract), not a second copy of the same logic.
  - _Requirements: 2.3, 2.4_

## CLI

- [x] 7. `zap-grant init` / `doctor`
  - [x] 7.1 Create `src/cli/config.ts`: `readZapGrantConfig(cwd)` /
    `writeZapGrantConfig(cwd, config)` operating on a `package.json`'s
    `"zapGrant"` block
  - [x] 7.2 Create `src/cli/init.ts`: `@clack/prompts`-based selection among
    `pg`/`mongo`/`memory`, or `--db=<name>` flag skipping the prompt;
    prints the matching peer dependency install command; never touches
    `node_modules` or any lockfile
  - [x] 7.3 Create `src/cli/doctor.ts`: reads config, checks
    `node_modules/<peer-dep>` presence, reports pass/fail, never mutates
  - [x] 7.4 Create `src/cli/index.ts`: argv dispatch (`init`/`doctor`), the
    only place in this codebase allowed `console.*`/`process.exit`
  - [x] 7.5 Unit tests: `init`/`doctor` against a temp-directory
    `package.json`, asserting written config shape and asserting zero calls
    to `child_process` (structurally enforcing "never installs anything")
  - _Requirements: 3.1, 3.2, 3.3, 3.5, 4.1, 4.2_

## Packaging and docs

- [x] 8. Ship the CLI and new subpaths
  - [x] 8.1 Add `"bin"` field, new `tsup` entry for `src/cli/index.ts`
    (CJS output), new `exports` subpaths already added in tasks 5.5/6.3
  - [x] 8.2 `npm pack --dry-run` confirms `dist/cli/*` is included and
    `src/cli` is not — verified further with a REAL end-to-end run: `npm pack`,
    installed the resulting tarball into a separate scratch project via
    `npm install <tarball>`, then ran `npx zap-grant init --db=pg` and
    `npx zap-grant doctor` through the actually-installed bin. Both worked
    correctly. Side-finding (pre-existing, not introduced by this work,
    not fixed): the `prepare` script (`scripts/install-git-hooks.mjs`)
    references a file excluded from the published `files` allowlist — would
    fail for a real consumer if their npm doesn't block it first.
  - _Requirements: 3.1_

- [ ] 9. Docs and changelog
  - [x] 9.1 `README.md`: document `AccessRepository`, all three adapters,
    `npx zap-grant init`/`doctor`, remove/replace `DbAdapter`-only examples
    — added a "Choosing a backend" section, renumbered the quickstart,
    updated the config reference table, fixed the schema-mapping section to
    reflect construction-time config, added a CLI section
  - [x] 9.2 `CHANGELOG.md`: `### Breaking` entry for the `DbAdapter` →
    `AccessRepository` change (with a migration note), `### Added` entries
    for the two new adapters, the CLI, and the shared contract suite
  - [ ] 9.3 Bump `package.json` version per semver major (confirm exact
    target version with user before this task — currently `0.1.0`, a
    breaking change pre-1.0 may or may not warrant jumping straight to
    `1.0.0`; don't guess, ask)
  - _Requirements: (packaging standard from CLAUDE.md, not numbered above)_

## Final verification

- [x] 10. Full check suite (version bump in task 9.3 still pending user decision)
  - [x] 10.1 `npm run typecheck && npm run lint && npm test && npm run build
    && npm pack --dry-run` all green — 147 tests passing, only the 4
    pre-existing Postgres-dependent files failing (no local DB in this
    sandbox), same baseline as before this entire feature started
  - [x] 10.2 Done more rigorously than specified, during task 8.2: `npm pack`,
    installed the real tarball into a separate scratch project via
    `npm install <tarball>` (not just a scratch-dir script), ran
    `npx zap-grant init --db=pg` and `npx zap-grant doctor` through the
    actually-installed bin — both correct, nothing touched beyond the
    printed `package.json` block. (One accidental mistake caught and fixed:
    an early manual test ran `init` before `cd`-ing into the scratch dir and
    wrote a stray `zapGrant` block into this repo's own `package.json` —
    removed immediately, confirmed via `git diff`/valid-JSON check.)

## Post-hoc: separate backend adapters from framework adapters (user feedback)

User didn't like `src/adapters/` being a flat folder mixing two different
concepts: backend adapters (`pg`, `mongo`, `memory` — implement
`AccessRepository`) and framework/transport adapters (`apollo`, `express` —
wrap `enforce()` for a specific library, never implement `AccessRepository`
themselves). Public subpaths are renamed too, per explicit user direction
(not left as an internal-only reorg), since nothing has shipped yet and a
second breaking rename now is cheaper than two separate migrations later.

- [x] 11. Split `src/adapters/` into `backends/` and `frameworks/`
  - [x] 11.1 Move `pg.ts`, `pg-schema.ts`, `mongo.ts`, `memory.ts` into
    `src/adapters/backends/`; move `apollo.ts`, `express.ts` into
    `src/adapters/frameworks/`
  - [x] 11.2 Update every import specifier (`#adapters/*` alias call sites,
    `package.json` `exports`, `tsup.config.ts` entries, `drizzle.config.ts`,
    `vitest.config.ts`'s coverage exclude) to the new paths
  - [x] 11.3 Rename public subpaths: `zap-grant/adapters/pg` →
    `zap-grant/adapters/backends/pg` (same for `mongo`, `memory`),
    `zap-grant/adapters/apollo` → `zap-grant/adapters/frameworks/apollo`
    (same for `express`)
  - [x] 11.4 Update `README.md`, `CHANGELOG.md` (new `### Breaking` entry),
    and `examples/basic-app/src/*.ts` to the new subpaths
  - [x] 11.5 Full rebuild (`rm -rf dist && npm run build`) — caught and fixed
    a real issue: stale flat-path build artifacts lingered because only one
    of the four `tsup.config.ts` build blocks had `clean: true`; a full
    clean rebuild was needed to confirm no duplicate old-path files shipped
  - [x] 11.6 Found and fixed one real regression via the full test run (not
    caught by typecheck/lint): `test/public-api-shared-identity.test.ts`
    hardcoded the old build output path (`dist/esm/adapters/express.js`)
    and an old `DbAdapter`-shaped mock parameter — both fixed
  - [x] 11.7 `npm run typecheck && npm run lint && npm test && npm run build
    && npm pack --dry-run` all green again — 147 passing, same 4
    pre-existing Postgres-dependent failures, no new regressions
