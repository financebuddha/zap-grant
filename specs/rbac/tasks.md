# Tasks: access-control

- [x] 1. Project scaffolding
  - [x] 1.1 `package.json` at repo root: `"type": "module"`, `engines.node >=18`, Vitest + TypeScript + tsup devDependencies, `pg`/`graphql`/`@apollo/server` as optional peerDependencies with `peerDependenciesMeta.optional: true`, `exports` map for `.`, `./adapters/pg`, `./adapters/apollo`, `files` limited to `dist/`, `migrations/`, `README.md`, `CHANGELOG.md`
  - [x] 1.2 `tsconfig.json`, `tsup.config.ts` producing `dist/esm`, `dist/cjs`, `dist/types`; `vitest.config.ts`
  - _Requirements: 8.3, 9.5_

- [x] 2. Schema and migration
  - [x] 2.1 `migrations/001_init.sql`: `orgs`, `departments`, `modules`, `roles`, `grants`, `assignments` tables exactly as in `docs/RBAC Blueprint.md` section 2, referencing an app-owned `users(id)`
  - [x] 2.2 Migration test (`test/migration.test.ts`) applying the SQL against a throwaway Postgres (`test/helpers/test-db.ts`, Docker container `ac-test-pg` on port 55432) and asserting: all 6 tables exist, the `UNIQUE NULLS NOT DISTINCT` constraint rejects a duplicate assignment row
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 3. Core types and errors
  - [x] 3.1 `src/types.ts`: `DbAdapter`, `Scope`, `CheckInput`, `CheckResult`, `ExplainReason`, `ExplainResult`, `EnforceContext`, `AccessMap`, `TableScopeDeclaration`, `ScopeWhereResult`, `Logger`, no-op logger constant
  - [x] 3.2 `ConfigError`, `ForbiddenError` classes extending only `Error`, no framework base class (`src/errors.ts`, covered by `test/errors.test.ts`)
  - _Requirements: 2.1, 2.6, 5.8, 5.9, 8.2_

- [x] 4. Queries module
  - [x] 4.1 `src/queries.ts`: the access-check SQL string from blueprint section 3 (`CHECK_QUERY`), parameterized `$1` user, `$2` org, `$3` module, `$4` action; also added `EXPLAIN_ROWS_QUERY`, `MODULE_EXISTS_QUERY`, and the admin queries (`ASSIGN_ROLE_QUERY`, `REVOKE_ROLE_QUERY`, `COPY_ASSIGNMENTS_QUERY`, `SET_GRANTS_QUERY`) ahead of tasks 6/8 so every SQL string still lives in this one file
  - _Requirements: 3.1-3.5_

