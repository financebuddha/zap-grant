# zap-grant

Org/department/role access control for backend apps: a plain data model, one
SQL check you can paste into psql, and a framework-agnostic enforcement
function. See `docs/RBAC Blueprint.md` for the full design rationale.

- **Plain code, no magic.** No ORM, no decorators, no generated code.
- **Backend-agnostic.** Core has zero runtime dependencies and no framework
  assumption. `check`/`explain`/the admin functions talk to an
  `AccessRepository` interface, not SQL directly — Postgres, MongoDB, and a
  zero-dependency in-memory adapter ship as separate, optional subpaths; see
  "Choosing a backend" below.
- **Default deny.** No matching row, no access.
- **No automatic query filtering.** The library returns a decision and a
  scope; your app writes its own `WHERE` clause (or Mongo filter, etc.) with it.

## Install

```sh
npm install zap-grant
# pick ONE backend adapter — see "Choosing a backend" below:
npm install pg          # Postgres
npm install mongodb     # MongoDB
# (the in-memory adapter needs nothing extra)

# optional, only if you use the Apollo helper:
npm install graphql @apollo/server
```

Not sure which backend yet? Run `npx zap-grant init` — it prompts for a
choice (or pass `--db=pg|mongo|memory`), writes a `"zapGrant"` block to your
`package.json` recording it, and tells you what to `npm install`. It never
installs anything for you, and the config block is purely advisory — every
function below works identically whether or not you ever run `init`. Run
`npx zap-grant doctor` any time to check whether the matching dependency is
actually installed.

## Wiring up a new project

Six steps end-to-end — this is the whole integration surface, there's
nothing else to configure:

1. **Install** (above) — the package plus whichever peer dependency your
   backend needs.
2. **Apply the schema** (Postgres only) — run `migrations/0000_init.sql`
   against your database once. Mongo/memory need no migration. If you
   already have tables under different names, don't rename anything — pass
   a `schemaMapping` instead (see "Pre-existing tables?" below).
3. **Construct one adapter at startup** — `createPgAdapter(pool)` /
   `createMongoAdapter(db)` / `createMemoryAdapter(seed)`. Do this once and
   inject the result everywhere; it's not meant to be constructed per request.
   Already have a `pg.Pool`/MongoDB `Db` elsewhere in your app? Reuse it —
   the adapter doesn't open its own connection or care what else uses the
   same pool/db.
4. **Populate your data** — roles, grants, assignments, via direct inserts or
   the admin functions (`assignRole`, `setGrants`, `revokeRole`, `copyAssignments`).
5. **Define once**: an `accessMap` (which endpoint needs which
   `[module, action]`) and `publicFields` (which ones skip the check).
6. **Call `enforce(...)` per request** with your adapter, the map, and the
   caller's `{ userId, orgId }`. Throws `ForbiddenError` on deny; returns a
   `Scope` on allow — feed it to `scopeWhere()` for row-level filtering.

Steps 3–6 are exactly what `npx zap-grant init --scaffold` generates for you
as a starter file — see "CLI" below. Steps 2 and 4 are deliberately left
manual: this library never touches your database schema or data without you
explicitly running something yourself (see the design principles at the top).

## Quickstart

### 1. Choosing a backend

`check`/`explain`/the admin functions take an `AccessRepository` — an
interface, not a SQL string — so the same code works against any backend
that implements it. Three ship with the library:

| Adapter | Subpath | Peer dependency | Use when |
| --- | --- | --- | --- |
| Postgres | `zap-grant/adapters/backends/pg` | `pg` | You have (or will have) a Postgres database |
| MongoDB | `zap-grant/adapters/backends/mongo` | `mongodb` | You have (or will have) a MongoDB database |
| In-memory | `zap-grant/adapters/backends/memory` | none | Prototyping before a real database exists, or tests |

You can start on the in-memory adapter and move to Postgres or MongoDB later
with no change to any `check`/`explain`/`enforce` call site — only the one
line that constructs the adapter changes.

#### Postgres

Create your own `users` table first, then run `migrations/0000_init.sql`
against your database. It creates `orgs`, `departments`, `modules`, `roles`,
`grants`, and `assignments` (including the `assignments.user_id` foreign key
to your `users(id)`). Apply any further files under `migrations/` in filename
order if more are added later.

