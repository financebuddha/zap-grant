# Requirements: Admin-UI gaps (remove, rename, deactivate, org-scoped grants, readable extra columns)

Status: **Implemented** (decisions below resolved 2026-11-30). Design: see `design.md`. Tasks: see `tasks.md`.

## Introduction

A real admin UI (the Access Control console, with shield-api as its backend)
was checked against the library's admin surface. Most of it maps cleanly onto
`listX`, `createX`, `upsertX`, `assignRole`, `revokeRole` and `setGrants`.
Five generic gaps remain that any admin backoffice would hit:

1. There is no way to **remove a grant**. `setGrants` with an empty action list
   leaves a row behind with no actions.
2. Roles and departments cannot be **renamed**. `createRole` only updates
   `isAdmin` on a name conflict.
3. There is no way to **deactivate** an assignment or a grant and later
   re-activate it without deleting and re-creating it.
4. **Grants have no organization.** `grants` is keyed by (role, department,
   module), so a role's permissions in a department are identical in every
   org (Design Review P0-6).
5. The `listX` functions return fixed columns only, so extra columns that
   `createModule` / `upsertOrg` can already *write* (a display name, for
   example) cannot be *read* back through the library.

Consumers: backend engineers building an admin backoffice on top of
`AdminRepository` / `AccessRepository` with the Postgres adapter.

## Requirements

### Requirement 1: Remove a grant

**User story:** As a backend engineer, I want to delete a grant so a role no
longer has any entry for a (department, module) pair, instead of keeping an
empty-actions row.

**Acceptance criteria**

1. WHEN `removeGrant` is called with an existing (role, department, module)
   THEN the library SHALL delete that row and return `true`.
2. IF no such grant exists THEN the library SHALL return `false` and SHALL NOT
   throw (same convention as `revokeRole` / `removeRoleParent`).
3. WHEN a grant is removed THEN `check` and `explain` SHALL treat the pair as
   having no grant (`explain` reason `no_grant_for_role_department`).
4. `setGrants` with an empty action list SHALL keep its current behaviour
   (upsert an empty list) so existing consumers see no change; its TSDoc SHALL
   point to `removeGrant`.

### Requirement 2: Rename a role or department

**User story:** As a backend engineer, I want to rename a role or a
department without recreating it, so assignments, grants and inheritance
edges that reference its id stay intact.

**Acceptance criteria**

1. WHEN `updateRole` is called with an id and a new name and/or `isAdmin`
   THEN the library SHALL update that row and return the updated `AdminRole`.
2. WHEN `updateDepartment` is called with an id and a new name THEN the
   library SHALL update that row and return the updated `AdminDepartment`.
3. IF the id does not exist THEN the library SHALL return `null`.
4. IF the new name collides with another row's unique name THEN the library
   SHALL throw a typed error naming the field, not a raw driver error.
5. IF `updateRole` sets `isAdmin` to `true` for a role that has parents THEN
   the library SHALL throw `ConfigError` (an admin role cannot be assigned a
   parent, per `addRoleParent`).

### Requirement 3: Deactivate and re-activate without deleting

**User story:** As a backend engineer, I want to switch an assignment or a
grant off and on, so an admin can deactivate access temporarily and restore
exactly what was there.

**Acceptance criteria**

1. WHEN an assignment or a grant is created THEN it SHALL be active by default.
2. WHEN `setAssignmentActive` / `setGrantActive` is called THEN the library
   SHALL flip that row's flag and return `true` if a row matched, else `false`.
3. WHEN `setUserAssignmentsActive(userId, active)` is called THEN the library
   SHALL flip every assignment of that user (optionally limited to one org)
   and return the number of rows changed. This is how "deactivate a user" is
   expressed without touching the app-owned `users` table.
4. WHEN `check`, `explain` or the scope helpers evaluate access THEN inactive
   assignments and inactive grants SHALL be ignored (default deny).
5. WHEN `listAssignments` / `listGrants` run THEN each row SHALL carry its
   `active` flag.
