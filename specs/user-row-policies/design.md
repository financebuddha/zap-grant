# Design: User row policies (userId-based row-level security)

## Overview

A user row policy is a row in a new storage table, `user_row_policies`, that names a protected table, the column to
compare, and how to find a user's allowed values in an integrator-owned support table (pair rows, arrays, or a
junction). Postgres row-level security enforces it through one generic, `RESTRICTIVE` policy per protected table:

```sql
USING (zg_user_row_check((SELECT zg_user_row_filter('mis_ingestion', 'processing_email')), to_jsonb(processing_email)))
```

- `zg_user_row_filter(schema, table)` (plpgsql, `STABLE`, invoker) reads the table's active policies and the bound user
  id, runs one quoted dynamic lookup per policy against its support table, and returns a small `jsonb` **decision**:
  deny everything, allow everything, or "column X must be one of [values]" checks. Wrapped in `(SELECT …)` it is an
  uncorrelated sub-select, so Postgres evaluates it **once per statement** (an InitPlan), not per row (Req 12).
- `zg_user_row_check(decision, row)` (sql, `IMMUTABLE`) is the cheap per-row part: `false` for deny, `true` for allow,
  otherwise `row ->> column = ANY(values)` for every check.

Policies are data: creating, changing or deactivating one is an `INSERT`/`UPDATE`/`DELETE` on `user_row_policies`
(Req 1, 2). The only DDL is one-time setup — the shared objects, and enabling RLS once per protected table — returned
as SQL text for the developer to review and apply (Req 6). Identity is the existing `zapgrant.user_id` session setting,
written by `setCallerIdentity` / `withCallerIdentity` / `createIdentityAwarePool`; no `orgId` is needed (Req 5.4).

**Alternatives rejected**

- **Static SQL per policy** (generate a policy whose `USING` names the support table and columns directly). Fastest
  per row and needs no dynamic SQL, but every policy change would need DDL and a deploy — contradicting Req 1 / 2
  (policies are runtime data managed through CRUD).
- **Dynamic lookup per row** (`zg_user_row_visible(table, to_jsonb(row))` running the support query for every row, as
  the role-based `zg_row_visible` does). Simple, but cost = rows × support lookups (fails Req 12).
- **Copying support data into a zap-grant table** (sync `mis_lender_assignments` into `user_row_values`). Rejected:
  zap-grant must not own or mirror the integrator's mapping (Req 2.8), and a sync can lag (Req 4.3 requires the next
  query to see a change).
- **Extending the role-based `row_policies`** with a `user_id` column. Rejected: Req 2.2 requires a separate family, and
  role policies are permissive/default-deny by role, which cannot express `whenNoRecord: 'allow'`.
- **Executing the setup DDL from `createUserRowPolicy`** when a table is not yet protected. Rejected: the library never
  runs DDL (Req 6.3); `enforced: false` reports the gap instead (Req 2.6, 6.5).

## Public API

All additions; no existing signature changes. Root entry `zap-grant` gets the types, generators, admin functions and
`userRowWhere`; `zap-grant/adapters/backends/pg` gets the repository factory (same split as row policies).

