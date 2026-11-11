# Requirements: Module field catalog (bridging modules to RLS/CLSV)

## Introduction

The base access-control model (`check`/`enforce`/`grants`) governs access at
the **module** level — an admin-facing abstraction with no fixed shape in
the database. Row-level policies (`specs/row-level-policies/`) and
column-level masking (`specs/column-level-security/`, including the write
check in `specs/column-level-crud/`) govern access at the **table/column**
level — the only granularity Postgres can actually enforce against. A
module like `email_management` can span several tables, each with several
columns, so there is no single `table_name`/`column_name` an admin action
like "grant this module" can hand directly to a row or column policy.

This feature adds a **field catalog**: a developer-registered,
one-time-reviewed mapping from `(moduleKey, fieldKey)` to a real
`(tableName, columnName)`. Admin-facing functions built on top of it
accept only `moduleKey` and `fieldKey` — human-chosen names meaningful to
the business — and resolve them to the real table/column internally before
delegating to the existing, unmodified `createRowPolicy`/
`createColumnPolicy`/`assertColumnsWritable` machinery. No existing
runtime evaluation function (`zg_row_visible`, `zg_column_visible`,
`zg_column_writable`) changes at all; this is a resolution layer written
entirely above them.

The non-negotiable property driving every requirement below: **an admin,
and anything the admin's UI calls, must never see, submit, or be able to
infer a real table or column name, at any point** — not in a response, not
as an accepted input, not through creating new catalog entries. Only a
developer, in reviewed code, may add to the catalog.

Consumers: backend engineers who've already adopted row-level policies
and/or column-level masking and want their admin-facing grant surface to
speak in business terms (module + field) instead of schema terms (table +
column), without giving admins schema-shaping power to get there.

## Requirements

### Requirement 1: Developer-registered catalog, never admin-writable

**User story:** As a backend engineer, I want to register which fields
belong to a module and where they physically live, as a one-time reviewed
step, so that the mapping is auditable and admins can never redirect a
field to an arbitrary table.

**Acceptance criteria**

1. WHEN a developer registers a catalog entry THEN the library SHALL
   accept `moduleKey`, `fieldKey`, `tableName`, and `columnName`, and
   SHALL validate `tableName`/`columnName` against the same identifier
   allow-list used by row/column policies, rejecting an invalid identifier
   with a `ConfigError`.
2. The library SHALL NOT expose any function, admin-facing or otherwise,
   that creates, updates, or deletes a catalog entry using an untrusted
   (e.g. HTTP-request-sourced) `tableName`/`columnName` input — catalog
   registration is a developer/deploy-time action, called from the
   consuming app's own setup code, not from a request handler.
3. IF two entries are registered with the same `(moduleKey, fieldKey)`
   THEN the library SHALL reject the second with a named error rather
   than silently overwriting the mapping.
4. A single physical column MAY be registered under more than one
   `(moduleKey, fieldKey)` pair (e.g. two modules sharing a table), and a
   single module MAY register fields spanning more than one table.
5. A registered catalog entry SHALL be usable for a column grant
   (Requirement 3), a row-value constraint (Requirement 4), both, or
   neither — the library SHALL NOT require a field to be used for both
   purposes just because it is registered, and SHALL NOT distinguish
   "row-constrainable" from "column-maskable" fields at the catalog level.
   Whether RLS, CLSV, both, or neither apply to a given field is entirely
   the admin's choice, made independently per grant: registering a field
   only makes it *eligible*, never *subject to*, either mechanism.

### Requirement 2: Admin-facing field discovery, schema-free

**User story:** As an app admin, I want to see which fields a module
exposes, by name only, so that I can grant access without ever needing to
know (or ask a developer) which table they live on.

**Acceptance criteria**

1. WHEN an admin-facing function lists a module's fields THEN the
   response SHALL contain only `fieldKey` values (and any developer-
   supplied display label) — it SHALL NOT contain `tableName` or
   `columnName` under any field or nested structure.
2. WHEN an admin-facing function is given a `fieldKey` that isn't
   registered for the given `moduleKey` THEN it SHALL reject the request
   with a named error identifying the field, without revealing whether
   the field exists under a *different* module.

### Requirement 3: Per-field column access grants, resolved transparently

