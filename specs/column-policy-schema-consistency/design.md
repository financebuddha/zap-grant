# Design: Consistent schema resolution across column-policy call sites

## Overview

Introduce one small, shared `ColumnPolicyLocation` object (`{ schema?,
policyTable?, writeFunction?, viewFunction? }` — effectively a named
subset of what `ColumnPolicyBaseSqlOptions` already carries) that a
consumer constructs once and passes as a single `location` option to all
four affected functions: `generateColumnPolicyBaseSql`,
`generateColumnMaskViewSql`, `assertColumnsWritable`, and
`createPgColumnPolicyRepository`. Each function keeps accepting its current
individual `schema`/`policySchema` options unchanged (back-compat,
Requirement 1.2); `location`, when provided, is simply a convenience that
expands to those same options internally, giving one place to set the
schema instead of four.

**Alternatives rejected:**

- **Make `schema` required (no default) everywhere, forcing every call
  site to be explicit.** Rejected — breaking change for every existing
  caller relying on the `'public'` default; doesn't actually prevent
  drift, since a consumer can still pass different explicit values at each
  call site.
- **A module-level singleton/global "current column-policy schema."**
  Rejected outright — directly violates CLAUDE.md's "no module-level
  singletons or hidden global state" rule.
- **Runtime introspection query to verify the four call sites agree before
  executing.** Rejected — would add a DB round trip and async requirement
  to functions (the three generators) that are deliberately synchronous and
  DB-free; `assertColumnsWritable` is already async, but adding a
  pre-flight check there alone wouldn't catch drift in the other three.

## Public API

```ts
// src/engine/column-policies/types.ts (or sql.ts, if the module stays small)
export interface ColumnPolicyLocation {
  /** Schema containing column-policy objects (table, functions). Defaults to 'public'. */
  schema?: string;
  /** Name of the policy storage table. Defaults to 'column_policies'. */
  policyTable?: string;
}

// Each of the four call sites gains an alternative `location` option,
// alongside (not replacing) its existing individual option(s):

function generateColumnPolicyBaseSql(opts?: ColumnPolicyBaseSqlOptions & { location?: ColumnPolicyLocation }): RowPolicySqlResult;
function generateColumnMaskViewSql(input: ColumnMaskViewSqlOptions & { location?: ColumnPolicyLocation }): RowPolicySqlResult;
function assertColumnsWritable(db: WritableQueryExecutor, input: {...}, opts?: AssertColumnsWritableOptions & { location?: ColumnPolicyLocation }): Promise<void>;
function createPgColumnPolicyRepository(db: PgQueryable, opts?: { location?: ColumnPolicyLocation } & { /* existing opts */ }): ColumnPolicyRepository;
```

Precedence when both are given: an explicit `schema`/`policySchema` on the
call still wins over `location.schema` (mirrors the
`schemaMapping`/`opts.schema` precedence already decided for
`toRowPolicyCoreMapping` in `specs/schema-qualified-mapping/`), so
`location` is purely additive sugar, never a silent override of something
more specific the caller already set.

## Architecture

```
const columnPolicyLocation: ColumnPolicyLocation = { schema: 'zg_sec' };

generateColumnPolicyBaseSql({ location: columnPolicyLocation })
generateColumnMaskViewSql({ tableName: 'widgets', columns: [...], location: columnPolicyLocation })
assertColumnsWritable(db, { tableName: 'widgets', columns: [...] }, { location: columnPolicyLocation })
createPgColumnPolicyRepository(db, { location: columnPolicyLocation })

// each internally does: const schema = opts.schema ?? opts.location?.schema ?? 'public';
```

No change to the generated SQL's shape or the runtime query shape — this
is purely a configuration-resolution change, resolved before any SQL
string is built or query executed.

## Configuration

`ColumnPolicyLocation` is a new, optional, plain-data type with the same
identifier validation already applied to `schema`/`policyTable` at each
call site (`assertIdentifier`/`assertPolicyIdentifier`) — no new validation
mechanism, no secrets.

## Error model

- No new error types. Each call site continues to throw `ConfigError` for
  an invalid `schema`/`policyTable`, now also validating
  `location.schema`/`location.policyTable` through the same path when
  supplied.
- Requirement 2.1's "loud failure on mismatch" is satisfied by Postgres's
  own `function does not exist`/`relation does not exist` errors, which
  already propagate unmodified through `assertColumnsWritable`'s
  `db.query` call — no wrapping needed beyond what exists today, since the
  real fix is giving consumers one place to set the schema correctly in
  the first place (Requirement 1), not catching the mismatch after the
  fact.

## Lifecycle

No change — all four call sites keep their existing sync/async nature;
`location` is resolved synchronously wherever `schema`/`policySchema` are
resolved today.

## Packaging

No new entry point; `ColumnPolicyLocation` ships from the existing
`zap-grant` export, alongside the four functions it configures.

## Testing

- **Unit (`test/column-policies/sql.test.ts`, `write-guard.test.ts`):**
  `location.schema` resolves the same as today's direct `schema`/
  `policySchema` option; an explicit per-call `schema`/`policySchema`
  still wins when both are given; omitting both defaults to `'public'`
  unchanged (regression guard for Requirement 1.2).
- **Integration (real Postgres):** construct one `ColumnPolicyLocation`
  with a non-`public` schema, pass it to all four call sites, confirm the
  full generate → apply migration → write-check → repository-CRUD flow
  works end-to-end without repeating the schema string at each call site.

## Compatibility

Purely additive: `location` is a new optional parameter on each of the four
functions; every existing call with today's individual options is
unaffected (Requirement 1.2). No existing export is renamed or removed.