```ts
// ---- Types (src/engine/user-row-policies/policy-types.ts) ----

export type UserRowNoMatch = 'deny' | 'allow';
export type UserRowColumnKind = 'scalar' | 'array';

export interface UserRowTableRef {
  /** Defaults to `public`. */
  schema?: string;
  name: string;
}

/** Where a user's allowed values come from (Req 10). */
export interface UserRowSupport {
  schema?: string;
  table: string;
  /** Column holding the user id (scalar) or user ids (array, Req 10.3). */
  userColumn: string;
  userKind?: UserRowColumnKind; // default 'scalar'
  /** Column holding the allowed value (scalar) or values (array, Req 10.2). */
  valueColumn: string;
  valueKind?: UserRowColumnKind; // default 'scalar'
  /** Required with `junction`: support column matched against the junction's `keyColumn` (Req 10.4). */
  keyColumn?: string;
  /** Only support rows with `column = value` count (Req 3.3, 10.9). */
  scope?: { column: string; value: string };
}

/** user → group → values (Req 10.4). Junction columns are scalar. */
export interface UserRowJunction {
  schema?: string;
  table: string;
  userColumn: string;
  keyColumn: string;
}

export interface CreateUserRowPolicyInput {
  table: UserRowTableRef;
  targetColumn: string;
  support: UserRowSupport;
  junction?: UserRowJunction | null;
  whenNoRecord?: UserRowNoMatch;   // default 'deny'  (Req 1.2, 4)
  whenNoIdentity?: UserRowNoMatch; // default 'deny'  (Req 5.2)
  bypassRoleIds?: string[];        // default []      (Req 9)
  active?: boolean;                // default true    (Req 1.3)
}

/** Partial update: omitted fields keep their value; the merged policy is re-validated in full. */
export type UpdateUserRowPolicyInput = { id: string } & Partial<CreateUserRowPolicyInput>;

export interface UserRowPolicy {
  id: string;
  table: Required<UserRowTableRef>;
  targetColumn: string;
  /** Kinds are resolved: 'array' covers Postgres arrays and jsonb arrays (Req 10.5). */
  support: Required<Omit<UserRowSupport, 'keyColumn' | 'scope'>> & Pick<UserRowSupport, 'keyColumn' | 'scope'>;
  junction: Required<UserRowJunction> | null;
  whenNoRecord: UserRowNoMatch;
  whenNoIdentity: UserRowNoMatch;
  bypassRoleIds: string[];
  active: boolean;
  /** True when RLS is enabled on the table with the generated policy (Req 2.6). */
  enforced: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface ListUserRowPoliciesFilter {
  table?: UserRowTableRef; // Req 2.5
  active?: boolean;
}

export interface UserRowPolicyRepository {
  createPolicy(input: CreateUserRowPolicyInput): Promise<UserRowPolicy>;
  updatePolicy(input: UpdateUserRowPolicyInput): Promise<UserRowPolicy | null>;
  deletePolicy(id: string): Promise<boolean>;
  getPolicy(id: string): Promise<UserRowPolicy | null>;
  listPolicies(filter?: ListUserRowPoliciesFilter): Promise<UserRowPolicy[]>;
  /** The decision `zg_user_row_filter` returns for this user and table (used by userRowWhere). */
  resolveDecision(input: { userId: string | null; table: UserRowTableRef }): Promise<UserRowDecision>;
}

/** What a user may see in one table, after every active policy (Req 3–5, 8.4, 9, 10). */
export type UserRowDecision =
  | { kind: 'deny' }
  | { kind: 'allow' }
  | { kind: 'filter'; checks: Array<{ column: string; values: string[] }> };

// ---- Admin functions (src/engine/user-row-policies/admin.ts) — thin, like row-policies/admin.ts ----
export function createUserRowPolicy(repo: UserRowPolicyRepository, input: CreateUserRowPolicyInput): Promise<UserRowPolicy>;
export function updateUserRowPolicy(repo: UserRowPolicyRepository, input: UpdateUserRowPolicyInput): Promise<UserRowPolicy | null>;
export function deleteUserRowPolicy(repo: UserRowPolicyRepository, id: string): Promise<boolean>;
export function getUserRowPolicy(repo: UserRowPolicyRepository, id: string): Promise<UserRowPolicy | null>;
export function listUserRowPolicies(repo: UserRowPolicyRepository, filter?: ListUserRowPoliciesFilter): Promise<UserRowPolicy[]>;

// ---- Setup SQL (src/engine/user-row-policies/sql-*.ts) — pure, never executed (Req 6) ----
export interface UserRowPolicyBaseSqlOptions {
  schema?: string;            // where user_row_policies + functions live; default 'public'
  policyTable?: string;       // default 'user_row_policies'
  core?: RowPolicyCoreMapping; // assignments table for bypassRoleIds (Req 9.3); reuses the row-policy type
  session?: RowPolicySessionConfig; // reuses the row-policy GUC names (Req 5.4)
}
export function generateUserRowPolicyBaseSql(opts?: UserRowPolicyBaseSqlOptions): { sql: string };

export interface UserRowPolicyTableSqlOptions {
  schema?: string;        // protected table's schema; default 'public'
  table: string;
  policySchema?: string;  // where the functions live; default 'public'
  policyName?: string;    // default 'zg_user_row_access'
  includeWrites?: boolean; // default true (Req 7)
  standalone?: boolean;    // default true  (Req 8.2)
}
export function generateUserRowPolicyTableSql(opts: UserRowPolicyTableSqlOptions): { sql: string };

// ---- App-side filter (src/engine/user-row-policies/where.ts) (Req 11) ----
export function userRowWhere(
  repo: UserRowPolicyRepository,
  input: { userId: string | null; schema?: string; table: string },
  alias: string,
  paramOffset: number
): Promise<{ sql: string; params: unknown[] }>;

// ---- Repository factory (zap-grant/adapters/backends/pg) ----
export interface UserRowPolicyStoreOptions {
  schema?: string;      // default 'public'
  policyTable?: string; // default 'user_row_policies'
  policyName?: string;  // RLS policy name checked for `enforced`; default 'zg_user_row_access'
  session?: RowPolicySessionConfig; // used by resolveDecision
}
export function createPgUserRowPolicyRepository(db: PgQueryable, opts?: UserRowPolicyStoreOptions): UserRowPolicyRepository;
```

