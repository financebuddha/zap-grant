# zap-grant

Org/department/role access control for backend apps: a plain data model, one
SQL check you can paste into psql, and a framework-agnostic enforcement
function. See `docs/RBAC Blueprint.md` for the full design rationale, and
`docs/Row & Column Security Integration.md` for a worked-example guide to
row-level policies, column-level masking, and column write-permission
checks (sections 8–9 below).

- **Plain code, no magic.** No ORM, no decorators, no generated code.
- **Minimal runtime surface.** Core has zero runtime dependencies. `check`/
  `explain`/the admin functions talk to an `AccessRepository` interface, not
  SQL directly — the shipped implementation is `pg`-backed
  (`zap-grant/adapters/backends/pg`), but any backend can implement the same
  interface.
- **Default deny.** No matching row, no access.
- **No automatic query filtering.** The library returns a decision and a
  scope; your app writes its own `WHERE` clause with it.
- **Export only functions.** No classes, including errors — `ConfigError`,
  `ForbiddenError`, `DuplicateAssignmentError`, `InvalidReferenceError` are
  TypeScript types for real `Error` instances built by a `createXError(...)`
  factory and identified with a matching `isXError(err)` type guard, never a
  class to `new` or `instanceof`-check.

## Install

`zap-grant` is not on the npm registry yet; publication is pending. Until it
is, install a tagged release straight from GitHub. npm builds `dist/` from
source during the install (the package's `prepare` script):

```sh
npm install github:financebuddha/zap-grant#v0.1.0 pg
```

Requirements: Node.js 20 or later, and PostgreSQL 15 or later (the schema uses
`UNIQUE NULLS NOT DISTINCT`). `pg` 8 or later is an optional peer dependency,
needed only for the Postgres adapter (`zap-grant/adapters/backends/pg`).

The package has three entry points: `zap-grant` (the functions and types),
`zap-grant/adapters/backends/pg` (the Postgres adapter and SQL generators) and
`zap-grant/testing` (coverage assertions for your own test suite). Each ships
as ESM and CommonJS with type declarations.

## Branches

Code flows `dev` → `staging` → `main`, always by pull request:

- **`dev`** receives work. Clone this branch to build, test or contribute, and open pull requests against it.
- **`staging`** receives pull requests only from `dev`. It is where changes are reviewed and approved before a
  release; nothing is published from it.
- **`main`** (the default branch) receives pull requests only from `staging`. A merge into `main` starts a release
  (see "Releasing"). Until the first release, `main` holds only this README and the license files (`LICENSE`,
  `NOTICE`, `SECURITY.md`).

Promotion pull requests (`dev` → `staging`, `staging` → `main`) use merge commits. Releases are tags (`v0.1.0`), so
the install command above does not depend on which branch holds the code. Links in this README to `docs/`,
`specs/`, `src/` and `examples/` resolve on `dev`.

## Wiring up a new project

Six steps end-to-end — this is the whole integration surface, there's
nothing else to configure:

1. **Install** (above).
2. **Apply the schema** — run `migrations/0000_init.sql` against your
   database once. If you already have tables under different names, don't
   rename anything — pass a `schemaMapping` instead (see "Pre-existing
   tables?" below).
3. **Construct one adapter at startup** — `createPgAdapter(pool)`. Do this
   once and inject the result everywhere; it's not meant to be constructed
   per request. Already have a `pg.Pool` elsewhere in your app? Reuse it —
   the adapter doesn't open its own connection or care what else uses the
   same pool.
4. **Populate your data** — roles, grants, assignments, via direct inserts or
   the admin functions (`assignRole`, `setGrants`, `revokeRole`, `copyAssignments`).
5. **Define once**: an `accessMap` (which endpoint needs which
   `[module, action]`) and `publicFields` (which ones skip the check).
6. **Call `enforce(...)` per request** with your adapter, the map, and the
   caller's `{ userId, orgId }`. Throws `ForbiddenError` on deny; returns a
   `Scope` on allow — feed it to `scopeWhere()` for row-level filtering.

Steps 2 and 4 are deliberately left manual: this library never touches your
database schema or data without you explicitly running something yourself
(see the design principles at the top).

## Quickstart

### 1. Construct the adapter

Create your own `users` table first, then run `migrations/0000_init.sql`
against your database. It creates `orgs`, `departments`, `modules`, `roles`,
`grants`, and `assignments` (including the `assignments.user_id` foreign key
to your `users(id)`). Apply any further files under `migrations/` in filename
order if more are added later.

The SQL in `migrations/` is generated from `src/adapters/backends/pg-schema.ts` via
[Drizzle](https://orm.drizzle.team)'s schema-as-code + `drizzle-kit generate`
— but that's a dev-time-only concern for maintaining this library. Nothing
here runs Drizzle at request time, and `drizzle-orm`/`drizzle-kit` are not
runtime or peer dependencies; the adapter's SQL stays hand-written raw SQL,
per this library's "plain SQL you can paste into psql" principle.

```ts
import { Pool } from 'pg';
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const repository = createPgAdapter(pool);
```

Any backend works if it implements `AccessRepository` — see
`src/engine/repository.ts`'s JSDoc, or `pg.ts` as a reference implementation.
`pg.ts` is run against a shared behavioral contract test
(`test/adapters/repository.contract.ts`), so a new adapter can be verified
the same way.

### 2. Check access directly

```ts
import { check } from 'zap-grant';

const result = await check(repository, {
  userId,
  orgId,
  module: 'sales',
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
"before the handler runs" hook (an HTTP middleware, a resolver wrapper, an
RPC interceptor, or directly in a handler).

```ts
import { enforce, type AccessMap } from 'zap-grant';

const accessMap: AccessMap = {
  'Query.salesReports': ['sales', 'read'],
  'Mutation.updateAccount': ['sales', 'update'],
};
const publicFields = ['Query.health'];

const enforceAccess = enforce(accessMap, publicFields, repository);

// anywhere, for any endpoint key:
const scope = await enforceAccess('Query.salesReports', { userId, orgId });
// throws ForbiddenError on deny; returns a Scope on allow, or null for a publicFields entry
```

### 4. Filter rows with the returned scope

The library never rewrites your queries. Declare how each protected table is
scoped, and build the row filter with `scopeWhere`:

```ts
import { scopeWhere } from 'zap-grant';

const scopedTables = {
  sales_reports: { org: 'org_id', department: 'department_id' },
  org_settings: { org: 'org_id' },
  country_codes: {}, // shared reference data, no filter
  announcements: { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
};

if (scope) {
  const w = scopeWhere(scope, scopedTables.sales_reports, 'r', 1);
  await db.query(`SELECT * FROM sales_reports r WHERE ${w.sql}`, w.params);
}
```

`scopeWhere` fails closed: a table with a department column must also declare
its org column. `{ department: 'department_id' }` on its own throws a
`ConfigError` rather than returning an unfiltered `TRUE`. Only `{}` means
"no filter".

Declarations often come from untyped config, so `scopeWhere` also throws a
`ConfigError` naming the field when the alias or a column name is not a plain
identifier (`/^[a-zA-Z_][a-zA-Z0-9_]*$/`), when `nullDepartmentIsShared` is set
but is not a boolean (a string `"false"` would otherwise read as true), or when
`paramOffset` is not a positive integer.

### 5. Admin operations

```ts
import { assignRole, revokeRole, copyAssignments, setGrants } from 'zap-grant';

await assignRole(repository, { userId, roleId, orgId, departmentId });
await setGrants(repository, { roleId, departmentId, moduleId, actions: ['read', 'update'] });
```

These are plain functions — the library doesn't expose them as endpoints for
you. Wire one up like any other route, gated by the same `accessMap` as
everything else:

```ts
app.post('/admin/assignments', guard, async (req, res) => {
  await assignRole(repository, req.body);
  res.status(201).json({ assigned: true });
});
```

`'POST /admin/assignments'` just needs an entry in your `accessMap` like any
other endpoint — a whole-org admin role (`isAdmin: true`, `departmentId:
null`) can gate it without a dedicated "admin" module.

`createPgAdminRepository(pool)` covers the admin-backoffice half this
library's own `AccessRepository` doesn't — listing/creating roles,
departments, modules, users, orgs, and joined assignment/grant views for an
admin UI. `syncUsers(admin, externalUsers)` upserts a batch of users from an
external identity provider (your auth or SSO provider) — fetching them is
necessarily provider-specific and stays your own code; this is just the
"loop and upsert" boilerplate that's otherwise identical across apps.

```ts
import { createPgAdminRepository } from 'zap-grant/adapters/backends/pg';
import { syncUsers } from 'zap-grant';

const admin = createPgAdminRepository(pool);
const roles = await admin.listRoles();

const providerUsers = await fetchFromYourIdentityProvider(orgId); // your own code
await syncUsers(admin, providerUsers.map((u) => ({ id: u.id, email: u.email, name: u.name })));
```

### 6. Schema-wide coverage checks

Catch an endpoint or table that was never wired up, in your own test suite:

```ts
import { assertAllEndpointsMapped, assertAllTablesScoped } from 'zap-grant/testing';

assertAllEndpointsMapped(allEndpointKeys, accessMap, publicFields);
assertAllTablesScoped(allProtectedTableNames, scopedTables);
```

### 7. Pre-existing tables? Map them instead of renaming anything

If you already have tables for orgs/departments/modules/roles/grants/assignments/users
under different names, pass a `schemaMapping` when constructing the adapter —
only the tables/columns that actually differ need to be given, the rest fall
back to the defaults. This is set once at construction, not threaded through
every `check`/`explain`/`enforce` call:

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

Every mapped table/column name is validated against a strict identifier
allow-list (letters, digits, underscore, not starting with a digit) before
it's ever spliced into SQL — an invalid one throws `ConfigError` naming the
field, rather than silently building bad SQL. This is a runtime, query-time
mapping only; it has no effect on `src/adapters/backends/pg-schema.ts`/
`drizzle-kit`'s migration generation, which always targets the library's own
default-named tables — if you're using `schemaMapping` for pre-existing
tables, you don't need that migration at all.

#### Extra required columns and non-default uniqueness

`upsertOrg`/`createRole`/`createDepartment`/`createModule` only read/write
the minimal columns this library's own concept needs by default (`id`/
`name`/`key`, plus `isAdmin` for roles), with a single-column `ON CONFLICT`
on the name/key column. If your table has its own required business
columns, or role/department names unique *per org* rather than globally,
pass `extraColumns` and (for `createRole`/`createDepartment`) a
`conflictTarget` matching your real unique constraint:

```ts
const admin = createPgAdminRepository(pool, { orgs: { table: 'orgs' } });

await admin.upsertOrg(orgId, 'Acme', { org_code: 'ACME' }); // orgs.org_code is NOT NULL

await admin.createDepartment(
  'Marketing',
  { org_id: orgId, dept_code: 'MKT' },
  { conflictTarget: ['org_id', 'dept_code'] } // composite unique, not a single column on name
);

await admin.createRole(
  'manager',
  false,
  { org_id: orgId },
  { conflictTarget: ['org_id', 'name'] } // role names unique per-org, not globally
);
```

`extraColumns` keys and `conflictTarget` entries are validated against the
same identifier allow-list — an invalid one throws `ConfigError` naming the
field. Omitting both arguments behaves exactly as before.

#### Tables in a non-`public` schema

Pass `schema` on `schemaMapping` to point every generated query at a
non-default Postgres schema — this is the supported way to target a custom
schema; the library does not read or require `search_path` at all:

```ts
const schemaMapping = { schema: 'zg_core' };
const repository = createPgAdapter(pool, schemaMapping);
// every query is schema-qualified: "zg_core"."assignments", "zg_core"."roles", etc.
```

Avoid relying on `search_path` instead: setting it via
`pool.on('connect', client => client.query('SET search_path...'))` races —
the pool can hand the freshly connected client to the next `.query()` call
before that `SET` necessarily finishes, which can surface as a
"client already executing a query" error under load. `schema` has no such
race, since it's spliced directly into each generated statement.

`schema` also flows into `toRowPolicyCoreMapping(schemaMapping)` automatically
(see section 8), so a custom schema is configured once, not once per
subsystem. An explicit `opts.schema` passed to `toRowPolicyCoreMapping`
still overrides it when both are given.

#### Loading `schemaMapping` from a JSON file

`loadSchemaMappingFromFile(path)` reads and validates a `PartialSchemaMapping`
from a JSON file you point it at explicitly — it never scans the filesystem
or looks for a conventional filename:

```ts
import { loadSchemaMappingFromFile } from 'zap-grant';

const schemaMapping = loadSchemaMappingFromFile('./zapgrant.schema.json');
const repository = createPgAdapter(pool, schemaMapping);
```

```json
// zapgrant.schema.json
{ "schema": "zg_core", "orgs": { "table": "organizations" } }
```

Any table/column omitted from the file falls back to its default
individually, exactly like passing a `PartialSchemaMapping` object inline. A
missing file, malformed JSON, or an invalid identifier anywhere in the file
throws `ConfigError` naming the path.

### 8. Row-level policies (Postgres RLS, experimental)

In addition to app-applied `scopeWhere()`, `zap-grant` can generate
Postgres RLS setup so reads are filtered by the database (default deny,
no per-query app changes). Admin-defined policies are stored as data (no DDL
per policy change). Current implementation is **read-only (`SELECT`)** and
Postgres-only.

```ts
import {
  generateRowPolicyBaseSql,
  generateRowPolicyTableSql,
  createIdentityAwarePool,
  withCallerIdentity,
  createRowPolicy,
} from 'zap-grant';
import { createPgRowPolicyRepository } from 'zap-grant/adapters/backends/pg';

// 1) One-time (review & apply generated SQL yourself): shared objects + per-table RLS
// Rollout safety: seed row policies matching current access BEFORE applying this on a
// live table — default deny means zero matching policies = zero rows for everyone.
await pool.query(generateRowPolicyBaseSql().sql);
await pool.query(generateRowPolicyTableSql({ table: 'sales_reports' }).sql);

// 2) Manage policies as data (no DDL)
const policyRepo = createPgRowPolicyRepository(pool);
await createRowPolicy(policyRepo, {
  tableName: 'sales_reports',
  roleId,
  orgId,
  constraints: { region_code: ['X'] }, // column -> allowed values
});

// 3) Wrap the pool once at startup — every existing pool.query(...) call
// elsewhere in the app keeps working completely unchanged.
const pool = createIdentityAwarePool(rawPgPool);

// Bind caller identity once per request (or other logical unit of work).
// A query run with no enclosing withCallerIdentity passes through unchanged.
app.use((req, res, next) => {
  withCallerIdentity({ userId: req.user.id, orgId: req.user.orgId }, () => next()).catch(next);
});

// ...anywhere else in the app, no call-site changes at all:
const { rows } = await pool.query('SELECT * FROM sales_reports');
// rows are filtered by matching policies; no identity / no match => zero rows
```

For code that wants an explicit client/transaction handle instead (e.g. an
isolated script rather than a whole app), `setRowPolicyIdentity(client, {
userId, orgId })` and `withRowPolicyIdentity(pool, { userId, orgId }, work)`
are also exported — `work` receives the `client` directly, so call sites
using this form do need to run through it explicitly, unlike
`createIdentityAwarePool`/`withCallerIdentity` above.

**Transactions:** `createIdentityAwarePool` runs each `pool.query(...)` in its
own transaction (that is how the identity reaches the database), so several
queries issued through it are **not** atomic together, and a client obtained
with `pool.connect()` is not identity-bound. For work that must commit or roll
back as one unit, hold one connection with `withRowPolicyIdentity` (needs an
`orgId`) or `withCallerTransaction` (below; `orgId` optional).

Notes: generated base SQL can be configured for core `assignments` schema/mapping
and session GUC names — use `toRowPolicyCoreMapping(schemaMapping)` if you already
pass a custom `schemaMapping` to `createPgAdapter`, rather than configuring it twice;
policy identifiers are validated. **Privileges/threat model:** the
evaluation function runs as invoker by default, so the querying role needs read access to
the policy table and core assignment data it consults; grant least privilege. The app role
should be `NOBYPASSRLS` and must not have unintended direct access paths that bypass RLS.
Superusers/table owners/bypass roles can bypass RLS by Postgres rules. See
`specs/row-level-policies/integration.md` for details and evolving semantics.

### 9. Column-level masking (Postgres shared view, experimental)

Restricts *which columns* a role can see, independent of row-level policies
(which restrict *which rows*). A single generated view per table
(`<table>_secured`) masks non-exempt columns to `NULL` unless a matching
admin-defined column policy grants the caller's role visibility — admin
changes are plain data writes, no DDL, same model as row-level policies.
Masking is `NULL`-based, not column omission (a masked column is present in
the result with a `NULL` value) — see `specs/column-level-security/requirements.md`
for why true per-caller omission isn't offered (it would need a separate
view per role, regenerated by a developer on every permission change). The
base table is never modified; application code points queries at the view.

```ts
import {
  generateColumnPolicyBaseSql,
  generateColumnMaskViewSql,
  createColumnPolicy,
} from 'zap-grant';
import { createPgColumnPolicyRepository } from 'zap-grant/adapters/backends/pg';

// 1) One-time (review & apply generated SQL yourself): shared objects + masked view
// Rollout safety: seed column policies matching current visibility BEFORE pointing app
// queries at the view — a column with zero matching policies is NULL for everyone.
await pool.query(generateColumnPolicyBaseSql().sql);
await pool.query(
  generateColumnMaskViewSql({
    table: 'accounts',
    columns: ['id', 'org_id', 'region_code', 'ssn'],
    exemptColumns: ['id', 'org_id'], // never masked, e.g. primary/foreign keys
  }).sql
);

// 2) Manage column permissions as data (no DDL)
const columnPolicyRepo = createPgColumnPolicyRepository(pool);
await createColumnPolicy(columnPolicyRepo, {
  tableName: 'accounts',
  columnName: 'region_code',
  roleId,
  orgId,
});

// 3) Query the view with the same identity binding already set up for
// row-level policies (createIdentityAwarePool/withCallerIdentity, or
// withRowPolicyIdentity) — no second identity mechanism.
await withCallerIdentity({ userId, orgId }, async () => {
  const { rows } = await pool.query('SELECT * FROM accounts_secured');
  // region_code is NULL unless a matching column policy grants visibility;
  // ssn stays NULL for everyone until a policy for it is created; id/org_id
  // are always real values (exempt). If the base table also has an active
  // row-level policy, row filtering applies too (security_invoker = true).
});
```

Notes: **Privileges/threat model:** `zg_column_visible` runs as invoker by default, so the
querying role needs read access to column-policy and core assignment data; grant least
privilege. Query the secured view with an app role that cannot bypass protections via
direct base-table access or privileged roles (superusers/owners/bypass roles are outside
the app threat model). See `specs/column-level-security/requirements.md`,
`specs/column-level-security/design.md`, and `specs/column-level-security/progress.md`
for details and evolving semantics.

**One location, every column-policy call site:** `generateColumnPolicyBaseSql`,
`generateColumnMaskViewSql`, `assertColumnsWritable`, and
`createPgColumnPolicyRepository` each take their own `schema`/`policySchema`
option independently — easy to set it at one call site and forget another
when column-policy objects live in a non-`public` schema. Construct a
`ColumnPolicyLocation` once and pass it to all four instead:

```ts
import {
  generateColumnPolicyBaseSql,
  generateColumnMaskViewSql,
  assertColumnsWritable,
  type ColumnPolicyLocation,
} from 'zap-grant';
import { createPgColumnPolicyRepository } from 'zap-grant/adapters/backends/pg';

const location: ColumnPolicyLocation = { schema: 'zg_sec' };

await pool.query(generateColumnPolicyBaseSql({ location }).sql);
await pool.query(generateColumnMaskViewSql({ table: 'widgets', columns: [...], location }).sql);

const columnPolicyRepo = createPgColumnPolicyRepository(pool, { location });
await assertColumnsWritable(db, { tableName: 'widgets', columns: ['secret'] }, { location });
```

An explicit `schema`/`policySchema`/`policyTable` passed directly to any of
these functions still wins over the matching `location` field — `location`
is additive sugar, not a silent override.

**View in a separate schema from the base table:** `schema` on
`generateColumnMaskViewSql` qualifies the base table (`FROM`); `viewSchema`
(defaults to `schema`) independently qualifies the view's own location —
set it to put masked views in a separate, more-restricted schema from the
tables they read, without the view qualifier having to match the table's:

```ts
await pool.query(
  generateColumnMaskViewSql({
    schema: 'biz',
    viewSchema: 'biz_read', // view created here, reading from biz.widgets
    table: 'widgets',
    columns: ['id', 'org_id', 'secret'],
    exemptColumns: ['id', 'org_id'],
  }).sql
);
// -> CREATE VIEW "biz_read"."widgets_secured" ... FROM "biz"."widgets";
```

**Write permission check** (`specs/column-level-crud/`): `canWrite` on a
column policy is checked, not enforced by a generated write surface — call
`assertColumnsWritable` immediately before your own ordinary `INSERT`/
`UPDATE`, passing exactly the columns that statement sets. There is no
second write path to bypass, and no new behavior around defaults,
`RETURNING`, or `ON CONFLICT` — Postgres handles your unmodified statement
exactly as it always has.

```ts
import { assertColumnsWritable } from 'zap-grant';

await withCallerIdentity({ userId, orgId }, async () => {
  await assertColumnsWritable(pool, { tableName: 'accounts', columns: ['region_code'] });
  // throws ForbiddenError naming the denied column(s) if not writable; otherwise:
  await pool.query('UPDATE accounts SET region_code = $1 WHERE id = $2', [value, id]);

  // optional: read the row back through the masked view for a masked result
  const { rows } = await pool.query('SELECT * FROM accounts_secured WHERE id = $1', [id]);
});
```

(An earlier `INSTEAD OF` trigger design that wrote through `<table>_secured`
directly was implemented, found to have confirmed data-loss and `RETURNING`
bugs, and discarded — see `specs/column-level-crud/requirements.md`'s
"Status" section.)

### 10. Module field catalog (bridging modules to RLS/CLSV, experimental)

Row-level policies and column-level masking are always table/column-based
— but the base access-control model's `modules` are an admin-facing
abstraction with no fixed shape in the database (one module can span
several tables, each with several columns). This bridges the two: a
developer registers, once in reviewed code, a mapping from
`(moduleKey, fieldKey)` to the real `(tableName, columnName)` it lives on.
Admin-facing grant functions built on top accept only `moduleKey`/
`fieldKey` — human-chosen names — and never a table or column name, at any
point, in any request or response.

```ts
import {
  createModuleFieldCatalog,
  grantModuleColumnAccess,
  grantModuleRowConstraint,
  grantModuleScope,
} from 'zap-grant';

// Once, at startup, in your own reviewed code — never from a request handler:
const catalog = createModuleFieldCatalog([
  { moduleKey: 'email_management', fieldKey: 'name', tableName: 'contacts', columnName: 'name' },
  { moduleKey: 'email_management', fieldKey: 'surname', tableName: 'contacts', columnName: 'surname' },
  { moduleKey: 'email_management', fieldKey: 'age', tableName: 'profiles', columnName: 'age' },
  { moduleKey: 'email_management', fieldKey: 'profession', tableName: 'profiles', columnName: 'profession' },
]);

// Admin-facing code only ever sees moduleKey/fieldKey — never 'contacts'/'profiles':
await grantModuleColumnAccess(catalog, columnPolicyRepo, {
  moduleKey: 'email_management', fieldKey: 'age', roleId, orgId, canRead: true,
});

await grantModuleRowConstraint(catalog, rowPolicyRepo, {
  moduleKey: 'email_management',
  fields: [{ fieldKey: 'age', allowedValues: [30, 40, 50] }],
  roleId, orgId,
});

// Scopes a role to an org/department across every table the module spans,
// in one call — creates one dimension-only row policy per distinct table
// (here: one for `contacts`, one for `profiles`) without the caller ever
// knowing there were two:
await grantModuleScope(catalog, rowPolicyRepo, { moduleKey: 'email_management', roleId, orgId, departmentId });
```

Any registered field can be used for a column grant, a row constraint,
both, or neither — registering it only makes it *eligible*, never
*subject to*, either mechanism; RLS/CLSV adoption per field stays entirely
optional. The catalog is a plain in-process object (not a database table),
which is what makes "never admin-writable" an actual guarantee rather than
a convention.

`createModuleFieldCatalog` above is the in-code option: entries live in
reviewed application code, loaded once at startup. If you'd rather manage
entries through an admin UI the same way roles/grants/policies already are,
use the persisted option instead — a `module_field_catalog` table, a
`ModuleFieldCatalogRepository` with a Postgres implementation, and
`loadModuleFieldCatalog` to build the identical `ModuleFieldCatalog` shape
from it:

```ts
import { createModuleFieldCatalogEntry, loadModuleFieldCatalog } from 'zap-grant';
import { createPgModuleFieldCatalogRepository } from 'zap-grant/adapters/backends/pg';

const repository = createPgModuleFieldCatalogRepository(pool);

await createModuleFieldCatalogEntry(repository, {
  moduleKey: 'email_management',
  fieldKey: 'age',
  tableName: 'profiles',
  columnName: 'age',
});

// A one-shot, synchronous snapshot — same resolve/listFields/tablesForModule
// shape as createModuleFieldCatalog. Does not reflect later writes; call
// again to see updates.
const catalog = await loadModuleFieldCatalog(repository);
```

See `specs/module-field-catalog-ddl/` for the persisted option's table DDL.

If you're not using the library's own Drizzle-managed migrations (e.g. a
custom schema/table name), `generateModuleFieldCatalogBaseSql` generates the
catalog table's DDL — matching `PersistedModuleFieldCatalogEntry`
field-by-field — the same way `generateRowPolicyBaseSql`/
`generateColumnPolicyBaseSql` generate the other two policy subsystems'
base tables:

```ts
import { generateModuleFieldCatalogBaseSql } from 'zap-grant';

const { sql } = generateModuleFieldCatalogBaseSql({ schema: 'zg_sec' });
// review, then apply as your own migration — never executed by the library
```

Like the row/column-policy generators, this never executes anything — it
only returns SQL text for you to review and apply.

### 11. Created/updated metadata (`created_at`/`updated_at`/`created_by`/`updated_by`)

Every table this library owns (`orgs`/`departments`/`modules`/`roles`/
`grants`/`assignments`/`role_parents`/`module_field_catalog`, plus
`row_policies`/`column_policies`) carries `created_at`/`updated_at`
timestamps and `created_by`/`updated_by` caller-id columns, populated
entirely by the database — no function signature changes anywhere.
Timestamps are always correct, with zero setup. Caller ids need nothing
beyond what you've likely already adopted for row-level policies: wrap the
write in `withCallerIdentity` (or `withRowPolicyIdentity`), the same call
you already make there.

```ts
import { withCallerIdentity } from 'zap-grant';

await withCallerIdentity({ userId, orgId }, async () => {
  await assignRole(repository, { userId: newUserId, roleId, orgId, departmentId });
  // the new assignments row's created_by/updated_by are now userId — no other code change.
});
```

**No organization? No problem.** Only `userId` is needed for the audit
columns; `orgId` is optional in `withCallerIdentity`, `setCallerIdentity` and
`withCallerTransaction` (row-level policies are the only feature that needs
it, and fail closed without it). For an admin API that has a caller but no
organization, and wants several writes to commit or roll back together:

```ts
import { assignRole, withCallerTransaction } from 'zap-grant';
import { createPgAdapter, createPgAdminRepository } from 'zap-grant/adapters/backends/pg';

await withCallerTransaction(pool, { userId }, async (client) => {
  const admin = createPgAdminRepository(client); // both bound to this one transaction
  const access = createPgAdapter(client);
  const role = await admin.createRole('Auditor', false); // created_by/updated_by = userId
  await assignRole(access, { userId: memberId, roleId: role.id, orgId, departmentId }); // all or nothing
});
```

`withCallerTransaction` opens one transaction on one connection, binds the
caller, commits on success and rolls back on error. If the ROLLBACK itself
fails, the connection is destroyed (`release(err)`) instead of being returned
to the pool, so one caller's identity can never reach the next. If you already
manage the transaction yourself, call `setCallerIdentity(client, { userId })`
right after `BEGIN`.

A write made with no identity bound (no enclosing `withCallerIdentity`)
still gets correct `created_at`/`updated_at`; `created_by`/`updated_by`
are simply `NULL` — never an error, never a required refactor.

**Reading the metadata back, and newest-first lists.** Every `list*` method on
the admin repository (`listRoles`, `listDepartments`, `listModules`,
`listUsers`, `listOrgs`, `listAssignments`, `listGrants`) takes
`{ extraColumns?, orderBy? }`. `AUDIT_COLUMNS` names the four metadata columns;
they come back under each row's `extra`, keyed by column name. `orderBy` sorts
by a column of the list's own table; the list's usual order still breaks ties
and rows with a null in that column come last. Without options nothing changes.

```ts
import { AUDIT_COLUMNS } from 'zap-grant';

const grants = await admin.listGrants({
  extraColumns: [...AUDIT_COLUMNS],
  orderBy: { column: 'created_at', direction: 'desc' }, // newest first
});
grants[0].extra?.created_at; // Date
```

The column must exist on the listed table (an app-owned `users` table without
`created_at` would make `listUsers({ orderBy: { column: 'created_at' } })` fail
with Postgres's own "column does not exist"); names are validated as
identifiers (`ConfigError` otherwise). `created_at`/`created_by` are
immutable even against an `UPDATE` that explicitly tries to change them.

### 12. Remove, rename, deactivate and org-scoped grants (admin UIs)

Five things an admin backoffice needs beyond `assignRole`/`setGrants`. All are
plain functions, and everything that touches a new column is **opt-in**, so
upgrading changes nothing until you use it.

```ts
import {
  removeGrant,
  setGrants,
  setGrantActive,
  setAssignmentActive,
  setUserAssignmentsActive,
  updateRole,
  updateDepartment,
  ADMIN_UI_SCHEMA_MAPPING,
} from 'zap-grant';
import { createPgAdapter, createPgAdminRepository } from 'zap-grant/adapters/backends/pg';

// Opt in once, on both adapters, after applying migrations/0003_admin_ui_gaps.sql
const repository = createPgAdapter(pool, ADMIN_UI_SCHEMA_MAPPING);
const admin = createPgAdminRepository(pool, ADMIN_UI_SCHEMA_MAPPING);

// Delete a grant row (true if it existed). setGrants with [] keeps an empty row instead.
await removeGrant(repository, { roleId, departmentId, moduleId });

// Rename in place: assignments, grants and inheritance keep pointing at the same id.
await updateRole(admin, { id: roleId, name: 'Regional head' });       // AdminRole | null
await updateDepartment(admin, { id: departmentId, name: 'Growth' });  // AdminDepartment | null

// Switch access off and on without deleting it (needs the `active` mapping).
await setAssignmentActive(repository, { userId, roleId, orgId, departmentId, active: false });
await setUserAssignmentsActive(repository, { userId, orgId, active: false }); // "deactivate a user"; returns a count
await setGrantActive(repository, { roleId, departmentId, moduleId, active: false });

// A grant for one org only (needs the `grants.orgId` mapping).
await setGrants(repository, { roleId, departmentId, moduleId, actions: ['read'], orgId });

// Read extra columns back from any list call.
const modules = await admin.listModules({ extraColumns: ['display_name'] });
modules[0]?.extra?.display_name;
```

How the pieces behave:

- **Inactive assignments** are ignored by `check`, `explain`, the generated
  row-policy and column-policy SQL, and `copyAssignments` (it copies only active
  source rows). `assignRole` on an inactive assignment throws
  `DuplicateAssignmentError`: re-activate it instead.
- **Inactive grants** contribute no actions but still count as the role's own
  grant, so they block inheritance from a parent. `explain` reports
  `action_not_granted`. `setGrants` on an existing grant leaves `active` alone.
- **Org-scoped grants:** for a role in org `O`, an org-specific grant for `O`
  *replaces* the org-less grant for the same role, department and module (it is
  not a union). Org-less grants still apply in every other org. Without an
  `orgId`, `removeGrant` and `setGrantActive` target the org-less row.
  A missing org throws `InvalidReferenceError` with field `orgId`.
- **Renames:** a name clash throws `DuplicateNameError` (`entity`, `duplicateName`);
  `updateRole` with `isAdmin: true` on a role that has parents throws `ConfigError`.
- **`extraColumns`** names are checked against the same identifier allow-list as
  every other mapped name (`ConfigError` naming the field). Omit the argument and
  rows have exactly the old shape, with no `extra` key.

If you use a function without its mapping field (`setGrantActive` without
`grants.active`, an `orgId` without `grants.orgId`), it throws `ConfigError`
naming `schemaMapping.<field>`. Without the mapping, no generated SQL mentions
the new columns, so a database that never applied the migration keeps working.
Map only what you need, e.g. `{ assignments: { active: 'is_enabled' } }`, or
spread `ADMIN_UI_SCHEMA_MAPPING` and override.

**Migration `0003_admin_ui_gaps.sql`** (re-runnable) adds `assignments.active`,
`grants.active` (both `boolean NOT NULL DEFAULT true`) and a nullable
`grants.org_id` referencing `orgs`. Existing rows become active and org-less, so
every existing result is unchanged. One step is not purely additive: **`grants`'
primary key `(role_id, department_id, module_id)` is replaced by a unique
constraint over those columns plus `org_id`, `NULLS NOT DISTINCT`** (Postgres
15+, which the `assignments` constraint already needs), because a primary key
cannot contain a nullable column. Your own tables (for example with TEXT ids)
need the equivalent change; use `migrations/0003_admin_ui_gaps.sql` as the reference.

### 13. User row policies (per-user RLS from your own mapping table, experimental)

Row-level policies (§8) decide visibility by **role**. User row policies decide it per **user**, from a mapping table you
already own — e.g. `account_assignments(user_id, region_code)` saying which regions each person looks after. A policy
is data: it names the protected table, the column to compare, and where a user's allowed values live. Creating or
changing one never needs DDL; Postgres RLS enforces it against the user id bound by `withCallerIdentity` /
`setCallerIdentity` (no `orgId` needed).

```ts
import {
  generateUserRowPolicyBaseSql,
  generateUserRowPolicyTableSql,
  createUserRowPolicy,
  withCallerIdentity,
  createIdentityAwarePool,
} from 'zap-grant';
import { createPgUserRowPolicyRepository } from 'zap-grant/adapters/backends/pg';

// 1) Once per database, and once per protected table: review, then apply in a migration.
generateUserRowPolicyBaseSql({ schema: 'crm' }).sql;
generateUserRowPolicyTableSql({ schema: 'crm', table: 'accounts', policySchema: 'crm' }).sql;

// 2) Policies are data (an admin page can call these at runtime).
const repo = createPgUserRowPolicyRepository(pool, { schema: 'crm' });
await createUserRowPolicy(repo, {
  table: { schema: 'crm', name: 'accounts' },
  targetColumn: 'region_code',
  support: { schema: 'crm', table: 'account_assignments', userColumn: 'user_id', valueColumn: 'region_code' },
  whenNoRecord: 'deny', // a user with no assignment sees nothing ('allow': sees everything)
});

// 3) Bind the caller per request; queries are filtered by the database.
const appPool = createIdentityAwarePool(rawPool);
await withCallerIdentity({ userId }, () => appPool.query('SELECT * FROM crm.accounts'));
```

**What a user sees**, per policy:

| Situation | Result |
|---|---|
| The support table has values for the user | only rows whose `targetColumn` is one of them (a NULL column never matches) |
| No record (no rows, empty array, only NULLs, dangling junction) | `whenNoRecord`: `'deny'` (default) → nothing, `'allow'` → not restricted |
| No / malformed user id bound | `whenNoIdentity`: `'deny'` (default) → nothing, `'allow'` → not restricted |
| The user has an active assignment to a role in `bypassRoleIds` | not restricted |
| Several active policies on one table | every one must allow the row (AND); inactive policies restrict nothing |

**Support table shapes** — any cardinality, stored the way you already store it:

| Shape | Declare |
|---|---|
| Pair rows (`user_id`, `value`) — 1:1, 1:N, N:1, N:N | defaults |
| Array of values per user (`text[]` or `jsonb` array) | `valueKind: 'array'` |
| Array of users per value (`uuid[]` or `jsonb` array) | `userKind: 'array'` |
| user → group → values (`user_teams` + `team_regions`) | `junction: { table, userColumn, keyColumn }` + `support.keyColumn` |
| Only some support rows count | `support.scope: { column, value }` |

Saving a policy checks every table/column against the catalog (`InvalidReferenceError` for a missing one or a kind that
does not match the column), that compared columns are text-like, `uuid`, integers, `numeric` or `boolean`
(`ConfigError` otherwise), and that no support/junction table is itself protected (no recursive evaluation).
`listUserRowPolicies` reports `enforced: false` until the table SQL has been applied. `userRowWhere(repo, { userId,
schema, table }, alias, paramOffset)` returns the same decision as a WHERE fragment for queries outside RLS (the
repository must be built on a **pool**).

**Generated table SQL options:** `includeWrites` (default `true`) filters writes too — `UPDATE` / `DELETE` reach only
visible rows and writes producing invisible rows are rejected; `false` makes a reads-only policy (see the warning
below). `standalone` (default `true`) adds a permissive allow-all policy — set it `false` when the table already has
permissive policies (e.g. §8 role policies) that the user row policy should narrow. The user row policy is always
`RESTRICTIVE`: it never widens access. Its decision is computed once per statement, not per row.

**Read before enabling:**

- **Role separation.** Owners, superusers and `BYPASSRLS` roles are never filtered. The app must connect as a non-owner
  role with `SELECT` on the protected table, each support/junction table, the policy table, and (for `bypassRoleIds`)
  the assignments table.
- **`whenNoRecord: 'allow'` widens access when records disappear:** removing a user's last support record makes them
  see every row, on the very next query.
- **`includeWrites: false` leaves writes unprotected.** Postgres then applies the policy to `UPDATE` / `DELETE` only
  when the statement reads columns, so a bare `DELETE FROM t` by a restricted user reaches every row. Keep the default
  unless a table is truly read-only for the app. Run background writers (pipelines, imports) as the owner role, which
  RLS never filters.
- **Rollout:** once the table SQL is applied, active policies apply at once; create the policies and their support data
  first.

## Config reference

| Concept | Shape |
| --- | --- |
| `AccessRepository` | `{ findCheckRows, findExplainRows, moduleExists, assignRole, revokeRole, copyAssignments, setGrants, removeGrant, setGrantActive, setAssignmentActive, setUserAssignmentsActive }` — the only boundary core logic uses to reach a backend; implement this to add a new adapter |
| `AdminRepository` | `{ listRoles, listDepartments, listModules, listUsers, listOrgs, listAssignments, listGrants, upsertUser, upsertOrg, createRole, createDepartment, createModule, updateRole, updateDepartment, addRoleParent, removeRoleParent, listRoleParents, listRoleAncestors }` — the admin-backoffice reads/writes `AccessRepository` doesn't own; the five `list*` reference-data methods take an optional `{ extraColumns }` |
| `AccessMap` | `Record<endpointKey, [module, action]>` |
| `SchemaMapping` / `PartialSchemaMapping` | `{ schema?, orgs, departments, modules, roles, grants, assignments, users }`, each table `{ table, ...columns }` — optional override for pre-existing tables/schema, passed to `createPgAdapter(pool, schemaMapping)` / `createPgAdminRepository(pool, schemaMapping)`; `loadSchemaMappingFromFile(path)` loads one from a JSON file. Optional columns, unset by default: `assignments.active`, `grants.active`, `grants.orgId`; `ADMIN_UI_SCHEMA_MAPPING` sets all three (`active`, `active`, `org_id`) |
| `TableScopeDeclaration` | `{}` (no filter) or `{ org, department?, nullDepartmentIsShared? }`. A `department` without an `org` is rejected by the type and by `scopeWhere` (`ConfigError`, field `scopeWhere.decl.org`) |
| `Scope` | `{ orgId, wholeOrg, departmentIds }` |
| `EnforceContext` | `{ userId, orgId, ...anything else your app wants }` |
| `ExternalUser` | `{ id, email, name }` — what `syncUsers` expects per user from your identity provider |

Errors (`ConfigError`, `ForbiddenError`, `DuplicateAssignmentError`,
`InvalidReferenceError`, `DuplicateNameError`) are plain `Error` instances built by a
`createXError(...)` factory and identified with a matching `isXError(err)`
type guard (e.g. `createConfigError('pool')` / `isConfigError(err)`) — never
a class, never a framework-specific base. `DuplicateAssignmentError` is
thrown by `assignRole` when the exact (user, role, org, department)
assignment already exists — the adapter normalizes the backend's native
uniqueness error to this. `InvalidReferenceError` is thrown by
`assignRole`/`setGrants`/`copyAssignments` when a referenced `roleId`/
`moduleId`/`toUserId` was never registered — Postgres enforces this via
foreign keys, normalized from the raw constraint-violation error. `DuplicateNameError`
is thrown by `updateRole`/`updateDepartment` when the new name is already taken. Translating
any of these into a transport response (an HTTP 403, an RPC error) is your
app's job.

## Development

```sh
npm install
npm run lint         # eslint .
npm run format:check # prettier --check .
npm run typecheck
npm test     # needs a throwaway Postgres on
             # postgres://postgres:postgres@localhost:55432/access_control_test
             # (or set TEST_DATABASE_URL); e.g.:
             # docker run -d --name ac-test-pg -e POSTGRES_PASSWORD=postgres \
             #   -e POSTGRES_DB=access_control_test -p 55432:5432 postgres:16-alpine
npm run test:coverage  # same tests, plus a v8 coverage report + threshold gate (see vitest.config.ts)
npm run build
npm run db:generate    # after changing src/adapters/backends/pg-schema.ts, regenerates migrations/*.sql via drizzle-kit
npm run docs            # generates API reference (TypeDoc) from TSDoc comments into api-docs/ (gitignored, not published)
```

`npm run setup:hooks` installs a `pre-commit` hook (see
`scripts/install-git-hooks.mjs`) that runs lint + format check + typecheck +
tests before every commit in this repo — a manual, contributor-only step,
not run automatically by `npm install` (that would also fire for anyone
installing this package as a dependency, which has no use for it). It won't
overwrite a pre-commit hook you already have; it just warns if one exists.
`npm run lint:fix` / `npm run format` fix most issues automatically.

Internal cross-folder imports (`src/engine`, `src/admin`, `src/enforce`,
`src/shared`, `src/adapters`, `src/testing`) use a single `@/*` path alias
(mapped to `src/*` in `tsconfig.json`, mirrored by one `resolve.alias` entry
in `vitest.config.ts`) instead of relative `../../` paths.

## Releasing

A release starts when `staging` is merged into `main`, and is published only
from `main`, after the other maintainer approves it. Nobody tags by hand, and a
tag push publishes nothing. Only `@aniket-zap` and `@sudhanshu-zap` can approve a
release; the one whose merge started it cannot.

```sh
npm run release:dry-run            # every quality gate + `npm pack --dry-run`; changes nothing
npm run release:local              # every gate + a real tarball in .local-releases/
npm run release:prepare -- minor   # patch | minor | major | X.Y.Z
```

1. **Prepare.** `npm run release:prepare -- <bump>` needs a clean tree, a local
   `dev` equal to `origin/dev`, and entries under `## Unreleased` in
   `CHANGELOG.md`. It creates `release/vX.Y.Z` from `origin/dev`, bumps
   `package.json` and `package-lock.json`, rolls the changelog, commits those
   three files with a sign-off, pushes only that branch, and prints the
   `gh pr create --base dev` command. It never tags, pushes `dev`, `staging` or
   `main`, or publishes.
2. **Review.** Merge the release PR into `dev`, then a pull request from `dev`
   into `staging`, where it is reviewed and approved.
3. **Merge into `main`.** Merge a pull request from `staging` into `main`. The
   push to `main` starts the **Publish** workflow
   (`.github/workflows/publish.yml`), using `main`'s workflow and code.
4. **Approve.** Publish's `verify` job checks whether `main` holds an
   unpublished version (`scripts/publish-checks.mjs`). If `package.json`'s
   version is already on npm, the run ends with "nothing to release". Otherwise
   it refuses on a lockfile or changelog mismatch, a prerelease, a version not
   greater than the highest one already published, or a `vX.Y.Z` tag on another
   commit, then runs every quality gate, the license guard and
   the denylist scan of the tarball. The `publish` job then waits for **Approve
   and deploy** in the `npm-publish` environment. Once the other maintainer
   approves, it publishes that exact tarball to npmjs.org with provenance.
5. **Tag.** The `release` job creates the annotated tag `vX.Y.Z` on the
   published commit and the GitHub Release. If it fails after a publish, re-run
   the failed jobs in the same run: a re-run of `publish` finds the version on
   npm with the same tarball integrity and goes on, while a new run would stop
   at "nothing to release" with a warning naming the missing tag.

Operating notes:

- **Approve or reject a waiting release promptly.** Later pushes to `main` wait
  behind it, in order, and none is cancelled; its tarball is kept for 30 days.
- **Rejecting the approval fails the run.** The next push to `main` asks again
  for the same version. To abandon a version, release a new one with
  `release:prepare`.
- **Do not create `vX.Y.Z` tags by hand.** A tag on another commit blocks that
  release with a refusal that names it, and deleting it needs an admin, because
  the tag ruleset blocks deletion.
- **Keep skip markers out of pull requests into `main`.** `[skip ci]` and the
  like in the title or body would stop the merge commit from starting Publish,
  so the `branch-source` check fails such a pull request.

`node scripts/check-release-settings.mjs` reports, read-only, whether the
repository settings this flow relies on are in place: the tag ruleset, the
ruleset options on `dev`, `staging` and `main`, merge-commit-only promotions,
required checks, `CODEOWNERS`, the `npm-publish` environment, and no npm
credential outside it. It needs a token that can read the repository settings.

## Contributing and security

See `CONTRIBUTING.md` for the workflow and the DCO sign-off every commit
needs. Report vulnerabilities privately as described in `SECURITY.md`, not in
a public issue.

## License

Apache License 2.0. See `LICENSE` and `NOTICE`.

Copyright 2026 Zap Private Limited.
