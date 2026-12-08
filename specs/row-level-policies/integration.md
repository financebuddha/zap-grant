# Row-Level Policies (RLS) — Integration & Use Cases

**Status:** Draft / in progress (implementation tracked in `progress.md`).  
**Spec:** `specs/row-level-policies/requirements.md` (not in this repository)  
**See also:** `docs/Row & Column Security Integration.md` for a
worked-example guide covering this feature together with column-level
masking and the column write-permission check.

This document describes how the Postgres RLS row-level policy feature is intended to be integrated and used. It will evolve alongside implementation.

## What this feature provides

- **DB-enforced row filtering** via Postgres RLS for selected tables: once enabled, queries are filtered by the database regardless of how/where they are issued (no per-query app filter required).
- **Admin-defined policies as data:** after a one-time, developer-applied enablement per table, policies (role + optional org/dept scope + column/value constraints) can be added/edited/removed via plain function calls with **no DDL, no deploy**; changes apply on the next query.
- **Centralized session identity:** caller identity (`userId`/`orgId`) bound once per logical unit of work so policies evaluate correctly and do not leak across pooled connections.
- **Additive:** does not replace `check`/`explain`/`enforce`/`scopeWhere` or existing grants/assignments (module/action access control remains unchanged).

## Intended integration flow (high level)

> API names/signatures were provisional during implementation; **initial exports are now available** (main package and pg adapter) and may still evolve. See `progress.md` for status.

1. **One-time base setup (developer, reviewed migration)** — **implemented & exported**
   - Generate SQL for shared RLS support objects (policy storage table `zg_row_policies` and `zg_row_visible(...)` helper) and apply it once per database/environment.
   - API: `generateRowPolicyBaseSql(opts?)` → `{ sql }` (no execution). Exported from `zap-grant`.
   - Defaults: schema `public`, session GUCs `zapgrant.user_id`/`zapgrant.org_id`, caller roles resolved via core `assignments`.
   - Example: `import { generateRowPolicyBaseSql } from 'zap-grant'; const { sql } = generateRowPolicyBaseSql();` → review and run in a migration.

2. **One-time per protected table (developer, reviewed migration)** — **implemented & exported**
   - Generate SQL to `ENABLE`/`FORCE ROW LEVEL SECURITY` and create a generic `SELECT` policy (`zg_row_access`) that evaluates stored policy rows against session identity.
   - API: `generateRowPolicyTableSql({ table, schema?, ... })` → `{ sql }` (no execution). Exported from `zap-grant`.
   - Example: `import { generateRowPolicyTableSql } from 'zap-grant'; const { sql } = generateRowPolicyTableSql({ table: 'sales_reports' });` → review and run in a migration.
   - No further DDL for future policy data changes on that table.