Internal (not exported): identifier/enum validation, catalog introspection, decision parsing, SQL builders.

## Architecture

```
src/engine/user-row-policies/
  policy-types.ts   public types above
  validation.ts     pure: identifiers, enums, uuid lists, junction/keyColumn rules       (Req 1.5, 4.4)
  normalize.ts      pure: apply defaults, merge an update onto a stored policy           (Req 1.2, 1.3, 5.2)
  sql-base.ts       pure: generateUserRowPolicyBaseSql                                   (Req 6.1, 6.4, 6.6, 9, 10, 12)
  sql-table.ts      pure: generateUserRowPolicyTableSql                                  (Req 6.2, 7, 8)
  decision.ts       pure: parse the jsonb decision; build a WHERE fragment from it       (Req 11)
  where.ts          userRowWhere = repo.resolveDecision + decision.ts                    (Req 11)
  admin.ts          thin pass-throughs to the repository                                 (Req 2.1)
  index.ts
src/adapters/backends/
  pg-user-row-policies.ts         repository: CRUD, enforced flag, resolveDecision       (Req 2)
  pg-user-row-introspection.ts    catalog lookups used to validate references/types     (Req 2.3, 2.4, 2.9, 10.6, 10.7)
```

Functional core / imperative shell: everything in `engine/` is pure (no I/O); the adapter owns all queries. Each file
stays under ~300 lines.

### Storage table (`generateUserRowPolicyBaseSql`)

```sql
CREATE TABLE IF NOT EXISTS "<schema>"."user_row_policies" (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_schema         text NOT NULL,
  table_name           text NOT NULL,
  target_column        text NOT NULL,
  support_schema       text NOT NULL,
  support_table        text NOT NULL,
  support_user_column  text NOT NULL,
  support_user_kind    text NOT NULL,   -- 'scalar' | 'pg_array' | 'jsonb_array' (resolved from 'array' by introspection)
  support_value_column text NOT NULL,
  support_value_kind   text NOT NULL,   -- same three values
  support_key_column   text NULL,
  scope_column         text NULL,
  scope_value          text NULL,
  junction_schema      text NULL,
  junction_table       text NULL,
  junction_user_column text NULL,
  junction_key_column  text NULL,
  when_no_record       text NOT NULL DEFAULT 'deny',
  when_no_identity     text NOT NULL DEFAULT 'deny',
  bypass_role_ids      uuid[] NOT NULL DEFAULT '{}',
  active               boolean NOT NULL DEFAULT true,
  CHECK (when_no_record IN ('deny','allow') AND when_no_identity IN ('deny','allow')),
  CHECK (support_user_kind IN ('scalar','pg_array','jsonb_array') AND support_value_kind IN ('scalar','pg_array','jsonb_array')),
  -- Defense in depth (Req 6.6): every stored identifier matches ^[a-zA-Z_][a-zA-Z0-9_]*$ even if written directly.
  CHECK (table_schema ~ '^[a-zA-Z_][a-zA-Z0-9_]*$' AND table_name ~ '...' AND ... every identifier column ...),
  CHECK ((junction_table IS NULL) = (support_key_column IS NULL)),
  CHECK ((scope_column IS NULL) = (scope_value IS NULL))
);
CREATE INDEX IF NOT EXISTS ... ON ... (table_schema, table_name) WHERE active;
```

