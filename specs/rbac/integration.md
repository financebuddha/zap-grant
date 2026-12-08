# Base Access Control (`check`/`enforce`/`assignments`) — Integration & Use Cases

**Status:** Implemented, shipped, in current use — this is the original
system the other three features (`row-level-policies`,
`column-level-security`, `column-level-crud`) are built on top of.
**Spec:** `specs/rbac/requirements.md`/`design.md` (not in this repository) — written before the
library's later pg-only/functions-only refactor; some of their detail
(a `DbAdapter` interface, an optional Apollo adapter) no longer matches
current code. **`README.md`'s "Wiring up a new project" and Quickstart
sections 1–6, plus `docs/RBAC Blueprint.md`, are the current source of
truth** for this system's actual shape; this document is the missing
`integration.md` for consistency with the other three feature folders, not
a restatement of the stale requirements.

**See also:** `docs/Row & Column Security Integration.md` for how this
system relates to row-level policies and column-level masking.

## What this feature provides

- **A plain data model** (`orgs`, `departments`, `modules`, `roles`,
  `grants`, `assignments`, plus an app-owned `users` table) and **one SQL
  check** (`check(repository, { userId, orgId, module, action })`) that
  answers "may this user do this action on this module, in this org, and
  for which departments?"
- **`explain`** — same inputs as `check`, with a reasoned deny
  (`no_assignment_in_org`, `unknown_module`,
  `no_grant_for_role_department`, `action_not_granted`).
- **`enforce(accessMap, publicFields, repository)`** — a framework-agnostic
  function usable from any transport's "before the handler runs" hook;
  throws `ForbiddenError` on deny, returns a `Scope` on allow.
- **`scopeWhere(scope, decl, alias, paramOffset)`** — builds a row-filter
  SQL condition from a table's declared scoping shape; the library never
  rewrites your queries, it hands you the `WHERE` fragment.
- **Admin operations** (`assignRole`, `revokeRole`, `copyAssignments`,
  `setGrants`, `syncUsers`) as plain functions, not hidden endpoints — wire
  them up like any other route, gated by the same `accessMap`.

## Intended integration flow

1. **Install and apply the schema (once).**
   ```sh
   npm install github:financebuddha/zap-grant#v0.1.0 pg
   ```
   (Until the package is on npm; see the README's Install section.)
   Run `migrations/0000_init.sql` once. If you already have tables under
   different names, don't rename anything — pass a `schemaMapping` instead
   (see "Pre-existing tables?" below).

2. **Construct one adapter at startup.**
   ```ts
   import { createPgAdapter } from 'zap-grant/adapters/backends/pg';
   const repository = createPgAdapter(pool);
   ```
   Construct once, inject everywhere — not meant to be constructed per
   request. Reuses whatever `pg.Pool` your app already has.

3. **Populate data** — roles, grants, assignments — via direct inserts or
   the admin functions.

4. **Define an `accessMap` and `publicFields` once:**
   ```ts
   const accessMap = { 'Query.salesReports': ['sales', 'read'] };
   const publicFields = ['Query.health'];
   const enforceAccess = enforce(accessMap, publicFields, repository);
   ```

5. **Call `enforceAccess(endpointKey, { userId, orgId })` per request** —
   throws on deny, returns a `Scope` on allow, which feeds `scopeWhere()`
   for explicit row filtering in your own query code.

## Use cases

### UC1 — Whole-org admin
- **Context:** A role should see/act across an entire org, not one
  department.
- **Setup:** `assignRole(repository, { userId, roleId, orgId, departmentId: null })`
  where that role has `isAdmin: true`.
- **Outcome:** `check`/`enforce` return whole-org scope
  (`{ wholeOrg: true }`) rather than a department list.

### UC2 — Department-scoped access
- **Context:** A role should only act within specific departments.
- **Setup:** One `assignments` row per department the user is granted,
  `setGrants` defining which actions that role/department combination may
  perform on a module.
- **Outcome:** `check`'s scope lists exactly the matched department ids;
  `scopeWhere` builds the matching row filter for any query your app
  writes against a departmentally-scoped table.

### UC3 — A forgotten `scopeWhere()` call
- **Context:** A developer calls `enforceAccess` correctly but forgets to
  apply the returned `Scope` to their own query.
- **Outcome under this system alone:** the query runs unfiltered — this is
  exactly the gap `row-level-policies` exists to close as a database-level
  backstop, additive to (not a replacement for) this system. See
  `specs/row-level-policies/integration.md`'s UC3/UC9-equivalent "defense
  in depth" case.

### UC4 — Admin endpoint, no special-casing
- **Context:** Wiring up `/admin/assignments` to call `assignRole`.
- **Setup:** Add `'POST /admin/assignments'` to the same `accessMap` as any
  other endpoint, gated by a whole-org admin role.
- **Outcome:** No dedicated "admin" module needed — the same `enforce()`
  call that gates every other endpoint gates this one too.

## How this relates to row-level policies / column-level masking

The `assignments` table populated here is **the same table, read live**,
by `zg_row_visible`, `zg_column_visible`, and `zg_column_writable` — not a
copy, not something that needs syncing. `assignRole`/`revokeRole` calls
here take effect on the very next row/column-policy evaluation
automatically. The one thing that is **not** automatic: if you configure a
**custom `schemaMapping`** for `createPgAdapter` (different
`assignments`/`roles` table or column names), you must also pass the
equivalent mapping to the newer features' base-SQL generators — use
`toRowPolicyCoreMapping(schemaMapping)` to derive it from your existing
`schemaMapping` rather than re-typing it:

```ts
import { resolveSchemaMapping, toRowPolicyCoreMapping, generateRowPolicyBaseSql } from 'zap-grant';
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';

const schemaMapping = resolveSchemaMapping({ assignments: { table: 'role_assignments' } });
const repository = createPgAdapter(pool, schemaMapping);

// one mapping, not two:
await pool.query(generateRowPolicyBaseSql({ core: toRowPolicyCoreMapping(schemaMapping) }).sql);
```

## Operational notes

- **No automatic query filtering** — this system returns a decision and a
  scope; your app writes its own `WHERE` clause via `scopeWhere`. Row-level
  policies (separate feature) are the database-enforced alternative if you
  want that to be automatic instead.
- **Default deny** — no matching assignment row, no access, same
  philosophy carried through to every later feature.
- **Export only functions** — no classes, including errors; see the
  `createXError`/`isXError` pattern used throughout.
