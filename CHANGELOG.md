# Changelog

All notable changes to this project are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## Unreleased

### Security

- **Fixed a NoSQL operator-injection authorization bypass in the Mongo
  adapter.** `CheckInput`'s `userId`/`orgId`/`module`/`action: string` typing
  is compile-time only; an app forwarding unvalidated input (e.g. a raw
  request body field) straight into `check()`/`explain()`/the admin
  functions could hand the Mongo adapter an object instead of a string
  (e.g. `{ userId: { "$ne": null } }`), which MongoDB interprets as a query
  operator rather than an equality match — turning "find this user's
  assignment" into "find anyone's assignment," a real authorization bypass.
  Reproduced against a live `mongod` before the fix; confirmed blocked after.
  Every `AccessRepository` method on `createMongoAdapter` that places an
  external value into a filter now rejects non-string (non-null, for
  nullable fields) input with the new `InvalidInputError`, named per field,
  instead of ever handing it to the driver. The Postgres and in-memory
  adapters were not affected (parameterized SQL and strict `===` comparison
  are both immune to this class of bug by construction).
- **Fixed a cross-adapter consistency gap: `assignRole`/`setGrants` silently
  accepted a `roleId`/`moduleId` that was never registered on the Mongo and
  in-memory adapters**, creating dangling references with no error — while
  Postgres has always enforced this via foreign keys (previously as a raw,
  unnormalized `23503` driver error). Found during a deliberate
  cross-adapter consistency audit, confirmed by actually calling
  `assignRole`/`setGrants` with a nonexistent role/module and observing the
  silent success. Now: Postgres's FK-violation error is normalized into the
  new typed `InvalidReferenceError` (parsed from the driver's error detail
  to name the field, same discipline as `DuplicateAssignmentError`), and the
  Mongo/in-memory adapters run an explicit existence check and throw the
  same error directly. Note the remaining, intentional asymmetry: Postgres
  additionally enforces `orgId`/`departmentId` referential integrity via the
  schema; Mongo/memory don't model orgs or departments as separate entities
  at all (by design — see `specs/pluggable-adapters/`), so they can't
  replicate that specific check, only the role/module existence checks that
  all three backends are actually capable of representing.

### Breaking

