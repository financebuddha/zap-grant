# Design: Column-level shared view (Postgres column masking)

## Overview

One generic, per-table Postgres view (`<table>_secured`) nulls out columns
the caller's role isn't permitted to see, via a `CASE` expression per
masked column checking a stored permissions table
(`zg_column_policies`) through a small SQL helper
(`zg_column_visible(table, column)`). The view is generated once per table
by the library (pure SQL, never executed by the library itself) and applied
by a developer's own migration; every subsequent permission change is a
plain data write. This mirrors `specs/row-level-policies/design.md`
exactly — same identity model, same identifier-validation discipline, same
"no DDL ever again" guarantee — and reuses its identity propagation
(`withCallerIdentity`/`createIdentityAwarePool`) rather than building a
second mechanism (Requirement 4.3).

**Alternatives rejected:**

- **True column omission via one view per role.** Rejected (see
  `requirements.md`'s "Out of scope") — would need a developer to
  regenerate/reapply a role's view on every admin permission change,
  reintroducing the deploy-per-rule cost this feature exists to avoid.
- **Introspecting the table's columns at generation time** (querying
  `information_schema` inside the generator). Rejected: every other SQL
  generator in this library (`generateRowPolicyTableSql`,
  `generateRowPolicyBaseSql`) is a pure function with no DB access — the
  developer already knows their table's columns and passes them explicitly,
  keeping the generator synchronous, testable without a database, and
  consistent with the rest of the library.
- **A single shared masking function parameterized by role, called from
  application code instead of a view.** Rejected: that would require every
  SELECT to change (`SELECT mask(...) FROM ...` per column), which is
  exactly the per-call-site change this feature (and the row-level-policies
  feature before it) is designed to avoid. A view makes masking apply to
  any query shape (`SELECT *`, joins, etc.) automatically.

## Public API

Additions to `zap-grant` (core) and `zap-grant/adapters/backends/pg`. No new
subpath exports.

```ts
// --- One-time view generation (Requirement 1) ---

/**
 * Generates `CREATE VIEW <table>_secured ...` SQL: every column in
 * `columns`, each one not listed in `exemptColumns` wrapped in a masking
 * expression backed by `zg_column_visible(...)`. Does not execute it —
 * paste the output into a reviewed migration. The base table is never
 * modified.
 * @throws {ConfigError} if tableName, a column, or viewName is not a
 *   valid identifier.
 */
function generateColumnMaskViewSql(input: {
  tableName: string;
  columns: string[];
  /** Columns never masked regardless of role — e.g. primary/foreign keys. */
  exemptColumns?: string[];
  schema?: string;
  /** Defaults to `<tableName>_secured`. */
  viewName?: string;
  policySchema?: string;
  policyTable?: string; // defaults to 'zg_column_policies'
  session?: RowPolicySessionConfig; // reuses the same GUC-name config shape
}): RowPolicySqlResult; // { sql }

/**
 * Generates the shared `zg_column_policies` table and `zg_column_visible(...)`
 * helper function, analogous to `generateRowPolicyBaseSql`. Independent of
 * the row-level-policies base objects — a consumer using only column
 * masking does not need `zg_row_policies` at all, and vice versa.
 */
function generateColumnPolicyBaseSql(opts?: {
  schema?: string;
  policyTable?: string;
  core?: RowPolicyCoreMapping; // same assignments/roles mapping shape, reused
  session?: RowPolicySessionConfig;
}): RowPolicySqlResult;

// --- Column-permission management (Requirement 2), mirrors row-policy admin ---

interface ColumnPolicy {
  id: string;
  tableName: string;
  columnName: string;
  roleId: string;
  orgId: string | null;
  departmentId: string | null;
}

interface CreateColumnPolicyInput {
  tableName: string;
  columnName: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

interface ColumnPolicyRepository {
  createPolicy(input: CreateColumnPolicyInput): Promise<ColumnPolicy>;
  updatePolicy(input: { id: string; roleId?: string; orgId?: string | null; departmentId?: string | null }): Promise<ColumnPolicy | null>;
  deletePolicy(id: string): Promise<boolean>;
  listPolicies(filter?: { tableName?: string; columnName?: string; roleId?: string }): Promise<ColumnPolicy[]>;
  getPolicy(id: string): Promise<ColumnPolicy | null>;
}

function createColumnPolicy(repo: ColumnPolicyRepository, input: CreateColumnPolicyInput): Promise<ColumnPolicy>;
function updateColumnPolicy(repo: ColumnPolicyRepository, input: /* ... */): Promise<ColumnPolicy | null>;
function deleteColumnPolicy(repo: ColumnPolicyRepository, id: string): Promise<boolean>;
function listColumnPolicies(repo: ColumnPolicyRepository, filter?: /* ... */): Promise<ColumnPolicy[]>;
function getColumnPolicy(repo: ColumnPolicyRepository, id: string): Promise<ColumnPolicy | null>;

// zap-grant/adapters/backends/pg
function createPgColumnPolicyRepository(db: PgQueryable, opts?: { schema?: string; policyTable?: string }): ColumnPolicyRepository;
```

## Architecture

