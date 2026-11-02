# Design: access-control

## Overview

The library is a single package at the repo root (not a monorepo sub-package): `src/`, `migrations/`, `test/`. It has three layers:

1. **Pure core** — the access-check logic, `scopeWhere`, and the SQL strings — plain functions, no I/O, no classes.
2. **Adapter boundary** — a `DbAdapter` interface. Core calls `adapter.query(sql, params)` and nothing else touches a database. A Postgres implementation ships as an optional subpath export (`access-control/adapters/pg`) with `pg` as a peer dependency.
3. **Enforcement shell** — `enforce(accessMap, publicFields, adapter)` returns a plain async function `(endpointKey, ctx) => Scope`, callable from any transport. An optional convenience wrapper (`access-control/adapters/apollo`) is a thin shim over `enforce`; it is the only place GraphQL types appear, and it depends only on `graphql` (schema-wrapping, not the Apollo plugin lifecycle — see note below), as a peer dependency, not a runtime dependency. Despite its name/subpath, it works with any graphql-js-based server, not only Apollo; `@apollo/server` itself is pulled in only by the test suite to exercise it end-to-end.

   *Why schema-wrapping instead of an `ApolloServerPlugin`*: Apollo's `requestDidStart`/`willResolveField` plugin lifecycle shares one `contextValue` across all root fields resolved in the same request, and GraphQL resolves sibling root fields concurrently. Attaching `scope` to that shared object would race when two root fields need different scopes in the same request. Wrapping each root field's resolver directly lets each field get its own context copy, so this is correct under concurrent resolution; it is also strictly more reusable, since it only needs `graphql`, not any Apollo-specific plugin type.

