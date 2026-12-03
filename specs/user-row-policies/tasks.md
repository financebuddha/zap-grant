# Tasks: User row policies (userId-based row-level security)

Implementation plan for `requirements.md` / `design.md`. One task at a time; mark `[x]` only after `npm run typecheck`
and `npm test` pass (and `npm run test:mapped` from task 8 on). Mirrors the row-policies / column-policies layout:
engine code in `src/engine/user-row-policies/`, the Postgres adapter in `src/adapters/backends/`, tests in
`test/user-row-policies/`. Nothing is exported from the public entry points until task 10, so earlier tasks can never
change the published API by accident.

- [x] 1. Types, validation and defaults (pure)
  - [x] 1.1 `src/engine/user-row-policies/policy-types.ts`: `UserRowNoMatch`, `UserRowColumnKind`, `UserRowTableRef`,
        `UserRowSupport`, `UserRowJunction`, `CreateUserRowPolicyInput`, `UpdateUserRowPolicyInput`, `UserRowPolicy`,
        `ListUserRowPoliciesFilter`, `UserRowDecision`, `UserRowPolicyRepository`, `UserRowPolicyStoreOptions`, with
        TSDoc.
  - [x] 1.2 `validation.ts`: identifier checks (every schema/table/column, `ConfigError` naming the field), enums
        (`whenNoRecord`, `whenNoIdentity`, kinds), uuid list for `bypassRoleIds`, `junction` ⇔ `support.keyColumn`,
        `scope` needs both `column` and `value`.
  - [x] 1.3 `normalize.ts`: apply defaults (`public`, `'deny'`, `'deny'`, `[]`, `true`, `'scalar'`), and merge an update
        onto a stored policy before re-validation.
  - [x] 1.4 Unit tests `test/user-row-policies/validation.test.ts` and `normalize.test.ts`: every `ConfigError` field,
        every default, update merge keeps omitted fields.
  - _Requirements: 1.1, 1.2, 1.3, 1.5, 4.4, 5.2, 9.2, 10.5_

- [x] 2. Base SQL generator (pure)
  - [x] 2.1 `sql-base.ts`: `generateUserRowPolicyBaseSql(opts)` — storage table with identifier/enum/pairing CHECK
        constraints and the active-policy index; audit columns/trigger via the existing `buildAuditColumnsAndTriggerSql`
        / `buildCurrentCallerIdFunctionSql` / `buildSetAuditColumnsFunctionSql`; options validated as in row policies
        (`schema`, `policyTable`, `core`, `session`).
  - [x] 2.2 Same file: `zg_user_row_check(d jsonb, r jsonb)` (`IMMUTABLE`, `PARALLEL SAFE`): deny → false, allow →
        true, filter → every check matches and target not NULL.
  - [x] 2.3 Same file: `zg_user_row_filter(p_schema, p_table)` (plpgsql, `STABLE`, invoker, `SET search_path =
        pg_catalog`): identity → bypass (static core assignments, optional `active`) → shape template via
        `format('%I')` + `USING` → no-record handling → checks; returns the decision `jsonb`. The two function bodies
        live in `sql-functions.ts` (the six shape templates are branches inside `zg_user_row_filter`), keeping
        `sql-base.ts` for options and the storage table.
  - [x] 2.4 Unit tests `sql-base.test.ts`: every identifier quoted, no value interpolated, `IF NOT EXISTS` /
        `OR REPLACE` everywhere, custom schema/table/core/GUC names reflected, invalid options → `ConfigError`.
  - _Requirements: 1.4, 3.3, 3.4, 3.5, 4.1–4.3, 5.1–5.3, 6.1, 6.3, 6.4, 6.6, 8.4, 8.5, 9.1, 9.3, 10.1–10.5, 10.8, 10.9_

