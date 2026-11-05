# Changelog

All notable changes to this project are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## Unreleased

### Added

- `adminMutations(repository, [module, action])` on
  `zap-grant/adapters/frameworks/apollo` — generates the SDL (`extend type
  Mutation`), resolvers, and `accessMap` entries for all four built-in admin
  operations (`assignRole`, `revokeRole`, `setGrants`, `copyAssignments`) in
  one call, instead of hand-writing a resolver file plus a schema line plus
  an `accessMap` entry for each one. Only covers the library's own admin
  functions — app-specific operations stay manual, same as today. Verified
  against both `buildSchema` and the more common `@graphql-tools/schema`
  `makeExecutableSchema` merge pattern.
- `npx zap-grant init --scaffold` (`--scaffold-path=<file>`, `--force`) —
  writes a starter file (default `access-control.ts`) with the right
  `create*Adapter` import for the chosen backend, a `TODO`-marked adapter
  construction line, an empty `accessMap`/`publicFields` pair, and a wired-up
  `enforce(...)` call. Pure boilerplate generation — never touches your pool,
  database, or routes, and refuses to overwrite an existing file unless
  `--force` is passed.
- `--pool-import=<path>:<exportName>` on `init --scaffold` — when you already
  know where your real pool/db export lives, writes a real `import` and
  wires it straight into `create*Adapter(...)` instead of a `TODO`
  placeholder. Only ever writes the string you gave it into an `import`
  statement — never resolves, loads, or executes that path. Not applicable
  to the `memory` backend (`createMemoryAdapter` takes an inline seed
  object, not an existing resource to import); throws a named `ConfigError`
  if combined with `--db=memory`, or if the value isn't `<path>:<exportName>`.
- `--framework=apollo|express` on `init --scaffold` — generates the actual
  `apolloAccessPlugin`/`accessMiddleware` wiring (a ready-to-use
  `withAccessControl(schema)` function for Apollo, or a `guard` middleware
  for Express) instead of the bare `enforce()` factory, and an
  HTTP-method-shaped `accessMap` example for Express vs. a GraphQL-field-shaped
  one for Apollo. Closes the gap between what the scaffold produced and what
  a real framework-specific app (e.g. an Apollo-based GraphQL API) actually
  needs — found to be the main remaining friction point in initial setup
  after shipping `--scaffold`/`--pool-import`. Omitting it keeps today's
  framework-agnostic output exactly as before.
- `npm run release:local` (`node scripts/release.mjs --local`) — runs every
  quality gate, then a real `npm pack` into `.local-releases/`, printing the
  `npm install <tarball>` command to test it in another project. Gives the
  actual `"files"`-filtered package a real install would produce, unlike a
  `file:` dependency (which symlinks the whole repo and ignores `"files"`).
- `access-control/adapters/express` — optional, dependency-free HTTP
  middleware (`accessMiddleware`) for apps that gate whole endpoints by
  role/department/module and don't need `scopeWhere`'s row-level filtering.
  Structurally typed against `{ method, path }`, so it works with Express,
  Connect, or Fastify's `.use()` without an `express` dependency.
- `access-control/testing` — new subpath export for `assertAllEndpointsMapped`
  and `assertAllTablesScoped`, matching the treatment already given to the
  adapters (previously bundled into the main `.` entry point).
- `npm run test:coverage` — v8 coverage report with an 85%
  lines/statements/functions, 80% branches threshold gate.
- `npm run db:generate` (dev-only) — regenerates `migrations/*.sql` from
  `src/adapters/pg-schema.ts` via Drizzle's schema-as-code + `drizzle-kit`.
  Dev-time maintenance tool only; `drizzle-orm`/`drizzle-kit` are
  devDependencies, never peer/runtime dependencies, and core query logic is
  unaffected (still hand-written raw SQL).
- `schemaMapping` — an optional parameter on `check`, `explain`, the admin
  functions, and `enforce`'s `opts`, mapping the library's six core tables
  (`orgs`, `departments`, `modules`, `roles`, `grants`, `assignments`) to a
  consumer's pre-existing table/column names. Every mapped identifier is
  validated against a strict allow-list before being used in SQL. Omitting
  it preserves today's exact behavior.
- `examples/basic-app` — a runnable sample Express app (not published)
  demonstrating `accessMiddleware`, `scopeWhere` row filtering, admin
  operations, and `explain()`-based debugging, plus a standalone
  `npm run playground` script for exploring behavior without a server.
- `scripts/release.mjs` (`npm run release:dry-run` / `npm run release`) —
  runs every quality gate and `npm pack --dry-run`; only bumps the version,
  tags, publishes, and pushes when invoked with `--publish`.
- `examples/basic-app` now brings up its own Postgres and seeds sample data
  automatically — `npm run dev`/`npm run playground` alone (no manual
  `docker run`/`npm run seed`), via `docker-compose.yml` + a
  connection-polling `wait-for-db.mjs` + npm `pre*` script hooks.
- `.github/workflows/ci.yml`, `.nvmrc`, `CONTRIBUTING.md`, `LICENSE.md`.
  `package.json` gained `private`, `license`, `author`, `keywords`,
  `sideEffects` fields (package stays private/internal, not published
  publicly — confirmed the public npm registry already has an unrelated
  `access-control` package, noted in `CONTRIBUTING.md`).

### Fixed