4. **HTTP middleware (no-row-filtering use case)** — an optional `access-control/adapters/express` export, `accessMiddleware(accessMap, publicFields, adapter, opts?)`, returning a plain `(req, res, next)` function (the Express/Connect signature, also accepted by Fastify's `.use()`). Targets apps that gate whole endpoints by role/department/module and don't need `scopeWhere`'s row-level filtering — mount it once ahead of all routes instead of writing a per-route `enforce` wrapper. It has zero runtime dependencies (it needs only the `req.method`/`req.path`/`req`-shaped object structurally, not an actual Express import), so it carries no peer dependency at all.

   Unlike the Apollo helper (one call per GraphQL field, each with its own context), one Express request is one endpoint, so there's no concurrent-sibling-scope hazard here — attaching `scope` directly to `req` is safe.

   `accessMiddleware` checks `publicFields` **before** calling `opts.ctxFromRequest`, not after — a public endpoint (e.g. a health check hit by a load balancer with no auth headers at all) may have no valid `{ userId, orgId }` to extract, and calling `ctxFromRequest` unconditionally (as a bug once did, caught by actually running `examples/basic-app`) would throw for every public request, defeating the entire point of `publicFields`.

   Mounting `accessMiddleware` as a single blanket `app.use(...)` only works for endpoint keys that don't depend on Express's matched route (e.g. `GET /health`). A templated route (`PATCH /marketing-reports/:id`) needs `keyFromRequest` to read `req.route.path` instead of the resolved URL — but Express only populates `req.route` once routing has matched a specific route, which hasn't happened yet when a blanket `app.use()` middleware runs ahead of all route definitions. The fix is to mount the same middleware instance **per route** (`app.patch('/x/:id', accessControlInstance, handler)`), not globally — `examples/basic-app/src/server.ts` documents and demonstrates this.

Alternatives rejected:
- **ORM-based schema/query layer** — rejected per blueprint principle 1 (plain SQL you can paste into psql); an ORM would also couple core to a specific driver's query builder, directly hurting Requirement 2/5.
- **Apollo-first middleware as the primary API** (blueprint's literal wording) — rejected per the user's explicit instruction that the library must be stack-agnostic; Apollo becomes an optional adapter over a framework-neutral `enforce`.
- **Row-level security in Postgres** — parked in the blueprint itself (section 7); explicit scoped queries are easier to debug and keep the library portable to non-Postgres engines later.

## Public API

Entry points (`package.json` `exports`):

| Subpath | Exports |
| --- | --- |
| `.` (index.ts) | `check`, `explain`, `enforce`, `scopeWhere`, `assignRole`, `revokeRole`, `copyAssignments`, `setGrants`, all types, `ForbiddenError`, `ConfigError` |
| `./adapters/pg` | `createPgAdapter(pool: Pool \| Client): DbAdapter` |
| `./adapters/apollo` | `apolloAccessPlugin(schema, accessMap, publicFields, adapter, opts?): GraphQLSchema` |
| `./adapters/express` | `accessMiddleware(accessMap, publicFields, adapter, opts?): (req, res, next) => void` |
| `./testing` | `assertAllEndpointsMapped(endpoints, accessMap, publicFields)`, `assertAllTablesScoped(tables, scopedTables)` |

### Core types (now split across `src/shared/types.ts`, `src/engine/types.ts`, `src/enforce/types.ts`, `src/admin/types.ts` — see Architecture below; shown together here for reference)

```ts
export interface DbAdapter {
  query<Row = Record<string, unknown>>(sql: string, params: unknown[]): Promise<Row[]>;
}

export type Action = string; // app-defined, e.g. 'read' | 'create' | 'update' | 'delete'

export interface Scope {
  orgId: string;
  wholeOrg: boolean;
  departmentIds: string[];
}

export interface CheckInput {
  userId: string;
  orgId: string;
  module: string;
  action: Action;
}

export type CheckResult =
  | { allowed: true; scope: Scope }
  | { allowed: false };

export type ExplainReason =
  | 'no_assignment_in_org'
  | 'unknown_module'
  | 'no_grant_for_role_department'
  | 'action_not_granted';

export type ExplainResult =
  | { allowed: true; scope: Scope }
  | { allowed: false; reason: ExplainReason };

export interface EnforceContext {
  userId: string;
  orgId: string;
  [extra: string]: unknown; // app may attach more; library reads only userId/orgId
}

export type AccessMap = Record<string, [module: string, action: Action]>;

export interface TableScopeDeclaration {
  org?: string;          // column name holding org id; omit = no org filter
  department?: string;   // column name holding department id; omit = no department filter
  nullDepartmentIsShared?: boolean;
}

export interface ScopeWhereResult {
  sql: string;      // e.g. "(r.org_id = $1 AND (... department logic ...))"
  params: unknown[];
}

// Requirement 10 — maps the library's own six core tables to a consumer's
// pre-existing table/column names. Lives in src/engine/schema-mapping.ts.
export interface SchemaMapping {
  orgs: { table: string; id: string; name: string };
  departments: { table: string; id: string; name: string };
  modules: { table: string; id: string; key: string };
  roles: { table: string; id: string; name: string; isAdmin: string };
  grants: { table: string; roleId: string; departmentId: string; moduleId: string; actions: string };
  assignments: { table: string; userId: string; roleId: string; orgId: string; departmentId: string };
}

export type PartialSchemaMapping = {
  [K in keyof SchemaMapping]?: Partial<SchemaMapping[K]>;
};

export const DEFAULT_SCHEMA_MAPPING: SchemaMapping = {
  orgs: { table: 'orgs', id: 'id', name: 'name' },
  departments: { table: 'departments', id: 'id', name: 'name' },
  modules: { table: 'modules', id: 'id', key: 'key' },
  roles: { table: 'roles', id: 'id', name: 'name', isAdmin: 'is_admin' },
  grants: {
    table: 'grants',
    roleId: 'role_id',
    departmentId: 'department_id',
    moduleId: 'module_id',
    actions: 'actions',
  },
  assignments: {
    table: 'assignments',
    userId: 'user_id',
    roleId: 'role_id',
    orgId: 'org_id',
    departmentId: 'department_id',
  },
};

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

export class ConfigError extends Error { constructor(public readonly field: string) { super(`Missing or invalid config: ${field}`); } }
export class ForbiddenError extends Error { constructor(public readonly endpointKey?: string) { super('Forbidden'); } }
```

None of these types import `pg`, `graphql`, or any transport library. `DbAdapter`, `EnforceContext`, `AccessMap` are the only "integration surface" types; everything else is pure data.

### Function signatures

```ts
// check.ts
export function check(adapter: DbAdapter, input: CheckInput, schemaMapping?: PartialSchemaMapping): Promise<CheckResult>;

// explain.ts
export function explain(adapter: DbAdapter, input: CheckInput, schemaMapping?: PartialSchemaMapping): Promise<ExplainResult>;

// scope.ts — unaffected by Requirement 10: scopeWhere operates on the app's OWN protected
// tables (declared per-table via TableScopeDeclaration), a separate concern from the
// library's own six core tables that SchemaMapping covers.
export function scopeWhere(
  scope: Scope,
  decl: TableScopeDeclaration,
  alias: string,
  paramOffset: number
): ScopeWhereResult;

// enforce.ts
export function enforce(
  accessMap: AccessMap,
  publicFields: string[],
  adapter: DbAdapter,
  opts?: { logger?: Logger; schemaMapping?: PartialSchemaMapping }
): (endpointKey: string, ctx: EnforceContext) => Promise<Scope | null>; // null = public, no scope to apply

// admin.ts
export function assignRole(adapter: DbAdapter, input: { userId: string; roleId: string; orgId: string; departmentId?: string | null }, schemaMapping?: PartialSchemaMapping): Promise<void>;
export function revokeRole(adapter: DbAdapter, input: { userId: string; roleId: string; orgId: string; departmentId?: string | null }, schemaMapping?: PartialSchemaMapping): Promise<void>;
export function copyAssignments(adapter: DbAdapter, input: { fromUserId: string; toUserId: string; orgId?: string }, schemaMapping?: PartialSchemaMapping): Promise<void>;
export function setGrants(adapter: DbAdapter, input: { roleId: string; departmentId: string; moduleId: string; actions: string[] }, schemaMapping?: PartialSchemaMapping): Promise<void>;

// engine/schema-mapping.ts
export function resolveSchemaMapping(partial?: PartialSchemaMapping): SchemaMapping; // deep-merges over DEFAULT_SCHEMA_MAPPING, then validates every identifier, throwing ConfigError on an invalid one

// adapters/express.ts
export interface MinimalRequest { method: string; path: string; [key: string]: unknown }
export interface AccessMiddlewareOptions {
  logger?: Logger;
  /** Overrides endpoint-key derivation; defaults to `${req.method} ${req.path}`. */
  keyFromRequest?: (req: MinimalRequest) => string;
  /** Extracts { userId, orgId } from the request. Required — the library never reads headers/cookies itself. */
  ctxFromRequest: (req: MinimalRequest) => EnforceContext;
}
export function accessMiddleware(
  accessMap: AccessMap,
  publicFields: string[],
  adapter: DbAdapter,
  opts: AccessMiddlewareOptions
): (req: MinimalRequest & { accessScope?: Scope }, res: unknown, next: (err?: unknown) => void) => void;
```

Every public function is TSDoc'd with `@param`, `@returns`, `@throws`, and a one-line `@example` per the library standards table.

## Architecture

Organized by bounded concern, not one flat file per task — each folder owns its types and (where applicable) its SQL:

```
src/
  index.ts           # public exports only — engine + admin + enforce + shared, NOT testing/ (see below)
  shared/
    types.ts          # DbAdapter, Logger, noopLogger — the only things every other folder imports
    errors.ts          # ConfigError, ForbiddenError
  engine/            # the access-check "engine": check, explain, row scoping
    types.ts           # Scope, CheckInput, CheckResult, ExplainReason, ExplainResult, TableScopeDeclaration, ScopeWhereResult, Action
    schema-mapping.ts   # SchemaMapping, PartialSchemaMapping, DEFAULT_SCHEMA_MAPPING, resolveSchemaMapping, identifier validation (Requirement 10)
    queries.ts          # buildCheckQuery(mapping), buildExplainRowsQuery(mapping), buildModuleExistsQuery(mapping) — functions, not constants, since table/column names are now configurable
    check.ts
    explain.ts
    scope.ts            # scopeWhere — pure function, no I/O; NOT affected by schema-mapping (see Function signatures above)
  admin/             # assign/revoke/copy/setGrants — a separate CRUD-ish surface over the same tables
    types.ts
    queries.ts          # buildAssignRoleQuery(mapping), etc. — same function-not-constant change as engine/queries.ts
    admin.ts
  enforce/           # the framework-agnostic enforcement shell, built on top of engine/
    types.ts           # AccessMap, EnforceContext, EnforceOptions
    enforce.ts
  adapters/
    pg.ts            # createPgAdapter — only file importing `pg`
    pg-schema.ts      # dev-time-only: drizzle-orm schema-as-code mirroring the 6 tables, drives `drizzle-kit generate`; never imported by runtime code, never shipped (see "Adapter-owned schema/migrations" below)
    apollo.ts         # apolloAccessPlugin — only file importing `graphql`
    express.ts        # accessMiddleware — no imports beyond core; structurally typed, no `express` dependency at all
  testing/
    index.ts          # assertAllEndpointsMapped, assertAllTablesScoped — its own optional subpath (`access-control/testing`), not bundled into `.`, same treatment as the adapters
migrations/
  0000_init.sql        # drizzle-kit-generated, plus one hand-appended FK statement (see below)
  meta/                # drizzle-kit's journal/snapshot bookkeeping — committed to git, excluded from the published npm package
test/
  check.test.ts
  explain.test.ts
  scope.test.ts
  enforce.test.ts
  admin.test.ts
  adapters/pg.contract.test.ts
  fixtures/fake-adapter.ts
```

`engine/queries.ts` and `admin/queries.ts` are two files, not one, but each still holds every SQL string for its own bounded concern — satisfying the blueprint's "one place to read the rules" per concern, rather than one file for the entire library (which was starting to mix check/explain SQL with unrelated admin-mutation SQL as the library grew).

**Cross-folder imports use Node subpath imports, not relative climbing.** `package.json`'s `imports` field maps `#shared/*`, `#engine/*`, `#admin/*`, `#enforce/*`, `#adapters/*`, `#testing/*` to the matching `src/` folder, so e.g. `enforce/enforce.ts` imports `check` as `from '#engine/check.js'` instead of `from '../engine/check.js'`. This is a Node.js-native mechanism (no bundler-specific path-alias config needed) — `tsc` (with `rootDir` set so it can resolve the map targets unambiguously), tsup/esbuild, and Vite/Vitest all resolve it the same way. Within a single folder, plain relative imports (`./types.js`) are still used — the alias is only for crossing a folder boundary.

Data flow for a request:

1. App extracts `userId` (from verified token) and `orgId` (from request, e.g. `x-org-id` header) into an `EnforceContext`.
2. App calls `enforce(...)`'s returned function with `(endpointKey, ctx)`.
3. `enforce` looks up `accessMap[endpointKey]`; if absent and not in `publicFields`, throws `ForbiddenError` immediately (no query).
4. Otherwise calls `check(adapter, { userId, orgId, module, action })`, which runs the single query from `queries.ts` through `adapter.query`.
5. On deny, throws `ForbiddenError`. On allow, returns `Scope`.
6. App's repository function calls `scopeWhere(scope, declaration, alias, paramOffset)` and splices the returned `sql`/`params` into its own query.

`enforce` and `check` never construct SQL beyond what's in `queries.ts`; `scopeWhere` is the only other SQL-string builder, and it only ever interpolates column names sourced from `TableScopeDeclaration` (compile-time, not request-controlled) — satisfying Requirement 6.7.

### Configurable schema mapping (Requirement 10)

A consumer with pre-existing tables (different names, different column names) can map them to the library's six core tables instead of renaming anything. The alternative — compatibility SQL views — was considered and rejected as the *only* option (it still works and is documented as a fallback for databases where creating views isn't possible), because requiring a view per table for every adopter is friction a config object avoids.

**Mechanism**: `engine/queries.ts` and `admin/queries.ts`'s SQL constants became builder functions taking a resolved `SchemaMapping` and interpolating table/column identifiers into the SQL text (values still go through `$1, $2, ...` placeholders — only *identifiers*, never values, are ever interpolated). `check`, `explain`, the admin functions, and `enforce`'s `opts` all accept an optional `schemaMapping?: PartialSchemaMapping`, resolved against `DEFAULT_SCHEMA_MAPPING` via `resolveSchemaMapping` before building the query. Omitting it reproduces today's exact behavior.

**Safety**: table/column names are developer-supplied configuration (set once at startup), never per-request input — but they still get spliced into SQL text, so `resolveSchemaMapping` validates every one against `/^[a-zA-Z_][a-zA-Z0-9_]*$/` and throws `ConfigError` naming the bad field before any query runs. Every identifier is also double-quoted (`"name"`) in the generated SQL, consistent with how Drizzle already quotes identifiers in the generated migration. This mirrors `scopeWhere`'s existing discipline (Requirement 6.7 — column names from a declaration, never request input) and extends it to the library's own tables, not just the app's protected ones.

**Row-shape stability**: queries `SELECT ... AS department_id`, `AS is_admin`, `AS actions` regardless of the mapped column names, so `check.ts`/`explain.ts`'s row-parsing code is unchanged and has no idea a mapping was involved.

**Scope boundary**: this is a runtime, query-time concern only. `src/adapters/pg-schema.ts`/`drizzle-kit` (the dev-time migration generator) still only ever generates a migration for the library's own default-named tables — a consumer using `schemaMapping` for pre-existing tables has no reason to run that migration at all.

### Adapter-owned schema and migrations

Each adapter owns its own schema-definition and migration story, independent of the others and of core — matching the same principle that made the database connection itself swappable (Requirement 2).

For Postgres: `src/adapters/pg-schema.ts` defines the six library-owned tables as [Drizzle](https://orm.drizzle.team) schema-as-code, and `drizzle-kit generate` (wired to `npm run db:generate`, config in `drizzle.config.ts`) diffs it against `migrations/` to produce the next SQL migration file. This is strictly a dev-time maintenance tool:
- `drizzle-orm`/`drizzle-kit` are devDependencies only — never a peer or runtime dependency. No consumer needs them installed, and the library never imports or executes either at request time.
- Core logic (`engine/queries.ts`, `admin/queries.ts`) stays hand-written raw SQL regardless — this doesn't introduce an ORM into the query path, only into schema/migration maintenance, preserving the blueprint's "plain SQL you can paste into psql" principle.
- The generated SQL file is the actual artifact a consumer applies; nothing about using the library requires knowing Drizzle exists.

One constraint this surfaced: Drizzle can't express a foreign key to a table it doesn't also generate `CREATE TABLE` for, and `assignments.user_id → users(id)` is exactly that case (`users` is app-owned, per Requirement 1.1). `pg-schema.ts` therefore declares `user_id` as a plain `uuid` column with no `.references()`, and the one `ALTER TABLE ... ADD CONSTRAINT ... REFERENCES users(id)` statement is appended to the generated migration file by hand, with a comment explaining why it isn't drizzle-managed. This is the only hand-maintained line in an otherwise generated file.

A future adapter for a different database (e.g. Mongo) would follow the same pattern with tools native to that database — Typegoose/Mongoose for schema, its own migration or seed approach — entirely independent of the Postgres adapter's choice of Drizzle.

### Why a closure-returning `enforce` instead of a class

`enforce(...)` returns a plain function instead of an `AccessControl` class instance so that:
- there's no `this`, consistent with "functional core" rule,
- a consumer can pass the returned function straight into any middleware signature that expects `(key, ctx) => Promise<...>`,
- memoizing `accessMap`/`publicFields` lookups (a `Map` built once) is an internal closure detail, not public state.

## Configuration

No module-level config object; each function takes its dependencies explicitly:
- `DbAdapter` is mandatory everywhere a query is needed. Omitting it is a TypeScript compile error (not a runtime default) for the core API; the one runtime check is in `createPgAdapter`, which throws `ConfigError('pool')` if constructed with `undefined`.
- `Logger` is optional, defaults to a no-op logger defined in `types.ts`. Never logs raw SQL params (which may contain ids only, no secrets by schema design) nor connection strings (adapters never see connection strings — the consumer constructs the `pg.Pool` and passes it in).
- `accessMap`/`publicFields` are plain data the app owns and passes to `enforce`; the library stores no global registry.

## Error model

| Error | Thrown by | Carries | Retryable |
| --- | --- | --- | --- |
| `ConfigError` | `createPgAdapter` (missing pool) | `field: string` | No — fix the call site |
| `ForbiddenError` | `enforce` (deny or unmapped endpoint) | `endpointKey?: string` | No — access decision, not transient |

Both extend `Error` only — no framework base class (Requirement 5.9). Adapters (`pg.ts`) catch driver errors, and rethrow as-is with the original `pg` error attached as `cause`, never swallowed — core does not define a wrapping `DbError` type in v1 since the blueprint doesn't call for retry/classification of DB failures; this is a deliberate scope decision, revisited only if a real need appears (flagged here rather than silently added).

Translating `ForbiddenError` into a GraphQL error / HTTP 403 / gRPC `PERMISSION_DENIED` is the consumer's job, or the job of the optional `adapters/apollo.ts` shim, never core's.

## Lifecycle

- `DbAdapter` instances are created once by the app (e.g. one `createPgAdapter(pool)` per process) and passed into `enforce`/`admin` calls; the library holds no reference beyond the call it's given for, and opens no connections, timers, or background work itself.
- `enforce(...)` is called once at startup to produce the enforcement function; that function is stateless per-call beyond the `Map` built from `accessMap` at construction time.
- No client needs explicit `.close()` — the library never owns the pool.

## Packaging

- `package.json`: `"type": "module"`, dual build via `tsup` or `tsc` producing `dist/esm` and `dist/cjs`, `exports` map:
  ```json
  {
    ".": { "import": "./dist/esm/index.js", "require": "./dist/cjs/index.js", "types": "./dist/types/index.d.ts" },
    "./adapters/pg": { "import": "./dist/esm/adapters/pg.js", "require": "./dist/cjs/adapters/pg.js", "types": "./dist/types/adapters/pg.d.ts" },
    "./adapters/apollo": { "import": "./dist/esm/adapters/apollo.js", "require": "./dist/cjs/adapters/apollo.js", "types": "./dist/types/adapters/apollo.d.ts" },
    "./adapters/express": { "import": "./dist/esm/adapters/express.js", "require": "./dist/cjs/adapters/express.cjs", "types": "./dist/types/adapters/express.d.ts" },
    "./testing": { "import": "./dist/esm/testing/index.js", "require": "./dist/cjs/testing/index.cjs", "types": "./dist/types/testing/index.d.ts" }
  }
  ```
- `peerDependencies`: `pg` (optional, only needed if `./adapters/pg` is used), `graphql`/`@apollo/server` (optional, only if `./adapters/apollo` is used). Marked `peerDependenciesMeta: { optional: true }` so core install doesn't require them. `./adapters/express` has no peer dependency at all — it's structurally typed against `{ method, path }`, matching Express/Connect/Fastify request objects without importing any of them.
- `dependencies`: none beyond nothing (zero runtime deps for core).
- `files`: `dist/`, `migrations/` (excluding `migrations/meta/`, drizzle-kit's dev-time journal/snapshot bookkeeping), `README.md`, `CHANGELOG.md` — `src/`, `test/`, `specs/`, `drizzle.config.ts`, `examples/` excluded from the published tarball.
- `engines.node`: `>=18`.
- `tsup.config.ts` sets `splitting: true` for both the ESM and CJS passes. Multiple entry points (`index.ts`, each `adapters/*.ts`) share code — `ConfigError`, `ForbiddenError`, `DEFAULT_SCHEMA_MAPPING`, etc. Without splitting, each entry bundles its own independent copy of that shared code, so `err instanceof ForbiddenError` silently fails when the error was thrown inside one entry's bundle (e.g. `adapters/express.js`) but checked against the class imported from another (`index.js`) — two different class identities despite identical source. This was shipped as a real bug (`splitting: false`) until the sample app in `examples/basic-app` surfaced it by actually running a built consumer end-to-end; `test/public-api-shared-identity.test.ts` pins the fix. Splitting emits one or more shared `chunk-*.js`/`.cjs` files alongside the entry bundles — expected, not a packaging mistake.

## Testing

- **Runner:** Vitest — native ESM/TS, fast, Jest-compatible API (Requirement 9.5).
- **Unit tests** (`test/check.test.ts`, `scope.test.ts`, `explain.test.ts`, `enforce.test.ts`, `admin.test.ts`): run against `fixtures/fake-adapter.ts`, an in-memory `DbAdapter` seeded with rows matching the scenario matrix. One test per scenario #1–17 from the blueprint (Requirement 9.1, 9.2).
- **Contract test** (`test/adapters/pg.contract.test.ts`): spins up against a throwaway Postgres (e.g. local Docker or `pg-mem` fallback documented in README) and reruns the same 10 check scenarios through `createPgAdapter`, proving the adapter and the fake agree (Requirement 9.3).
- **Schema-wide tests**: since `accessMap` coverage and `scoped-tables.ts` coverage are app-owned artifacts, the library exports two small test helpers — `assertAllEndpointsMapped(endpoints: string[], accessMap, publicFields)` and `assertAllTablesScoped(tables: string[], scopedTables)` — that an app imports into its own test suite (Requirement 9.4). These are pure functions, exported from `.` alongside the main API.
- **Contract test for public API surface**: a test importing only from the built `dist/` entry point, asserting the expected export list, so an accidental removal fails CI (per library standards table).
- **Express middleware test** (`test/adapters/express.test.ts`): drives `accessMiddleware`'s returned `(req, res, next)` function directly with plain mock objects (no real Express server needed, since it's structurally typed) — asserts an allowed request attaches `req.accessScope` and calls `next()` with no args, a denied/unmapped request calls `next(err)` with a `ForbiddenError`, and a public endpoint calls `next()` without querying the adapter.
- **Coverage**: `@vitest/coverage-v8`, scoped to `src/**/*.ts` excluding pure type files, the re-export-only `index.ts` barrel, and `src/adapters/pg-schema.ts` (dev-time-only, never executed). Thresholds: 85% lines/statements/functions, 80% branches — `npm run test:coverage` fails the command if unmet, so a drop in coverage is visible locally and in CI, not just inferred from the test list.

## Compatibility

- Breaking changes: renaming/removing any export, changing a function's parameter order or required fields, changing `Scope`/`AccessMap`/`TableScopeDeclaration` shape, or changing `scopeWhere`'s SQL semantics for an existing declaration shape.
- Non-breaking: adding a new optional field to `TableScopeDeclaration`, adding a new adapter subpath, adding a new admin function.
- Each breaking change bumps major version and gets a `CHANGELOG.md` entry; deprecated exports keep working one minor version with `@deprecated` + replacement noted in TSDoc before removal.
