# Requirements: access-control

## Introduction

`access-control` is a reusable library that answers one question for any backend app: may this user do this action on this module, in this org, and for which departments? Consumers are any backend service — GraphQL (Apollo or otherwise), REST, RPC — in this repo at root (not a monorepo package) that need role/department-scoped authorization without re-implementing the check logic, the enforcement wiring, or the row-filtering discipline. The library must not assume any particular web/API framework.

The library owns: the seven-table schema, the access check, a framework-agnostic enforcement layer that runs the check for an endpoint from a plain access map, and `scopeWhere`, a helper that builds a mandatory, explicit row filter from a table's declared scoping shape. The enforcement layer is exposed as a plain function (`enforce(accessMap, publicFields, adapter) -> (endpointKey, ctx) => Promise<Scope>`) that any transport can call from whatever "before the handler runs" hook it has (Apollo/`graphql-middleware`, Express middleware, a Fastify hook, a gRPC interceptor, or a plain function call in a handler). An optional, separate adapter for Apollo-style schema wrapping may ship as a thin convenience layer on top of `enforce`, but core logic never depends on it. It does not own a database connection — the app supplies its own adapter — and it does not run any query against a protected table itself; apps write their own repository functions and must pass every one of them through `scopeWhere`.

A standing requirement for this version: the database access layer must be modular and swappable. Core logic (`queries`, `check`, `explain`, `middleware`, `scope`, `admin`) must depend only on a `DbAdapter` interface, never on a specific driver. A Postgres adapter ships as the default, optional implementation; a consumer must be able to supply a different adapter, or a fake, without touching core code.

## Requirements

### Requirement 1: Data model

**User story:** As a consumer, I want the library to own a fixed seven-table schema so that access rules live in one place instead of being reinvented per app.

**Acceptance criteria**
1. WHEN the library's migration is applied THEN it SHALL create exactly `orgs`, `departments`, `modules`, `roles`, `grants`, `assignments`, as defined in `docs/RBAC Blueprint.md` section 2, plus a foreign key reference to an app-owned `users` table (the library does not create `users`).
2. WHEN an `assignments` row has a null `department_id` THEN the library SHALL treat it as whole-org scope, valid only when the role's `is_admin` is true.
3. IF two assignment rows match the same user, role, org, and department THEN the migration SHALL reject the duplicate via `UNIQUE NULLS NOT DISTINCT (user_id, role_id, org_id, department_id)`.

### Requirement 2: Database adapter is modular and swappable

**User story:** As a developer integrating this library, I want to choose or implement my own database adapter so that the library does not force a specific driver, connection pool, or query runner on my app.

**Acceptance criteria**
1. WHEN any core module (`check`, `explain`, `middleware`, `scope`, `admin`, `queries`) executes a query THEN it SHALL do so only through a `DbAdapter` interface exported from the library's public types, never by importing a specific driver package directly.
2. WHEN a consumer constructs anything that needs database access (middleware, admin functions) THEN the library SHALL require an explicit `DbAdapter` instance to be passed in; the library SHALL NOT create, pool, or own a database connection itself.
3. IF no adapter is supplied THEN the library SHALL throw a typed configuration error naming the missing field, rather than silently defaulting to any particular database or connection string.
4. WHEN a Postgres adapter is used THEN the library SHALL ship it as a separate, optional entry point (e.g. `access-control/adapters/pg`) that implements `DbAdapter` using a `pg` `Pool` or `Client` supplied by the consumer; `pg` SHALL be a peer dependency, not a direct dependency of the core package.
5. WHEN a consumer wants to use a different database, or a fake for tests THEN they SHALL be able to implement `DbAdapter` themselves with no changes to core library code.
6. WHEN a `DbAdapter` method is invoked THEN it SHALL accept a parameterized query (SQL text + positional params) and return rows, so core logic remains SQL-dialect-agnostic apart from the Postgres-flavored `uuid` and `text[]` types used in the schema.

### Requirement 3: Access check