- **`copyAssignments` on the Postgres adapter leaked a raw `pg` `DatabaseError`
  instead of the typed `InvalidReferenceError`** when `toUserId` doesn't exist
  — unlike `assignRole`/`setGrants`, which both normalize this exact
  foreign-key-violation case on the same adapter. Found during a code review
  of the whole check/admin flow, confirmed by reproducing it live against
  Postgres; the shared contract suite's only `copyAssignments` test always
  used a pre-seeded valid `toUserId`, so this path was never exercised.
  Fixed by wrapping the query in the same `try`/`catch`/
  `isForeignKeyViolation` pattern already used elsewhere in this adapter;
  pinned by a new regression test.
- **`copyAssignments` hardcoded a `$3::uuid` cast on its optional `orgId`
  filter**, throwing `invalid input syntax for type uuid` for any consumer
  whose `assignments.org_id` column isn't a real `uuid` — e.g. a
  `schemaMapping` pointing at a `text` column storing an external id
  directly (a real downstream case: Clerk org ids like `"org_2NxLk..."`).
  Only `orgId: null` (copy across the whole org) ever worked before the fix.
  Found by tracing a real consumer's schema, not by static review; fixed by
  casting both sides of the comparison to `::text` instead of hardcoding a
  column type, and pinned by `test/adapters/pg.text-ids.test.ts` against a
  real `text`-typed `org_id` column.
- **`err instanceof ForbiddenError`/`ConfigError` could fail across entry
  points.** `tsup.config.ts` bundled each entry point (`index.js`,
  `adapters/*.js`) with its own independent copy of shared code instead of a
  shared chunk, so an error thrown inside `adapters/express.js` was not
  `instanceof` the class imported from the main entry point, despite
  identical source. Fixed by enabling tsup's `splitting` for both ESM and
  CJS builds. Found by actually running `examples/basic-app` end-to-end, not
  by static review; pinned by `test/public-api-shared-identity.test.ts`.
- **`accessMiddleware` called `ctxFromRequest` for public endpoints.** It
  evaluated `opts.ctxFromRequest(req)` unconditionally before checking
  `publicFields`, so a public endpoint like a health check — which may have
  no auth headers at all — would throw instead of bypassing the check as
  documented. Fixed in `src/adapters/express.ts` to check `publicFields`
  first. Also found via `examples/basic-app`.
- **Installing this package as a dependency (`file:`/git reference) fired its
  `prepare` script and hit npm's script-approval gate for a hook consumers
  have no use for — and if approved, would have crashed anyway.** The
  `prepare` script ran `scripts/install-git-hooks.mjs`, which only exists to
  set up this repo's own local pre-commit hook for contributors, but
  `prepare` also runs for `file:`/git dependencies, not just repo-local
  `npm install`. Worse, `scripts/` is excluded from the published `files`
  allowlist, so approving the script would have failed with a module-not-found
  error. Found by actually installing the package into a separate consumer
  project and reading the `npm install` output, not by static review. Fixed
  by renaming the script to `npm run setup:hooks` (not a lifecycle hook) and
  documenting it as a manual contributor setup step in `CONTRIBUTING.md`.

### Changed

- Internal cross-folder imports (`src/engine`, `src/admin`, `src/enforce`,
  `src/shared`, `src/adapters`, `src/testing`, `src/cli`) now use a single
  `@/*` path alias (mapped to `src/*` in `tsconfig.json`, mirrored by one
  `resolve.alias` entry in `vitest.config.ts`) instead of Node's
  `#`-prefixed subpath imports (`#engine/*`, `#shared/*`, etc. — the
  `"imports"` field is removed from `package.json`). No consumer-visible
  change — this was always an internal convention, never part of the public
  API. Purely a readability call: the `#alias` syntax was confusing
  contributors unfamiliar with Node's subpath-imports feature, and a plain
  `@/*` alias needs no per-folder entries to add a new top-level directory.
  Same-directory imports (e.g. `src/cli/init.ts` importing
  `src/cli/config.ts`) also switched from relative paths to `@/*` for one
  uniform rule across all of `src/` — no relative imports left anywhere.
- The migration file is now `migrations/0000_init.sql` (was
  `migrations/001_init.sql`), generated by `drizzle-kit` plus one
  hand-maintained `ALTER TABLE ... REFERENCES users(id)` statement that
  Drizzle can't express on its own (`users` is app-owned). Apply all `.sql`
  files under `migrations/` in filename order.

## 0.1.0 — 2026-10-29

Initial release.

### Added

- Core schema and migration: `orgs`, `departments`, `modules`, `roles`,
  `grants`, `assignments`.
- `check(adapter, input)` — the single access-check query, returning a
  `Scope` or a deny.
- `explain(adapter, input)` — same inputs as `check`, with a reasoned deny
  (`no_assignment_in_org`, `unknown_module`, `no_grant_for_role_department`,
  `action_not_granted`).
- `scopeWhere(scope, decl, alias, paramOffset)` — builds a row-filter SQL
  condition from a table's scoping declaration.
- `enforce(accessMap, publicFields, adapter, opts?)` — framework-agnostic
  enforcement function, usable from any transport.
- `assignRole`, `revokeRole`, `copyAssignments`, `setGrants` — admin
  operations.
- `assertAllEndpointsMapped`, `assertAllTablesScoped` — schema-wide coverage
  test helpers for consuming apps.
- `ConfigError`, `ForbiddenError` — typed errors extending only `Error`.
- `access-control/adapters/pg` — optional Postgres `DbAdapter` (`pg` as a
  peer dependency).
- `access-control/adapters/apollo` — optional Apollo/graphql-js schema-wrapping
  helper (`graphql` as a peer dependency).
- Dual ESM/CJS build with type declarations; zero runtime dependencies in
  core.
