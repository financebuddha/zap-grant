# Design: Extensible admin-repository entity helpers

## Overview

Add two narrow extension points to the existing Postgres admin-repo query
builders (`buildUpsertOrgQuery`, `buildCreateDepartmentQuery`,
`buildCreateModuleQuery`, `buildCreateRoleQuery` in
`src/adapters/backends/pg-admin.ts`): an optional `extraColumns` map merged
into the `INSERT`/`UPDATE` column list, and an optional `conflictTarget`
column list overriding the hardcoded single-column `ON CONFLICT`. Both are
opt-in with today's behavior as the default, so this is additive to the
existing helper signatures, not a rewrite.

**Alternatives rejected:**

- **Generic/arbitrary upsert builder taking a full column map.** Rejected —
  would turn a thin, opinionated helper into a general query builder,
  duplicating what a consumer's own SQL (today's documented workaround)
  already does better. The extra-columns + conflict-target extension covers
  the two concrete failure modes reported without that scope creep.
- **Infer the real unique constraint from `information_schema` at
  runtime.** Rejected — every other part of this library (identifier
  validation, SQL generators) is synchronous and DB-introspection-free;
  adding a DB round-trip here for discovery would be inconsistent and add
  latency to every upsert call.

## Public API

```ts
// src/engine/admin-repository.ts
interface AdminRepository {
  upsertOrg(id: string, name: string, extraColumns?: Record<string, string | number | boolean | null>): Promise<Org>;
  createDepartment(
    name: string,
    extraColumns?: Record<string, string | number | boolean | null>,
    opts?: { conflictTarget?: string[] }
  ): Promise<Department>;
  createModule(key: string, extraColumns?: Record<string, string | number | boolean | null>): Promise<Module>;
  createRole(
    name: string,
    isAdmin: boolean,
    extraColumns?: Record<string, string | number | boolean | null>,
    opts?: { conflictTarget?: string[] }
  ): Promise<Role>;
  // ...other methods unchanged...
}
```

`extraColumns` keys are validated against the existing identifier
allow-list before being spliced into SQL (same `assertValidIdentifier`
already used by `resolveSchemaMapping`). `conflictTarget` defaults to
`[nameColumn]` (today's behavior) when omitted.

## Architecture

```
buildCreateDepartmentQuery(mapping, name, extraColumns?, conflictTarget?)
  columns  = [mapping.departments.name, ...Object.keys(extraColumns ?? {})]
  values   = [name, ...Object.values(extraColumns ?? {})]
  target   = conflictTarget ?? [mapping.departments.name]   // today's default
  → INSERT INTO departments (name, dept_code, ...)
      VALUES ($1, $2, ...)
      ON CONFLICT (org_id, dept_code) DO UPDATE SET ...
      RETURNING *;
```

Each extra column name and each conflict-target column name is run through
the same identifier validator used elsewhere (`assertValidIdentifier`)
before being embedded in SQL text — no new validation mechanism.

## Configuration

No new top-level config object. `extraColumns`/`conflictTarget` are
per-call optional arguments on the four affected `AdminRepository` methods,
not part of `SchemaMapping`, since they vary per call (e.g. different
`org_code` per organization) rather than being structural.

## Error model

- `createConfigError('upsertOrg.extraColumns.<key>')` (and the analogous
  field path for the other three methods) — invalid extra-column identifier.
- `createConfigError('createDepartment.conflictTarget[<i>]')` — invalid
  conflict-target identifier.
- Underlying Postgres errors (e.g. a genuine `NOT NULL` violation on a
  column the consumer still didn't supply) propagate unchanged, as `cause`,
  consistent with the library's existing error-wrapping discipline — this
  feature does not swallow or reinterpret Postgres errors.

## Lifecycle

No change — these remain plain, stateless query-builder + `db.query` calls,
same as today.

## Packaging

No new entry point; the updated method signatures ship from the existing
`zap-grant/adapters/backends/pg` export.

## Testing

- **Unit (`test/adapters/pg.admin-repository.test.ts`):** `buildUpsertOrgQuery`/
  `buildCreateDepartmentQuery`/`buildCreateModuleQuery`/
  `buildCreateRoleQuery` each tested with: no extra columns (byte-identical
  SQL to current behavior — regression guard), extra columns present
  (appear in column list and parameter list), invalid extra-column
  identifier (`ConfigError`), custom `conflictTarget` (appears in `ON
  CONFLICT`), invalid `conflictTarget` identifier (`ConfigError`).
- **Contract (real Postgres):** insert against a fixture schema with an
  extra `NOT NULL` column and a composite unique constraint (mirroring the
  integration notes' `org_code`/`dept_code` case) — confirms the upsert
  succeeds end-to-end where it previously threw a Postgres error.

## Compatibility

Additive-only: all new parameters are optional and default to exactly
today's query shape and conflict target. No existing call with the old
2-argument signatures changes behavior.