**User story:** As an app developer, I want a single function that tells me whether a user may perform an action on a module in an org, and with what scope, so that I don't write ad hoc authorization queries.

**Acceptance criteria**
1. WHEN `check(adapter, { userId, orgId, module, action })` is called and no assignment row matches the user and org THEN the library SHALL return a deny result (no scope).
2. WHEN a matching assignment has a null department and the role `is_admin` THEN the library SHALL return an allow result with whole-org scope (`wholeOrg: true`).
3. WHEN matching assignments have non-null departments and a grant exists for the role/department/module/action THEN the library SHALL return an allow result with a scope listing the matched department ids, unioned across all matching rows.
4. WHEN the requested module key is not registered in `modules` THEN the library SHALL return a deny result.
5. WHEN the requested action is not present in the matched grant's `actions` array THEN the library SHALL return a deny result.

### Requirement 4: Explain

**User story:** As an app developer debugging a denied request, I want to know which rule failed so that I can fix the grant or assignment instead of guessing.

**Acceptance criteria**
1. WHEN `explain` is called with the same inputs as `check` and the result is a deny THEN the library SHALL report one of: no assignment in the org, no grant for the role and department, or action not granted.
2. WHEN `explain` is called and the result would be an allow THEN the library SHALL report the matching scope, matching `check`'s result.

### Requirement 5: Framework-agnostic enforcement keeps access checks out of handlers

**User story:** As an app developer on any framework (GraphQL, REST, RPC), I want one enforcement call that checks access for an endpoint from a declarative map, so that handlers/resolvers contain no access code and a forgotten check is impossible by construction — without the library forcing a specific web framework on me.