**User story:** As an app admin, I want to grant or revoke read/write
access to a named field for a role (optionally scoped to an org/
department), so that column-level masking is manageable without schema
knowledge.

**Acceptance criteria**

1. WHEN an admin grants column access for `(moduleKey, fieldKey, roleId,
   orgId?, departmentId?, canRead?, canWrite?)` THEN the library SHALL
   resolve the catalog entry and create a column policy against the real
   `tableName`/`columnName` via the existing column-policy repository —
   no new column-policy storage or evaluation logic.
2. IF `fieldKey` is not registered under `moduleKey` THEN the grant SHALL
   be rejected before any column-policy row is written (Requirement 2.2).
3. Revoking a field grant SHALL behave identically to deleting the
   underlying column policy today — effective on the very next query, no
   cache, no deploy.

### Requirement 4: Per-field row-value constraints, resolved transparently

**User story:** As an app admin, I want to constrain which rows a role
sees by a named field's value (e.g. "only rows where `lender_code` is one
of these values"), so that row-level policies are manageable the same way
column grants are.

**Acceptance criteria**

1. WHEN an admin creates a row-value constraint for `(moduleKey, fieldKey,
   roleId, orgId?, departmentId?, allowedValues)` THEN the library SHALL
   resolve the catalog entry's `tableName`/`columnName` and write (or
   merge into) a row policy via the existing row-policy repository, using
   `columnName` as the constraint key.
2. IF two fields supplied in the same request resolve to columns on
   *different* tables THEN the library SHALL reject the request — a
   single row policy's constraints apply to exactly one table, and the
   catalog SHALL NOT silently split a request across tables (Requirement 5
   covers the multi-table case explicitly and separately).

### Requirement 5: Module-wide scope grant, fanning out across every table automatically

**User story:** As an app admin, I want to scope a role to an org/
department for an entire module in one action, so that I don't have to
know or repeat the grant once per table the module happens to span.

**Acceptance criteria**

1. WHEN an admin grants module-wide scope for `(moduleKey, roleId, orgId?,
   departmentId?)` THEN the library SHALL create one row policy, with
   those dimensions and no value constraints, for every distinct
   `tableName` registered under `moduleKey` in the catalog.
2. WHEN a module's catalog registers additional tables after a module-wide
   scope grant already exists for a given `(roleId, orgId?, departmentId?)`
   THEN the already-granted row policies for previously-registered tables
   SHALL be unaffected — this requirement governs the grant action at the
   time it's issued, not an ongoing subscription to future catalog
   changes.
3. The admin issuing a module-wide scope grant SHALL NOT receive, in the
   response or otherwise, the list or count of tables affected.

### Requirement 6: Composable with existing row/column policy machinery, no runtime changes

**User story:** As a backend engineer, I want this catalog layer to be
pure resolution on top of what's already built, so adopting it carries no
risk to already-tested row/column policy evaluation.

**Acceptance criteria**

1. `zg_row_visible`, `zg_column_visible`, `zg_column_writable`, and the
   generated view/table SQL SHALL be unchanged by this feature.
2. `createRowPolicy`/`createColumnPolicy`/`assertColumnsWritable` and
   their repositories SHALL be unchanged — this feature calls them, it
   does not modify them.
3. A consumer who never adopts the field catalog SHALL see no behavior
   difference; `tableName`/`columnName`-based calls to the existing
   functions continue to work exactly as before.

## Out of scope

- **Admin self-service field registration.** Deliberately rejected — see
  Requirement 1.2. A developer always registers catalog entries in
  reviewed code.
- **Automatic schema discovery.** The library does not inspect a live
  database to infer which tables/columns exist; the developer supplies
  them explicitly, same discipline as `schemaMapping` and the row/column
  policy table generators.
- **Cascading a module *grant* (the base `setGrants`/action-permission
  model) into automatically creating row/column policies.** This feature
  only makes row/column policies easier to *author* via field names; it
  does not change what granting a module/action means today (Requirement
  6 of `specs/row-level-policies/requirements.md` — row/column policies
  govern visibility within an already-permitted query, never whether the
  action itself is permitted). Module-wide *scope* grants (Requirement 5
  here) are a distinct, explicit admin action, not a side effect of
  `setGrants`.
- **Non-Postgres backends.** Postgres-only, consistent with the rest of
  `zap-grant`.