3. **Bind caller identity per request/unit of work (application code)** — **implemented & exported**, two ways:

   - **Recommended: transparent, zero call-site changes.** Wrap the pool once at
     startup with `createIdentityAwarePool(pool)`; every existing
     `pool.query(...)` call anywhere in the app keeps working completely
     unchanged. Bind identity once per request (or other logical unit of
     work) with `withCallerIdentity({ userId, orgId }, fn)` — any query the
     wrapped pool runs inside `fn` (including nested async calls) is
     automatically wrapped in a transaction with identity bound; a query run
     with no enclosing `withCallerIdentity` passes straight through to the
     pool unchanged (so background jobs, migrations, etc. that never touch
     this feature see no behavior difference). Only the promise-returning
     form of `.query()` is supported while identity is bound — the
     callback form throws a `ConfigError`.
     ```ts
     import { createIdentityAwarePool, withCallerIdentity } from 'zap-grant';

     const pool = createIdentityAwarePool(rawPgPool); // once, at startup — replaces the raw pool everywhere

     app.use((req, res, next) => {
       withCallerIdentity({ userId: req.user.id, orgId: req.user.orgId }, () => next())
         .catch(next);
     });

     // anywhere else in the app, completely unchanged:
     const { rows } = await pool.query('SELECT * FROM sales_reports WHERE ...');
     ```
   - **Lower-level: explicit per-unit-of-work wrapper, for code that wants a
     client handle directly.** `setRowPolicyIdentity(client, { userId, orgId })`
     (call inside an explicit transaction) and
     `withRowPolicyIdentity(pool, { userId, orgId }, work)` (scoped
     transaction helper — commit/rollback, releases the client, no pooled
     leakage) — `work` receives the `client` to query directly, so call
     sites touching the protected table must be migrated to run inside this
     wrapper. Useful for an isolated script/job rather than a whole app, or
     when you want one explicit transaction around several queries without
     reaching for the pool-level wrapper above.
     ```ts
     import { withRowPolicyIdentity } from 'zap-grant';
     await withRowPolicyIdentity(pool, { userId, orgId }, async (client) => { /* queries via client */ });
     ```
   - Both forms are backed by transaction-local `set_config(..., true)` (GUCs
     `zapgrant.user_id`/`zapgrant.org_id` by default) — identity never
     persists beyond the unit of work or leaks to a later pooled reuse of
     the same connection.
   - **Config consistency:** if you override session GUC names in
     `generateRowPolicyBaseSql({ session })`, pass the same `session` config
     to runtime identity helpers/wrappers so evaluation reads the correct
     settings.
   - **Custom `schemaMapping` (different `assignments`/`roles`
     table/column names):** `generateRowPolicyBaseSql`'s `core` option is a
     separate config shape from `SchemaMapping` — nothing keeps them in
     sync automatically. Use `toRowPolicyCoreMapping(schemaMapping)` to
     derive `core` from the same `schemaMapping` already passed to
     `createPgAdapter`, rather than re-typing the mapping. See
     `specs/rbac/integration.md`'s "How this relates to row-level
     policies..." section for the full explanation of why this isn't
     automatic.

4. **Manage policies as data (admin operations)** — **implemented & exported (initial slice)**
   - Create/update/delete/list/get policy rows via plain functions (no DDL) against a `RowPolicyRepository`.
   - APIs: `createRowPolicy`, `updateRowPolicy` (returns `null` if missing), `deleteRowPolicy`, `listRowPolicies`, `getRowPolicy` exported from `zap-grant`. Pg repository: `createPgRowPolicyRepository(db, opts?)` exported from `zap-grant/adapters/backends/pg` (and also usable via main if re-exported later; currently pg subpath).
   - Policy shape: `tableName`, `roleId`, optional `orgId`/`departmentId`, and `constraints` (object mapping column identifier -> non-empty allowed-values array). Table/column identifiers validated at write time.
   - Example: `import { createRowPolicy } from 'zap-grant'; import { createPgRowPolicyRepository } from 'zap-grant/adapters/backends/pg'; const repo = createPgRowPolicyRepository(pool); await createRowPolicy(repo, { tableName: 'sales_reports', roleId, orgId, constraints: { region_code: ['X'] } });`
   - Effects apply on the next query.

5. **Query as usual**
   - Application SQL remains unchanged; Postgres filters rows per matching policies.
   - **Default deny:** no matching policy or missing/invalid identity → zero rows from policy-enabled tables.

## Use cases

### UC1 — Dept-scoped visibility within a shared table
- **Context:** `sales_reports` contains rows for multiple departments (and/or carries `department_id` / business columns).
- **Setup:** Enable RLS for `sales_reports` (one-time). Create policies granting Marketing-role users visibility only where `department_id` (or relevant column) matches allowed values for their dept context.
- **Outcome:** A marketing user querying `SELECT * FROM sales_reports` sees only permitted rows; other depts’ rows are invisible, even if the app forgets an explicit filter.

### UC2 — Admin-defined arbitrary column constraint (no deploy)
- **Context:** Need to restrict a role to rows where `region_code IN (...)`.
- **Setup:** Admin writes/updates a policy row with `constraints: { region_code: ['X','Y'] }`.
- **Outcome:** Takes effect on next query; no migration or redeploy.