- `DbAdapter` is replaced by `AccessRepository`. The old interface
  (`{ query(sql, params): Promise<Row[]> }`) was SQL-shaped and could never
  be implemented by a non-SQL backend despite claiming to be
  backend-agnostic — the generated SQL itself was Postgres-specific (`$n`
  placeholders, `ANY(g.actions)` array syntax), so even switching to another
  SQL database wasn't actually possible. `AccessRepository` is
  operation-shaped (`findCheckRows`, `findExplainRows`, `moduleExists`,
  `assignRole`, `revokeRole`, `copyAssignments`, `setGrants`) so any backend
  can implement it.
  - `check()`, `explain()`, `enforce()`, and the four admin functions
    (`assignRole`, `revokeRole`, `copyAssignments`, `setGrants`) now take an
    `AccessRepository` as their first/adapter parameter instead of a
    `DbAdapter`.
  - The `schemaMapping` parameter is removed from `check()`, `explain()`,
    and `enforce()`'s `opts` — it moves to `createPgAdapter(pool,
    schemaMapping)` construction time, since "column name" is a
    Postgres-adapter concept, not a library-wide one.
  - Migration: if you only ever called `createPgAdapter(pool)` and passed
    the result around opaquely, no code change is needed — the adapter
    absorbs the interface change internally. If you implemented a custom
    `DbAdapter` yourself, implement `AccessRepository` instead (see the
    JSDoc on `src/engine/repository.ts`, or any shipped adapter as a
    reference). If you passed `schemaMapping` to `check`/`explain`/
    `enforce`, pass it to `createPgAdapter` instead.
- A duplicate role assignment now throws the typed `DuplicateAssignmentError`
  (exported from the main entry point) instead of a raw, backend-specific
  driver error (e.g. a Postgres unique-violation error). Every shipped
  adapter normalizes to this, so `catch` blocks checking for a duplicate no
  longer need to know which backend is in use. Carries an `assignment` field
  (`{ userId, roleId, orgId, departmentId }`) naming exactly which assignment
  collided — same discipline as `ConfigError` naming its field — so you don't
  have to re-derive it from your own call site to log or report it.
- Adapter subpaths are reorganized to separate backend adapters (ones
  implementing `AccessRepository`) from framework/transport adapters (ones
  wrapping `enforce()` for a specific library): `zap-grant/adapters/pg` →
  `zap-grant/adapters/backends/pg`, `zap-grant/adapters/apollo` →
  `zap-grant/adapters/frameworks/apollo`, `zap-grant/adapters/express` →
  `zap-grant/adapters/frameworks/express` (and the new Mongo/memory adapters
  are `zap-grant/adapters/backends/mongo`/`memory`). Migration: update the
  import path only — nothing else about any of these adapters changed.

### Added

- `.github/workflows/publish.yml` — a tag-triggered (`vX.Y.Z`) CD workflow
  that re-runs the full quality gate and runs the actual `npm publish` in
  CI, using an `NPM_TOKEN` from GitHub Secrets. `scripts/release.mjs` was
  split accordingly: it still bumps the version, rolls the CHANGELOG,
  commits, tags, and pushes, but no longer runs `npm publish` itself — no
  npm token ever needs to live on a contributor's machine. The workflow
  refuses to publish while `package.json` is `"private": true` (a
  deliberate safety brake) and verifies the pushed tag matches
  `package.json`'s version before attempting anything. Target registry is
  configurable via the `NPM_REGISTRY_URL` repository variable.
- `zap-grant/adapters/backends/mongo` — a MongoDB `AccessRepository` implementation.
  Peer dependency: `mongodb` (optional). See the README's "Choosing a
  backend" section.
- `zap-grant/adapters/backends/memory` — a zero-dependency, in-process
  `AccessRepository` implementation for prototyping before a real database
  exists, or for tests. No peer dependency.
- `npx zap-grant init` / `npx zap-grant doctor` — a CLI that records your
  chosen backend (`pg`/`mongo`/`memory`) in a `"zapGrant"` `package.json`
  block and reports whether the matching peer dependency is installed.
  Neither command ever installs, modifies, or removes any dependency or
  lockfile entry — the config is purely advisory documentation, never read
  by the library's own runtime code. Missing or malformed `package.json`
  raises a named `ConfigError` with a clear message, not a raw Node
  `ENOENT`/`SyntaxError` stack trace.
- A shared behavioral contract test suite
  (`test/adapters/repository.contract.ts`) runs identically against all
  three shipped adapters, proving they behave the same way for the same
  input — not just that each one individually passes its own tests.
- `zap-grant/adapters/frameworks/express` — optional, dependency-free HTTP
  middleware (`accessMiddleware`) for apps that gate whole endpoints by
  role/department/module and don't need `scopeWhere`'s row-level filtering.
  Structurally typed against `{ method, path }`, so it works with Express,
  Connect, or Fastify's `.use()` without an `express` dependency.
- `zap-grant/testing` — new subpath export for `assertAllEndpointsMapped`
  and `assertAllTablesScoped`, matching the treatment already given to the
  adapters (previously bundled into the main `.` entry point).
- `npm run test:coverage` — v8 coverage report with an 85%
  lines/statements/functions, 80% branches threshold gate.
- `npm run db:generate` (dev-only) — regenerates `migrations/*.sql` from
  `src/adapters/backends/pg-schema.ts` via Drizzle's schema-as-code + `drizzle-kit`.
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
  `sideEffects` fields (package stays private/internal for now; the registry name collision that
  motivated naming it `zap-grant` instead of the original `access-control` is
  noted in `CONTRIBUTING.md`).

### Fixed

- **`err instanceof ForbiddenError`/`ConfigError` could fail across entry
  points.** `tsup.config.ts` bundled each entry point (`index.js`,
  `adapters/*.js`) with its own independent copy of shared code instead of a
  shared chunk, so an error thrown inside `adapters/frameworks/express.js` was not
  `instanceof` the class imported from the main entry point, despite
  identical source. Fixed by enabling tsup's `splitting` for both ESM and
  CJS builds. Found by actually running `examples/basic-app` end-to-end, not
  by static review; pinned by `test/public-api-shared-identity.test.ts`.
- **`accessMiddleware` called `ctxFromRequest` for public endpoints.** It
  evaluated `opts.ctxFromRequest(req)` unconditionally before checking
  `publicFields`, so a public endpoint like a health check — which may have
  no auth headers at all — would throw instead of bypassing the check as
  documented. Fixed in `src/adapters/frameworks/express.ts` to check `publicFields`
  first. Also found via `examples/basic-app`.

### Changed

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
- `zap-grant/adapters/backends/pg` — optional Postgres `DbAdapter` (`pg` as a
  peer dependency).
- `zap-grant/adapters/frameworks/apollo` — optional Apollo/graphql-js schema-wrapping
  helper (`graphql` as a peer dependency).
- Dual ESM/CJS build with type declarations; zero runtime dependencies in
  core.