The SQL in `migrations/` is generated from `src/adapters/backends/pg-schema.ts` via
[Drizzle](https://orm.drizzle.team)'s schema-as-code + `drizzle-kit generate`
— but that's a dev-time-only concern for maintaining this library. Nothing
here runs Drizzle at request time, and `drizzle-orm`/`drizzle-kit` are not
runtime or peer dependencies; the Postgres adapter's SQL stays hand-written
raw SQL, per this library's "plain SQL you can paste into psql" principle.

```ts
import { Pool } from 'pg';
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const repository = createPgAdapter(pool);
```

#### MongoDB

No migration step — collections (`roles`, `assignments`, `grants`, `modules`
by default) are created on first write, same as any Mongo collection.

```ts
import { MongoClient } from 'mongodb';
import { createMongoAdapter } from 'zap-grant/adapters/backends/mongo';

const client = await MongoClient.connect(process.env.MONGO_URL);
const repository = createMongoAdapter(client.db('myapp'));
```

#### In-memory (no database)

```ts
import { createMemoryAdapter } from 'zap-grant/adapters/backends/memory';

const repository = createMemoryAdapter({
  modules: ['digital_marketing'],
  roles: [{ id: 'role-head', name: 'head', isAdmin: false }],
  grants: [{ roleId: 'role-head', departmentId: 'dept-marketing', moduleKey: 'digital_marketing', actions: ['read'] }],
  assignments: [{ userId: 'user-a', roleId: 'role-head', orgId: 'org-apple', departmentId: 'dept-marketing' }],
});
```

#### Implementing your own adapter

Any backend works if it implements `AccessRepository` — see `src/engine/repository.ts`'s
JSDoc, or the three adapters above as reference implementations. All three
are run against one shared behavioral contract test
(`test/adapters/repository.contract.ts`), so a new adapter can be verified
the same way.

### 2. Check access directly

```ts
import { check } from 'zap-grant';

const result = await check(repository, {
  userId,
  orgId,
  module: 'digital_marketing',
  action: 'read',
});

if (result.allowed) {
  // result.scope: { orgId, wholeOrg, departmentIds }
}
```

Use `explain` instead of `check` when you need to know *why* a request was
denied (`no_assignment_in_org`, `unknown_module`, `no_grant_for_role_department`,
or `action_not_granted`).

### 3. Enforce access for every endpoint, from one map

`enforce` is plain and framework-agnostic — call it from any transport's
"before the handler runs" hook (Express middleware, a Fastify hook, a gRPC
interceptor, or directly in a handler).

```ts
import { enforce } from 'zap-grant';

const accessMap = {
  'Query.marketingReports': ['digital_marketing', 'read'],
  'Mutation.updateCampaign': ['digital_marketing', 'update'],
};
const publicFields = ['Query.health'];

const enforceAccess = enforce(accessMap, publicFields, repository);

// anywhere, for any endpoint key:
const scope = await enforceAccess('Query.marketingReports', { userId, orgId });
// throws ForbiddenError on deny; returns null for a publicFields entry
```

#### Optional: Apollo

```ts
import { apolloAccessPlugin } from 'zap-grant/adapters/frameworks/apollo';

apolloAccessPlugin(schema, accessMap, publicFields, repository);
const server = new ApolloServer({ schema });
```

Each root `Query`/`Mutation`/`Subscription` field gets its own context copy
with `scope` attached — safe under GraphQL's concurrent root-field resolution.

#### Optional: Express/Connect-style middleware (no row filtering needed)

If your app gates whole endpoints by role/department/module and has no
partial-scope data underneath (no need for `scopeWhere`), mount this once
ahead of all routes instead of wrapping `enforce` per route:

```ts
import { accessMiddleware } from 'zap-grant/adapters/frameworks/express';

app.use(
  accessMiddleware(accessMap, publicFields, repository, {
    ctxFromRequest: (req) => ({ userId: req.user.id, orgId: req.headers['x-org-id'] }),
  })
);
```

- The endpoint key defaults to `` `${req.method} ${req.path}` `` (so `accessMap` keys look like
  `'GET /marketing-reports'`); pass `keyFromRequest: (req) => string` to override it.
- On allow it attaches `req.accessScope` and calls `next()`. On deny it calls `next(err)` with a
  `ForbiddenError` — it never writes to `res` itself; translate that into a status code in your own
  error-handling middleware.
- No `express` dependency: the request/response/next are structurally typed, so this also works
  unchanged with Connect or Fastify's `.use()`.

### 4. Filter rows with the returned scope

The library never rewrites your queries. Declare how each protected table is
scoped, and build the row filter with `scopeWhere`:

```ts
import { scopeWhere } from 'zap-grant';

const scopedTables = {
  marketing_reports: { org: 'org_id', department: 'department_id' },
  org_settings: { org: 'org_id' },
  country_codes: {}, // shared reference data, no filter
  announcements: { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
};

const w = scopeWhere(scope, scopedTables.marketing_reports, 'r', 1);
db.query(`SELECT * FROM marketing_reports r WHERE ${w.sql}`, w.params);
```

### 5. Admin operations

```ts
import { assignRole, revokeRole, copyAssignments, setGrants } from 'zap-grant';

await assignRole(repository, { userId, roleId, orgId, departmentId });
await setGrants(repository, { roleId, departmentId, moduleId, actions: ['read', 'update'] });
```

These are plain functions, not something `accessMiddleware`/`apolloAccessPlugin`
expose or wrap for you — neither framework adapter assumes you want role
management exposed as an endpoint at all. If you do, wire one up like any
other route, gated by the same `accessMap`/`guard` as everything else:

```ts
// Express — see examples/basic-app/src/server.ts for the full version,
// including translating DuplicateAssignmentError/InvalidReferenceError.
app.post('/admin/assignments', guard, async (req, res) => {
  await assignRole(repository, req.body);
  res.status(201).json({ assigned: true });
});
```

`'POST /admin/assignments'` just needs an entry in your `accessMap` like any
other endpoint — see `examples/basic-app/src/config.ts` for how a whole-org
admin role (`isAdmin: true`, `departmentId: null`) can gate it without a
dedicated "admin" module.

**Using Apollo?** `adminMutations` generates the resolver/schema/`accessMap`
wiring for all four admin operations in one call, instead of hand-writing a
resolver file plus a schema line plus an `accessMap` entry for each one:

```ts
import { makeExecutableSchema } from '@graphql-tools/schema';
import { adminMutations, apolloAccessPlugin } from 'zap-grant/adapters/frameworks/apollo';

const admin = adminMutations(repository, ['admin', 'manage']);

const schema = makeExecutableSchema({
  typeDefs: [typeDefs, admin.typeDefs], // your schema's typeDefs must already declare `type Mutation`
  resolvers: { ...resolvers, Mutation: { ...resolvers.Mutation, ...admin.resolvers.Mutation } },
});

const protectedSchema = apolloAccessPlugin(
  schema,
  { ...accessMap, ...admin.accessMap },
  publicFields,
  repository
);
new ApolloServer({ schema: protectedSchema });
```

Only covers the library's four built-in admin functions — an app-specific
operation (syncing a user from an external identity provider, say) is a
concept the library can't generate and stays something you wire up by hand.

### 6. Schema-wide coverage checks

Catch an endpoint or table that was never wired up, in your own test suite:

```ts
import { assertAllEndpointsMapped, assertAllTablesScoped } from 'zap-grant/testing';

assertAllEndpointsMapped(allEndpointKeys, accessMap, publicFields);
assertAllTablesScoped(allProtectedTableNames, scopedTables);
```

### 7. Pre-existing tables? Map them instead of renaming anything (Postgres only)

If you already have tables for orgs/departments/modules/roles/grants/assignments under
different names, pass a `schemaMapping` when constructing the Postgres adapter — only the
tables/columns that actually differ need to be given, the rest fall back to the defaults.
This is Postgres-adapter-specific config (there's no "column name" concept for a backend
without columns), set once at construction, not threaded through every `check`/`explain`/
`enforce` call:

```ts
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';

const schemaMapping = {
  orgs: { table: 'companies', name: 'company_name' },
  assignments: { table: 'role_assignments', userId: 'account_id' },
};

const repository = createPgAdapter(pool, schemaMapping);

// every check()/explain()/enforce() call using this repository now reads/writes the mapped tables
const result = await check(repository, { userId, orgId, module, action });
```

Every mapped table/column name is validated against a strict identifier allow-list
(letters, digits, underscore, not starting with a digit) before it's ever spliced into SQL
— an invalid one throws `ConfigError` naming the field, rather than silently building bad
SQL. This is a runtime, query-time mapping only; it has no effect on
`src/adapters/backends/pg-schema.ts`/`drizzle-kit`'s migration generation, which always targets the
library's own default-named tables — if you're using `schemaMapping` for pre-existing
tables, you don't need that migration at all.

If you'd rather not pass a mapping, a database view achieves the same thing with zero
library-side configuration — e.g. `CREATE VIEW orgs AS SELECT company_id AS id, company_name
AS name FROM companies;` — at the cost of one small SQL file per renamed table, maintained
outside the library.

## Config reference

| Concept | Shape |
| --- | --- |
| `AccessRepository` | `{ findCheckRows, findExplainRows, moduleExists, assignRole, revokeRole, copyAssignments, setGrants }` — the only boundary core logic uses to reach a backend; implement this to add a new adapter |
| `AccessMap` | `Record<endpointKey, [module, action]>` |
| `SchemaMapping` / `PartialSchemaMapping` (Postgres adapter only) | `{ orgs, departments, modules, roles, grants, assignments }`, each `{ table, ...columns }` — optional override for pre-existing tables, passed to `createPgAdapter(pool, schemaMapping)` |
| `MongoCollectionNames` (Mongo adapter only) | `{ roles, assignments, grants, modules }` — optional collection-name overrides, passed to `createMongoAdapter(db, collectionNames)` |
| `MemorySeedData` (in-memory adapter only) | `{ roles?, assignments?, grants?, modules? }` — optional starting data, mutated in place by admin operations |
| `TableScopeDeclaration` | `{ org?, department?, nullDepartmentIsShared? }` |
| `Scope` | `{ orgId, wholeOrg, departmentIds }` |
| `EnforceContext` | `{ userId, orgId, ...anything else your app wants }` |
| `"zapGrant"` (`package.json` block) | `{ db: "pg" \| "mongo" \| "memory" }` — written by `npx zap-grant init`, read only by `npx zap-grant doctor`; purely advisory, never read by the library itself |

Errors (`ConfigError`, `ForbiddenError`, `DuplicateAssignmentError`, `InvalidInputError`,
`InvalidReferenceError`) extend only the built-in `Error` — never a framework-specific base
class. `DuplicateAssignmentError` is thrown by `assignRole`/an `AccessRepository`'s `assignRole`
when the exact (user, role, org, department) assignment already exists — every shipped adapter
normalizes its backend's native uniqueness error to this, so you can catch one error type
regardless of backend. `InvalidReferenceError` is thrown by `assignRole`/`setGrants` when a
referenced `roleId`/`moduleId` was never registered — Postgres enforces this via foreign keys
(normalized from the raw constraint-violation error) and the Mongo/in-memory adapters run an
explicit existence check, so all three reject a dangling reference the same way. Postgres
additionally enforces `orgId`/`departmentId` referential integrity via its schema; the Mongo and
in-memory adapters don't model orgs/departments as separate entities at all (by design — see
"Choosing a backend" above), so they can't replicate that specific check — only `roleId`/
`moduleId` existence is checked on those two. `InvalidInputError` is thrown by the **Mongo
adapter only** when a value that must be a string (or `null`, for nullable fields) is anything
else — most importantly an object. This exists because TypeScript's `userId: string` typing is
compile-time only: if your app forwards unvalidated input (e.g. a raw request body field)
straight into `check()`/`explain()`, an attacker-supplied object like `{ "$ne": null }` would
otherwise be interpreted by MongoDB as a query operator instead of a value, turning an equality
filter into "match everything" — a real authorization bypass, not a theoretical one. Validate
your own inputs are strings before they reach this library; the Mongo adapter's guard is
defense-in-depth, not a substitute for that. Translating any of these into a transport response
(GraphQL error, HTTP 403, gRPC status) is your app's job.

