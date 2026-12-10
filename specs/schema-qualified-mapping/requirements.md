# Requirements: Schema-qualified `SchemaMapping`

## Introduction

`SchemaMapping` identifies the tables/columns the library's Postgres adapter,
admin repository, and row/column-policy SQL generators operate on. Today
every `table` field is validated against a bare-identifier pattern
(`/^[a-zA-Z_][a-zA-Z0-9_]*$/`), so a dotted, schema-qualified name such as
`"zg_core.organizations"` is rejected outright — there is no `schema` field
anywhere in `SchemaMapping` to express "these tables live in a non-default
Postgres schema." The only way a consumer can point the library at a custom
schema today is the Postgres connection's `search_path`, which is undocumented
as load-bearing and has its own correctness hazard (setting it via a
`pool.on('connect', ...)` listener races with the first query on a freshly
acquired client).

Consumers: backend engineers integrating `zap-grant` into an app whose tables
live in a schema other than `public` (a validated real-world case — see
`ZAP-GRANT-INTEGRATION-NOTES.md` item 1).

## Requirements

### Requirement 1: Explicit schema on `SchemaMapping`

**User story:** As a backend engineer, I want to declare which Postgres
schema my tables live in as part of `SchemaMapping`, so the library can find
them without my app depending on `search_path`.

**Acceptance criteria**

1. WHEN a consumer constructs a `SchemaMapping` THEN the library SHALL accept
   an optional `schema` field (defaulting to `"public"` when omitted),
   validated against the same identifier allow-list used for table/column
   names.
2. WHEN `schema` is set on a `SchemaMapping` THEN every SQL statement the
   adapter, admin repository, and row/column-policy generators emit against
   that mapping's tables SHALL schema-qualify the table reference (e.g.
   `"zg_core"."organizations"`) rather than relying on the caller's
   `search_path`.
3. IF `schema` is omitted THEN the library SHALL behave exactly as it does
   today (unqualified identifiers, `public` via `search_path` or default),
   so existing consumers see no behavior change.
4. IF `schema` contains an invalid identifier (per Requirement 1.1's
   allow-list) THEN the library SHALL throw a `ConfigError` naming the field,
   not emit unsafe or malformed SQL.

### Requirement 2: Flow-through to `toRowPolicyCoreMapping`

**User story:** As a backend engineer, I want the schema I set on
`SchemaMapping` to carry over automatically when deriving the row/column
policy core mapping, so I don't have to specify it twice and risk the two
configs drifting apart (see `ZAP-GRANT-INTEGRATION-NOTES.md` item 8).

**Acceptance criteria**

1. WHEN `toRowPolicyCoreMapping(schemaMapping, opts)` is called and
   `schemaMapping.schema` is set THEN the resulting `RowPolicyCoreMapping`
   SHALL use that schema unless `opts.schema` explicitly overrides it.
2. IF both `schemaMapping.schema` and `opts.schema` are set and disagree
   THEN `opts.schema` SHALL win, and the library SHALL document this
   precedence.

### Requirement 3: No reliance on `search_path` required

**User story:** As a backend engineer, I want a fully working integration
against a custom schema without setting `search_path` anywhere, so I avoid
the documented connect-listener race entirely.

**Acceptance criteria**

1. WHEN `schema` is set on every relevant `SchemaMapping`/`RowPolicyCoreMapping`/
   `ColumnMaskViewSqlOptions` THEN a consumer SHALL be able to run the full
   adapter + admin-repo + row-policy + column-policy surface against a
   non-`public` schema with no `search_path` configuration on the pool.
2. The library's docs SHALL state explicitly that `schema` (not
   `search_path`) is the supported way to target a non-default schema, and
   SHALL warn about the connect-listener race for anyone who still chooses
   to use `search_path` instead.

### Requirement 4: Explicit config-file loading for schema mapping

**User story:** As a backend engineer, I want to declare my full schema
mapping (including `schema`) in a JSON config file and have the library
parse and validate it for me, so I don't have to hand-write a
`PartialSchemaMapping` object in code.

**Acceptance criteria**

1. The library SHALL provide a function (e.g. `loadSchemaMappingFromFile(path)`)
   that reads a JSON file at a path the consumer passes explicitly, parses
   it as a `PartialSchemaMapping`, and resolves it via the same
   `resolveSchemaMapping` merge used today — deep-merging each provided
   table/column onto `DEFAULT_SCHEMA_MAPPING` field by field, so a config
   file that omits a table, or a field within a table, falls back to that
   field's default individually.
2. The library SHALL NOT scan the filesystem, the working directory, or any
   conventional/well-known filename on its own — a config file is only ever
   read when the consumer supplies its path explicitly, consistent with this
   project's standing rule against hidden, environment-dependent behavior
   (no auto-discovery, no implicit `.env`-style loading).
3. IF the file at the given path does not exist, is not valid JSON, or does
   not match the `PartialSchemaMapping` shape THEN the library SHALL throw a
   `ConfigError` naming the path and the specific problem (missing file,
   parse error, or the offending field), not fail silently or fall back to
   defaults.
4. IF the parsed config contains an invalid identifier anywhere (table name,
   column name, `schema`) THEN the same identifier allow-list validation as
   Requirement 1.1/1.4 SHALL apply, rejecting it with a `ConfigError`.
5. A consumer who does not call this function SHALL be unaffected — passing
   a `PartialSchemaMapping` object directly to `resolveSchemaMapping` (today's
   only mechanism) SHALL continue to work exactly as before.

## Out of scope

- **Cross-schema mappings within one `SchemaMapping`** (e.g. `organizations`
  in `zg_core` but `roles` in `zg_sec`) — this version assumes one schema per
  `SchemaMapping`/`RowPolicyCoreMapping` instance. A per-table schema override
  may be considered later if real usage demands it.
- **Automatic `search_path` management** — the library will not set or read
  `search_path` itself; schema-qualification is the only supported mechanism
  going forward.
- **Non-Postgres backends.**
