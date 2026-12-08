# Changelog

All notable changes to this project are documented here. This project follows
[Semantic Versioning](https://semver.org/).

## Unreleased

This release cuts scope significantly ahead of the first real publish: down
to a single Postgres adapter and a functions-only public API. Nothing below
breaks a shipped consumer — the package has never been published.

### Added

- **Open-source license: Apache-2.0.** `LICENSE` (the unmodified Apache License 2.0 text) and `NOTICE` (Copyright 2026
  Zap Private Limited) replace the internal-use `LICENSE.md`, and both ship in the package. `SECURITY.md` describes
  private vulnerability reporting; `CONTRIBUTING.md` now requires DCO sign-off (`git commit -s`).
- **Public package metadata.** `package.json` drops `"private": true` and sets `"license": "Apache-2.0"`, `author`,
  `repository`, `homepage` and `bugs`. The publish workflow now refuses a `"private": true` package or a license that
  is not a valid SPDX expression. Distribution change only: no exported API changes.
- **Installing from Git.** Until the package is on npm, the README documents
  `npm install github:financebuddha/zap-grant#v0.1.0`; npm builds `dist/` through `prepare`. CI installs the packed
  tarball and a Git checkout into empty projects and imports both entry points via ESM and CommonJS. The README
  quickstart is now typechecked (`test/readme/quickstart.ts`), which fixed two snippets: the `accessMap` literal now
  types as `AccessMap`, and `scopeWhere` is no longer called with a possibly-null scope.
- **User row policies** (experimental, `specs/user-row-policies/`): per-user Postgres row-level security driven by an
  integrator-owned support table that maps user ids to allowed values — pair rows, Postgres/`jsonb` arrays on either
  side, or a user → group → values junction, with an optional scope. Policies are data, managed with
  `createUserRowPolicy` / `updateUserRowPolicy` / `deleteUserRowPolicy` / `getUserRowPolicy` / `listUserRowPolicies`
  on `createPgUserRowPolicyRepository` (pg entry point); every write is checked against the database catalog. Per
  policy, `whenNoRecord` and `whenNoIdentity` (`'deny'` default / `'allow'`) decide what a user without records or
  without identity sees, and `bypassRoleIds` exempts roles. Setup SQL from `generateUserRowPolicyBaseSql` and
  `generateUserRowPolicyTableSql` (a `RESTRICTIVE` policy that filters reads and writes by default —
  `includeWrites: false` for reads only — and an optional allow-all base policy via `standalone`); the decision is computed once per statement. `userRowWhere` returns the same decision as a
  WHERE fragment. Purely additive.
- **`orderBy` on every `list*` admin method** (`{ column, direction? }`, nulls last, the list's own order breaks
  ties) so a list can come back newest first without client-side sorting, and **`extraColumns` on `listAssignments`
  and `listGrants`** (previously only the five reference-data lists had it); both return `extra` like the others.
  New exported `AUDIT_COLUMNS` (`created_at`, `updated_at`, `created_by`, `updated_by`) and type `ListOrderBy`.
  `listAssignments`/`listGrants` now accept an optional `ListOptions` argument. Purely additive: with no options
  the SQL and the returned rows are unchanged.
- **`withCallerTransaction(pool, { userId, orgId? }, work)`** and **`setCallerIdentity(db, { userId, orgId? })`**:
  bind the caller for the `created_by`/`updated_by` audit columns with an **optional** `orgId` (only row-level
  policies need one), and keep a multi-statement unit of work in one transaction. `withCallerTransaction` hands
  `work` a single client to build repositories on. New exported type `CallerIdentity`.

### Fixed

- **The bundled example starts again.** `examples/basic-app` imported the removed Express adapter and failed at
  startup with `ERR_PACKAGE_PATH_NOT_EXPORTED`. It now uses only the public entry points, with a small local guard
  that calls `enforce` and maps `ForbiddenError` to 403 through `isForbiddenError`. Its seed applies the migrations
  shipped in the installed package and can be rerun, and CI runs it against the packed tarball
  (`examples/basic-app/scripts/smoke.mjs`).
- **Docs that named things the package doesn't export.** The README's persisted module-field-catalog snippet imported
  `createPgModuleFieldCatalogRepository` from `zap-grant` (it is exported from `zap-grant/adapters/backends/pg`), and
  `createPgAdapter`'s `@example` imported from `zap-grant/adapters/pg`. TSDoc that ships in the `.d.ts` files no longer
  describes Mongo, in-memory or framework adapters. A new test (`test/readme/doc-imports.test.ts`) checks every
  documented `import` against the entry points' real exports.
- **`npm run build` starts from an empty `dist/`.** Only the ESM build cleaned its folder, so hash-named type chunks
  from earlier builds stayed in `dist/types/` and were packed into locally built tarballs. CI builds from a clean
  checkout and was not affected.
- **`npm run docs` no longer deletes `docs/`.** Without an output directory TypeDoc wrote into, and wiped, `docs/`;
  it now writes to the git-ignored `api-docs/` with the three entry points set explicitly.
- **`scopeWhere` rejects malformed configuration instead of widening the filter.** A `nullDepartmentIsShared` that
  is not a boolean (for example the string `"false"` from JSON or env config, which truthiness read as "share") now
  throws `ConfigError` (`scopeWhere.decl.nullDepartmentIsShared`). Column names and the alias must be plain
  identifiers (`scopeWhere.decl.org`, `scopeWhere.decl.department`, `scopeWhere.alias`): before, a value such as
  `org_id = org_id OR TRUE OR org_id` produced a condition matching every org. `paramOffset` must be a positive
  integer (`scopeWhere.paramOffset`): a string `"2"` used to produce `$21` for the department parameter. Valid
  input produces exactly the same SQL as before. **Breaking** only for callers passing such values, which were not
  getting the filter they declared. (design-review requirement 4)
- **Row policy constraints reject allowed values JSON cannot hold.** `undefined`, `NaN` and `Infinity` used to be
  stored as `null`, which then admitted every row whose column is NULL; objects and nested arrays never matched.
  All now throw `ConfigError` naming the column. (10.1)
- **`resolveSchemaMapping` rejects a column name that is not a string.** A boolean such as `active: true` from JSON
  config passed the identifier check and became a column named `"true"`; it now throws `ConfigError` naming the
  field. (10.2)
- **Row and user row policies no longer fail open on a column named like its table.** The generated policies
  passed `to_jsonb("<table>")`, which Postgres resolves to a same-named column before the row: every row policy
  constraint then passed, and a user row policy read the target from a column the user could write. Both now pass
  `to_jsonb("<table>".*)`. **Re-apply** `generateRowPolicyTableSql` / `generateUserRowPolicyTableSql` output to pick
  this up. (design-review requirement 9.1)
- **A row policy constraint on a missing column now hides rows instead of being ignored.** `zg_row_visible` read
  `row_data -> col` as `NULL` for a column the row does not have (a typo, or a later rename or drop) and skipped the
  constraint, so the policy allowed every row. It now counts as a violation. A JSON `null` allowed value still
  matches a SQL `NULL` column. **Re-apply** `generateRowPolicyBaseSql` output. (9.2, 9.3)
- **User row policies check the user id column's type and match the id in any letter case.** A support (or
  junction) user column that cannot hold a uuid, such as `int`, is now a `ConfigError` on create/update instead of a
  policy that silently matched nobody. A `text` user column storing the id in upper case now matches; before, the
  user "had no record", which `whenNoRecord: 'allow'` turned into "see every row". **Re-apply**
  `generateUserRowPolicyBaseSql` output. (9.4, 9.5)
