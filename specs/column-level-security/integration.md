# Column-Level Masking — Integration & Use Cases

**Status:** Implemented (Tasks 1–6 complete, see `progress.md`).
**Spec:** `specs/column-level-security/requirements.md`
**See also:** `docs/Row & Column Security Integration.md` for a
worked-example guide covering this feature together with row-level
policies and the column write-permission check; `specs/row-level-policies/integration.md`
for the row-filtering counterpart this feature composes with.

This document describes how to integrate and use column-level masking:
mirrors `specs/row-level-policies/integration.md`'s structure exactly,
since this feature deliberately reuses that one's identity model and
conventions throughout.

## What this feature provides

- **DB-enforced column masking** via a generated Postgres view
  (`<table>_secured`): non-exempt columns return `NULL` unless the
  caller's role has a matching column policy — enforced by the database,
  regardless of how/where the view is queried.
- **Admin-defined permissions as data:** after a one-time, developer-applied
  view generation per table, column policies (table, column, role +
  optional org/dept scope, `canRead`/`canWrite`) can be added/edited/removed
  via plain function calls with **no DDL, no deploy**; changes apply on the
  next query.
- **Shared identity, not a second mechanism:** reuses whatever caller
  identity binding (`withCallerIdentity`/`createIdentityAwarePool`, or
  `withRowPolicyIdentity`) the app already set up for row-level policies.
- **Composable with row-level policies:** the generated view is
  `WITH (security_invoker = true)`, so a row-level policy on the same base
  table still applies when querying the masked view — both row filtering
  and column masking apply together, automatically.
- **Additive:** does not replace `check`/`explain`/`enforce`/`scopeWhere`,
  row-level policies, or existing grants/assignments.

## Intended integration flow

1. **One-time base setup (developer, reviewed migration)**
   - Generate SQL for the shared column-policy objects (`zg_column_policies`
     table, `zg_column_visible(table, column)` and `zg_column_writable(table,
     column)` functions) and apply it once per database.
   - API: `generateColumnPolicyBaseSql(opts?)` → `{ sql }` (no execution).
     Exported from `zap-grant`.
   - Defaults: schema `public`, session GUCs `zapgrant.user_id`/
     `zapgrant.org_id` (same as row-level policies — pass the same `session`
     override to both if you customize one), caller roles resolved via core
     `assignments`.
   - Independent of row-level policies' `generateRowPolicyBaseSql` — a
     consumer using only column masking doesn't need `zg_row_policies` at
     all, and vice versa.
   - **Custom `schemaMapping`:** `generateColumnPolicyBaseSql`'s `core`
     option accepts the exact same shape as row-level policies' — use
     `toRowPolicyCoreMapping(schemaMapping)` once and pass the result to
     both generators, rather than configuring the mapping twice. See
     `specs/rbac/integration.md`.