- [x] 5. Access check
  - [x] 5.1 `src/check.ts`: `check(adapter, input)` runs the query from `queries.ts` via `adapter.query`, reduces rows into `CheckResult` (deny on no rows; whole-org on any null-department row; union of department ids otherwise)
  - [x] 5.2 Fixture `test/fixtures/fake-adapter.ts`: in-memory `DbAdapter` seeded from a plain JS dataset matching the grants assumed in blueprint section 6 (dispatches by exact query-string match against `src/queries.ts` constants; scenario #7's user kept distinct from #1/#3's to avoid a cross-scenario assignment conflict)
  - [x] 5.3 `test/check.test.ts`: one test per scenario #1-10 from the blueprint, using the fake adapter
  - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 9.1_

- [x] 6. Explain
  - [x] 6.1 `src/explain.ts`: `explain(adapter, input)` runs the same query shape and classifies a deny into `no_assignment_in_org`, `unknown_module`, `no_grant_for_role_department`, or `action_not_granted`; allow path matches `check`
  - [x] 6.2 `test/explain.test.ts`: covers all four deny reasons plus the allow path, reusing the fake adapter
  - _Requirements: 4.1, 4.2_

- [x] 7. Row scoping
  - [x] 7.1 `src/scope.ts`: `scopeWhere(scope, decl, alias, paramOffset)` — pure function, builds SQL condition + params for the four declaration shapes (org+department, org-only, `{}`, `nullDepartmentIsShared`), using only column names from `decl`
  - [x] 7.2 `test/scope.test.ts`: covers scenarios #11-16 by actually running `scopeWhere`'s generated SQL against the throwaway Postgres and asserting which seeded rows come back, plus a column-safety check (requirement 6.7). Scenario #17 ("denied, no query runs") is an enforcement-level case, moved to task 9's `enforce.test.ts`
  - _Requirements: 6.1-6.7, 9.2_

- [x] 8. Admin operations
  - [x] 8.1 `src/admin.ts`: `assignRole`, `revokeRole`, `copyAssignments`, `setGrants`, each a thin parameterized query via `adapter.query` (queries already added to `queries.ts` in task 4)
  - [x] 8.2 `test/admin.test.ts`: one test per function against the fake adapter, including a uniqueness-violation case for `assignRole`, verified end-to-end via `check()`
  - _Requirements: 7.1, 7.2, 7.3, 7.4_

- [x] 9. Enforcement shell
  - [x] 9.1 `src/enforce.ts`: `enforce(accessMap, publicFields, adapter, opts?)` returns `(endpointKey, ctx) => Promise<Scope | null>`; builds lookup `Map` once; throws `ForbiddenError` for unmapped endpoints and for denies; returns `null` for `publicFields` entries without querying
  - [x] 9.2 `test/enforce.test.ts`: unmapped endpoint denies without querying (assert adapter not called — covers blueprint #17), public field bypasses check without querying, mapped allow returns `Scope`, mapped deny throws `ForbiddenError`, org mismatch denies
  - [x] 9.3 Two exported schema-wide test helpers in `src/testing.ts` (re-exported from `.`): `assertAllEndpointsMapped(endpoints, accessMap, publicFields)`, `assertAllTablesScoped(tables, scopedTables)`, each throwing a descriptive error listing the missing entries
  - [x] 9.4 `test/testing-helpers.test.ts`: both helpers pass on a fully-covered fixture and fail with the missing names on an incomplete one
  - _Requirements: 5.1-5.5, 5.8, 9.4_

- [x] 10. Postgres adapter
  - [x] 10.1 `src/adapters/pg.ts`: `createPgAdapter(pool)` implementing `DbAdapter.query` via `pool.query(sql, params)`; throws `ConfigError('pool')` if `pool` is falsy (`test/adapters/pg.test.ts`)
  - [x] 10.2 `test/adapters/pg.contract.test.ts`: reruns scenarios #1-10 through `createPgAdapter` against a throwaway Postgres database, seeded via `migrations/001_init.sql`. Also set `vitest.config.ts` `fileParallelism: false` — multiple test files share one throwaway database and raced when run in parallel workers
  - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 9.3_

- [x] 11. Optional Apollo helper
  - [x] 11.1 `src/adapters/apollo.ts`: `apolloAccessPlugin(schema, accessMap, publicFields, adapter, opts?)` — wraps each root `Query`/`Mutation`/`Subscription` field resolver to call the `enforce`-built function and attach `scope` to a per-field context copy; only file importing `graphql`. Changed from the design's `ApolloServerPlugin` shape: Apollo's `willResolveField` plugin lifecycle shares one `contextValue` across concurrently-resolved sibling root fields, which would race when two fields need different scopes — direct resolver wrapping gives each field its own context copy and also works with any graphql-js server, not just Apollo (`design.md` updated to match)
  - [x] 11.2 `test/adapters/apollo.test.ts`: a minimal `@apollo/server` instance wired with the plugin via `executeOperation`, asserting an allowed field returns data built from `ctx.scope`, a denied field errors with "Forbidden", and a public field bypasses the check. Fixed a real Vitest/graphql dual-module-instance issue (`vitest.config.ts`: `resolve.dedupe` + `server.deps.inline` for `graphql`/`@apollo/server`)
  - _Requirements: 5.6, 5.7_

- [x] 12. Public exports and packaging verification
  - [x] 12.1 `src/index.ts`: exports exactly the public surface listed in `design.md` (functions, types, errors, testing helpers) — nothing else
  - [x] 12.2 `test/public-api.test.ts`: imports from the built `dist/esm/index.js` entry point (post-build) and asserts the expected export names, failing if one is accidentally removed
  - [x] 12.3 Ran `npm run typecheck`, `npm test` (58/58 passing), `npm pack --dry-run`; file list matches `files` in `package.json` (`dist/`, `migrations/`, `package.json`; `README.md`/`CHANGELOG.md` pending task 13)
  - _Requirements: 8.3_

- [x] 13. Docs
  - [x] 13.1 `README.md`: install, quickstart (fake/pg adapter, enforce, Apollo helper, scopeWhere, admin ops, schema-wide coverage checks), config reference, dev setup (throwaway Postgres)
  - [x] 13.2 `CHANGELOG.md`: initial `0.1.0` entry listing the public surface
  - _Requirements: (library standards, docs row)_

- [x] 14. Express/Connect-style HTTP middleware (no-row-filtering use case)
  - [x] 14.1 `src/adapters/express.ts`: `accessMiddleware(accessMap, publicFields, adapter, opts)` — structurally-typed `MinimalRequest`, no `express` import/dependency; derives endpoint key via `${req.method} ${req.path}` or `opts.keyFromRequest`; requires `opts.ctxFromRequest` (no default header/cookie reading); on allow attaches `req.accessScope` and calls `next()`; on deny/unmapped calls `next(ForbiddenError)`, never writes to `res`
  - [x] 14.2 `test/adapters/express.test.ts`: plain mock `req`/`res`/`next` objects (no real server) — allowed request attaches `accessScope` and calls `next()` with no args; denied/unmapped request calls `next(err)` with a `ForbiddenError` and does not touch `res`; public endpoint calls `next()` without querying the adapter
  - [x] 14.3 `package.json`/`tsup.config.ts`: added `./adapters/express` to `exports`/tsup entries (no new peer dependency); `README.md`: quickstart section for the no-row-filtering case (`app.use(accessMiddleware(...))`); `CHANGELOG.md`: new Unreleased entry
  - _Requirements: 5.10, 5.11, 5.12, 5.13_

- [x] 15. Source tree restructure — feature folders + `testing` as its own subpath
  - [x] 15.1 Split `src/` into `shared/` (DbAdapter, Logger, errors), `engine/` (check, explain, scope, their types, their queries), `admin/` (admin.ts, its types, its queries), `enforce/` (enforce.ts, its types), `adapters/` (unchanged, imports updated), `testing/index.ts` (assertAllEndpointsMapped/assertAllTablesScoped). Every internal import path updated.
  - [x] 15.2 Removed `assertAllEndpointsMapped`/`assertAllTablesScoped` from the main `.` export; added a new `./testing` subpath export (`package.json` `exports`, `tsup.config.ts` entry `testing/index`)
  - [x] 15.3 Updated every test file's import paths to match the new source layout; `test/public-api.test.ts` now asserts the testing helpers are *absent* from `.` and present on the built `./testing` subpath
  - [x] 15.4 `design.md` architecture tree updated; re-verified `npm run build` (clean `dist/` first — caught one stale type-chunk leftover from a prior `clean: false` build), `npm run typecheck`, `npm test` (64/64 passing), `npm pack --dry-run` (32 files, no stray `src/`/`test/`)
  - _Requirements: (internal structure — no behavior change, no requirement numbers; pure refactor)_

- [x] 16. Import-path aliases + guarded git pre-commit hook
  - [x] 16.1 `package.json` `imports` field: `#shared/*`, `#engine/*`, `#admin/*`, `#enforce/*`, `#adapters/*`, `#testing/*` mapped to `./src/*`. Replaced every cross-folder relative import (`../../src/engine/...`, `../enforce/...`, etc.) in `src/` and `test/` with the `#`-prefixed form. `tsconfig.json` needed `rootDir: "."` added for `tsc` to resolve the import-map targets unambiguously; tsup (esbuild) and Vitest (Vite) both resolve `#` subpath imports natively, no extra config
  - [x] 16.2 Git pre-commit hook: zapgrant shares its repo root (`/Users/aniket/financebuddha`) with unrelated sibling projects, so a plain husky/simple-git-hooks install would fire on every commit in every sibling project. Instead: `githooks/pre-commit` (tracked, path-guarded — greps staged files for `^zapgrant/` before running `npm run typecheck && npm test`) + `scripts/install-git-hooks.mjs` (zero-dependency Node script, copies the hook into the shared repo root's `.git/hooks/pre-commit`, idempotent — warns and leaves an existing hook alone rather than overwriting), wired to `npm`'s `prepare` script
  - [x] 16.3 Re-verified `npm run typecheck`, `npm run build` (clean), `npm test` (64/64), `npm pack --dry-run` after the alias migration
  - _Requirements: (tooling — no requirement numbers)_

- [x] 17. Linting and formatting — ESLint (flat config, type-checked) + Prettier
  - [x] 17.1 `eslint.config.js`: `@eslint/js` recommended + `typescript-eslint`'s `strictTypeChecked`/`stylisticTypeChecked` tiers (chosen over a looser preset since this library cares a lot about correctness — e.g. a forgotten `await` in `enforce`/`admin` is exactly the kind of bug this project can't afford). Deliberately skipped `eslint-plugin-security`: its rules (e.g. `detect-object-injection`) are known false-positive generators in a typed codebase and don't actually cover SQL-injection-style concerns, which are already reviewed by hand in `scopeWhere`/`queries.ts`. `*.config.ts`/`*.config.js`/`scripts/*.mjs` get `disableTypeChecked` + Node globals via a separate `files`-scoped block (using `extends`, not `...spread`, inside a single config object — spreading an array config into an object literal silently adds numeric keys instead of merging, a real bug caught while wiring this up)
  - [x] 17.2 `.prettierrc.json`, `.prettierignore` (scoped to exclude `*.md`/`docs/`/`specs/`/`.claude/` — prose/specs aren't code and Prettier's printWidth reflow would churn them pointlessly)
  - [x] 17.3 Fixed all ~46 lint findings across `src/` and `test/`: removed an unused import, added Node globals for the install script, replaced non-null assertions with type-guard filters (`check.ts`, `explain.ts`) since `no-non-null-assertion` and `non-nullable-type-assertion-style` were in tension, removed a dead `offset += 1` in `scope.ts`, allowed numbers in template expressions (safe — always numeric offsets), scoped `no-empty-function`/`no-unnecessary-condition` disables with justifying comments for two intentionally-shaped spots (`noopLogger`, the runtime guard in `createPgAdapter` for non-TS callers), and gave `test/public-api.test.ts` a typed module interface instead of leaving the dynamic `dist/` import as `any`
  - [x] 17.4 `package.json` scripts: `lint`, `lint:fix`, `format`, `format:check`. Updated `githooks/pre-commit` to run lint + format:check ahead of typecheck/test, re-synced the already-installed copy at the shared repo root's `.git/hooks/pre-commit`
  - [x] 17.5 Re-verified `npm run lint` (clean), `npm run format:check` (clean), `npm run typecheck`, `npm run build` (clean), `npm test` (64/64), `npm pack --dry-run`
  - _Requirements: (tooling — no requirement numbers)_

- [x] 18. Test coverage gate + adapter-owned schema/migrations (Postgres via Drizzle)
  - [x] 18.1 `@vitest/coverage-v8`, `vitest.config.ts` `coverage` block: v8 provider, scoped to `src/**/*.ts` excluding pure type files, the `index.ts` barrel, and `src/adapters/pg-schema.ts`; thresholds 85% lines/statements/functions, 80% branches. `npm run test:coverage` script. Achieved: 100% lines/stmts/funcs, 92.6% branches
  - [x] 18.2 `src/adapters/pg-schema.ts`: dev-time-only Drizzle schema-as-code mirroring the 6 library-owned tables exactly (blueprint section 2). Not imported by runtime code, not published. `drizzle-orm`/`drizzle-kit` added as devDependencies only — never peer/runtime deps; core (`engine/queries.ts`, `admin/queries.ts`) stays hand-written raw SQL, unchanged
  - [x] 18.3 `drizzle.config.ts` + `npm run db:generate` (`drizzle-kit generate`), output to `migrations/`. Regenerated `migrations/0000_init.sql` (replacing the hand-written `001_init.sql`) plus `migrations/meta/` (journal/snapshot, committed but excluded from the published tarball via `package.json` `files: [..., "!migrations/meta"]`)
  - [x] 18.4 Resolved one real constraint: Drizzle can't emit a foreign key to a table it doesn't also `CREATE TABLE` for, and `users` is app-owned (Requirement 1.1) — tried `tablesFilter` first (confirmed it's `push`/introspect-only, not honored by `generate`), then settled on declaring `assignments.user_id` as a plain column with no `.references()` in the schema and hand-appending the one `ALTER TABLE ... REFERENCES users(id)` statement to the generated file with an explanatory comment — the only non-generated line in the file
  - [x] 18.5 `test/helpers/test-db.ts`: now applies every `.sql` file under `migrations/` in filename-sorted order (was hardcoded to `001_init.sql`) — also makes future incremental migrations work without further test changes
  - [x] 18.6 `design.md`: new "Adapter-owned schema and migrations" subsection; `README.md`: updated migration instructions, `db:generate`/`test:coverage` dev commands; `CHANGELOG.md` entry
  - [x] 18.7 Re-verified `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` (64/64 — same scenarios pass against the regenerated migration), `npm run test:coverage` (thresholds met), `npm pack --dry-run` (`migrations/meta/`, `drizzle.config.ts`, `src/` confirmed absent from the tarball)
  - _Requirements: (tooling/packaging — no requirement numbers; migration filename change is non-breaking since no 0.x release has shipped yet)_

- [x] 19. Configurable table/column mapping for pre-existing schemas
  - [x] 19.1 `src/engine/schema-mapping.ts`: `SchemaMapping`, `PartialSchemaMapping`, `DEFAULT_SCHEMA_MAPPING`, `resolveSchemaMapping(partial?)` (deep-merge over defaults, then validate every identifier against `/^[a-zA-Z_][a-zA-Z0-9_]*$/`, throwing `ConfigError` naming the bad field), and a `quoteIdent` helper
  - [x] 19.2 `src/engine/queries.ts`: convert `CHECK_QUERY`/`EXPLAIN_ROWS_QUERY`/`MODULE_EXISTS_QUERY` exported constants into `buildCheckQuery(mapping)`/`buildExplainRowsQuery(mapping)`/`buildModuleExistsQuery(mapping)` functions, with every identifier quoted and result columns aliased back to the library's internal names (`AS department_id`, `AS is_admin`, `AS actions`)
  - [x] 19.3 `src/admin/queries.ts`: same function-not-constant conversion for `ASSIGN_ROLE_QUERY`/`REVOKE_ROLE_QUERY`/`COPY_ASSIGNMENTS_QUERY`/`SET_GRANTS_QUERY`
  - [x] 19.4 `src/engine/check.ts`, `src/engine/explain.ts`: accept an optional 3rd `schemaMapping?: PartialSchemaMapping` param, resolve it, call the builder functions
  - [x] 19.5 `src/admin/admin.ts`: same optional `schemaMapping?` param on `assignRole`/`revokeRole`/`copyAssignments`/`setGrants`
  - [x] 19.6 `src/enforce/enforce.ts`: `EnforceOptions` gains `schemaMapping?: PartialSchemaMapping`, threaded into its internal `check` call
  - [x] 19.7 `test/fixtures/fake-adapter.ts`: update dispatch to match against the builder-function output for a given mapping (no longer exact-string-equality against static constants) — build both the default-mapping query text and, in new tests, a custom-mapping query text, and match on whichever was actually used
  - [x] 19.8 New tests: `test/engine/schema-mapping.test.ts` (merge behavior, identifier rejection, default passthrough) and a custom-mapping end-to-end test added to `test/check.test.ts` or a new `test/check-custom-mapping.test.ts`, proving a full scenario passes against renamed tables/columns with no library-side renaming
  - [x] 19.9 `README.md`: new section documenting `schemaMapping`, with the SQL-views alternative mentioned as a fallback, not the primary path; `design.md`/`requirements.md` already updated; `CHANGELOG.md` entry
  - [x] 19.10 Re-verify `npm run lint`, `npm run typecheck`, `npm run build`, `npm test`, `npm run test:coverage`, `npm pack --dry-run`
  - _Requirements: 10.1-10.7_

- [x] 20. Sample app (`examples/basic-app`) — found and fixed two real library bugs
  - [x] 20.1 `examples/basic-app`: standalone package (`"access-control": "file:../.."`), Express + `pg`, covering the high-priority paths: `accessMiddleware` gating, `scopeWhere` row filtering against an app-owned `marketing_reports` table, `assignRole`/`setGrants` admin ops in `seed.ts`, `explain()`-based debugging, and translating `ForbiddenError` into an HTTP 403. `npm run seed` / `npm run dev` / `npm run playground` (the last a standalone script, no server, for quick interactive exploration). Deliberately excludes the Apollo adapter and `schemaMapping` — already covered by the library's own tests, not duplicated here
  - [x] 20.2 **Bug found while actually running the example**: `tsup.config.ts` had `splitting: false`, so each bundled entry point got its own independent copy of shared code (`ForbiddenError`, `ConfigError`, etc.) — `err instanceof ForbiddenError` silently failed when the error was thrown by `adapters/express.js` but checked against the class imported from the main `index.js`. Fixed by setting `splitting: true` for both ESM and CJS tsup passes (shared code now lives in one emitted chunk). Regression test: `test/public-api-shared-identity.test.ts` — verified it actually fails without the fix before confirming the fix
  - [x] 20.3 **Second bug found the same way**: `accessMiddleware` called `opts.ctxFromRequest(req)` unconditionally as a function argument, before checking whether the endpoint was in `publicFields` — so a public endpoint (e.g. `/health`) still required valid auth context, defeating the purpose of `publicFields`. Fixed in `src/adapters/express.ts` by checking `publicFields` first and returning early with `req.accessScope = null` before ever calling `ctxFromRequest`. Regression test added to `test/adapters/express.test.ts` ("never calls ctxFromRequest for a public endpoint, even if it would throw") — verified it actually fails without the fix
  - [x] 20.4 Confirmed via the example itself that the earlier-identified `req.route.path` vs resolved-path gotcha (Task 14/conversation) is real and requires mounting `accessMiddleware` **per-route**, not as a blanket `app.use(...)` — Express only populates `req.route` once a route has matched, which hasn't happened yet when global `app.use` middleware runs. `server.ts` and its README document this as the fix, not a hypothetical
  - [x] 20.5 `eslint.config.js`: added `examples/**` to `ignores` — separate package, own tsconfig/tooling, not part of the library's quality gate
  - [x] 20.6 Re-verified at the library level: `npm run lint`, `npm run typecheck`, `npm run build`, `npm test` (79/79), `npm run test:coverage`, `npm pack --dry-run` (examples/ confirmed absent from the tarball). Re-verified at the example level: `npx tsc --noEmit`, `npm run seed`, `npm run playground` (correct allow/deny/reason/scope output), `npm run dev` + live curl checks (200/403 all correct, including the templated-route endpoint key showing up correctly in the 403 body)
  - _Requirements: (example app + 2 library bugfixes found by using it — no new requirement numbers; existing Requirements 5.3/5.10-5.13 and the packaging/compatibility sections of design.md govern the fixed behavior)_

- [x] 21. Release script (built and dry-run verified; never executed for real)
  - [x] 21.1 `scripts/release.mjs`: zero-dependency Node script. Dry run (default): runs `lint`, `format:check`, `typecheck`, `test`, `test:coverage`, `build`, then `npm pack --dry-run`, then stops — no git/version/publish side effects, usable mid-work without a clean tree. `--publish`: additionally requires a clean working tree and non-empty `## Unreleased` content in `CHANGELOG.md`, then bumps the version, rolls `Unreleased` into a dated version heading, commits, tags, runs `npm publish`, pushes the tag
  - [x] 21.2 `package.json` scripts: `release:dry-run` (no args, dry run), `release` (`patch --publish` — the real thing)
  - [x] 21.3 Ran `npm run release:dry-run` for real: all six gates passed, `npm pack --dry-run` printed the expected tarball contents, script exited cleanly before any mutation. Verified afterward: `package.json` version unchanged, no new git tag, no new commit — confirming the dry run truly has zero side effects
  - [x] 21.4 **Never ran with `--publish`** — no version bump, no tag, no `npm publish`, no push performed in this session, per explicit instruction
  - [x] 21.5 `README.md`: new "Releasing" section documenting both modes
  - _Requirements: (tooling — no requirement numbers)_

- [x] 22. Sample app: zero-manual-steps DB bring-up
  - [x] 22.1 `examples/basic-app/docker-compose.yml`: dedicated `ac-example-pg` container on port 55433 (not 55432, to avoid depending on the library's own `ac-test-pg` test container), named volume for data persistence across restarts
  - [x] 22.2 `examples/basic-app/scripts/wait-for-db.mjs`: polls `DATABASE_URL` via a real `pg` connection until it accepts queries or a 30s timeout, instead of a fixed sleep
  - [x] 22.3 `package.json` scripts: `db:up`/`db:down`/`db:reset`, and npm `pre*` hooks (`preseed` → `db:up`; `predev`/`preplayground` → `seed`) so `npm run dev` and `npm run playground` alone bring up Docker, wait for readiness, and reseed automatically — no manual `docker run`/`npm run seed` step
  - [x] 22.4 Verified a genuinely cold start end-to-end: removed the container/volume, ran `npm run dev` directly, confirmed it created the container, waited, seeded, started the server, and answered real curl requests correctly — not just that the scripts exist
  - [x] 22.5 `examples/basic-app/README.md` updated to match
  - _Requirements: (example app tooling — no requirement numbers)_

- [x] 23. Project-maturity pass (private/internal scope — user confirmed not public OSS)
  - [x] 23.1 `package.json`: `"private": true`, `"license": "UNLICENSED"`, `"author"`, `"keywords"`, `"sideEffects": false`
  - [x] 23.2 `LICENSE.md`: explicit proprietary/internal-use notice (no public OSS license, since this stays internal)
  - [x] 23.3 `.nvmrc` (pins Node 20, within the `>=18` `engines` range) for consistent contributor tooling
  - [x] 23.4 `.github/workflows/ci.yml`: lint, format:check, typecheck, build, test:coverage, pack --dry-run, with a Postgres service container matching the local dev setup
  - [x] 23.5 `CONTRIBUTING.md`: setup, pre-commit checklist, release process pointer, and a note that `examples/basic-app` is a separate package
  - [x] 23.6 Verified via `npm publish --dry-run` (network/auth error expected, no actual publish): confirmed the public npm registry already has an unrelated `access-control` package at v1.0.1 — irrelevant while private, but documented in `CONTRIBUTING.md` in case this is ever made public
  - [x] 23.7 Explicitly skipped, given private/internal scope: public LICENSE text (MIT/Apache), CODE_OF_CONDUCT.md, README badges, issue/PR templates, changesets-style automated versioning — these are public-OSS-adoption concerns, not relevant until/unless this is published
  - [x] 23.8 Re-verified `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm run build`, `npm test` (79/79)
  - _Requirements: (project hygiene — no requirement numbers)_
