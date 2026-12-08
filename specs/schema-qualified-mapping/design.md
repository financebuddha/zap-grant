# Design: Schema-qualified `SchemaMapping`

## Overview

Add an optional `schema` field to `SchemaMapping` (default `"public"`),
thread it through `resolveSchemaMapping`, and have every SQL-emitting
function that currently writes a bare `"table"` reference instead write
`"schema"."table"` when `schema` differs from the default. Add a matching
`schema` pass-through on `toRowPolicyCoreMapping` so a consumer configuring
one `SchemaMapping` doesn't need to repeat the schema on the derived
`RowPolicyCoreMapping`. Add an explicit, opt-in `loadSchemaMappingFromFile`
that reads a JSON file at a caller-supplied path and resolves it through the
existing `resolveSchemaMapping` merge — no auto-discovery.

**Alternatives rejected:**

- **Rely on `search_path` only (status quo).** Rejected — this is exactly
  the footgun being fixed: undocumented, and the common fix
  (`pool.on('connect', ...)`) races with the pool handing out a client to
  the next query. `schema` on `SchemaMapping` makes qualification explicit
  and correct regardless of connection pooling behavior.
- **Auto-detect a conventional config filename (e.g. `zapgrant.config.json`
  in `cwd`).** Rejected per CLAUDE.md: the library must behave identically
  in every environment and never read implicit, environment-dependent
  state. Config loading is explicit-path-only (Requirement 4.2).
- **Per-table schema override** (e.g. `orgs` in `zg_core`, `roles` in
  `zg_sec`) **in this version.** Rejected as unnecessary scope for the
  reported problem — one schema per mapping instance covers the real case
  (`ZAP-GRANT-INTEGRATION-NOTES.md` item 1); a per-table override can be
  layered on later without breaking this design, since it would just add
  more specific qualification on top of the same `quoteQualified` helper.

## Public API

```ts
// src/engine/schema-mapping.ts
export interface SchemaMapping {
  schema?: string; // NEW — defaults to 'public'
  orgs: { table: string; id: string; name: string };
  // ...unchanged...
}

export function resolveSchemaMapping(partial?: PartialSchemaMapping): SchemaMapping; // unchanged signature, now also resolves `schema`

/** Qualifies `table` with `mapping.schema` unless schema is 'public' (today's default, unqualified). */
export function quoteQualified(schema: string | undefined, table: string): string;

/**
 * Reads and parses a JSON file at `path` as a PartialSchemaMapping, then
 * resolves it via resolveSchemaMapping. Never auto-discovers a path.
 * @throws {ConfigError} if the file is missing, not valid JSON, or any
 *   resolved identifier is invalid.
 */
export function loadSchemaMappingFromFile(path: string): SchemaMapping;

// src/engine/row-policies/schema-mapping-bridge.ts
export function toRowPolicyCoreMapping(
  mapping: SchemaMapping,
  opts?: { schema?: string; /* ...existing opts... */ }
): RowPolicyCoreMapping; // opts.schema wins over mapping.schema when both set (Requirement 2.2)
```

No new exports beyond `quoteQualified` (internal-facing, may stay
unexported if callers only need the qualified SQL already produced by
existing generator functions) and `loadSchemaMappingFromFile`.

## Architecture

```
resolveSchemaMapping(partial)
  → merges partial.schema onto DEFAULT_SCHEMA_MAPPING.schema ('public')
  → validates schema + every table/column identifier (existing allow-list)
  → SchemaMapping { schema, orgs, departments, ... }

Every current call site that does quoteIdent(table.table) for a FROM/JOIN/
INTO target is changed to quoteQualified(mapping.schema, table.table), which
is:
  schema === 'public' (or undefined) → quoteIdent(table)         // unchanged output
  schema === 'zg_core'               → quoteIdent(schema) + '.' + quoteIdent(table)

toRowPolicyCoreMapping(mapping, opts)
  → core.schema = opts?.schema ?? mapping.schema ?? 'public'
  → generateRowPolicyBaseSql/generateColumnPolicyBaseSql already accept
    `schema` on their options (existing field) — now it is populated
    automatically from the SchemaMapping instead of needing to be repeated.

loadSchemaMappingFromFile(path)
  → fs.readFileSync(path, 'utf8')   // only ever called with a caller-given path
  → JSON.parse                      // malformed JSON -> ConfigError naming path
  → resolveSchemaMapping(parsed)    // reuses all existing validation/defaulting
```