2. **One-time per protected table (developer, reviewed migration)**
   - Generate `CREATE OR REPLACE VIEW <table>_secured WITH
     (security_invoker = true) AS SELECT ...` — every column listed,
     non-exempt ones wrapped in `CASE WHEN zg_column_visible(...) THEN
     <col> END`. The base table is never modified.
   - API: `generateColumnMaskViewSql({ table, columns, exemptColumns?,
     viewName?, ... })` → `{ sql }` (no execution). Exported from
     `zap-grant`.
   - `exemptColumns` should include primary/foreign keys and anything
     needed for joins/display regardless of role — these are never masked.
   - **Rollout safety:** seed column policies matching current intended
     visibility *before* pointing application queries at the generated
     view — a column with zero matching policies is `NULL` for everyone,
     not just unmatched callers (see the function's TSDoc `@remarks`).
   - No further DDL for future permission changes on that table/view.

3. **Bind caller identity (application code) — reuses row-level policies' mechanism, not a new one**
   - `createIdentityAwarePool`/`withCallerIdentity` (recommended, zero
     call-site changes) or `withRowPolicyIdentity`/`setRowPolicyIdentity`
     (explicit client handle) — see `specs/row-level-policies/integration.md`
     section 3 for the full explanation; nothing here is different.
   - Example:
     ```ts
     await withCallerIdentity({ userId, orgId }, async () => {
       const { rows } = await pool.query('SELECT * FROM processing_emails_secured');
     });
     ```

4. **Manage column policies as data (admin operations)**
   - Create/update/delete/list/get policy rows via plain functions (no DDL)
     against a `ColumnPolicyRepository`.
   - APIs: `createColumnPolicy`, `updateColumnPolicy` (returns `null` if
     missing), `deleteColumnPolicy`, `listColumnPolicies`, `getColumnPolicy`
     exported from `zap-grant`. Pg repository:
     `createPgColumnPolicyRepository(db, opts?)` exported from
     `zap-grant/adapters/backends/pg`.
   - Policy shape: `tableName`, `columnName`, `roleId`, optional
     `orgId`/`departmentId`, `canRead` (default `true`), `canWrite`
     (default `false` — fail closed for writes). Table/column identifiers
     validated at write time.
   - Example:
     ```ts
     const repo = createPgColumnPolicyRepository(pool);
     await createColumnPolicy(repo, {
       tableName: 'processing_emails', columnName: 'lender_code', roleId, orgId,
     });
     ```
   - Effects apply on the next query.

5. **Query as usual (through the view, not the base table)**
   - Application SQL targets `<table>_secured` instead of `<table>`;
     Postgres masks columns per matching policies.
   - **Default deny:** no matching policy, or zero policy rows at all for
     that table/column → `NULL`. Missing/invalid identity → `NULL` for
     every non-exempt column.

6. **Write permission, separately** (`specs/column-level-crud/`)
   - `canWrite` on a column policy is consulted by
     `assertColumnsWritable(db, { tableName, columns })` — call it
     immediately before your own ordinary `INSERT`/`UPDATE`. See
     `specs/column-level-crud/integration.md` for the full flow; it's a
     plain permission check, not a second write surface.

## Use cases

### UC1 — Mask a sensitive column from every role except one
- **Context:** `ssn` must be invisible to everyone except a `compliance`
  role.
- **Setup:** `createColumnPolicy(repo, { tableName: 'processing_emails', columnName: 'ssn', roleId: complianceRoleId })`.
- **Outcome:** Every other role querying `processing_emails_secured` sees
  `ssn: null`; `compliance` sees the real value.

### UC2 — Compose with row-level policies on the same table
- **Context:** `processing_emails` already has a row-level policy
  restricting `agent` to `lender_code = 'X'` rows.
- **Setup:** Add a column policy granting `agent` visibility into
  `lender_code` (but not `ssn`).
- **Outcome:** A single `SELECT * FROM processing_emails_secured` returns
  only the `lender_code = 'X'` rows (row filtering, via
  `security_invoker`), with `lender_code` visible and `ssn` masked
  (column masking) — both apply automatically, no extra code.

### UC3 — Exempt columns stay visible to everyone
- **Context:** `id`/`org_id` are needed for joins and display regardless
  of role.
- **Setup:** Pass `exemptColumns: ['id', 'org_id']` to
  `generateColumnMaskViewSql`.
- **Outcome:** Those two columns are never wrapped in a masking `CASE` —
  always their real value, for every caller, with or without any column
  policy.

### UC4 — Admin revokes visibility, no deploy
- **Context:** A role should no longer see a previously-visible column.
- **Setup:** `deleteColumnPolicy(repo, policyId)`.
- **Outcome:** The column is masked for that role on the very next query.

### UC5 — Missing identity / missing policy fails closed
- **Context:** A background job queries the secured view with no identity
  bound, or a role genuinely has no column policy for a table.
- **Outcome:** Every non-exempt column returns `NULL` (default deny, same
  mechanism as row-level policies' zero-rows case).

## Identity model

Identical to row-level policies' — see
`specs/row-level-policies/integration.md`'s "Identity model" section,
reused verbatim. In short: only `userId`/`orgId` are session-bound;
`zg_column_visible`/`zg_column_writable` resolve the caller's actual role
via a live join against `assignments`, never a trusted session-asserted
role. `roleId` is mandatory on every column policy for the same reason
`role_id` is mandatory on row policies.

## Operational notes & caveats

- **Postgres-only**; relies on the same session configuration as row-level
  policies.
- **`NULL`-masking, not column omission** — a masked column is present in
  the result with a `NULL` value, never physically absent. See
  `requirements.md`'s "Out of scope" for why true per-caller omission
  isn't offered.
- **Privileges/threat model:** `zg_column_visible`/`zg_column_writable` run
  as invoker by default — the querying role needs read access to the
  policy table and core assignment data; grant least privilege. The app
  role should not be able to bypass protections via direct base-table
  access or a privileged connection.
- **Not a replacement for module/action checks:** column masking limits
  *which columns* are visible; it does not authorize endpoints/actions.

## Open items / follow-ups

Same as `specs/row-level-policies/progress.md`'s open items — this feature
deliberately reuses that one's conventions, so the same caveats apply
(schema/mapping composition depth, constraint/comparison semantics where
relevant, broader CI regression, final API stabilization).
