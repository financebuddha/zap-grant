# Row & Column Security — Integration Guide

**This is the main entry point.** It's a single, worked-example-driven
overview of `zap-grant`'s four composable Postgres security features,
built on top of (not replacing) the core `check`/`enforce`/`scopeWhere`
access-control model. For the full detail behind any one feature —
requirements, design rationale, every use case, operational caveats — go
to that feature's own integration doc, linked below; this guide stays
short on purpose and defers to them rather than duplicating their depth.

| Feature | Governs | Full integration doc |
|---|---|---|
| **Base access control** (`check`/`enforce`/`assignments`) | *which endpoints/actions* a role may use (the foundation the other four sit on top of) | [`specs/rbac/integration.md`](../specs/rbac/integration.md) |
| **Row-level policies** | *which rows* a role sees | [`specs/row-level-policies/integration.md`](../specs/row-level-policies/integration.md) |
| **Column-level masking** | *which columns* a role sees (`NULL` if not) | [`specs/column-level-security/integration.md`](../specs/column-level-security/integration.md) |
| **Column write-permission check** | *which columns* a role may write | [`specs/column-level-crud/integration.md`](../specs/column-level-crud/integration.md) |
| **Module field catalog** | bridges *modules* (which can span several tables) to row/column policies, without ever exposing a table/column name to an admin | [`specs/module-field-catalog/integration.md`](../specs/module-field-catalog/integration.md) |

Row-level policies, column-level masking, and the write-permission check
share one mental model: **a developer runs a one-time, reviewed
migration per table; after that, every admin-made rule change is a plain
data write — no DDL, no deploy, ever again** for that table. All three
reuse the *same* caller-identity mechanism — there is only one way to tell
the database who's asking, used by every feature.

## 1. One-time setup (developer, reviewed migration)

Run once per database, then once more per table you want to protect.

```ts
import {
  generateRowPolicyBaseSql, generateRowPolicyTableSql,
  generateColumnPolicyBaseSql, generateColumnMaskViewSql,
} from 'zap-grant';

// Shared objects — once per database, per feature you use:
await pool.query(generateRowPolicyBaseSql().sql);     // zg_row_policies, zg_row_visible(...)
await pool.query(generateColumnPolicyBaseSql().sql);  // zg_column_policies, zg_column_visible(...), zg_column_writable(...)

// Per protected table:
await pool.query(generateRowPolicyTableSql({ table: 'processing_emails' }).sql);
await pool.query(generateColumnMaskViewSql({
  table: 'processing_emails',
  columns: ['id', 'org_id', 'lender_code', 'ssn'],
  exemptColumns: ['id', 'org_id'], // never masked — primary/foreign keys, join targets
}).sql);
```

None of this SQL is ever executed by the library — every generator returns
`{ sql }` for you to review and paste into your own migration. After this
runs, `processing_emails` is row-filtered by Postgres itself, and
`processing_emails_secured` is a column-masked view over it. **Nothing
below this point is ever DDL again.**

**Using a custom `schemaMapping`?** (your `assignments`/`roles` tables have
different names/columns than the defaults) — derive the generators' `core`
option from it instead of configuring the mapping twice:
```ts
import { toRowPolicyCoreMapping } from 'zap-grant';
const core = toRowPolicyCoreMapping(schemaMapping); // same mapping already passed to createPgAdapter
await pool.query(generateRowPolicyBaseSql({ core }).sql);
await pool.query(generateColumnPolicyBaseSql({ core }).sql);
```
See `specs/rbac/integration.md` for why this bridge exists.

## 2. Bind caller identity once per request

Every feature reads the same two session values (`userId`/`orgId`); role
and department are resolved *live*, by joining your real `assignments`
table — never trusted as something the client asserts.

```ts
import { createIdentityAwarePool, withCallerIdentity } from 'zap-grant';

const pool = createIdentityAwarePool(rawPgPool); // once, at startup

app.use((req, res, next) => {
  withCallerIdentity({ userId: req.user.id, orgId: req.user.orgId }, () => next()).catch(next);
});

// every existing pool.query(...) call anywhere else in the app — unchanged.
```

