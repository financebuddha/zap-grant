# Design: Admin-UI gaps

Status: **Implemented** (review points resolved 2026-11-30; one correction found while implementing, see Configuration). Traces to `requirements.md` (R1–R6). Tasks: see `tasks.md`.

## Overview

Six additions to the Postgres adapter and the public admin surface:
`removeGrant`, `updateRole` / `updateDepartment`, an `active` flag on
assignments and grants, an optional `orgId` on grants, readable extra columns
on the list functions, and the compatibility rules that tie them together.

Approach: **opt-in through `schemaMapping`.** Each new column is an optional
mapping field. When it is not mapped, no SQL mentions it and behaviour is
what it is today (R6.4; `setGrants`' statement text changes, see Configuration). A convenience partial mapping,
`ADMIN_UI_SCHEMA_MAPPING`, turns on all three for databases that applied the
new migration with the default column names.

Alternatives rejected:
- *Always-on columns with a required migration.* Breaks every existing database
  at upgrade time, against R6.1.
- *A separate `org_grants` table.* Leaves two places to look for one concept
  and doubles the check query; a nullable column with a precedence rule is
  simpler to reason about.
- *Soft state on `users`.* The library never owns that table; "deactivate a
  user" is expressed as deactivating all of that user's assignments (R3.3).
- *A deletion API for roles, departments, orgs and modules.* See "Decision:
  hard delete".

## Semantics (the part to review most carefully)

### Which grant applies (R4)

For an assignment of role `R` in org `O`, department `D` (not null), module
`M`, the library resolves one *effective grant* per role in the inheritance
walk:

1. Candidate rows are grants of that role for `(D, M)` whose org is `O` **or**
   null (org-less).
2. If any candidate exists, the role is *closed* (inheritance stops there,
   exactly as an own grant stops it today) and the effective grant is the
   org-specific row if present, otherwise the org-less row.
3. If no candidate exists, the walk continues to the role's parents, repeating
   steps 1–2 for each parent.
4. Access is allowed when the union of effective actions across the closed
   roles reached contains the requested action (unchanged from today).

The admin bypass (`isAdmin` with a null department) is unchanged: read only
from the directly assigned role, never inherited, never affected by grants.

### What `active = false` means (R3)

- **Inactive assignment:** ignored by `check`, `explain`, the row-policy
  functions and the column-policy functions, as if the row did not exist.
- **Inactive grant:** it still *counts as the role's own grant* for step 2 (so
  it closes the walk and blocks inheritance and the org-less fallback) but
  contributes **no actions**. This is the same as a grant with an empty action
  list today, and it matches what "turn this off" means to an admin.
- `setGrants` on an existing grant updates actions and leaves `active`
  untouched. `assignRole` on an inactive assignment throws
  `DuplicateAssignmentError`; re-activate it instead (R3.9).
- `copyAssignments` copies only active source rows (R3.8).

### `explain` reasons

The `ExplainReason` union does not change. An inactive assignment is absent
(`no_assignment_in_org`); an inactive effective grant yields
`action_not_granted`.

## Public API

New or changed exports (all with TSDoc and `@example`):

| Export | Signature (summary) | Req |
|---|---|---|
| `removeGrant` | `(repository, { roleId, departmentId, moduleId, orgId? }) → Promise<boolean>` | R1, R4.2 |
| `setGrants` | existing; `SetGrantsInput` gains optional `orgId` | R4.2 |
| `setGrantActive` | `(repository, { roleId, departmentId, moduleId, orgId?, active }) → Promise<boolean>` | R3.2, R4.2 |
| `setAssignmentActive` | `(repository, { userId, roleId, orgId, departmentId?, active }) → Promise<boolean>` | R3.2 |
| `setUserAssignmentsActive` | `(repository, { userId, orgId?, active }) → Promise<number>` | R3.3 |
| `updateRole` | `(admin, { id, name?, isAdmin?, extraColumns? }) → Promise<AdminRole \| null>` | R2 |
| `updateDepartment` | `(admin, { id, name?, extraColumns? }) → Promise<AdminDepartment \| null>` | R2 |
| `AdminRepository.listRoles / listDepartments / listModules / listUsers / listOrgs` | existing; each accepts optional `{ extraColumns?: string[] }` and returns `extra` | R5 |
| `AdminAssignment` | adds `active: boolean` (always `true` when unmapped) | R3.5 |
| `AdminGrant` | adds `orgId`, `orgName` (null when org-less or unmapped) and `active` | R3.5, R4.4 |
| `ADMIN_UI_SCHEMA_MAPPING` | partial mapping enabling the three new columns | R6.4 |
| `DuplicateNameError` + `createDuplicateNameError` / `isDuplicateNameError` | carries entity and name | R2.4 |

