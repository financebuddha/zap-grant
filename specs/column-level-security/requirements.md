# Requirements: Column-level shared view (Postgres column masking)

## Introduction

Row-level policies (`specs/row-level-policies/`) control *which rows* of a
table a caller sees; they say nothing about *which columns*. Some tables
have columns that must be hidden from most roles regardless of row (e.g.
`ssn`, `salary`) while the rest of the row stays visible. This feature adds
a second, independent masking layer: a single, generic Postgres view per
protected table that nulls out column values the caller's role isn't
permitted to see, driven entirely by admin-editable data — no DDL, no
deploy, per permission change, mirroring the row-level-policies model
exactly.

This is **column value masking**, not column omission: a masked column is
present in the result with a `NULL` value, never physically absent from the
result set. True per-caller omission would require a separate, differently
shaped view per role, which would need a developer to regenerate and
reapply that view's DDL every time an admin changed which columns a role
could see — reintroducing the deploy-per-rule-change cost this feature
exists to avoid. That tradeoff was evaluated and rejected; see "Out of
scope."

Consumers: backend engineers using `zap-grant`'s Postgres adapter who need
column-level masking on arbitrary tables/columns, defined by an admin at
runtime, without a developer touching the base table, a migration, or a
deploy for each permission change.

## Requirements

### Requirement 1: One-time, developer-run view generation per table

**User story:** As a backend engineer, I want to generate a masking view
for a table with one reviewed migration, so that creating it is an
explicit, auditable schema change rather than something the library does on
its own.

**Acceptance criteria**

1. WHEN a developer wants column masking for a table THEN the library
   SHALL provide a function that generates `CREATE VIEW <table>_secured ...`
   SQL — including every column of the table, each non-exempt column
   wrapped in a masking expression — for the developer to paste into their
   own migration; it SHALL NOT execute this SQL itself.
2. WHEN the generated view is applied THEN the library SHALL NOT need to
   run any further DDL against that view for any reason afterward,
   including every subsequent column-permission add, edit, or removal.
3. The generated view SHALL be created with `security_invoker = true` (or
   the equivalent for the target Postgres version), so row-level policies
   and privileges on the underlying table are evaluated as the querying
   caller, not the view's owner.
4. IF the generated SQL references a table or column name THEN the library
   SHALL validate it against the same identifier allow-list used
   elsewhere in the library (`schemaMapping`, row-level policies),
   rejecting an invalid name with a `ConfigError` instead of emitting
   unsafe SQL.
5. The base table SHALL NOT be renamed, replaced, or otherwise modified —
   the base table remains queryable exactly as before; the view is
   strictly additive, named `<table>_secured` by default and configurable.

### Requirement 2: Column-permission definition and management as plain data

**User story:** As an app admin, I want to define, change, or remove which
roles can see a given column without a developer's involvement, so that
permission changes don't require a deploy.

**Acceptance criteria**

1. WHEN an admin grants a role visibility into a column THEN the library
   SHALL persist it as a row (table name, column name, role, optional
   org/department scope) via a plain function call — no DDL SHALL be
   executed.
2. WHEN an admin edits or deletes a column-permission row THEN the change
   SHALL take effect on the next query against the view, with no cache,
   restart, or additional step required.
3. WHEN a column-permission row names a table or column THEN the library
   SHALL validate the identifier against the same allow-list as
   Requirement 1.4 before writing it, so an invalid name is rejected at
   write time, not silently stored.

### Requirement 3: Transparent masking — no application query changes beyond pointing at the view

**User story:** As a backend engineer, I want my existing queries against
the view to be masked automatically, so I never have to remember to hide a
column by hand.

**Acceptance criteria**

1. WHEN a query selects a masked column from `<table>_secured` THEN the
   database SHALL return `NULL` for that column unless a matching
   column-permission row grants the caller's role (and org/department,
   where specified) visibility.
2. WHEN a query runs with no caller identity set on the database session
   THEN every masked column SHALL return `NULL` (default deny), consistent
   with row-level policies' Requirement 3.2/5.2.
3. Columns with no column-permission rows registered at all for a given
   table SHALL default to masked (`NULL`) for every caller, never visible
   by omission of configuration — default deny, not default allow.
4. A developer SHALL be able to mark specific columns as exempt from
   masking entirely (e.g. `id`, `org_id`, anything needed for joins/display
   regardless of role) when generating the view, so primary/foreign keys
   aren't masked by accident.

### Requirement 4: Composable with row-level policies and existing access control

**User story:** As a backend engineer, I want column masking to layer on
top of row-level policies and `check`/`enforce`, so my existing access
model keeps working unchanged.

**Acceptance criteria**

1. A query against `<table>_secured` SHALL see the same row filtering as a
   query against the base table would under row-level policies (via
   `security_invoker`), plus column masking on top.
2. `check()`, `explain()`, `enforce()`, `scopeWhere()`, row-level policies,
   and `grants`/`assignments` SHALL be unchanged by this feature — a
   consumer not using column masking SHALL see no behavior difference.
3. Column-permission identity resolution SHALL use the same
   caller-identity mechanism as row-level policies
   (`withCallerIdentity`/`createIdentityAwarePool` or
   `withRowPolicyIdentity`) — no second, separate identity-binding
   mechanism.

### Requirement 5: Default deny

**User story:** As a backend engineer, I want a missing or non-matching
column permission to fail closed, so a configuration gap can't accidentally
expose sensitive data.

**Acceptance criteria**

1. IF no column-permission row matches the caller's role (and org/
   department, where specified) for a given table/column THEN the view
   SHALL return `NULL` for that column to that caller.
2. WHEN a column-permission row is deleted, or a role/org/department it
   depended on no longer exists, THEN the column it previously made
   visible SHALL become masked again, never silently remain visible.

## Out of scope

- **True per-caller column omission.** Rejected for this version — requires
  a separate view per role, regenerated/reapplied by a developer whenever
  an admin changes a column permission, reintroducing the deploy-per-rule
  cost this feature exists to avoid. May be revisited as an opt-in, more
  expensive mode later if real usage demands it.
- **Write-path masking.** This version masks `SELECT` visibility only;
  `INSERT`/`UPDATE`/`DELETE` column-level write restrictions are a parked
  decision for a later version, consistent with row-level policies' same
  scoping choice.
- **Per-value masking/redaction (e.g. partial string masking like
  `***-**-1234`).** Only `NULL` vs. real value — out of scope for this
  version; configurable placeholder values are a possible later addition,
  not required now.
- **Automatic discovery of which tables/columns need masking.** The
  developer decides which tables get Requirement 1's one-time view
  generation, and which columns are sensitive; the library does not infer
  this from the schema.
- **Non-Postgres backends.** Postgres-only, consistent with the rest of
  `zap-grant`.