Call sites to update (schema-qualify instead of bare `quoteIdent`):
`src/adapters/backends/pg.ts` (adapter queries), `src/adapters/backends/
pg-admin.ts` (admin repo queries), `src/engine/row-policies/sql.ts` /
`src/engine/column-policies/sql.ts` (generated DDL/view SQL — these already
take a `schema` option; after this change that option can be sourced from
`SchemaMapping.schema` via the bridge instead of being independently typed
in).

## Configuration

- `SchemaMapping.schema?: string` — new, optional, default `'public'`,
  validated with the existing `IDENTIFIER_PATTERN`. Not a secret.
- `loadSchemaMappingFromFile(path: string)` — `path` is a plain string the
  consumer already has (e.g. from their own config system); the library
  does not read `process.env` to resolve it, consistent with existing
  CLAUDE.md constraints.

## Error model

- `createConfigError('schemaMapping.schema')` — invalid schema identifier,
  same factory and message shape as existing field errors.
- `createConfigError('schemaMapping (file: <path>)')` — file missing or
  unreadable at the given path.
- `createConfigError('schemaMapping (file: <path>, parse error)')` —
  malformed JSON, with the underlying `SyntaxError` as `cause`.
- No new error classes — reuses `ConfigError` throughout, consistent with
  `resolveSchemaMapping`'s existing behavior.

## Lifecycle

Pure, synchronous, no connections or timers — `resolveSchemaMapping` and
`loadSchemaMappingFromFile` are called once at app startup when building the
mapping passed into `createPgAdapter`/`createPgAdminRepository`/etc.,
exactly like today.

## Packaging

No new entry point; `schema` and `loadSchemaMappingFromFile` ship from the
existing `zap-grant` root export (`src/index.ts`) alongside
`resolveSchemaMapping`.

## Testing

- **Unit (`test/engine/schema-mapping.test.ts`):** `schema` defaults to `'public'`
  when omitted; invalid `schema` identifier throws `ConfigError`;
  `quoteQualified` returns unqualified output for `'public'`/undefined and
  qualified output otherwise.
- **Unit (`test/row-policies/schema-mapping-bridge.test.ts` or existing bridge test
  file):** `toRowPolicyCoreMapping` inherits `mapping.schema`; `opts.schema`
  overrides it when both are set.
- **Unit (`test/engine/schema-mapping-file.test.ts`):** `loadSchemaMappingFromFile`
  happy path (partial file, confirms per-field default fallback); missing
  file, malformed JSON, and invalid-identifier-in-file all throw
  `ConfigError` with the path in the message.
- **Contract (real Postgres, if a schema-qualified test DB is available in
  CI):** adapter + admin-repo smoke query against a table created in a
  non-`public` schema, with `search_path` left at its Postgres default —
  confirms the query succeeds purely from `schema` qualification.
- **Regression:** existing `SchemaMapping`/adapter/admin-repo/row-policy/
  column-policy test suites continue to pass unmodified, proving
  Requirement 1.3/4.5 (no behavior change when `schema` is omitted).

## Compatibility

Purely additive: `schema` is optional and defaults to today's implicit
behavior (`'public'`, unqualified identifiers). Existing consumers who never
set `schema` or call `loadSchemaMappingFromFile` see byte-identical
generated SQL. No export is renamed or removed.