plus audit columns and trigger via the existing `buildAuditColumnsAndTriggerSql` / `buildCurrentCallerIdFunctionSql` /
`buildSetAuditColumnsFunctionSql` (Req 1.4), all `CREATE … IF NOT EXISTS` / `CREATE OR REPLACE` (Req 6.4).

### Evaluation: `zg_user_row_filter(p_schema text, p_table text) RETURNS jsonb`

plpgsql, `STABLE`, `SECURITY INVOKER`, `SET search_path = pg_catalog` (so unqualified names cannot be hijacked). For the
table's active policies, in id order:

1. **Identity.** `uid := current_setting(<userIdGuc>, true)`; if empty or not UUID-shaped → apply `when_no_identity`:
   `deny` returns `{"kind":"deny"}` immediately; `allow` skips this policy (Req 5).
2. **Bypass.** If `bypass_role_ids` is not empty and the core assignments table (static, from the `core` option, with
   the optional `active` column) has an active row for `uid` with `role_id = ANY(bypass_role_ids)` → skip (Req 9).
3. **Values.** `EXECUTE format(<shape template>, <%I identifiers>) INTO vals USING uid, scope_value` — one statement per
   policy, identifiers only ever via `%I`, values only via `USING` (Req 6.6). Templates (all `SELECT array_agg(DISTINCT
   x) FROM … WHERE x IS NOT NULL`, user compared as text):

   | Shape | `FROM` / `WHERE` |
   |---|---|
   | pair rows | `%I.%I s WHERE s.%I::text = $1` → `x = s.<value>::text` |
   | value pg array | `%I.%I s, unnest(s.%I) e WHERE s.%I::text = $1` → `x = e::text` |
   | value jsonb array | `… jsonb_array_elements_text(s.%I) e …` |
   | user pg array | `… WHERE $1 = ANY(s.%I::text[])` |
   | user jsonb array | `… WHERE s.%I ? $1` |
   | junction | `%I.%I j JOIN %I.%I s ON s.<key>::text = j.<key>::text WHERE j.<user>::text = $1` |

   `scope` adds `AND s.%I::text = $2` (support side only, Req 10.9).
4. **No record.** `vals` empty/NULL → `when_no_record`: `deny` returns deny; `allow` skips (Req 4, 10.8).
5. **Record.** Append `{ "column": target_column, "values": vals }` to the checks (Req 3).

End: no checks → `{"kind":"allow"}`; otherwise `{"kind":"filter","checks":[…]}`. Several policies on one table are ANDed
because every check must pass (Req 8.4); two policies on the same column intersect naturally. Nothing is cached across
statements, so a support change is seen by the next query (Req 4.3).

### Per-row check: `zg_user_row_check(d jsonb, r jsonb) RETURNS boolean`

`sql`, `IMMUTABLE`, `PARALLEL SAFE`:
`deny → false; allow → true; filter → every check has (r ->> column) IS NOT NULL AND (r ->> column) = ANY(values)`
(NULL target → hidden, Req 3.5). Text comparison works across `uuid`/`varchar`/integers/`numeric`/`boolean` because
`to_jsonb(row) ->> col` and `col::text` produce the same text for exactly the types allowed by Req 2.9 (Req 3.4).

### Per-table SQL (`generateUserRowPolicyTableSql`)