### UC3 — Defense in depth with `enforce`/`scopeWhere`
- **Context:** App already uses `enforce()` for module/action and `scopeWhere()` for org/dept filtering.
- **Setup:** Add RLS policies for high-value tables.
- **Outcome:** `enforce()` still denies unauthorized actions before DB access (unchanged). `scopeWhere()` may still be applied explicitly where desired; RLS provides a DB-level backstop so missed filters cannot expose rows beyond policy.

### UC4 — Missing identity / missing policy fails closed
- **Context:** Background job or misconfigured path runs a query without binding identity, or no policy matches the caller.
- **Outcome:** Zero rows returned from policy-enabled tables (default deny).

## Identity model (how `userId`/`orgId` become role/department)

Only `userId` and `orgId` are bound to the session (`setRowPolicyIdentity`/
`withRowPolicyIdentity`) — there is no session GUC for role or department.
`zg_row_visible(...)` resolves the caller's role/department itself, at
evaluation time, by checking for a matching row in the core `assignments`
table (`EXISTS (... a.user_id = ctx.user_id AND a.org_id = ctx.org_id AND
a.role_id = p.role_id AND (p.department_id IS NULL OR a.department_id =
p.department_id) ...)`), rather than trusting a client-asserted role/department
value. This is a deliberate, stronger-than-originally-specced choice: a caller
(or a bug upstream) cannot grant itself a role it doesn't actually hold in
`assignments` by asserting it in session state — the only two things trusted
from the session are "this is user X" and "acting in org Y", both of which are
re-validated against real assignment rows on every row check.

**`role_id` is mandatory on every policy** (`NOT NULL`, required in
`CreateRowPolicyInput`) — `org_id`/`department_id` are independently
nullable/wildcardable, but role is not. This is a deliberate deviation from
the original requirement that all three dimensions be independently optional
("at least one of role/org/department"); it falls out of the assignments-join
design above (the join needs a `role_id` to match against) and was kept as-is
rather than special-cased, since a role-less policy is an unusual case in
practice. **Revisit if real usage shows a genuine need for an org-wide or
department-wide policy with no role restriction** — adding it would mean an
explicit `(p.role_id IS NULL OR a.role_id = p.role_id)` branch in
`zg_row_visible` plus making the column nullable, not a different mechanism.

## Operational notes & caveats (to be validated)

- **Postgres-only**; relies on RLS and session configuration (`set_config`/GUCs or equivalent). Behavior depends on DB role/privilege setup (table owners/bypass-RLS roles can bypass RLS by Postgres rules) — document required privileges as implementation lands.
- **Policy evaluation vs row columns:** constraints reference table column names/values; generated DDL and runtime evaluation must handle this safely (identifier validation, typed comparisons) without allowing injection via policy data.
- **Performance:** RLS predicates run per-row/query plan; policy-table lookups/functions should be written with care (indexes on policy table, stable helpers where appropriate).
- **Not a replacement for module/action checks:** RLS limits *which rows* are visible; it does not authorize endpoints/actions.

## Open items / follow-ups

- **API stabilization:** names/option shapes and export paths are initial and may evolve.
- **Schema/mapping composition:** base SQL supports configurable core `assignments` schema/mapping and session GUCs; deeper alignment with `schemaMapping` for all core tables/contexts and protected-table naming conventions may be needed.
- **Constraint semantics:** comparison/encoding for types, `NULL`, and non-text values (current evaluation compares jsonb row values to jsonb allowed-array elements).
- **Security/privileges:** finalize `zg_row_visible` execution context, required grants, and privilege/threat-model guidance (app role must not bypass RLS).
- **Policy semantics:** uniqueness/precedence rules for overlapping policies if needed.
- **Migration/story & tooling:** whether to ship generated shared objects as `migrations/` artifacts vs generator-only; drift/regeneration guidance.
- **Testing:** broader regression/CI coverage and additional edge cases.