A query run with no enclosing `withCallerIdentity` passes straight through
unchanged to whatever default-deny behavior the protected table/view
already has — nothing extra to configure for background jobs or migrations
that never touch this feature.

## 3. Manage rules as data (admin, no developer involvement)

```ts
import { createPgRowPolicyRepository, createPgColumnPolicyRepository } from 'zap-grant/adapters/backends/pg';
import { createRowPolicy, createColumnPolicy } from 'zap-grant';

const rowRepo = createPgRowPolicyRepository(pool);
const colRepo = createPgColumnPolicyRepository(pool);

await createRowPolicy(rowRepo, {
  tableName: 'processing_emails', roleId: agentRoleId, orgId: orgAId,
  constraints: { lender_code: ['OrgAz_marketing_mis'] },
});
await createColumnPolicy(colRepo, {
  tableName: 'processing_emails', columnName: 'ssn', roleId: complianceRoleId,
});
```

Every one of these is a plain `INSERT`/`UPDATE`/`DELETE` — takes effect on
the very next query, no cache, no restart.

## 4. Use cases

### UC1 — Dept-scoped row visibility within a shared table
A table has rows for multiple departments. One policy per department grants
visibility; a user querying the table sees only their department's rows,
even if the app forgets an explicit filter.
```ts
await createRowPolicy(rowRepo, {
  tableName: 'marketing_reports', roleId: marketingRoleId, departmentId: marketingDeptId,
  constraints: { department_id: [marketingDeptId] },
});
```