```sql
ALTER TABLE "s"."t" ENABLE ROW LEVEL SECURITY;
-- standalone (default): keep every operation open for the role unless something else restricts it (Req 8.2)
DROP POLICY IF EXISTS "zg_user_row_base" ON "s"."t";
CREATE POLICY "zg_user_row_base" ON "s"."t" AS PERMISSIVE FOR ALL USING (true) WITH CHECK (true);
-- the user row policy only ever narrows (Req 8.1)
DROP POLICY IF EXISTS "zg_user_row_access" ON "s"."t";
CREATE POLICY "zg_user_row_access" ON "s"."t" AS RESTRICTIVE
  FOR ALL                                      -- default; FOR SELECT (no WITH CHECK) when includeWrites: false
  USING ("p"."zg_user_row_check"((SELECT "p"."zg_user_row_filter"('s', 't')), to_jsonb("t")))
  WITH CHECK ("p"."zg_user_row_check"((SELECT "p"."zg_user_row_filter"('s', 't')), to_jsonb("t")));
```

Writes are filtered by default (Req 7.1): the restrictive policy is `FOR ALL` with `WITH CHECK`, so `UPDATE` /
`DELETE` reach only visible rows and writes producing invisible rows are rejected. The base policy is `FOR ALL` so the
restrictive one decides alone. `includeWrites: false` makes the restrictive policy `FOR SELECT`; verified on Postgres
16, Postgres then applies it to `UPDATE` / `DELETE` only when they read columns, so a bare `UPDATE` / `DELETE` reaches
every row — writes are unprotected in that mode and the docs say so (Req 7.2, 13.4). An earlier draft defaulted to
reads-only; it was changed after the enforcement tests proved that gap. With `standalone: false` it is omitted and the restrictive policy intersects whatever permissive policies
exist, e.g. the role-based `zg_row_access` (Req 8.3). `ENABLE`, never `FORCE` — same owner/superuser model and TSDoc
warning as `generateRowPolicyTableSql` (Req 13.1).

### Repository (adapter)

- **Validation before write** (Req 1.5, 2.3, 2.4, 2.9, 2.10, 10.6, 10.7): pure validation, then one introspection query
  reading `pg_attribute`/`pg_type` for every named table/column. It resolves each `'array'` kind to `pg_array` or
  `jsonb_array`, rejects kind mismatches and unsupported types, and checks the recursion rule against the stored
  policies (any protected table that is also a support/junction table, either direction).
- **CRUD** mirrors `pg-row-policies.ts`: parameterised SQL on the configured, quoted storage table; update = load,
  merge (`normalize.ts`), re-validate, write; missing id → `null` / `false` (Req 2.7).
- **`enforced`** (Req 2.6): `relrowsecurity` on the protected table AND a `pg_policies` row named `policyName` on it;
  computed in the same list/get query via a lateral join (one round trip).
- **`resolveDecision`** (Req 11) needs a **pool** (`connect` without `release`); given a client it throws
  `ConfigError`, because binding the user id and rolling back on a client could end the caller's own transaction. CRUD
  works with a pool or a client. It runs inside `BEGIN … ROLLBACK`, `set_config(userIdGuc, userId, true)` (skipped for
  `null`), `SELECT zg_user_row_filter($1, $2)`, parse. Running the database function guarantees RLS and
  `userRowWhere` decide identically (Req 11.2).

### `userRowWhere` (pure part in `decision.ts`)

`deny → { sql: 'FALSE', params: [] }`, `allow → { sql: 'TRUE', params: [] }`, filter →
`"a"."col"::text = ANY($n::text[]) AND …` with each values array as one bind parameter (Req 11.3, 11.4). `alias` and
columns are validated identifiers; `paramOffset` as in `scopeWhere`.

## Configuration

| Option | Where | Default | Validation |
|---|---|---|---|
| `schema`, `policyTable` | base SQL, repository | `public`, `user_row_policies` | identifier → `ConfigError` |
| `core` | base SQL | zap-grant defaults (`toRowPolicyCoreMapping` for custom mappings) | as row policies |
| `session.userIdGuc` | base SQL, repository | `zapgrant.user_id` | GUC pattern → `ConfigError` |
| `schema`, `table`, `policySchema`, `policyName` | table SQL | `public`, —, `public`, `zg_user_row_access` | identifier → `ConfigError` |
| `includeWrites`, `standalone` | table SQL | `true`, `true` | boolean |
| policy fields | create/update | see Public API | Req 1.5, 2.3, 2.4, 2.9, 2.10, 4.4, 10.6, 10.7 |

No secrets, no environment reads, no logging (library rules).

## Error model

Existing factories only; no new error types.