- [x] 3. Per-table SQL generator (pure)
  - [x] 3.1 `sql-table.ts`: `generateUserRowPolicyTableSql(opts)` — `ENABLE ROW LEVEL SECURITY` (never `FORCE`),
        `RESTRICTIVE` `zg_user_row_access` with `(SELECT zg_user_row_filter(...))`, `FOR ALL … WITH CHECK` by default
        or `FOR SELECT` with `includeWrites: false`, permissive `FOR ALL` base policy only when `standalone`; TSDoc with
        the rollout and owner/superuser warnings.
  - [x] 3.2 Unit tests `sql-table.test.ts`: each option combination, `DROP POLICY IF EXISTS` before every `CREATE`,
        sub-select wrapper present, invalid identifiers → `ConfigError`.
  - _Requirements: 6.2, 6.3, 6.4, 6.6, 7.1, 7.2, 8.1, 8.2, 8.3, 12.1, 13.1_

- [x] 4. Decision parsing and WHERE building (pure)
  - [x] 4.1 `decision.ts`: parse the function's `jsonb` into `UserRowDecision` (reject unknown shapes loudly); build
        `{ sql, params }` from a decision, alias and `paramOffset` — `FALSE` / `TRUE` / `"a"."col"::text = ANY($n::text[])
        AND …`.
  - [x] 4.2 Unit tests `decision.test.ts`: deny / allow / one and several checks, parameter numbering from any offset,
        values only in `params`, invalid alias → `ConfigError`.
  - _Requirements: 11.3, 11.4_

- [x] 5. Test fixtures for the real-database suites
  - [x] 5.1 `test/user-row-policies/fixtures.ts`: apply both generated SQLs to the test database; create a non-owner
        `NOBYPASSRLS` app role with the needed grants; protected table `reports(id, lender_code text)`; one support table
        per shape — pair rows, `text[]` values, `jsonb` values, `uuid[]` users, `jsonb` users, junction `user_teams` +
        `team_lenders`; helpers to run a query as the app role with/without a bound user id (via
        `withCallerTransaction`).
  - [x] 5.2 Smoke test that the fixtures apply twice on a fresh schema and the app role can query `reports`.
  - _Requirements: 6.4 (and the base for tasks 6–9)_

- [x] 6. Catalog introspection and the repository (adapter)
  - [x] 6.1 `src/adapters/backends/pg-user-row-introspection.ts`: one query resolving every named table/column to its
        type (`pg_attribute` / `pg_type`); resolve `'array'` to `pg_array` / `jsonb_array`; `InvalidReferenceError` for
        missing tables/columns and kind mismatches; `ConfigError` for unsupported types; recursion check against stored
        policies.
  - [x] 6.2 `src/adapters/backends/pg-user-row-policies.ts`: `createPgUserRowPolicyRepository(db, opts)` — create,
        update (load → merge → validate → write), delete, get, list (table / active filters), `enforced` via
        `relrowsecurity` + `pg_policy` in the same query (row mapping split into `pg-user-row-mapping.ts`), missing id → `null` / `false`; never touches support rows.
  - [x] 6.3 Same file: `resolveDecision({ userId, table })` — one client, `BEGIN`, transaction-local
        `set_config(userIdGuc)` (skipped for `null`), `SELECT zg_user_row_filter`, `ROLLBACK`, release in `finally`.
  - [x] 6.4 `src/engine/user-row-policies/admin.ts`: the five thin admin functions; `where.ts`: `userRowWhere` =
        `resolveDecision` + `decision.ts`.
  - [x] 6.5 Tests `repository.test.ts` (real DB): CRUD round trip, defaults stored, audit columns filled, `enforced`
        false → true after applying the table SQL, missing ids, every `InvalidReferenceError` / `ConfigError` case
        (missing table/column, junction without key, kind mismatch both ways, unsupported type, recursion both ways), a
        hostile identifier inserted directly is rejected by the CHECK constraint, support table rows unchanged.
  - _Requirements: 1.4, 2.1–2.10, 5.4, 6.5, 6.6, 10.6, 10.7, 11.1_

