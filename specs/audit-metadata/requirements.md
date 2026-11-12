# Requirements: Created/updated metadata (timestamps + caller) on every library-owned table

## Introduction

Every table this library owns — core (`orgs`, `departments`, `modules`,
`roles`, `grants`, `assignments`) and feature tables added since
(`role_parents`, `module_field_catalog`, and the manually-applied
`row_policies`/`column_policies`) — currently stores no record of *when* a
row was created or last changed, or *who* (which caller) made that change.
An integrator debugging "why does this role have this grant" or building
their own compliance/audit trail today has nothing to query — not even a
timestamp.

This feature adds `created_at`/`updated_at` timestamps and
`created_by`/`updated_by` caller-id columns to every library-owned table —
**entirely at the database level, via column defaults and triggers, with
zero change to any function signature.** Timestamps are set by column
defaults and a generated `BEFORE UPDATE` trigger. Caller identity is
populated by the same trigger reading the session GUC
(`zapgrant.user_id`, configurable) that row-level policies already use for
`withRowPolicyIdentity`/`withCallerIdentity` — if the write happens inside
an identity-bound session, `created_by`/`updated_by` are stamped
automatically; if not, they're `NULL`, the same "absent identity" failure
mode this library already has elsewhere (row-level policies' default deny
on missing identity).

This is **not a breaking change.** No admin function gains a parameter, no
public type changes shape. It ships as a **minor** version bump: new
columns, new optional migration/generator output, nothing existing
changes behavior for an integrator who does nothing.

Consumers: the same audience as the rest of the admin surface — backend
engineers embedding `zap-grant`'s Postgres adapter who want to know who
changed what, and when, without hand-rolling it per table, and ideally who
are already using (or are willing to adopt) `withCallerIdentity` for the
caller-id half of this to be populated.

## Requirements

### Requirement 1: Timestamps on every library-owned table, fully automatic

**User story:** As an integrator, I want every row this library writes to
carry a creation and last-modified timestamp without changing any code,
so adopting this costs me a migration, not a refactor.

**Acceptance criteria**

