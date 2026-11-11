# Design: Module field catalog

## Overview

The catalog is a **plain, in-process, developer-constructed object** —
not a database table. A developer builds it once, at app startup, from a
literal array of `{ moduleKey, fieldKey, tableName, columnName }` entries
in their own reviewed source code, the same trust level as `schemaMapping`
or a `scopeWhere` table declaration. Admin-facing grant functions take
this catalog object plus the already-existing `RowPolicyRepository`/
`ColumnPolicyRepository` as parameters, resolve `(moduleKey, fieldKey)` to
a real `(tableName, columnName)` internally, and delegate to
`createRowPolicy`/`createColumnPolicy` unchanged.

**Why no DB table, when every other feature in this area stores data in
Postgres:** every other policy table (`zg_row_policies`,
`zg_column_policies`) exists because an **admin** edits it at runtime, so
it has to be live, queryable data. This catalog is edited by a
**developer**, at deploy time, never at runtime (Requirement 1.2) — it's
closer to `scopeWhere`'s scoped-table declarations (a literal object in
code) than to a policy table. Storing it in Postgres would mean inventing
a migration, a repository, and — critically — would reopen exactly the
question this feature exists to close: *could an admin somehow write to
it?* A plain TypeScript object has no write path at all for anyone but the
developer who constructs it, which is the strongest possible guarantee for
Requirement 1.2/2.1.

**Alternatives rejected:**

- **Store the catalog in a Postgres table.** Rejected per above — no
  runtime admin write path is required, and a DB table would need its own
  access-control story to keep admins from writing to it, solving a
  problem a plain object doesn't have in the first place.
- **Let admin functions accept `tableName`/`columnName` directly, with the
  catalog only used for *display* labels.** Rejected — this would mean the
  admin-facing function signature still accepts a real identifier, so a
  misconfigured or malicious caller could submit one directly, bypassing
  the catalog entirely. The catalog must be the *only* path from a grant
  call to a real identifier; admin functions accept `fieldKey` and never
  accept `tableName`/`columnName` as parameters at all.

## Public API

```ts
export interface ModuleFieldCatalogEntry {
  moduleKey: string;
  fieldKey: string;
  tableName: string;
  columnName: string;
}

export interface ModuleFieldCatalog {
  /** Field keys registered for a module, display-safe (no table/column). Req 2.1 */
  listFields(moduleKey: string): string[];
  /** Every distinct table a module's fields live on. Never exposed to admin-facing callers directly. */
  tablesForModule(moduleKey: string): string[];
}

/**
 * Builds a field catalog from developer-supplied entries. Call once, at
 * startup, from reviewed application code — never from a request handler.
 * @throws {ConfigError} invalid tableName/columnName identifier, or a
 *   duplicate (moduleKey, fieldKey) pair (Requirement 1.1, 1.3).
 */
export function createModuleFieldCatalog(entries: ModuleFieldCatalogEntry[]): ModuleFieldCatalog;

export interface GrantModuleColumnAccessInput {
  moduleKey: string;
  fieldKey: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
  canRead?: boolean;
  canWrite?: boolean;
}

/**
 * Grants/updates column-level access to a named field for a role. Resolves
 * `fieldKey` via `catalog` and delegates to `repo.createPolicy`/`updatePolicy`
 * — `repo` is the same `ColumnPolicyRepository` used directly today.
 * @throws {ConfigError} if `fieldKey` isn't registered under `moduleKey` (Requirement 2.2).
 */
export async function grantModuleColumnAccess(
  catalog: ModuleFieldCatalog,
  repo: ColumnPolicyRepository,
  input: GrantModuleColumnAccessInput
): Promise<ColumnPolicy>;

export interface GrantModuleRowConstraintInput {
  moduleKey: string;
  /** Every field here must resolve to the same table (Requirement 4.2). */
  fields: { fieldKey: string; allowedValues: RowPolicyConstraintValue[] }[];
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

/**
 * Creates a row policy constraining visibility by one or more named
 * fields' values. Resolves each `fieldKey` via `catalog`; all supplied
 * fields must resolve to the same table.
 * @throws {ConfigError} unknown fieldKey, or fields resolving to different tables.
 */
export async function grantModuleRowConstraint(
  catalog: ModuleFieldCatalog,
  repo: RowPolicyRepository,
  input: GrantModuleRowConstraintInput
): Promise<RowPolicy>;

export interface GrantModuleScopeInput {
  moduleKey: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

/**
 * Scopes a role to an org/department across an entire module in one call:
 * creates one dimension-only row policy (no value constraints) per
 * distinct table the module's catalog entries reference.
 */
export async function grantModuleScope(
  catalog: ModuleFieldCatalog,
  repo: RowPolicyRepository,
  input: GrantModuleScopeInput
): Promise<RowPolicy[]>;
```

No new repository, no new export from `zap-grant/adapters/backends/pg` —
every function here takes the *existing* `RowPolicyRepository`/
`ColumnPolicyRepository` as a parameter, same instances the app already
constructed via `createPgRowPolicyRepository`/`createPgColumnPolicyRepository`.

## Architecture