- **`setUserAssignmentsActive` and `copyAssignments` match an org id in any letter case**, like `check()` does. Both
  compared the org as text, so an upper-case uuid matched nothing: a "deactivate in this org" returned `0` and left
  the user active. The org is now compared in the column's own type: a `text` org column still matches exactly,
  and a non-uuid org id on a `uuid` column now throws the driver's error, as `setAssignmentActive` already did. (9.6)
- **`scopeWhere` no longer drops a declared department restriction.** A declaration with `department` (or
  `nullDepartmentIsShared`) but no `org` used to return `TRUE`, making every row visible. It now throws a
  `ConfigError` (field `scopeWhere.decl.org`), as does an empty `org`/`department` column name.
  `TableScopeDeclaration` is now a union (`{}` or `{ org, department?, nullDepartmentIsShared? }`), so the
  department-only shape is also a compile error. **Breaking** for any caller relying on the old shape; such a
  caller was not getting row filtering. (design-review requirement 4.2, 4.3)
- **A failed `ROLLBACK` no longer returns the connection to the pool.** `withRowPolicyIdentity`,
  `withCallerIdentity`'s per-query transaction and the new `withCallerTransaction` now share one helper that
  destroys the connection (`release(err)`) when the rollback itself fails, so a caller's transaction-local
  identity cannot reach the next user of that connection.