Where the methods live: the four mutations that change what `check` reads
(`removeGrant`, `setGrantActive`, `setAssignmentActive`,
`setUserAssignmentsActive`) are added to **`AccessRepository`** next to
`setGrants` and `revokeRole`. `updateRole` and `updateDepartment` are added to
**`AdminRepository`** next to `createRole` and `createDepartment`.
`findCheckRows` and `findExplainRows` keep their signatures; org and active
handling happens inside the Postgres SQL.

## Architecture

- **Pure core unchanged.** `check`, `explain`, `scopeWhere` and `enforce` keep
  their code; they operate on the rows the repository returns.
- **Postgres adapter.** The role-closure fragment and the `granted` / `resolved`
  CTEs gain two predicates, both emitted only when the matching mapping field
  is present: org candidate selection with precedence (R4), and `active`
  filtering (R3).
- **Generated policy SQL.** `RowPolicyCoreMapping.assignments` and the
  column-policy equivalent gain an optional `active` column; the generated
  `zg_row_visible` and column-visibility functions add `AND a.<active>` when it
  is set. `toRowPolicyCoreMapping` forwards the mapped column.
- **File layout (300-line rule).** `pg.ts` (358 lines) and `pg-admin.ts`
  (557 lines) are already over the limit. New code goes into new modules and
  existing SQL builders are moved, not extended in place:
  `pg-check-sql.ts` (check / explain / closure builders),
  `pg-access-mutations.ts` (removeGrant, active toggles),
  `pg-admin-update.ts` (updateRole, updateDepartment) and
  `pg-admin-lists.ts` (list builders with extra columns). The factories keep
  their current public names and exports.

## Configuration

`SchemaMapping` gains optional fields: `assignments.active`, `grants.active`,
`grants.orgId`. `resolveSchemaMapping` validates each one against the existing
identifier allow-list **only when present**. `DEFAULT_SCHEMA_MAPPING` does not
set them. `ADMIN_UI_SCHEMA_MAPPING` sets them to `active`, `active`, `org_id`.

Data model change (migration `0003`, generated from `pg-schema.ts` with
drizzle-kit, plus hand-appended parts as for earlier migrations):

- `assignments.active boolean NOT NULL DEFAULT true`
- `grants.active boolean NOT NULL DEFAULT true`
- `grants.org_id` nullable, foreign key to `orgs`
- **`grants` primary key** `(role, department, module)` is replaced by a unique
  constraint `(role, department, module, org_id)` with `NULLS NOT DISTINCT`
  (Postgres 15+, already required by the `assignments` constraint). A primary
  key cannot contain a nullable column; this is the one non-additive
  structural change.
- Upsert: `setGrants` uses `ON CONFLICT (role, department, module, org)` when
  `grants.orgId` is mapped. When it is not mapped the old three-column conflict
  target cannot be used: after migration `0003` no unique constraint covers
  exactly those columns, and a partial index would need `WHERE org_id IS NULL`
  in the statement, which mentions an unmapped column (R6.4). The unmapped form
  is therefore a single `WITH updated AS (UPDATE …) INSERT … WHERE NOT EXISTS
  (SELECT 1 FROM updated) ON CONFLICT DO NOTHING` statement. It references no
  new column and works on a database with or without `0003`. (Implementation
  finding, Task 3: the original wording, "the old three columns otherwise",
  failed against a migrated database.)
