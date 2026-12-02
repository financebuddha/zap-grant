# Tasks: Consistent schema resolution across column-policy call sites

One task at a time; mark `[x]` only after `npm run typecheck` and `npm test`
pass.

- [x] 1. Shared `ColumnPolicyLocation` type
  - [x] 1.1 Defined `ColumnPolicyLocation` (`schema?`, `policyTable?`) in
        `src/engine/column-policies/sql.ts`, exported from
        `src/engine/column-policies/index.ts` (via existing `export *`)
        and `src/index.ts`.
  - [x] 1.2 Unit tests: identifiers on `ColumnPolicyLocation` validated via
        the existing `assertIdentifier`/`assertPolicyIdentifier` paths
        (same `ConfigError` coverage as the pre-existing `schema`/
        `policySchema` options).
  - _Requirements: 1.1_

- [x] 2. Wire `location` into the four call sites
  - [x] 2.1 `generateColumnPolicyBaseSql` (`src/engine/column-policies/sql.ts`):
        `opts.schema ?? opts.location?.schema ?? 'public'` (and the
        `policyTable` analogue).
  - [x] 2.2 `generateColumnMaskViewSql` (same file): same precedence for
        `policySchema`/`policyTable` via `opts.location`.
  - [x] 2.3 `assertColumnsWritable` (`src/engine/column-policies/write-guard.ts`):
        same precedence for `opts.policySchema` via `opts.location`.
  - [x] 2.4 `createPgColumnPolicyRepository` (`src/adapters/backends/pg-column-policies.ts`):
        same precedence for `opts.schema`/`opts.policyTable` via `opts.location`.
  - [x] 2.5 Unit tests in `test/column-policies/sql.test.ts`:
        `location`-only resolves correctly for both generators; explicit
        per-call option still wins when both given; omitting both
        defaults unchanged (regression — full suite passes unmodified).
  - _Requirements: 1.1, 1.2, 1.3_

- [x] 3. Integration coverage
  - [x] 3.1 `test/column-policies/location.test.ts`: one
        `ColumnPolicyLocation` with a non-`public` schema, passed to all
        four call sites against a real Postgres test DB; full
        generate → apply → write-check → repository-CRUD flow succeeds
        end-to-end.
  - [x] 3.2 Same file: a deliberately mismatched `location.schema` at one
        call site (`assertColumnsWritable` pointed at a schema
        `zg_column_writable` was never created in) confirms the resulting
        Postgres "does not exist" error propagates with the schema name
        visible, not swallowed or silently matching an unrelated object.
  - _Requirements: 2.1_

- [x] 4. Documentation
  - [x] 4.1 README column-masking section: documented `ColumnPolicyLocation`
        with a runnable example showing it passed to all four call sites
        instead of repeating `schema`/`policySchema` strings.
  - [x] 4.2 `CHANGELOG.md`: `Unreleased`/`Added` entry.
  - [x] 4.3 Full suite green: `npm run typecheck` (clean), `npm test`
        (335/335 passing, zero existing call sites needed changes), `npm
        run lint` (clean).
  - _Requirements: 2.2_