### Changed

- **Node.js 20 or later is required** (`engines.node` is now `>=20`, was `>=18`). Node 18 is end-of-life and was never
  tested in CI, which runs Node 20.
- **Generated SQL comments** from `generateRowPolicyBaseSql` and `generateColumnPolicyBaseSql` no longer cite a spec
  folder that isn't in the repository; they point to the README. Comment text only: the SQL statements are unchanged.
- Removed the `playground` and `playground:web` npm scripts, whose files no longer exist, and the root lockfile's
  leftover entries for removed dependencies (206 packages; no versions changed).
- **Examples use a synthetic sales/CRM domain.** README, `docs/`, TSDoc `@example` blocks (and so the published
  `.d.ts` files and source maps), tests and `examples/basic-app` use `crm`, `accounts`, `region_code` and
  `account_assignments`. No exported name, signature or default changed.
- `withCallerIdentity` accepts an identity without `orgId` (still rejects an empty `userId`, or an `orgId`
  that is given but empty). `setRowPolicyIdentity`/`withRowPolicyIdentity` still require both.
- Documented that `createIdentityAwarePool` runs each query in its own transaction, and when to use
  `withCallerTransaction` instead.

### Removed

- **MongoDB and in-memory `AccessRepository` adapters**
  (`zap-grant/adapters/backends/mongo`/`memory`), and the Apollo/Express
  framework adapters (`zap-grant/adapters/frameworks/apollo`/`express`,
  including `adminMutations`/`apolloAccessPlugin`/`accessMiddleware`).
  Multi-backend/multi-framework support added real surface area (per-adapter
  bugs, a shared contract suite, doubled docs) without a second real
  consumer to justify it. `zap-grant/adapters/backends/pg` is now the only
  adapter; implement `AccessRepository` yourself for another backend (see
  `src/engine/repository.ts`'s JSDoc).
- **The CLI** (`npx zap-grant init`/`doctor`, `init --scaffold`,
  `--pool-import`, `--framework`) and its `bin` entry. With a single backend,
  `init`'s db-selection prompt and `doctor`'s dependency check had nothing
  left to do; copy the one-line `createPgAdapter(pool)` example from the
  README instead of generating it.
- `InvalidInputError` — was only thrown by the now-removed Mongo adapter's
  anti-injection guards; dead code once that adapter was removed.
- `examples/basic-app` and the playground scripts — demonstrated the
  Express/Apollo adapters and multi-backend setup, both gone.

### Changed

- **`removeRoleParent`/`revokeRole` now return `boolean` instead of `void`**
  (`AdminRepository.removeRoleParent`, `AccessRepository.revokeRole`, and
  the public `removeRoleParent`/`revokeRole` wrapper functions) — `true` if
  a matching row actually existed and was removed, `false` if it didn't
  (not an error). Previously both silently no-op'd on a stale, typo'd, or
  already-removed target with no way for the caller to tell the difference
  from a real removal — a `rowCount`-based `boolean` return is the same
  convention `deletePolicy`/`deleteEntry` already use elsewhere in this
  library. Any caller not inspecting the (previously `undefined`) return
  value is unaffected. See `specs/admin-repository-fail-loudly/`.
- **Every exported error is now a function, not a class** — `ConfigError`,
  `ForbiddenError`, `DuplicateAssignmentError`, `InvalidReferenceError` are
  TypeScript types for a real `Error` instance built by a new
  `createXError(...)` factory (e.g. `createConfigError('pool')`) and
  identified with a matching `isXError(err)` type guard
  (`isConfigError(err)`) instead of `new XError(...)`/`err instanceof XError`.
  Still real `Error` instances under the hood (`.stack`, `console.error`,
  `instanceof Error` all still work) — only the "export a class" part is
  gone, per the library's "export only functions" convention.
- Internal cross-folder imports (`src/engine`, `src/admin`, `src/enforce`,
  `src/shared`, `src/adapters`, `src/testing`) now use a single `@/*` path
  alias (mapped to `src/*` in `tsconfig.json`, mirrored by one
  `resolve.alias` entry in `vitest.config.ts`) instead of relative `../../`
  paths or Node's `#`-prefixed subpath imports. Purely internal; never part
  of the public API.
- The migration file is now `migrations/0000_init.sql` (was
  `migrations/001_init.sql`), generated by `drizzle-kit` plus one
  hand-maintained `ALTER TABLE ... REFERENCES users(id)` statement that
  Drizzle can't express on its own (`users` is app-owned). Apply all `.sql`
  files under `migrations/` in filename order.
- **Type-level break for custom implementers (admin-UI gaps, minor release):**
  `AccessRepository` gains `removeGrant`, `setGrantActive`,
  `setAssignmentActive` and `setUserAssignmentsActive`, and `AdminRepository`
  gains `updateRole` and `updateDepartment`. Anyone who *implements* these
  interfaces themselves must add the methods; the shipped Postgres adapter is
  the only implementation in this package and needs no change. Callers are
  unaffected. The `listRoles` / `listDepartments` / `listModules` /
  `listUsers` / `listOrgs` methods also accept an optional options argument.
  See `specs/admin-ui-gaps/`.
- **`AdminAssignment` and `AdminGrant` gain fields** (additive): `active` on
  both, and `orgId` / `orgName` on `AdminGrant`. Unmapped adapters report
  `active: true`, `orgId: null`, `orgName: null`, so existing values are unchanged.
- **`setGrants`' SQL changed shape** when `grants.orgId` is not mapped: it is now
  a single update-then-insert statement instead of `ON CONFLICT (role_id,
  department_id, module_id)`. Behaviour is the same, and it works on a database
  with or without migration `0003`, whose `grants` unique constraint now has a
  fourth column.

### Added

- **Admin-UI gaps** (`specs/admin-ui-gaps/`). Five generic gaps any admin
  backoffice hits, all opt-in so an upgrade changes nothing until you use them:
  - **`removeGrant`** deletes a grant row (returns `true`/`false`, like
    `revokeRole`); `setGrants` with an empty list keeps its old behaviour.
  - **`updateRole` / `updateDepartment`** rename in place (and `updateRole`
    changes `isAdmin`), so assignments, grants and inheritance edges stay
    intact. A name clash throws the new **`DuplicateNameError`**
    (`createDuplicateNameError` / `isDuplicateNameError`); promoting a role that
    has parents to admin throws `ConfigError`.
  - **Deactivate without deleting:** `setAssignmentActive`,
    `setUserAssignmentsActive` ("deactivate a user") and `setGrantActive`.
    Inactive assignments are ignored by `check`, `explain`, the row-policy and
    column-policy SQL, and `copyAssignments`; an inactive grant contributes no
    actions but still blocks inheritance.
  - **Org-scoped grants:** an optional `orgId` on `setGrants`, `removeGrant` and
    `setGrantActive`. An org-specific grant takes precedence over the org-less
    grant in its org; org-less grants keep applying everywhere else.
  - **`extraColumns` on the list functions:** `listRoles`, `listDepartments`,
    `listModules`, `listUsers` and `listOrgs` accept `{ extraColumns: [...] }`
    and return the values under `extra`.
  - **`ADMIN_UI_SCHEMA_MAPPING`** turns on `assignments.active`, `grants.active`
    and `grants.orgId`. These are new optional `schemaMapping` fields; unless
    mapped, no generated SQL mentions them, and the functions that need one
    throw `ConfigError` naming the field.
  - **Migration `0003_admin_ui_gaps.sql`** (re-runnable) adds
    `assignments.active`, `grants.active` and a nullable `grants.org_id`. Existing
    rows become active and org-less. **`grants`' primary key `(role_id,
    department_id, module_id)` is replaced by a unique constraint over those
    three plus `org_id` (`NULLS NOT DISTINCT`, Postgres 15+)**, because a primary
    key cannot hold a nullable column. Consumers with their own table
    definitions apply the equivalent change themselves, using
    `migrations/0003_admin_ui_gaps.sql` as the reference.
  - **`npm run test:mapped`** reruns the Postgres suites with the new columns mapped.
- **`ColumnPolicyLocation`:** a new optional `location` option on
  `generateColumnPolicyBaseSql`, `generateColumnMaskViewSql`,
  `assertColumnsWritable`, and `createPgColumnPolicyRepository` lets a
  consumer configure the column-policy schema/table name once and pass it
  to all four, instead of repeating (or forgetting to repeat) an
  independently-defaulted `schema`/`policySchema` string at each call
  site — previously a forgotten override at just one of the four surfaced
  as a confusing "function/relation does not exist" error, or worse, a
  silent match against an unrelated same-named object in `public`. An
  explicit `schema`/`policySchema`/`policyTable` still wins over
  `location` when both are set. See `specs/column-policy-schema-consistency/`.
- **`generateModuleFieldCatalogBaseSql`:** a new DDL generator for the
  module field catalog table (`id`, `module_key`, `field_key` unique
  together, `table_name`, `column_name`, plus a lookup index on
  `module_key`), matching `PersistedModuleFieldCatalogEntry` field-by-field.
  Previously the module field catalog had a data-only repository and CRUD
  functions but no generator, unlike row-level policies and column-level
  masking, which each ship a `generate*BaseSql` function — a consumer not
  using the library's own Drizzle-managed migrations had to independently
  infer and hand-write this table's DDL. Never executes anything, same as
  the other two generators. See `specs/module-field-catalog-ddl/`.
- **Independent `viewSchema` for `generateColumnMaskViewSql`:** the
  generated view's own schema can now be set independently of the base
  table's schema (`schema`) via a new `viewSchema` option — previously the
  view was always created in the same schema it read from, with no way to
  e.g. place masked views in a separate, more-restricted schema from base
  tables without manually rewriting the generated SQL's view qualifier
  afterward. `viewSchema` defaults to `schema`, so omitting it behaves
  exactly as before. See `specs/column-mask-view-schema/`.
- **Extensible `AdminRepository` entity-creation helpers:** `upsertOrg`,
  `createRole`, `createDepartment`, and `createModule` now accept an
  optional `extraColumns` argument (additional column values included in
  the generated insert/upsert), and `createRole`/`createDepartment` accept
  an optional `opts.conflictTarget` (column list overriding the default
  single-column `ON CONFLICT`). Previously these helpers only wrote a fixed
  minimal column set and assumed a single-column unique constraint on the
  name/key column, which broke on any schema with its own required
  business columns, or with department/role names unique per-org rather
  than globally. Both new parameters are optional and additive — omitting
  them behaves exactly as before. See `specs/admin-repository-extensibility/`.
- **Schema-qualified `SchemaMapping`:** a new optional `schema` field on
  `SchemaMapping` (defaults to `public`) schema-qualifies every generated
  query's table references (e.g. `"zg_core"."assignments"`) instead of
  relying on the connection's `search_path`, which was previously the only
  way to point the adapter/admin-repo/row-policy/column-policy SQL at a
  non-default Postgres schema and carried an unpublicized connect-listener
  race. `toRowPolicyCoreMapping` now inherits `schemaMapping.schema`
  automatically (an explicit `opts.schema` still overrides it). Also adds
  `loadSchemaMappingFromFile(path)`, which reads and validates a
  `PartialSchemaMapping` from a JSON file at an explicitly given path —
  never auto-discovered. See `specs/schema-qualified-mapping/`.
- **Created/updated metadata on every library-owned table:** `created_at`/
  `updated_at` timestamps and `created_by`/`updated_by` caller-id columns
  on every table this library owns (`orgs`/`departments`/`modules`/
  `roles`/`grants`/`assignments`/`role_parents`/`module_field_catalog`,
  plus `row_policies`/`column_policies`), populated entirely at the
  database level — zero function signature changes anywhere.
  `created_at`/`updated_at` default via column defaults; `created_by`/
  `updated_by` are stamped by a new shared `zg_set_audit_columns()`
  `BEFORE UPDATE` trigger (reusing a new `zg_current_caller_id()` helper
  that reads the same `zapgrant.user_id` session GUC row-level policies
  already use), with `created_at`/`created_by` kept immutable after
  insert. Writes made outside an identity-bound session simply get `NULL`
  caller columns — never an error, never a required refactor. Core tables
  and the two Drizzle-managed feature tables get these via the usual
  `pg-schema.ts` + generated migration; `row_policies`/`column_policies`
  get them via `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`,
  consistent with how those two tables are already provisioned. See
  `specs/audit-metadata/`.
- **Multi-parent role inheritance, with grant overriding:** a new
  `role_parents` table (Drizzle schema-as-code + `drizzle-kit`-generated
  migration, many-to-many so a role may have more than one parent), admin
  functions `addRoleParent`/`removeRoleParent`/`listRoleParents`/
  `listRoleAncestors`, and override-aware grant resolution baked into
  `check()`/`explain()` via the Postgres adapter: a role with no parents
  behaves exactly as before, a role with parents inherits grants from them
  transitively, and — unlike plain union — a role's own explicit grant for
  a given `(department, module)` pair is always final for that pair,
  blocking inheritance only for that specific pair, not globally. `isAdmin`
  is never inherited, and an admin role cannot itself be assigned a parent.
  Adds `CyclicRoleInheritanceError`/`createCyclicRoleInheritanceError`/
  `isCyclicRoleInheritanceError` (self-reference or transitive cycle) and
  `DuplicateRoleParentError`/`createDuplicateRoleParentError`/
  `isDuplicateRoleParentError` (the exact edge already exists). See
  `specs/role-inheritance/`.
- **Persisted module field catalog:** a new `module_field_catalog` table
  (Drizzle schema-as-code + `drizzle-kit`-generated migration, same path as
  `orgs`/`modules`/`roles`/etc., not the review-and-apply DDL path used for
  row/column policies), a `ModuleFieldCatalogRepository` with a Postgres
  implementation (`createPgModuleFieldCatalogRepository`), data-only CRUD
  pass-through functions (`createModuleFieldCatalogEntry`/
  `updateModuleFieldCatalogEntry`/`deleteModuleFieldCatalogEntry`/
  `listModuleFieldCatalogEntries`/`getModuleFieldCatalogEntry`), and a new
  `loadModuleFieldCatalog(repository, filter?)` that builds the exact same
  in-memory `ModuleFieldCatalog` shape `createModuleFieldCatalog` already
  returns, so `grantModuleColumnAccess`/`grantModuleRowConstraint`/
  `grantModuleScope` work unchanged against either source. Adds
  `DuplicateCatalogEntryError`/`createDuplicateCatalogEntryError`/
  `isDuplicateCatalogEntryError` for the new repository's duplicate
  `(moduleKey, fieldKey)` case. See `specs/module-field-catalog-persistence/`.
- **Row-level policies (Postgres RLS, experimental, read-only):** DDL generators
  `generateRowPolicyBaseSql`/`generateRowPolicyTableSql` (review/apply, no
  auto-exec), data-only policy CRUD (`createRowPolicy`/`updateRowPolicy`/
  `deleteRowPolicy`/`listRowPolicies`/`getRowPolicy`) with pg repository
  `createPgRowPolicyRepository`, and session identity binding
  `setRowPolicyIdentity`/`withRowPolicyIdentity` (transaction-local), and
  `createIdentityAwarePool`/`withCallerIdentity` — wraps a `pg.Pool` so every
  existing `pool.query(...)` call site keeps working unchanged; identity is
  bound once per request/unit of work via `AsyncLocalStorage` instead of
  requiring every call touching a protected table to be rewritten against an
  explicit client. Policies are stored as data (no DDL per change) and
  evaluated via generated RLS policies/functions (default deny, including
  missing identity). Configurable core assignments schema and session GUC
  names in base SQL generation. See `specs/row-level-policies/`.
- **Column-level masking (Postgres shared view, experimental, read-only):**
  DDL generators `generateColumnPolicyBaseSql`/`generateColumnMaskViewSql`
  (review/apply, no auto-exec) create a single `<table>_secured` view per
  table that masks non-exempt columns to `NULL` unless an admin-defined
  column policy grants the caller's role visibility; data-only policy CRUD
  (`createColumnPolicy`/`updateColumnPolicy`/`deleteColumnPolicy`/
  `listColumnPolicies`/`getColumnPolicy`) with pg repository
  `createPgColumnPolicyRepository`. Reuses row-level-policies' identity
  propagation (`createIdentityAwarePool`/`withCallerIdentity`/
  `withRowPolicyIdentity`) rather than a second mechanism, and composes with
  an active row-level policy on the same table via `security_invoker = true`.
  Masks columns with zero policy rows by default (default deny, not default
  allow). Masking is value-level (`NULL`), not column omission — see
  `specs/column-level-security/requirements.md`'s "Out of scope" for why.
  See `specs/column-level-security/`.
- `assertColumnsWritable(db, { tableName, columns })` — checks the existing
  `canWrite` column-policy flag for exactly the columns an app is about to
  write, then throws `ForbiddenError` naming any denied column; the app's
  own `INSERT`/`UPDATE` against the base table is otherwise completely
  unmodified. Deliberately not a write-interception layer — an earlier
  `INSTEAD OF` trigger design that routed writes through `<table>_secured`
  was implemented, found to silently null out unrelated columns on
  `UPDATE` and break `RETURNING`, and discarded; see
  `specs/column-level-crud/requirements.md`'s "Status" section.
- `toRowPolicyCoreMapping(schemaMapping, opts?)` — derives
  `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`'s `core` option
  from an existing `SchemaMapping` (the same one already passed to
  `createPgAdapter`), so a consumer with a custom `assignments`/`roles`
  mapping configures it once instead of re-typing it for the row/column
  policy base-SQL generators, which previously had no automatic link to
  `schemaMapping` at all.
- `specs/rbac/integration.md`, `specs/column-level-security/integration.md`,
  `specs/column-level-crud/integration.md`, and
  `docs/Row & Column Security Integration.md` — the base access-control
  system and the two newer column features previously had no dedicated
  integration guide, unlike row-level policies; now all four (base + three
  features) have one, plus a single cross-linking entry point.
- `createPgAdminRepository(pool, schemaMapping?)` — the admin-backoffice half
  `AccessRepository` deliberately doesn't own: list/create roles,
  departments, modules; list/upsert users, orgs; joined assignment/grant
  listings for an admin UI. Backed by the same `pg.Pool` and `schemaMapping`
  shape as `createPgAdapter`, proven against a shared contract suite that
  also checks admin-written data is actually visible to a sibling
  `AccessRepository` on the same connection.
- `syncUsers(admin, externalUsers)` — upserts a batch of users from an
  external identity provider (your auth or SSO provider) via `AdminRepository`.
  Fetching the users is necessarily provider-specific and stays your code;
  this is just the "loop and upsert" boilerplate that's otherwise identical
  across apps.
- `npm run release:local` (`node scripts/release.mjs --local`) — runs every
  quality gate, then a real `npm pack` into `.local-releases/`, printing the
  `npm install <tarball>` command to test it in another project. Gives the
  actual `"files"`-filtered package a real install would produce, unlike a
  `file:` dependency (which symlinks the whole repo and ignores `"files"`).
- `zap-grant/testing` — subpath export for `assertAllEndpointsMapped`/
  `assertAllTablesScoped`.
- `npm run test:coverage` — v8 coverage report with an 85%
  lines/statements/functions, 80% branches threshold gate.
- `npm run db:generate` (dev-only) — regenerates `migrations/*.sql` from
  `src/adapters/backends/pg-schema.ts` via Drizzle's schema-as-code +
  `drizzle-kit`. Dev-time maintenance tool only; `drizzle-orm`/`drizzle-kit`
  are devDependencies, never peer/runtime dependencies, and core query logic
  is unaffected (still hand-written raw SQL).
- `schemaMapping` — an optional parameter on `createPgAdapter`/
  `createPgAdminRepository`, mapping the library's core tables (`orgs`,
  `departments`, `modules`, `roles`, `grants`, `assignments`, `users`) to a
  consumer's pre-existing table/column names. Every mapped identifier is
  validated against a strict allow-list before being used in SQL.
- `scripts/release.mjs` (`npm run release:dry-run` / `npm run release`) —
  runs every quality gate and `npm pack --dry-run`; only bumps the version,
  tags, publishes, and pushes when invoked with `--publish`.
- `.github/workflows/ci.yml` and `.github/workflows/publish.yml` (tag-triggered
  `npm publish` in CI, gated on `"private": false`), `.nvmrc`,
  `CONTRIBUTING.md`, `LICENSE.md`.

### Fixed

- **`copyAssignments` leaked a raw `pg` `DatabaseError` instead of the typed
  `InvalidReferenceError`** when `toUserId` doesn't exist — unlike
  `assignRole`/`setGrants`, which both normalize this exact
  foreign-key-violation case on the same adapter. Fixed by wrapping the
  query in the same `try`/`catch`/`isForeignKeyViolation` pattern already
  used elsewhere in this adapter; pinned by a regression test.
- **`copyAssignments` hardcoded a `$3::uuid` cast on its optional `orgId`
  filter**, throwing `invalid input syntax for type uuid` for any consumer
  whose `assignments.org_id` column isn't a real `uuid` — e.g. a
  `schemaMapping` pointing at a `text` column storing an external id
  directly. Only `orgId: null` (copy across the whole org) ever worked
  before the fix. Fixed by casting both sides of the comparison to `::text`
  instead of hardcoding a column type; pinned by a regression test against a
  real `text`-typed `org_id` column.
- **Installing this package as a dependency (`file:`/git reference) fired a
  `prepare` script and hit npm's script-approval gate for a hook consumers
  have no use for — and if approved, would have crashed anyway**, since the
  script it ran isn't in the published `files` allowlist. Fixed by renaming
  it to `npm run setup:hooks` (not a lifecycle hook) and documenting it as a
  manual contributor-only step in `CONTRIBUTING.md`.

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