| Error | When | `field` |
|---|---|---|
| `ConfigError` | non-identifier name, bad enum (`whenNoRecord`, `whenNoIdentity`, kinds), non-uuid in `bypassRoleIds`, `junction` without `support.keyColumn` (or the reverse), unsupported column type, recursion, bad generator option, `db` without `query` | e.g. `userRowPolicy.whenNoRecord`, `userRowPolicy.support.valueColumn`, `userRowPolicy.support.table` |
| `InvalidReferenceError` | named table/column does not exist; declared kind does not match the column's real type | e.g. `support.userColumn` with the given value |
| driver error (rethrown unchanged, as `cause` where wrapped) | anything else from Postgres | — |

At query time the generated functions never throw for missing identity or empty support data — they deny or allow per
policy. A support table dropped after a policy was created makes `zg_user_row_filter` raise (Postgres error) rather
than silently allowing: fail loudly, never open.

## Lifecycle

The repository is a plain object over an injected `db` (pool or client); no connections, timers or state of its own.
`resolveDecision` takes one client for its transaction when `db` is a pool and releases it in `finally`.

## Packaging

No new dependencies; `pg` stays an optional peer. Additions are exported from the existing entry points
(`zap-grant`, `zap-grant/adapters/backends/pg`); the public-API contract test lists every new export.

## Testing

- **Unit (pure):** validation and defaults (Req 1, 4.4, 5.2); `normalize` merge; SQL text of both generators —
  quoting, `RESTRICTIVE`, `FOR SELECT` vs `FOR ALL` + `WITH CHECK`, base policy present only when `standalone`,
  `(SELECT …)` wrapper, idempotent `IF NOT EXISTS` / `OR REPLACE` / `DROP POLICY IF EXISTS` (Req 6–8); decision → WHERE
  for deny / allow / filter, parameter offsets (Req 11.3, 11.4).
- **Contract (real Postgres, `test/helpers/test-db.ts`):** apply both generated SQLs; create a non-owner `NOBYPASSRLS`
  role and query as it. Fixtures: protected `reports(lender_code text)` and one support table per shape (pair rows; text[]
  values; jsonb values; uuid[] users; jsonb users; junction `user_teams` + `team_lenders`). Assert:
  - records filter, several records/elements/paths union, scope narrows, NULL target hidden (Req 3, 10.1–10.4, 10.9);
  - no record → deny / allow; empty array / NULLs / dangling junction = no record; deleting the last record flips on the
    next query (Req 4, 10.8);
  - no / malformed identity → deny by default, allow when configured (Req 5);
  - writes open by default, filtered with `includeWrites` (Req 7);
  - two policies AND; inactive policy ignored; `standalone: false` intersects a role-based `zg_row_access` (Req 8);
  - bypass role sees all; inactive bypass assignment does not (Req 9);
  - CRUD, `enforced` before/after applying table SQL, `null`/`false` for missing ids, every `InvalidReferenceError` /
    `ConfigError` case incl. kind mismatch, unsupported type and recursion (Req 2, 10.6, 10.7);
  - applying each generated SQL twice succeeds (Req 6.4); a hostile identifier written straight into the table is
    rejected by the CHECK constraint (Req 6.6);
  - **equivalence:** for every shape and user in the fixtures, `SELECT … WHERE <userRowWhere>` as the owner returns the
    same ids as a plain `SELECT` under RLS as the app role (Req 11.2);
  - **once per statement:** with `track_functions = 'pl'`, a `SELECT` over 1 000 rows increments
    `pg_stat_user_functions.calls` for `zg_user_row_filter` by 1 (Req 12).
- **Both schema mappings:** the contract suite runs under `npm test` and `npm run test:mapped` (custom `core`).
- **Public API contract:** new exports present from the built entry points.

## Compatibility

Purely additive (minor version): new table, functions and policies only exist once a developer applies the generated
SQL; no existing export, default or error changes. `CHANGELOG.md` gets an "Added" entry. Later breaking changes would
be renaming the storage columns or functions, changing a default (`whenNoRecord`, `whenNoIdentity`, `includeWrites` (now `true`),
`standalone`) or the decision shape — each a major bump.