1. WHEN any library-owned table (`orgs`, `departments`, `modules`, `roles`,
   `grants`, `assignments`, `role_parents`, `module_field_catalog`,
   `row_policies`, `column_policies`) is created or altered via this
   feature's migration/generator THEN it SHALL have `created_at
   timestamptz NOT NULL DEFAULT now()` and `updated_at timestamptz NOT
   NULL DEFAULT now()` columns.
2. WHEN a row is inserted THEN `created_at`/`updated_at` SHALL both default
   to the insertion time via the column default — no application code
   involved.
3. WHEN a row is updated by any `UPDATE` statement whatsoever — through
   this library's repositories, a raw `psql` session, or any other
   caller — THEN a generated `BEFORE UPDATE` trigger SHALL set `NEW.updated_at
   = now()`, overriding whatever (or nothing) the statement itself supplied
   for that column. `created_at` SHALL NOT be touched by this trigger.
4. This requirement needs no change to any repository implementation —
   `created_at`/`updated_at` are correct by construction once the
   migration/trigger is applied, regardless of which code path performs
   the write.

### Requirement 2: Caller identity, auto-populated from the existing session GUC

**User story:** As an integrator already using `withCallerIdentity`/
`withRowPolicyIdentity` for row-level policies, I want the same bound
identity to also stamp `created_by`/`updated_by` on every write, so I get
"who changed this" for free from infrastructure I've already adopted.

**Acceptance criteria**

1. WHEN any library-owned table is created or altered via this feature's
   migration/generator THEN it SHALL have `created_by` and `updated_by`
   columns: plain `uuid`, nullable, not FK'd to any table (same shape and
   same reasoning as `assignments.user_id` — the library doesn't own the
   app's `users` table).
2. WHEN a row is inserted or updated inside a session with
   `current_setting('zapgrant.user_id', true)` set to a valid-looking UUID
   (the same GUC `zg_row_visible` already reads) THEN the generated
   trigger SHALL set `created_by` (on insert) and `updated_by` (on insert
   and update) to that value.
3. IF a row is inserted or updated with no identity bound (the GUC unset,
   empty, or not a UUID) THEN `created_by`/`updated_by` SHALL be `NULL` —
   consistent with Requirement 5 of `specs/row-level-policies/requirements.md`
   ("default deny" on missing/invalid identity), applied here as "default
   unknown" rather than a hard failure, since recording provenance is
   advisory, not access-control.
4. The session GUC name is configurable (same `session.userIdGuc` option
   `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql` already expose)
   — this feature's generator SHALL accept the same option so a consumer
   who already renamed the GUC doesn't configure it twice.
5. The library SHALL NOT validate that the GUC's value corresponds to a
   real row in any table — same trust model as `assignments.user_id`
   today (R2 of `specs/row-level-policies/requirements.md`'s "Identity
   model": re-validated against real assignment rows only where access
   decisions depend on it, never here, since this is pure provenance
   metadata, not an access check).

### Requirement 3: No function signature changes anywhere

**User story:** As a maintainer, I want this feature to touch zero
existing public function signatures, so this ships without a major version
bump or a migration guide for callers.

**Acceptance criteria**

1. `AdminRepository`'s `upsertOrg`/`createDepartment`/`createModule`/
   `createRole`, `admin.ts`'s `assignRole`/`revokeRole`/`copyAssignments`/
   `setGrants`, `addRoleParent`/`removeRoleParent`, the module-field-
   catalog-persistence CRUD functions, and the row/column-policy CRUD
   functions SHALL be byte-for-byte unchanged — same parameters, same
   return types.
2. An integrator who does nothing beyond applying this feature's
   migration/generator output SHALL see `created_at`/`updated_at` populated
   on every table, and `created_by`/`updated_by` populated on every table
   **for writes made inside an identity-bound session**, with no code
   changes required beyond that migration.
3. An integrator who has never adopted `withCallerIdentity`/
   `withRowPolicyIdentity` anywhere SHALL see correct timestamps and `NULL`
   caller columns — never an error, never a required refactor to adopt
   this feature.

### Requirement 4: Postgres implementation

**User story:** As an integrator, I want this generated the same way the
rest of this library's schema is, so there's no new mental model to learn.

**Acceptance criteria**

1. Core tables (`orgs`/`departments`/`modules`/`roles`/`grants`/
   `assignments`) and the two Drizzle-managed feature tables
   (`role_parents`/`module_field_catalog`) SHALL get these columns via
   `src/adapters/backends/pg-schema.ts` + a `drizzle-kit`-generated
   migration, same path as every other core-table change — plus one
   hand-written (non-Drizzle-expressible) trigger function and
   per-table `CREATE TRIGGER`, added to the generated migration file the
   same way `migrations/0000_init.sql`'s hand-maintained `users` FK
   already is.
2. `row_policies`/`column_policies` SHALL get these columns and the
   trigger via the existing "review and apply manually" SQL-string
   generators (`generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`),
   consistent with how those two tables are already provisioned — not
   moved onto the Drizzle path.
3. One shared trigger function definition (e.g.
   `zg_set_audit_columns()`) SHALL be reused by every table's `BEFORE
   UPDATE` trigger (and `BEFORE INSERT` for `created_by`, since
   `created_at`'s default handles insert-time timestamps but
   `created_by` has no column-default equivalent — it must come from the
   same trigger function, fired `BEFORE INSERT OR UPDATE`), rather than
   generating N near-identical trigger bodies.

### Requirement 5: Tests and docs

**User story:** As a maintainer, I want this covered with real Postgres
behavior tests, not just generated-SQL string assertions, since the
correctness here lives entirely in trigger behavior.

**Acceptance criteria**

1. WHEN this feature ships THEN there SHALL be a test proving: insert with
   no identity bound → `created_by`/`updated_by` both `NULL`,
   `created_at`/`updated_at` both set; insert with identity bound →
   both `created_by`/`updated_by` equal the bound id; update (identity
   bound to a *different* id than the original creator) → `updated_by`
   changes, `created_by`/`created_at` do not, `updated_at` advances.
2. WHEN this feature ships THEN `CHANGELOG.md` SHALL document it under
   **Added** (not Breaking/Changed) — new columns, new trigger, zero
   impact on existing callers who do nothing.
3. WHEN this feature ships THEN `README.md` SHALL gain a short section
   showing that wrapping admin writes in `withCallerIdentity` (the same
   call an integrator already makes for row-level policies) is sufficient
   to get `created_by`/`updated_by` populated, with no other change.

## Out of scope

- **Who deleted a row.** Hard deletes remain hard deletes; no
  "deleted_by"/soft-delete tracking — a separate, larger feature (soft
  deletes change read-path semantics everywhere) not bundled here.
- **Validating the caller id against real data.** No FK, no existence
  check — see Requirement 2.5.
- **A full audit log / history of every change.** This is "last
  writer," not "every writer" — no history table, no row versioning. A
  consumer who needs full history should layer their own
  trigger-based history table on top; this feature only adds the two
  columns everyone needs by default.
- **Historical backfill.** Existing rows (from before this feature) get
  `NULL` for `created_by`/`updated_by` and the migration's `now()` for
  both timestamps — no attempt to reconstruct historical provenance.
- **The app-owned `users` table.** Unaffected — this library doesn't own
  its schema and doesn't add columns to it.
- **Any new org-id-scoped GUC usage.** Only `userIdGuc` is read by the
  trigger; `orgIdGuc` has no obvious column to populate here (there's no
  generic "org this write happened in" column across all 10 tables) and
  is left alone.