## Development

```sh
npm install
npm run lint         # eslint .
npm run format:check # prettier --check .
npm run typecheck
npm test     # Postgres-adapter tests need a throwaway Postgres on
             # postgres://postgres:postgres@localhost:55432/access_control_test
             # (or set TEST_DATABASE_URL); e.g.:
             # docker run -d --name ac-test-pg -e POSTGRES_PASSWORD=postgres \
             #   -e POSTGRES_DB=access_control_test -p 55432:5432 postgres:16-alpine
             # Mongo-adapter tests need nothing manual — mongodb-memory-server
             # downloads and runs a real throwaway mongod automatically.
             # In-memory-adapter and CLI tests need nothing at all.
npm run test:coverage  # same tests, plus a v8 coverage report + threshold gate (see vitest.config.ts)
npm run build
npm run db:generate    # after changing src/adapters/backends/pg-schema.ts, regenerates migrations/*.sql via drizzle-kit
npm run docs            # generates API reference (TypeDoc) from TSDoc comments into api-docs/ (gitignored, not published)
```

`npm run setup:hooks` installs a `pre-commit` hook (see `scripts/install-git-hooks.mjs`) that runs lint + format check + typecheck + tests before every commit in this repo — a manual, contributor-only step, not run automatically by `npm install` (that would also fire for anyone installing this package as a dependency, which has no use for it). It won't overwrite a pre-commit hook you already have; it just warns if one exists. `npm run lint:fix` / `npm run format` fix most issues automatically.