- An unmapped adapter is org-unaware by definition. Pointing it at a database
  that also holds org-specific grants is unsupported: its `setGrants` would
  update every row for the (role, department, module) triple. Use the mapped
  adapter there.

Existing rows become `active = true` and `org_id = NULL`, so every current
result is unchanged. Consumers with their own table definitions (for example
shield-api's TEXT-id schema and `ON DELETE CASCADE`) apply an equivalent change
themselves, as they already do for earlier migrations.

## Error model

| Situation | Error |
|---|---|
| `updateRole` / `updateDepartment` name collides with another row | new `DuplicateNameError` (entity, name) |
| `updateRole` sets `isAdmin: true` on a role that has parents | `ConfigError` (reuses the `addRoleParent` rule) |
| `grants.orgId` references a missing org | `InvalidReferenceError` (field `orgId`) |
| a function needs an unmapped column | `ConfigError` naming the `schemaMapping.*` field |
| extra-column or id identifiers fail the allow-list | `ConfigError` (existing behaviour) |
| `assignRole` hits an inactive assignment | `DuplicateAssignmentError` (existing type) |

`updateRole` runs under the existing role-parents advisory lock, so
promoting a role to admin cannot race with `addRoleParent`.

## Lifecycle

No change: adapters are created once and injected; the library opens no
connections, timers or listeners. `setUserAssignmentsActive` is one `UPDATE`
statement and needs no transaction.

## Decision: hard delete

**Not included.** Every admin-UI need in scope is met without it:
`removeGrant` deletes grants, `revokeRole` deletes assignments, the `active`
flag covers temporary removal, and rename covers typos. The foreign keys are
`ON DELETE NO ACTION`, so deleting a role, department, org or module that is
referenced would need cascade rules and a policy on policy-table rows, which is
a larger and riskier design than any current need justifies. Revisit when a
consumer has a concrete requirement.

## Packaging

No new entry points or dependencies. New exports go through `src/index.ts`;
the pg-specific ones stay under `zap-grant/adapters/backends/pg`. Minor
version bump. `npm pack --dry-run` should show the same file list plus the new
migration file.

## Testing

- **Unit:** SQL builders with and without each mapping field (assert no
  reference to unmapped columns); identifier validation; error factories.
- **Integration (real Postgres via `freshTestPool`, which applies every
  migration):** removeGrant true/false; rename including collisions and the
  admin-with-parents case; precedence (org-specific beats org-less, org-less
  applies elsewhere, neither means deny); inheritance combined with org-specific
  grants; inactive grant blocks inheritance; inactive assignment ignored by
  `check`, `explain` and the policy functions; `setUserAssignmentsActive` with
  and without `orgId`; `copyAssignments` skipping inactive rows; list output
  carries the new fields and `extra`.
- **Regression:** the full existing suite runs unchanged against an
  *unmapped* adapter (proves R6.4), and a second run uses
  `ADMIN_UI_SCHEMA_MAPPING`.
- **Contract:** `test/public-api.test.ts` imports from the built entry point
  and covers every new export, so an accidental removal fails.

## Compatibility

| Change | Impact |
|---|---|
| New optional mapping fields and function arguments | none |
| New fields on `AdminAssignment`, `AdminGrant` and list rows | additive |
| New methods on `AccessRepository` / `AdminRepository` | **type-level break for anyone who implements these interfaces themselves**; the Postgres adapter is the only shipped implementation and shield-api is the only known consumer |
| `grants` primary key replaced by a unique constraint | migration step for consumers that opt into `grants.orgId`; unmapped consumers are unaffected |

`CHANGELOG.md` records all of the above under the next minor version.

## Review points (resolved)

1. **Inactive org-specific grant overrides the org-less one** — kept as designed.
2. **`explain` reasons unchanged** — kept as designed.
3. **New methods on `AccessRepository` / `AdminRepository`** — accepted; the Postgres adapter and shield-api are the only known users.