**Acceptance criteria**
1. WHEN `enforce(accessMap, publicFields, adapter)` is created THEN it SHALL return a plain async function `(endpointKey, ctx) => Scope` with no dependency on any specific transport, request, or response type.
2. WHEN that function is called with an `endpointKey` found in `accessMap` THEN it SHALL run `check` for `ctx.userId`, `ctx.orgId`, and the mapped `[module, action]`; on deny it SHALL throw a `ForbiddenError`; on allow it SHALL return `{ orgId, wholeOrg, departmentIds }`.
3. WHEN that function is called with an `endpointKey` listed in `publicFields` THEN it SHALL return immediately without running a check (no scope, or an unrestricted marker — defined in design).
4. IF `endpointKey` is in neither `accessMap` nor `publicFields` THEN it SHALL throw `ForbiddenError` (deny by default).
5. WHEN `ctx.orgId` does not match any of the user's assignments THEN enforcement SHALL deny, not fall back to any default org.
6. WHEN a consumer uses Apollo/GraphQL THEN the library MAY provide a thin, separate helper (e.g. `access-control/adapters/apollo`) that wraps schema resolvers and calls the plain `enforce` function per root field; this helper SHALL be optional and SHALL NOT be required to use `enforce` directly from any other framework.
7. WHEN a consumer uses Express, Fastify, a gRPC interceptor, or a plain function call THEN they SHALL be able to call the `enforce`-returned function directly with no GraphQL-specific types in the call signature.
8. WHEN `enforce` is called THEN `ctx` SHALL be a plain object of the library's own `EnforceContext` type (at minimum `{ userId, orgId }`, consumer may pass extra fields), never a framework `Request`/`Response`, Apollo `GraphQLResolveInfo`, or similar transport-specific type; the library SHALL NOT read headers, cookies, or sockets itself — the app extracts `userId`/`orgId` and passes them in.
9. WHEN `enforce` denies or a schema-wide check fails THEN the library SHALL throw its own `ForbiddenError`/`ConfigError` classes, which SHALL NOT extend or require any specific framework's error base (e.g. not `GraphQLError`, not an Express error-handler shape); translating a thrown error into a transport-specific response (GraphQL error, HTTP status, gRPC status code) is the consumer's or an optional adapter's job, not core's.
10. WHEN an app has no row-filtering needs — every endpoint is fully gated by role/department/module alone, with no partial-scope data underneath — THEN the library SHALL offer an optional, ready-to-use HTTP middleware (e.g. `access-control/adapters/express`) that a consumer can mount once (e.g. `app.use(...)`) ahead of all routes, without writing a per-route wrapper around `enforce` themselves.
11. WHEN the HTTP middleware runs THEN it SHALL derive the endpoint key from the request's method and path (e.g. `` `${req.method} ${req.path}` ``) and look it up in `accessMap`/`publicFields` exactly as `enforce` does; a consumer SHALL be able to override key derivation with their own `(req) => string` function for routers whose path templates differ from the matched URL.
12. WHEN the HTTP middleware allows a request THEN it SHALL attach the resulting `Scope` to the request object (e.g. `req.accessScope`) and call `next()`; on deny or an unmapped endpoint it SHALL call `next(err)` with a `ForbiddenError`, never writing an HTTP response itself — translating that into a status code is the consumer's error-handling middleware.
13. WHEN the HTTP middleware needs `userId`/`orgId` THEN it SHALL accept a `(req) => EnforceContext` extractor from the consumer (no default that reads cookies/headers on the consumer's behalf, since their auth/org-header shape is app-specific).

### Requirement 6: Mandatory, explicit row scoping

**User story:** As an app developer, I want row filtering to be required and explicit per table, so that it is impossible to write a query against a protected table without applying the user's scope.

**Acceptance criteria**
1. WHEN a table is declared in `scoped-tables.ts` with `{ org, department }` column names THEN `scopeWhere(scope, declaration, alias, paramOffset)` SHALL return a SQL condition and params such that rows are visible only when the org matches and, for non-whole-org scope, `department_id` is one of `scope.departmentIds`.
2. WHEN a table is declared with only an `org` column THEN `scopeWhere` SHALL filter by org only, granting every user with module access all of that org's rows.
3. WHEN a table is declared as `{}` (no org or department column) THEN `scopeWhere` SHALL return a condition that applies no row filter, relying on the module check alone.
4. WHEN a table declares `nullDepartmentIsShared: true` and a row has a null department THEN `scopeWhere` SHALL make that row visible to any department-scoped user who already has access to the module, in addition to org-wide scope.
5. IF a table does not declare `nullDepartmentIsShared` THEN a row with a null department SHALL be visible only to `wholeOrg` scope and hidden from department-scoped users.
6. WHEN `scope.wholeOrg` is true THEN `scopeWhere` SHALL produce a condition that matches on org alone, regardless of department.
7. WHEN `scopeWhere` builds a condition THEN it SHALL use only column names taken from the table's declaration (compile-time constants), never request input, as part of the SQL string.

### Requirement 7: Admin operations

**User story:** As an app developer building an admin UI, I want plain functions to manage assignments and grants so that I don't write raw SQL for common mutations.

**Acceptance criteria**
1. WHEN an admin function assigns a role THEN it SHALL insert into `assignments`, respecting the uniqueness constraint.
2. WHEN an admin function revokes a role THEN it SHALL delete the matching `assignments` row(s).
3. WHEN an admin function copies assignments from one user to another THEN it SHALL duplicate that user's `assignments` rows for the new user.
4. WHEN an admin function sets a role's grants THEN it SHALL upsert the `grants` row for that role/department/module with the given actions array.

### Requirement 8: No ambient state, no silent fallback

**User story:** As a developer running this library in multiple environments, I want it to behave identically everywhere so that there are no environment-specific surprises.

**Acceptance criteria**
1. WHEN the library runs THEN it SHALL NOT read `process.env`, load `.env` files, call `process.exit`, or write to `console`.
2. WHEN the library needs to log THEN it SHALL accept an injected logger interface defaulting to a no-op, and SHALL NOT log secrets or connection strings.
3. WHEN the library is published THEN it SHALL ship both ESM and CJS builds with type declarations, so that consumers on either module system can `import`/`require` it without a bundler-specific workaround; a consumer SHALL NOT be forced onto a specific Node version, bundler, or module system beyond the `engines` floor stated in `package.json`.

### Requirement 9: Scenario coverage

**User story:** As a maintainer, I want the full scenario matrix in the blueprint covered by automated tests so that regressions are caught.

**Acceptance criteria**
1. WHEN the test suite runs THEN each of the 10 access-check scenarios in `docs/RBAC Blueprint.md` section 6 SHALL have a corresponding automated test using a fake `DbAdapter`.
2. WHEN the test suite runs THEN each of the 7 row-filtering scenarios (#11-17) SHALL have a corresponding automated test of `scopeWhere` and/or an end-to-end `enforce` + repository test.
3. WHEN the test suite runs THEN a Postgres adapter contract test SHALL run the same check scenarios against a throwaway database.
4. WHEN the test suite runs THEN two schema-wide tests SHALL confirm, for a given app's endpoint list: every endpoint is in `accessMap` or `publicFields`, and every protected table has an entry in `scoped-tables.ts`.
5. WHEN the test suite is set up THEN it SHALL use a mainstream, actively maintained test runner with native ESM/TypeScript support (e.g. Vitest), not a bespoke or unmaintained one, so contributors can run tests without unusual tooling knowledge.

### Requirement 10: Configurable table/column mapping for pre-existing schemas

**User story:** As an app developer with existing tables that already hold org/role/department-shaped data under different names, I want to map the library's six core tables to my own table and column names so that I don't have to rename anything in my database to adopt this library.

**Acceptance criteria**
1. WHEN `check`, `explain`, an admin function, or `enforce` is called THEN it SHALL accept an optional `schemaMapping` argument (a `PartialSchemaMapping`) specifying alternate table and column names for any of `orgs`, `departments`, `modules`, `roles`, `grants`, `assignments`.
2. IF `schemaMapping` is omitted THEN the library SHALL use its documented default names (`orgs`, `departments`, `modules`, `roles`, `grants`, `assignments` with their current column names), preserving today's behavior exactly.
3. WHEN a partial `schemaMapping` is given THEN the library SHALL deep-merge it over the defaults, so a consumer only needs to specify the tables/columns that actually differ.
4. WHEN a table or column name is resolved from a `schemaMapping` THEN the library SHALL validate it against a strict identifier allow-list (letters, digits, underscore, not starting with a digit) and reject anything else with a `ConfigError` naming the offending field, before splicing it into any SQL string — mapped names are developer-supplied configuration, never request/user input, but still must never be used to build SQL without validation.
5. WHEN a query runs against a mapped schema THEN the library SHALL alias result columns back to its internal names (e.g. `AS department_id`, `AS is_admin`, `AS actions`) so that `check`/`explain`'s row-parsing logic is identical regardless of the consumer's actual column names.
6. WHEN a consumer has existing tables under different names THEN this mapping SHALL let them adopt the library with zero table/column renames in their own database — an explicit improvement over requiring them to create compatibility views, which the library's documentation discusses as an alternative but does not require.
7. WHEN the Postgres adapter's dev-time migration tooling (`src/adapters/pg-schema.ts`, `drizzle-kit`) is used THEN it SHALL remain scoped to generating a migration for the library's own default-named tables; `schemaMapping` is a runtime query-time concern only and does not change what migration SQL is generated.

## Out of scope

- Per-org custom roles, global super user flag, disabled-user checks, access expiry, action-name validation, and role inheritance (parked per blueprint section 7).
- Org-wide non-admin roles (e.g. a read-only cross-department auditor) — parked, needs a nullable department on `grants`.
- Postgres row-level security — parked in favor of explicit scoped queries.
- Adapters other than Postgres — the `DbAdapter` interface must allow them, but none other ships in this version.
- Connection pooling, retry, or transaction management — owned by the adapter/consumer, not the library.
- Built-in adapters for any specific framework other than the optional thin Apollo helper — REST/Express, Fastify, gRPC, and other GraphQL servers all integrate via the plain `enforce` function without a dedicated helper in this version.