```
developer migration (one-time, per table):
  generateColumnPolicyBaseSql()   → zg_column_policies table + zg_column_visible(table, column) fn
  generateColumnMaskViewSql({ tableName: 'processing_emails', columns: [...], exemptColumns: ['id','org_id'] })
    → CREATE VIEW processing_emails_secured WITH (security_invoker = true) AS
        SELECT id, org_id,
          CASE WHEN zg_column_visible('processing_emails','lender_code') THEN lender_code END AS lender_code,
          CASE WHEN zg_column_visible('processing_emails','ssn')         THEN ssn         END AS ssn
        FROM processing_emails;

admin (plain data, no DDL):
  createColumnPolicy(repo, { tableName: 'processing_emails', columnName: 'lender_code', roleId: agentRole })

application (query the view, same identity binding already set up for row-level policies):
  await withCallerIdentity({ userId, orgId }, () =>
    pool.query('SELECT * FROM processing_emails_secured'));
  // lender_code is NULL unless a matching column-permission row exists;
  // row set is filtered the same as the base table would be, via
  // security_invoker + the base table's existing RLS policy.
```

`zg_column_visible(target_table, column_name)` mirrors `zg_row_visible`'s
shape exactly — same `ctx`/`ctx_uuid` CTE reading `zapgrant.user_id`/
`zapgrant.org_id`, same `EXISTS` join against `assignments` to resolve the
caller's actual role (not a trusted session-asserted role — see
`specs/row-level-policies/integration.md`'s "Identity model" section, which
this reuses verbatim):

```sql
CREATE OR REPLACE FUNCTION zg_column_visible(target_table text, column_name text)
RETURNS boolean LANGUAGE sql STABLE AS $fn$
  WITH ctx AS (
    SELECT
      NULLIF(current_setting('zapgrant.user_id', true), '') AS user_id_text,
      NULLIF(current_setting('zapgrant.org_id', true), '') AS org_id_text
  ),
  ctx_uuid AS (
    SELECT
      CASE WHEN user_id_text ~* '^[0-9a-f-]{36}$' THEN user_id_text::uuid END AS user_id,
      CASE WHEN org_id_text ~* '^[0-9a-f-]{36}$' THEN org_id_text::uuid END AS org_id
    FROM ctx
  )
  SELECT EXISTS (
    SELECT 1
    FROM zg_column_policies p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND p.column_name = column_name
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1 FROM assignments a
        WHERE a.user_id = c.user_id
          AND a.org_id = c.org_id
          AND a.role_id = p.role_id
          AND (p.department_id IS NULL OR a.department_id = p.department_id)
      )
  );
$fn$;
```

No matching row (including "no rows at all for this table/column" —
Requirement 3.3) → `EXISTS` is false → masked. No identity bound → the
`JOIN ctx_uuid ... ON c.user_id IS NOT NULL` clause never matches → masked,
same default-deny mechanism as row-level policies.

## Configuration

No new config object beyond what's reused: `RowPolicyCoreMapping` (core
`assignments`/`roles` table mapping) and `RowPolicySessionConfig` (GUC
names) from `src/engine/row-policies/types.ts` are reused as-is — column
masking's base-SQL generator accepts the same options shape, so a consumer
who already configured these for row-level policies doesn't configure them
twice. `exemptColumns` and the view/policy-table naming are the only
new generator-specific options, validated against the same identifier
allow-list as Requirement 1.4.

## Error model

Reuses existing error factories, no new error types — identical pattern to
row-level policies:

- `createConfigError(field)` — invalid `tableName`/column/`viewName` in the
  generators; unregistered table/column in `createColumnPolicy`/etc.
- `createInvalidReferenceError(field, value, cause)` — `createColumnPolicy`
  with a `roleId`/`orgId`/`departmentId` that doesn't exist.

## Lifecycle

- `generateColumnPolicyBaseSql`/`generateColumnMaskViewSql` are pure and
  stateless — called at migration-authoring time only.
- Column-permission rows have no lifecycle beyond plain CRUD; deleting one
  re-masks the column on the very next query (Requirement 5.2) — nothing to
  invalidate or restart.
- Identity binding is whatever the app already set up for row-level
  policies (`withCallerIdentity`/`createIdentityAwarePool` or
  `withRowPolicyIdentity`) — this feature adds no new identity lifecycle.

## Packaging

No new entry point — ships from the existing `zap-grant` and
`zap-grant/adapters/backends/pg` exports. `zg_column_policies` and the
generated `<table>_secured` view SQL are pasted into the consumer's own
`migrations/*.sql`, same as row-level policies' `zg_row_policies` — not part
of this library's own `migrations/` directory.

## Testing

- **Unit:** SQL-string assertions for `generateColumnMaskViewSql`/
  `generateColumnPolicyBaseSql` (valid/invalid identifiers, exempt columns
  excluded from masking, `security_invoker` present).
- **Contract (real Postgres):** a protected fixture table + generated view,
  seeded column-permission rows, asserting:
  - matching role/org/department → real value returned;
  - no matching permission row, or zero rows registered for that
    table/column at all → `NULL` (Requirement 3.3, 5.1);
  - no identity bound → `NULL` for every masked column (Requirement 3.2);
  - exempt columns (`id`, `org_id`) always return their real value
    regardless of permissions (Requirement 1.5, 3.4);
  - deleting a column-permission row re-masks on the next query
    (Requirement 5.2);
  - combined with an active row-level policy on the same base table:
    confirms row filtering (via `security_invoker`) and column masking both
    apply together on one query against the view (Requirement 4.1).
- **Admin CRUD:** `createColumnPolicy`/etc. tested the same way as
  `createRowPolicy`'s suite.

## Compatibility

Purely additive — new table, new view (named, by default, distinctly as
`<table>_secured` so it can never collide with an existing table/view a
consumer already has), new functions. A consumer who never calls
`generateColumnPolicyBaseSql`/`generateColumnMaskViewSql` and never applies
the generated SQL sees no behavior difference at all; the base table is
never renamed or altered by this feature (Requirement 1.5).
