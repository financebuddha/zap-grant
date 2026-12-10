# Tasks: Schema-qualified `SchemaMapping`

One task at a time; mark `[x]` only after `npm run typecheck` and `npm test`
pass.

- [x] 1. `schema` field on `SchemaMapping`
  - [x] 1.1 Add `schema?: string` to `SchemaMapping` in
        `src/engine/schema-mapping.ts`; default to `'public'` in
        `DEFAULT_SCHEMA_MAPPING`; validate via existing
        `assertValidIdentifier` in `resolveSchemaMapping`.
  - [x] 1.2 Add `quoteQualified(schema, table)` helper alongside
        `quoteIdent` in the same file: returns `quoteIdent(table)` when
        `schema` is `'public'`/undefined, else
        `` `${quoteIdent(schema)}.${quoteIdent(table)}` ``.
  - [x] 1.3 Unit tests in `test/engine/schema-mapping.test.ts`: default schema,
        invalid schema identifier throws `ConfigError`, `quoteQualified`
        output for both branches.
  - _Requirements: 1.1, 1.3, 1.4_

- [x] 2. Thread schema qualification through SQL-emitting call sites
  - [x] 2.1 Update `src/adapters/backends/pg.ts` (adapter queries) to call
        `quoteQualified(mapping.schema, table.table)` instead of
        `quoteIdent(table.table)` for every table reference.
  - [x] 2.2 Update `src/adapters/backends/pg-admin.ts` (admin repo query
        builders) the same way.
  - [x] 2.3 Regression run of existing adapter/admin-repo test suites with
        `schema` omitted — confirm byte-identical SQL output to before this
        change. Added `test/adapters/pg.custom-schema.test.ts`: full
        adapter + admin-repo flow against a non-public schema with no
        `search_path` set on the pool.
  - _Requirements: 1.2, 1.3_

- [x] 3. `toRowPolicyCoreMapping` schema pass-through
  - [x] 3.1 In `src/engine/row-policies/schema-mapping-bridge.ts`, set
        `core.schema = opts?.schema ?? mapping.schema ?? 'public'`.
  - [x] 3.2 Unit test: mapping-only schema flows through; explicit
        `opts.schema` overrides it when both are set.
  - _Requirements: 2.1, 2.2_

- [x] 4. Explicit config-file loading
  - [x] 4.1 Add `loadSchemaMappingFromFile(path: string): SchemaMapping` in
        `src/engine/schema-mapping.ts`: reads the file at `path`,
        `JSON.parse`s it, passes the result to `resolveSchemaMapping`. No
        filesystem scanning or conventional filename lookup — `path` must
        be supplied by the caller every time.
  - [x] 4.2 Wrap file-read and JSON-parse errors in `ConfigError` naming
        `path` and the failure kind (missing file vs. parse error). (Note:
        this codebase's `createConfigError` factory takes a field string
        only, no `cause` slot — the failure kind is encoded in the field
        string instead, consistent with every other `ConfigError` call
        site in this file.)
  - [x] 4.3 Unit tests in `test/engine/schema-mapping-file.test.ts`: happy
        path with a partial fixture file (confirms per-field default
        fallback for omitted tables/columns); missing file; malformed
        JSON; non-object JSON; invalid identifier inside the file — each
        asserts a `ConfigError` with `path` in the message.
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5_

- [x] 5. Documentation & export
  - [x] 5.1 Export `loadSchemaMappingFromFile` from `src/index.ts` alongside
        `resolveSchemaMapping` (via existing `export * from
        '@/engine/schema-mapping.js'`).
  - [x] 5.2 `README.md`: documented `schema` on `SchemaMapping`, the
        qualification behavior, `loadSchemaMappingFromFile`, and stated
        explicitly that `search_path` is not read or required by the
        library — including the connect-listener race as a reason to avoid
        it.
  - [x] 5.3 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [x] 5.4 Full suite green: `npm run typecheck` (clean), `npm test`
        (308/308 passing, only 2 pre-existing tests updated to reflect the
        now-explicit `'public'` default where they'd previously asserted
        `undefined` — semantically identical, not a behavior change), `npm
        run lint` (clean).
  - _Requirements: 3.1, 3.2_