6. IF a consumer applies the new migration to an existing database THEN
   existing rows SHALL become active, so current behaviour is unchanged.
7. WHEN the generated row-policy and column-policy SQL is built with an
   assignments `active` column mapped THEN it SHALL ignore inactive
   assignments, the same as `check`.
8. WHEN `copyAssignments` runs and the `active` column is mapped THEN it SHALL
   copy only active source assignments, so a copy never turns inactive access
   into active access.
9. WHEN `assignRole` is called for an assignment that exists but is inactive
   THEN it SHALL throw `DuplicateAssignmentError` (the slot is taken); the
   caller re-activates it with `setAssignmentActive`.

### Requirement 4: Optional organization on a grant

**User story:** As a backend engineer, I want a grant to optionally apply to
one org only, so the same role and department can have different permissions
in different orgs.

**Acceptance criteria**

1. WHEN a grant has no org (the current shape) THEN it SHALL apply in every
   org exactly as today.
2. WHEN `setGrants` / `removeGrant` / `setGrantActive` receive an optional
   `orgId` THEN they SHALL target the org-specific grant for that org.
3. WHEN `check` evaluates a role in an org THEN an org-specific grant for that
   org SHALL take precedence over the org-less grant for the same
   (role, department, module); if neither exists the result is deny.
4. WHEN `listGrants` runs THEN each row SHALL carry `orgId` / `orgName`
   (null for org-less grants).
5. IF a consumer upgrades without using `orgId` THEN every query result SHALL
   be identical to before.
6. IF `orgId` references a missing org THEN the library SHALL throw
   `InvalidReferenceError` naming `orgId`.

### Requirement 5: Read extra columns back from list functions

**User story:** As a backend engineer, I want `listModules`, `listRoles`,
`listDepartments`, `listOrgs` and `listUsers` to return the extra columns I
chose, so a display name or similar stored through `extraColumns` is
readable without raw SQL.

**Acceptance criteria**

1. WHEN a list function receives an optional list of extra column names THEN
   the result rows SHALL include those columns under an `extra` object.
2. IF a name fails the identifier allow-list THEN the library SHALL throw
   `ConfigError` naming the field.
3. IF the argument is omitted THEN the output SHALL be identical to today.

### Requirement 6: Compatibility and migration

**Acceptance criteria**

1. WHEN these changes ship THEN every new migration SHALL be additive and
   re-runnable, and existing public exports SHALL keep their signatures.
   (The one structural exception is the `grants` primary key, see Requirement 4
   and `design.md`.)
2. WHEN `schemaMapping` overrides table or column names THEN the new columns
   and queries SHALL honour the mapping.
3. WHEN the change is released THEN `CHANGELOG.md` SHALL describe it and the
   README SHALL document the new functions.
4. IF a consumer has not mapped the new columns (`assignments.active`,
   `grants.active`, `grants.orgId`) THEN no generated SQL SHALL reference
   them, so a database that never applied the new migration keeps working.
5. IF a function needs an unmapped column (for example `setGrantActive`
   without `grants.active`) THEN the library SHALL throw `ConfigError` naming
   the mapping field.

## Out of scope

- **Partners, product mapping, activity or audit log, and sessions.** These are
  application concerns, not access-control primitives; they belong to the
  consuming backend, not this library.
- **Access profiles** (a named organization / department / role combination
  with its own id, archive state and usage counts). See open decision 1.
- Identity, login, Clerk or user provisioning.
- Row-level policy, column policy and module-field-catalog changes.
- Deleting roles, departments, orgs, modules or users (see open decision 2).

## Resolved decisions

1. **Access profiles stay out of the library.** They are a consumer concern; nothing in this change depends on them, so the library works without them.
2. **Hard delete of roles, departments, orgs, modules** is decided in `design.md` (outcome: not included, with the reason).
3. **Org-aware grants stay in this change** (Requirement 4), including the primary-key change.
4. **Deactivate is a boolean `active` flag**, not a timestamp.
5. **Version:** minor bump (additive).