```
developer code, once, at startup (reviewed, never from a request handler):
  const catalog = createModuleFieldCatalog([
    { moduleKey: 'email_management', fieldKey: 'name',       tableName: 'table_b', columnName: 'name' },
    { moduleKey: 'email_management', fieldKey: 'surname',    tableName: 'table_b', columnName: 'surname' },
    { moduleKey: 'email_management', fieldKey: 'age',        tableName: 'table_c', columnName: 'age' },
    { moduleKey: 'email_management', fieldKey: 'profession', tableName: 'table_c', columnName: 'profession' },
  ]);
  // throws ConfigError immediately on a bad identifier or duplicate (module,field) — fails at boot, not at request time.

admin backend (request handler, sees only moduleKey/fieldKey — never table_b/table_c):
  await grantModuleColumnAccess(catalog, columnPolicyRepo, {
    moduleKey: 'email_management', fieldKey: 'age', roleId, orgId, canRead: true,
  });
  // → internally: columnPolicyRepo.createPolicy({ tableName: 'table_c', columnName: 'age', roleId, orgId, canRead: true })

  await grantModuleScope(catalog, rowPolicyRepo, { moduleKey: 'email_management', roleId, orgId, departmentId });
  // → internally: createRowPolicy({ tableName: 'table_b', roleId, orgId, departmentId, constraints: {} })
  //              createRowPolicy({ tableName: 'table_c', roleId, orgId, departmentId, constraints: {} })
  // (table_b and table_c are the two distinct tables this module's catalog entries reference — the
  //  admin request/response never names either one.)
```

`grantModuleRowConstraint`'s cross-table check (Requirement 4.2) is a
simple guard before writing anything: resolve every supplied `fieldKey`,
collect the distinct `tableName`s, and throw `createConfigError` if there's
more than one — a row policy's constraints always apply to exactly one
table, so this is caught before any policy row is touched, not discovered
partway through a multi-table write.

## Configuration

`ModuleFieldCatalogEntry[]` is the entire configuration surface — no
options object, no defaults to resolve. Identifier validation reuses the
existing `/^[a-zA-Z_][a-zA-Z0-9_]*$/` pattern already used by
`schemaMapping`/row/column policy generators; `moduleKey`/`fieldKey` are
*not* validated against that pattern (they're never spliced into SQL —
they only ever key a lookup in a plain JS `Map`), so they can be any
non-empty string a developer finds readable (`'email_management'`,
`'customer.ssn'`, etc.).

## Error model

No new error types — every failure reuses `createConfigError`:

- Invalid `tableName`/`columnName` identifier in a catalog entry
  (Requirement 1.1).
- Duplicate `(moduleKey, fieldKey)` registration (Requirement 1.3).
- Unknown `fieldKey` for a given `moduleKey` in any grant function
  (Requirement 2.2).
- Fields resolving to more than one table in `grantModuleRowConstraint`
  (Requirement 4.2).

`grantModuleColumnAccess`/`grantModuleRowConstraint`/`grantModuleScope`
otherwise propagate whatever the underlying
`ColumnPolicyRepository`/`RowPolicyRepository` throws (e.g.
`InvalidReferenceError` for an unknown `roleId`) unchanged — no new
error-translation layer.

## Lifecycle

`createModuleFieldCatalog` is called once, synchronously, at startup — the
returned `ModuleFieldCatalog` is immutable (a closure over a validated,
frozen lookup structure) and safe to share across every request, the same
lifecycle as `createPgAdapter`'s repository. Grant functions have no
lifecycle of their own beyond the single async call each represents.

## Packaging

New files only — `src/engine/module-field-catalog/{catalog,admin}.ts` —
exported from `zap-grant`'s main entry point. No new subpath export, no
new migration, no new generated SQL, no new adapter.

## Testing

- **Unit (`createModuleFieldCatalog`):** valid entries resolve correctly;
  invalid `tableName`/`columnName` throws `ConfigError` at construction;
  duplicate `(moduleKey, fieldKey)` throws at construction;
  `listFields`/`tablesForModule` return the right sets, with no
  `tableName`/`columnName` anywhere in `listFields`'s return shape.
- **Unit (`grantModuleColumnAccess`/`grantModuleRowConstraint`/
  `grantModuleScope`) against a fake repository:** resolves to the
  expected `tableName`/`columnName` arguments on the underlying repo call;
  unknown `fieldKey` rejected before any repo call is made; cross-table
  fields rejected in `grantModuleRowConstraint`; `grantModuleScope`
  produces exactly one row policy per distinct table.
- **Integration (real Postgres, reusing existing row/column policy test
  harness):** a grant made through the catalog layer is indistinguishable,
  from the database's perspective, from one made directly through
  `createRowPolicy`/`createColumnPolicy` — same enforcement, same
  default-deny, same no-DDL-on-change guarantee, proving Requirement 6.

## Compatibility

Purely additive — new functions and types only, zero changes to any
existing export, zero new DDL, zero new migration. A consumer who never
calls `createModuleFieldCatalog` sees no behavior difference at all, and
continues using `createRowPolicy`/`createColumnPolicy` with real
`tableName`/`columnName` exactly as before — this feature is an optional
layer on top, never a replacement path.
