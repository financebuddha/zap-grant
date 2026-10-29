# access-control

Org/department/role access control for backend apps: a plain data model, one
SQL check you can paste into psql, and a framework-agnostic enforcement
function. See `docs/RBAC Blueprint.md` for the full design rationale.

- **Plain code and plain SQL.** No ORM, no decorators, no generated code.
- **Stack-agnostic.** Core has zero runtime dependencies and no framework
  assumption. Postgres and Apollo integrations ship as separate, optional
  subpaths.
- **Default deny.** No matching row, no access.
- **No automatic query filtering.** The library returns a decision and a
  scope; your app writes its own `WHERE` clause with it.

## Install

```sh
npm install access-control
# optional, only if you use the Postgres adapter:
npm install pg
# optional, only if you use the Apollo helper:
npm install graphql @apollo/server
```

## Quickstart

### 1. Apply the migration

Create your own `users` table first, then run `migrations/0000_init.sql`
against your database. It creates `orgs`, `departments`, `modules`, `roles`,
`grants`, and `assignments` (including the `assignments.user_id` foreign key
to your `users(id)`). Apply any further files under `migrations/` in filename
order if more are added later.

The SQL in `migrations/` is generated from `src/adapters/pg-schema.ts` via
[Drizzle](https://orm.drizzle.team)'s schema-as-code + `drizzle-kit generate`
— but that's a dev-time-only concern for maintaining this library. Nothing
here runs Drizzle at request time, and `drizzle-orm`/`drizzle-kit` are not
runtime or peer dependencies; core logic (`check`, `explain`, the SQL in
`engine/queries.ts` and `admin/queries.ts`) stays hand-written raw SQL, per
this library's "plain SQL you can paste into psql" principle. A future
adapter for a different database would own its own schema/migration story
the same way — e.g. a Mongo adapter defining its schema with
Typegoose/Mongoose, independent of this one.

### 2. Build a `DbAdapter`

The library never opens its own database connection — you supply one.

```ts
import { Pool } from 'pg';
import { createPgAdapter } from 'access-control/adapters/pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const adapter = createPgAdapter(pool);
```

Or implement `DbAdapter` yourself (e.g. a fake for tests, or a different
database):

```ts
import type { DbAdapter } from 'access-control';

const adapter: DbAdapter = {
  async query(sql, params) {
    /* run sql/params against whatever you want */
    return rows;
  },
};
```

### 3. Check access directly

```ts
import { check } from 'access-control';

const result = await check(adapter, {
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

### 4. Enforce access for every endpoint, from one map

`enforce` is plain and framework-agnostic — call it from any transport's
"before the handler runs" hook (Express middleware, a Fastify hook, a gRPC
interceptor, or directly in a handler).

```ts
import { enforce } from 'access-control';

const accessMap = {
  'Query.marketingReports': ['digital_marketing', 'read'],
  'Mutation.updateCampaign': ['digital_marketing', 'update'],
};
const publicFields = ['Query.health'];

const enforceAccess = enforce(accessMap, publicFields, adapter);

// anywhere, for any endpoint key:
const scope = await enforceAccess('Query.marketingReports', { userId, orgId });
// throws ForbiddenError on deny; returns null for a publicFields entry
```

#### Optional: Apollo

```ts
import { apolloAccessPlugin } from 'access-control/adapters/apollo';

apolloAccessPlugin(schema, accessMap, publicFields, adapter);
const server = new ApolloServer({ schema });
```

Each root `Query`/`Mutation`/`Subscription` field gets its own context copy
with `scope` attached — safe under GraphQL's concurrent root-field resolution.

#### Optional: Express/Connect-style middleware (no row filtering needed)

If your app gates whole endpoints by role/department/module and has no
partial-scope data underneath (no need for `scopeWhere`), mount this once
ahead of all routes instead of wrapping `enforce` per route:

```ts
import { accessMiddleware } from 'access-control/adapters/express';

app.use(
  accessMiddleware(accessMap, publicFields, adapter, {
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

### 5. Filter rows with the returned scope

The library never rewrites your queries. Declare how each protected table is
scoped, and build the row filter with `scopeWhere`:

```ts
import { scopeWhere } from 'access-control';

const scopedTables = {
  marketing_reports: { org: 'org_id', department: 'department_id' },
  org_settings: { org: 'org_id' },
  country_codes: {}, // shared reference data, no filter
  announcements: { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
};

const w = scopeWhere(scope, scopedTables.marketing_reports, 'r', 1);
db.query(`SELECT * FROM marketing_reports r WHERE ${w.sql}`, w.params);
```

### 6. Admin operations

```ts
import { assignRole, revokeRole, copyAssignments, setGrants } from 'access-control';

await assignRole(adapter, { userId, roleId, orgId, departmentId });
await setGrants(adapter, { roleId, departmentId, moduleId, actions: ['read', 'update'] });
```

### 7. Schema-wide coverage checks

Catch an endpoint or table that was never wired up, in your own test suite:

```ts
import { assertAllEndpointsMapped, assertAllTablesScoped } from 'access-control/testing';

assertAllEndpointsMapped(allEndpointKeys, accessMap, publicFields);
assertAllTablesScoped(allProtectedTableNames, scopedTables);
```

### 8. Pre-existing tables? Map them instead of renaming anything

If you already have tables for orgs/departments/modules/roles/grants/assignments under
different names, pass a `schemaMapping` to `check`, `explain`, the admin functions, or
`enforce`'s `opts` — only the tables/columns that actually differ need to be given, the rest
fall back to the defaults:

```ts
import { check } from 'access-control';

const schemaMapping = {
  orgs: { table: 'companies', name: 'company_name' },
  assignments: { table: 'role_assignments', userId: 'account_id' },
};

const result = await check(adapter, { userId, orgId, module, action }, schemaMapping);

// or thread it through enforce():
const enforceAccess = enforce(accessMap, publicFields, adapter, { schemaMapping });
```

Every mapped table/column name is validated against a strict identifier allow-list
(letters, digits, underscore, not starting with a digit) before it's ever spliced into SQL
— an invalid one throws `ConfigError` naming the field, rather than silently building bad
SQL. This is a runtime, query-time mapping only; it has no effect on
`src/adapters/pg-schema.ts`/`drizzle-kit`'s migration generation, which always targets the
library's own default-named tables — if you're using `schemaMapping` for pre-existing
tables, you don't need that migration at all.

If you'd rather not pass a mapping, a database view achieves the same thing with zero
library-side configuration — e.g. `CREATE VIEW orgs AS SELECT company_id AS id, company_name
AS name FROM companies;` — at the cost of one small SQL file per renamed table, maintained
outside the library.

## Config reference

| Concept | Shape |
| --- | --- |
| `DbAdapter` | `{ query(sql, params): Promise<Row[]> }` — the only way core reaches a database |
| `AccessMap` | `Record<endpointKey, [module, action]>` |
| `SchemaMapping` / `PartialSchemaMapping` | `{ orgs, departments, modules, roles, grants, assignments }`, each `{ table, ...columns }` — optional override for pre-existing tables |
| `TableScopeDeclaration` | `{ org?, department?, nullDepartmentIsShared? }` |
| `Scope` | `{ orgId, wholeOrg, departmentIds }` |
| `EnforceContext` | `{ userId, orgId, ...anything else your app wants }` |

Errors (`ConfigError`, `ForbiddenError`) extend only the built-in `Error` —
never a framework-specific base class. Translating them into a transport
response (GraphQL error, HTTP 403, gRPC status) is your app's job.

## Development

```sh
npm install
npm run lint         # eslint .
npm run format:check # prettier --check .
npm run typecheck
npm test     # needs a throwaway Postgres on postgres://postgres:postgres@localhost:55432/access_control_test
             # (or set TEST_DATABASE_URL); e.g.:
             # docker run -d --name ac-test-pg -e POSTGRES_PASSWORD=postgres \
             #   -e POSTGRES_DB=access_control_test -p 55432:5432 postgres:16-alpine
npm run test:coverage  # same tests, plus a v8 coverage report + threshold gate (see vitest.config.ts)
npm run build
npm run db:generate    # after changing src/adapters/pg-schema.ts, regenerates migrations/*.sql via drizzle-kit
```

`npm install` also installs a `pre-commit` hook (see `scripts/install-git-hooks.mjs`) that runs lint + format check + typecheck + tests before a commit — but only when the commit actually touches files under `zapgrant/`, since this package shares a repo root with unrelated sibling projects. It won't overwrite a pre-commit hook you already have; it just warns if one exists. `npm run lint:fix` / `npm run format` fix most issues automatically.

Internal cross-folder imports (`src/engine`, `src/admin`, `src/enforce`, `src/shared`, `src/adapters`, `src/testing`) use Node's native subpath imports (`#engine/*`, `#shared/*`, etc. — see `package.json`'s `imports` field) instead of relative `../../` paths.

## Sample app

`examples/basic-app` is a small runnable Express app (not published) covering
the high-priority patterns — `accessMiddleware` gating, `scopeWhere` row
filtering, admin operations, and `explain()`-based debugging — plus a
standalone playground script for exploring behavior with no server needed.
See `examples/basic-app/README.md`.

## Releasing

`scripts/release.mjs` runs every quality gate (lint, format check, typecheck,
test, coverage, build) and `npm pack --dry-run`, then stops — no git commit,
no tag, no publish — unless you pass `--publish`:

```sh
npm run release:dry-run        # safe to run any time; checks everything, publishes nothing
npm run release                # node scripts/release.mjs patch --publish — the real thing
node scripts/release.mjs minor --publish
node scripts/release.mjs 2.0.0 --publish --tag next --otp 123456
```

A real release additionally requires: a clean working tree, non-empty
content under the CHANGELOG's `## Unreleased` heading, then bumps the
version, rolls `## Unreleased` into a dated version heading, commits, tags,
runs `npm publish`, and pushes the tag.