### UC2 — Same role, different orgs, different allowed values
Org A's agents and Org B's agents hold the *same* role (`agent`) and the
*same* department (`Marketing`), but must see disjoint `lender_code`
slices of the same table. This is two policy rows differentiated by
`org_id`, each with its own constraint — no special-casing needed:
```ts
await createRowPolicy(rowRepo, {
  tableName: 'processing_emails', roleId: agentRoleId, orgId: orgAId, departmentId: marketingDeptId,
  constraints: { lender_code: ['OrgAz_marketing_mis'] },
});
await createRowPolicy(rowRepo, {
  tableName: 'processing_emails', roleId: agentRoleId, orgId: orgBId, departmentId: marketingDeptId,
  constraints: { lender_code: ['OrgBz_marketing_mis'] },
});
```
An Org A agent's query against `processing_emails` matches only the first
policy (its `org_id` doesn't match the second); an Org B agent's query
matches only the second. Neither can ever see the other's rows, and the
pattern is identical for any other table/column — nothing here is specific
to `processing_emails` or `lender_code`.

### UC3 — Admin-defined arbitrary column constraint, no deploy
Need to restrict a role to rows where `lender_code IN (...)`, and that list
changes over time. Admin edits the policy's constraint directly:
```ts
await updateRowPolicy(rowRepo, { id: policyId, constraints: { lender_code: ['X', 'Y'] } });
```
Takes effect on the next query. No migration, no redeploy, no developer.

### UC4 — AND within a policy, OR across policies
- **AND:** "Org A's agents see rows where `lender_code` is X **and**
  `region` is APAC" → one policy, two constraint columns:
  `constraints: { lender_code: ['X'], region: ['APAC'] }`.
- **OR:** "visible if `lender_code` is X, *or separately* if `region` is
  APAC regardless of `lender_code`" → **two** policy rows, same
  role/org/department, each with one constraint. `createRowPolicy`
  deliberately allows duplicate `(table, role, org, department)` tuples for
  exactly this reason.

### UC5 — PII masking: hide a column from everyone except a specific role
`ssn` should be invisible to every role except `compliance`. Query the
masked view instead of the base table; nothing else changes:
```ts
await createColumnPolicy(colRepo, { tableName: 'processing_emails', columnName: 'ssn', roleId: complianceRoleId });

await withCallerIdentity({ userId, orgId }, async () => {
  const { rows } = await pool.query('SELECT * FROM processing_emails_secured');
  // ssn is NULL for every role except compliance; id/org_id (exempt) always real.
});
```

### UC6 — Row filtering and column masking composed on one query
Both features apply together automatically when a protected table also has
a masked view (`security_invoker = true` carries the base table's RLS
policy through the view):
```ts
// agent role: row-level policy restricts to lender_code = 'X'; column policy reveals lender_code, masks ssn
const { rows } = await pool.query('SELECT * FROM processing_emails_secured');
// rows: only lender_code='X' rows, each with lender_code visible and ssn NULL
```

### UC7 — Check-then-write for a governed column
`lender_code` should only be editable by `compliance`. Check before
writing — the write itself is completely ordinary:
```ts
import { assertColumnsWritable } from 'zap-grant';

await withCallerIdentity({ userId, orgId }, async () => {
  await assertColumnsWritable(pool, { tableName: 'processing_emails', columns: ['lender_code'] });
  // throws ForbiddenError if not writable; otherwise:
  await pool.query('UPDATE processing_emails SET lender_code = $1 WHERE id = $2', [value, id]);
  // masked re-read, if wanted:
  const { rows } = await pool.query('SELECT * FROM processing_emails_secured WHERE id = $1', [id]);
});
```
Only the column(s) actually supplied are ever checked — an update that
never touches `ssn` never asks about `ssn`'s write permission, so database
defaults, generated columns, and `ON CONFLICT` are simply never in scope
for this check (see `specs/column-level-crud/requirements.md`'s "Status"
for why an earlier `INSTEAD OF`-trigger design that tried to intercept
writes directly was discarded instead).

### UC8 — Default deny: missing identity or missing rule
A background job or misconfigured path runs a query with no identity
bound, or a role genuinely has no matching policy for a table: row-level
queries return zero rows, column-masked queries return `NULL` for every
governed column, and `assertColumnsWritable` throws. Nothing needs
configuring to get this — it falls out of `NULL`-equality semantics on the
session GUCs.

### UC9 — Defense in depth with `enforce`/`scopeWhere`
These features are additive, not a replacement. `enforce()` still denies an
unauthorized endpoint/action before the database is touched at all; row
and column policies are a database-level backstop for *within* an
already-permitted table, so a forgotten `scopeWhere()` call can't expose
unfiltered data the way it could before.

### UC10 — A module spanning multiple tables, with no table name ever exposed to an admin
`email_management` exposes `name`/`surname` on one table and `age`/
`profession` on another — the admin UI only ever shows those four field
names. One `grantModuleScope` call scopes a role to an org/department
across both tables at once; `grantModuleColumnAccess`/
`grantModuleRowConstraint` grant per-field access, resolved to the real
table/column internally. See `specs/module-field-catalog/integration.md`
for the full worked examples.

## 5. Rollout safety — read this before enabling on a live table

Enabling `FORCE ROW LEVEL SECURITY` (or switching app code to query a new
masked view) on a table with **zero** existing policy rows makes it
instantly invisible/fully-masked to everyone, because this is a default-deny
system. Seed policies that match your current intended access **before**
applying the generated table/view SQL in production — this is a documented
ordering requirement, not something the library enforces structurally
(consistent with Requirement 1 treating table enablement as the
developer's own explicit, reviewed responsibility).

## 6. Privileges & threat model

- `zg_row_visible`/`zg_column_visible`/`zg_column_writable` run as
  `INVOKER` by default — the querying DB role needs read access to the
  policy tables and core `assignments`/`roles` data; grant the minimum
  required.
- The app's DB role must be `NOBYPASSRLS` and should not otherwise be able
  to bypass the generated protections (direct unrestricted access, a
  superuser/owner connection, etc.) — superusers and table owners bypass
  RLS by Postgres's own rules, outside this library's threat model.
- `assertColumnsWritable` adds no new privilege surface — it's a read-only
  check in front of whatever write privilege the app's role already has.

## 7. Where to go for more detail

Each feature's own `integration.md` (linked in the table at the top) is the
canonical reference for its full use-case list and operational notes.
Beyond those:

- `specs/row-level-policies/{requirements,progress}.md`
- `specs/column-level-security/{requirements,design,progress}.md`
- `specs/column-level-crud/{requirements,design,progress}.md` — includes
  the full account of the discarded `INSTEAD OF` trigger approach and why.
- `specs/module-field-catalog/{requirements,design,progress}.md`
- `README.md` sections 8–10 for copy-pasteable snippets.