- [x] 7. Enforcement behaviour (real DB, as the app role)
  - [x] 7.1 `enforcement.test.ts`: user with records sees only their values; union across rows; scope narrows; NULL
        target hidden; uuid/varchar and integer/text comparisons match.
  - [x] 7.2 Same file: no record → deny vs allow; deleting the last record flips on the next query; no identity /
        malformed identity → deny by default, allow when `whenNoIdentity: 'allow'`.
  - [x] 7.3 Same file: by default (`includeWrites: true`) `UPDATE` / `DELETE` — even bare ones — reach only visible rows
        and an `INSERT` / `UPDATE` producing an invisible row is rejected; with `includeWrites: false`, `INSERT` is not
        filtered, a bare `UPDATE` / `DELETE` reaches every row, and a column-reading `UPDATE` out of view or
        `INSERT … RETURNING` of an invisible row is rejected.
  - [x] 7.4 Same file: two policies AND; inactive policy ignored; `standalone: false` intersects a role-based
        `zg_row_access` on the same table (never widens); bypass role sees all, inactive bypass assignment does not.
  - _Requirements: 3.1–3.5, 4.1–4.3, 5.1–5.3, 7.1, 7.2, 8.1–8.5, 9.1–9.3_

- [x] 8. Support shapes and both schema mappings (real DB)
  - [x] 8.1 `shapes.test.ts`: for each of the six shapes — records filter, duplicates harmless, empty array / NULLs /
        dangling junction count as no record, scope applies to the support side only.
  - [x] 8.2 Run the user-row suites under `npm run test:mapped` (custom `core` mapping for bypass roles) and fix any
        mapping gaps.
  - _Requirements: 9.3, 10.1–10.5, 10.8, 10.9_

- [x] 9. Equivalence and performance (real DB)
  - [x] 9.1 `equivalence.test.ts`: for every shape × fixture user (including no record, no identity, bypass), ids from
        `SELECT … WHERE <userRowWhere>` as the owner equal ids from a plain `SELECT` under RLS as the app role.
  - [x] 9.2 `performance.test.ts`: with `track_functions = 'pl'`, a `SELECT` over 1 000 rows raises
        `pg_stat_user_functions.calls` for `zg_user_row_filter` by exactly 1, for each shape.
  - _Requirements: 10.10, 11.2, 12.1, 12.2_

- [x] 10. Public API, docs and release notes
  - [x] 10.1 `src/engine/user-row-policies/index.ts`; export types, generators, admin functions and `userRowWhere` from
        `src/index.ts`, and `createPgUserRowPolicyRepository` (+ `UserRowPolicyStoreOptions`) from the pg entry point.
  - [x] 10.2 Extend `test/public-api.test.ts` with every new export; run `npm run build` and `npm pack --dry-run` and
        check the file list is unchanged apart from the new code.
  - [x] 10.3 TSDoc on every export (params, return, thrown errors, `@example`).
  - [x] 10.4 README: new "User row policies" section — quickstart for the shield example (`mis_lender_assignments`),
        every option, the privilege model (non-owner `NOBYPASSRLS` role; `SELECT` on support, policy and — for bypass —
        assignments tables), the `whenNoRecord: 'allow'` warning, and that `UPDATE` / `DELETE` through the app role
        are unprotected with `includeWrites: false`; link it from
        `docs/Row & Column Security Integration.md`.
  - [x] 10.5 `CHANGELOG.md` "Added" entry; `specs/user-row-policies/progress.md` with the final status.
  - _Requirements: 2.1, 6.1, 6.2, 11.1, 13.1, 13.2, 13.3, 13.4_

## After the library (outside zap-grant, for tracking only)

Not part of this spec; listed so the order is clear. They start once task 10 is merged and a new tarball is vendored.

- shield-api: vendor the new zap-grant; apply the generated base SQL to `shield_combined` (schema `mis_ingestion`);
  admin-only GraphQL for user row policy CRUD, a table/column catalog limited to `PG_SCHEMA` minus zap-grant's own
  tables, "test as user" (decision + row count) and "setup SQL" for tables not yet enforced.
- shield: the user-based policy page at `/temp/row-security` (target table → target column → support table → support
  value column → support userId column, "when the user has no assignment", advanced junction / scope / bypass roles /
  no-identity, enforced badge with copyable setup SQL, test as user).