Internal cross-folder imports (`src/engine`, `src/admin`, `src/enforce`, `src/shared`, `src/adapters`, `src/testing`, `src/cli`) use a single `@/*` path alias (mapped to `src/*` in `tsconfig.json`, mirrored by one `resolve.alias` entry in `vitest.config.ts`) instead of relative `../../` paths or Node's `#`-prefixed subpath imports.

## CLI

`npx zap-grant init` and `npx zap-grant doctor` — see "Install" above for what
each does. Both are read/write-config-only: `init` never installs, modifies,
or removes any dependency or lockfile entry, and `doctor` never modifies
anything. `src/cli/` is the one place in this codebase allowed to use
`console.*`/`process.exit` — everything under `src/engine`, `src/admin`,
`src/adapters`, etc. never does, so importing the library produces no
surprise console output.

### `init --scaffold`

Generates a starter file so you don't have to write steps 3–6 of "Wiring up
a new project" from scratch:

```sh
npx zap-grant init --db=pg --scaffold
# writes ./access-control.ts:
#   - the right create*Adapter import for your backend
#   - a TODO-marked adapter construction line
#   - an empty accessMap / publicFields pair
#   - enforceAccess = enforce(accessMap, publicFields, accessRepository)
```

| Flag | Effect |
| --- | --- |
| `--scaffold` | Also write the starter file (default `access-control.ts`). |
| `--scaffold-path=<file>` | Write it somewhere else, relative to your project root. |
| `--force` | Overwrite an existing scaffold file instead of refusing. |
| `--pool-import=<path>:<exportName>` | Already know where your real pool/db export lives? Writes a real `import` and wires it directly into `create*Adapter(...)` instead of a `TODO` placeholder — e.g. `--pool-import=./src/db.js:pool`. Only ever writes that exact string into an `import` statement; never resolves, loads, or executes it. Not applicable to `--db=memory` (its adapter takes an inline seed object, not an existing resource). |
| `--framework=apollo\|express` | Generates the actual `apolloAccessPlugin`/`accessMiddleware` wiring instead of the bare `enforce()` factory — e.g. `--framework=apollo` writes a `withAccessControl(schema)` function ready to wrap your executable schema before passing it to `ApolloServer`. Omit for a framework-agnostic file. |

