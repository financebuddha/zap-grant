# Requirements: Admin-defined row-level policies (Postgres RLS)

## Introduction

Today `zap-grant` only filters rows that an app's own query explicitly
applies via `scopeWhere()` — a query that forgets to call it returns
unfiltered rows, and there is no way to catch that short of code review or
re-running the query during a test. This feature adds a second, independent
enforcement layer backed by real Postgres row-level security: once a
protected table is enabled for RLS, every query against it — present and
future, written by anyone, anywhere in the app or from any other DB client —
is filtered by the database itself, with no per-query code required.

Unlike `scopeWhere` (org/department scoping, declared once per table in app
code, applied explicitly per query), this feature lets an **admin** define
arbitrary row-visibility rules — "this role sees only rows where
`lender_code` is X" — entirely as data, with no code or migration per rule.
A developer still runs a one-time, reviewed migration per table to turn RLS
on; after that, every rule an admin adds, edits, or removes is a plain data
write, takes effect on the very next query, and requires no schema change,
no deploy, and no code review.

This is additive to the existing `check`/`explain`/`enforce`/`scopeWhere`
model, not a replacement — module/action access control is unchanged; this
only governs which rows within an already-permitted table a caller sees.

Consumers: backend engineers running `zap-grant`'s Postgres adapter who need
row-level filtering on arbitrary table columns, defined by an admin at
runtime, without touching application code per rule, and without exposing
unfiltered data to any query that bypasses the application layer. Out of
scope: write-path enforcement, non-Postgres backends, and the larger
role-inheritance/audit-log/signed-identity system explored in
`docs/RBAC idea.md` before this feature was scoped down — see "Out of
scope" below for why.

## Requirements

### Requirement 1: One-time, developer-run table enablement

**User story:** As a backend engineer, I want to turn on row-level policies
for a table with one reviewed migration, so that enabling RLS is an
explicit, auditable schema change rather than something the library does on
its own.

**Acceptance criteria**

1. WHEN a developer wants a table protected THEN the library SHALL provide
   a function that generates the `ALTER TABLE ... ENABLE/FORCE ROW LEVEL
   SECURITY` and `CREATE POLICY` SQL for that table, for the developer to
   paste into their own migration — it SHALL NOT execute this SQL itself.
2. WHEN this generated SQL is applied to a table THEN the library SHALL NOT
   need to run any further DDL against that table for any reason afterward,
   including every subsequent policy add, edit, or removal.
3. IF the generated SQL references a table or column name THEN the library
   SHALL validate it against the same identifier allow-list used by
   `schemaMapping`, rejecting an invalid name with a named `ConfigError`
   instead of emitting unsafe SQL.

### Requirement 2: Policy definition and management as plain data

**User story:** As an app admin, I want to define, change, or remove a
row-visibility rule without a developer's involvement, so that policy
changes don't require a deploy.

**Acceptance criteria**

1. WHEN an admin creates a policy THEN the library SHALL persist it as a
   row (table name, role, optional org/department scope, one or more
   column-name/allowed-values constraints) via a plain function call — no
   DDL SHALL be executed.
2. WHEN an admin edits or deletes a policy THEN the change SHALL take
   effect on the next query against the affected table, with no cache,
   restart, or additional step required.
3. WHEN a policy names a table or column THEN the library SHALL validate
   the identifier against the same allow-list as Requirement 1.3 before
   writing the policy row, so an invalid name is rejected at write time,
   not silently stored.

### Requirement 3: Transparent enforcement — no application query changes

**User story:** As a backend engineer, I want my existing and future
queries against a protected table to be filtered automatically, so that I
never have to remember to add a row filter by hand.

**Acceptance criteria**

1. WHEN a query is run against a table enabled per Requirement 1 THEN the
   database SHALL filter its rows according to matching policies,
   regardless of how the query is written or which part of the app issued
   it.
2. WHEN a query runs with no caller identity set on the database session
   THEN it SHALL see zero rows from every policy-enabled table.
3. The library SHALL NOT require any change to an application's existing
   SQL text to benefit from this filtering.

### Requirement 4: Session identity propagation, centralized

**User story:** As a backend engineer, I want to set the caller's identity
once per request, not per query, so that adopting this feature doesn't mean
rewriting my data-access layer.

**Acceptance criteria**

1. WHEN an app wants to use row-level policies THEN the library SHALL
   provide a single function to run once per logical unit of work (e.g.,
   once per request) that binds the caller's `userId`/`orgId` to the
   database session for the duration of that unit of work.
2. WHEN that unit of work ends (commit, rollback, or connection release)
   THEN the bound identity SHALL NOT be visible to any later use of the
   same pooled connection.
3. The library SHALL NOT require this identity-binding call to be added to
   every individual query — one call per request SHALL be sufficient for
   every query that request makes.

### Requirement 5: Default deny

**User story:** As a backend engineer, I want a missing or non-matching
policy to fail closed, so that a configuration gap can't accidentally
expose data.

**Acceptance criteria**

1. IF no policy row matches the caller's role (and org/department, where
   specified) for a given table THEN the database SHALL return zero rows
   for that table to that caller.
2. IF the caller's session identity is missing, invalid, or expired THEN
   the database SHALL return zero rows from every policy-enabled table,
   the same as Requirement 3.2.
3. WHEN a policy is deleted, or a role/org/department it depended on no
   longer exists, THEN the rows it previously made visible SHALL become
   invisible (deny), never silently remain visible.

### Requirement 6: Composable with existing module/action access control

**User story:** As a backend engineer, I want row-level policies to layer
on top of `check`/`enforce`, not replace them, so that my existing
access-map and grants keep working unchanged.

**Acceptance criteria**

1. `check()`, `explain()`, `enforce()`, `scopeWhere()`, and
   `grants`/`assignments` SHALL be unchanged by this feature — a consumer
   not using row-level policies SHALL see no behavior difference.
2. WHEN a request is denied by `enforce()` THEN the request SHALL NOT reach
   the database at all, independent of any row-level policy on the
   underlying table.
3. Row-level policies SHALL govern only which rows a permitted query
   returns, never whether an endpoint or action itself is permitted.

## Out of scope

- **Write-path enforcement.** This version filters `SELECT` visibility
  only; `INSERT`/`UPDATE`/`DELETE` policy checks (`WITH CHECK`) are a
  parked decision for a later version.
- **Non-equality predicates.** Column constraints are "value is in this
  list" only; ranges, pattern matches, and negation are parked.
- **Role inheritance, super-user tiers, audit logging, cryptographically
  signed identity.** All considered during design and explicitly rejected
  as unnecessary complexity for this version — see `docs/RBAC idea.md` for
  the larger proposal this was scoped down from, and why each piece was
  dropped.
- **Non-Postgres backends.** This feature is Postgres-only, consistent with
  `zap-grant` being a pg-only library.
- **Automatic discovery of which tables need protection.** The developer
  decides which tables get Requirement 1's one-time setup; the library does
  not scan a schema and enable this automatically.