Like `init` itself, `--scaffold` never touches your database, routes, or
dependencies — it only ever writes the one file you asked for, and refuses
to overwrite an existing one unless you pass `--force`.

## Sample app

`examples/basic-app` is a small runnable Express app (not published) covering
the high-priority patterns — `accessMiddleware` gating, `scopeWhere` row
filtering, admin operations, and `explain()`-based debugging — plus a
standalone playground script for exploring behavior with no server needed.
See `examples/basic-app/README.md`.

## Releasing

`scripts/release.mjs` runs every quality gate (lint, format check, typecheck,
test, coverage, build) and `npm pack --dry-run`, then stops — no git commit,
no tag, no push — unless you pass `--publish`:

```sh
npm run release:dry-run        # safe to run any time; checks everything, publishes nothing
npm run release                # node scripts/release.mjs patch --publish — the real thing
node scripts/release.mjs minor --publish
node scripts/release.mjs 2.0.0 --publish
```

A real release additionally requires a clean working tree and non-empty
content under the CHANGELOG's `## Unreleased` heading, then bumps the
version, rolls `## Unreleased` into a dated version heading, commits, tags
(`vX.Y.Z`), and pushes.

**This script does not run `npm publish` itself.** Pushing the tag triggers
`.github/workflows/publish.yml`, which re-runs the full quality gate and
publishes from CI using an `NPM_TOKEN` secret — no publish credential ever
needs to live on a contributor's machine. That workflow refuses to publish
while `package.json` still has `"private": true` (a deliberate safety brake,
not a bug) and verifies the pushed tag matches `package.json`'s version
before attempting anything. The target registry defaults to the public npm
registry and is configurable via the `NPM_REGISTRY_URL` repository variable
(e.g. point it at GitHub Packages instead — note that requires a scoped
package name, which `zap-grant` doesn't currently have).
