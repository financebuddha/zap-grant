# Requirements: Multi-parent role inheritance with grant overriding

## Introduction

Today `roles` (`src/adapters/backends/pg-schema.ts`) is flat: `{ id, name,
isAdmin }`, with no relationship between roles. Every org that wants one
role's permissions to build on another's has to copy the superset of
actions by hand into `grants` and keep every copy in sync whenever the
source role's grants change — nothing in the schema or the check logic
(`src/engine/check.ts`, `src/engine/explain.ts`,
`src/adapters/backends/pg.ts`) lets one role's permissions flow from
another's.

This feature lets a role declare one or more parent roles it inherits
from, and lets a role's own explicit grant on a given `(department,
module)` pair **override** (not merge with) whatever it would otherwise
inherit for that same pair — "if this role has its own grant for a module,
that's final; stop looking at its parents for that module." Adoption is
entirely optional: a consumer who never declares a parent relationship
sees byte-identical `check`/`explain` behavior to today.

Consumers are the same audience as the rest of this library: application
backends embedding zap-grant via `createPgAdapter`/
`createPgAdminRepository` (`src/adapters/backends/pg.ts`,
`src/adapters/backends/pg-admin.ts`).

## Requirements

### Requirement 1: Backward-compatible, optional adoption

**User story:** As an integrator who already has roles with no hierarchy, I
want adopting this feature to be optional and silent, so that upgrading the
library does not change any existing `check`/`explain` result for my app.

**Acceptance criteria**
1. WHEN the migration for this feature is applied THEN the library SHALL add a new table recording role-to-parent-role relationships (a role may have zero, one, or many parents) — `grants`' columns/primary key and `roles`' existing columns SHALL NOT change.
2. WHEN a role has no declared parent relationships (true for every role that existed before this migration, and true for any new role until a consumer explicitly declares one) THEN `check`/`explain`/`findCheckRows`/`findExplainRows` SHALL return results identical to the pre-feature behavior for that role.
3. IF a consumer never declares any role-parent relationship THEN this feature SHALL have zero observable effect on the library's behavior.

### Requirement 2: Multiple inheritance

**User story:** As an integrator, I want a role to inherit from more than one other role at once, so that I can compose permissions from independent roles (e.g. a "Regional Manager" role inheriting from both "Manager" and "Finance Viewer") instead of being limited to a single chain.

**Acceptance criteria**
1. WHEN role `R` declares parents `P1` and `P2` (unrelated to each other) THEN the library SHALL resolve grants reachable through either `P1` or `P2` (and their own ancestors, transitively), per Requirement 3's override rule.
2. WHEN a role's ancestor graph has more than one path to the same ancestor (e.g. `R` inherits from `P1` and `P2`, both of which inherit from `G`) THEN the library SHALL resolve `G`'s applicable grants once, not duplicate or double-count them.
3. WHEN resolving grants for a role THEN there SHALL be no fixed limit on the number of parents a role may have, or the number of roles in the ancestor graph overall, other than Requirement 5's cycle protection.

### Requirement 3: A role's own grant overrides (closes) inheritance for that module

**User story:** As an integrator, I want a role's own explicit grant for a module to be the final word for that module, so that a role can narrow or redefine what it inherits for one module without that choice being diluted by whatever its parents also grant there.

**Acceptance criteria**
1. WHEN role `R` has its own `grants` row for a given `(departmentId, moduleId)` pair THEN the library SHALL use exactly that row's `actions` for that pair, and SHALL NOT consult any of `R`'s parents for that same `(departmentId, moduleId)` pair — not even to add to it.
2. WHEN role `R` has no `grants` row for a given `(departmentId, moduleId)` pair THEN the library SHALL resolve that pair by recursing into each of `R`'s direct parents independently, applying this same rule (Requirement 3.1) at each parent, and union the results across parents (Requirement 2.1).
3. WHEN two different parents of `R` (or two different roles anywhere in the ancestor graph, reached via different branches) both contribute actions for the same `(departmentId, moduleId)` pair — because neither of them nor anything below them on that branch had an overriding grant — THEN the library SHALL union their actions, consistent with Requirement 2.1.
4. WHEN a role's `isAdmin` flag is considered for the whole-org bypass THEN it SHALL be read only from the assigned role itself, never inherited from a parent — `isAdmin` is a property of a specific role record, not something Requirement 3's override/inheritance mechanism applies to. (This is unchanged from today's behavior.)

### Requirement 4: Admin operations for managing the graph

**User story:** As an integrator building an admin UI, I want plain functions to add, remove, and list a role's parent relationships, so that I can manage the hierarchy the same way I already manage grants and assignments.

**Acceptance criteria**
1. WHEN an admin function adds a parent relationship from role `R` to role `P` THEN the library SHALL record that `R` inherits from `P`, subject to Requirement 5's cycle check.
2. WHEN an admin function removes a parent relationship from role `R` to role `P` THEN `R` SHALL no longer inherit through that specific relationship (its other parents, if any, are unaffected).
3. WHEN an admin function lists a role's direct parents THEN the library SHALL return exactly the roles explicitly declared as parents of that role (no transitive ancestors).
4. WHEN an admin function lists a role's full ancestor set THEN the library SHALL return every role reachable by following parent relationships transitively, each once, regardless of how many paths reach it (Requirement 2.2).
5. WHEN an admin function is asked to add a parent relationship `R → P` that already exists exactly THEN the library SHALL reject it with a typed error naming both roles, rather than silently succeeding a second time.
6. IF these admin functions are exported THEN their TSDoc SHALL carry the same "no caller-role gating" disclaimer as every other function on this admin surface (see `catalog-admin.ts`'s precedent) — this library does not decide who in the integrator's own app may call them.

### Requirement 5: Cycle prevention

**User story:** As an integrator, I want the library to refuse to create a cycle in the role graph, so that a misconfigured parent relationship can't produce undefined or non-terminating grant resolution.

**Acceptance criteria**
1. WHEN an admin function is asked to add role `R` as its own parent THEN the library SHALL reject it with a typed error.
2. WHEN an admin function is asked to add parent relationship `R → P` and `R` is already reachable from `P` by following existing parent relationships transitively (i.e. `R` is already an ancestor of `P`) THEN the library SHALL reject it with a typed error naming both roles, since adding the edge would close a cycle.
3. WHEN grant resolution (Requirement 3) walks the ancestor graph at read time THEN it SHALL be cycle-safe regardless of Requirement 5.1/5.2 — a cycle introduced by any means (direct SQL, a future bug) SHALL NOT cause an infinite loop or unbounded resolution.
4. WHEN the same ancestor is reachable from the role being resolved by more than one path (Requirement 2.2's diamond case) THEN the library's traversal SHALL collapse those paths as soon as they reconverge, rather than continuing to expand each path independently — so resolution cost scales with the number of distinct roles in the graph, not the number of paths between them.

### Requirement 6: Admin roles are excluded from the hierarchy

**User story:** As an integrator, I want an admin role to stay a simple whole-org bypass, not a node with its own parents, so that there's no ambiguity about what an already-unconditional role would "inherit."

**Acceptance criteria**
1. WHEN an admin function is asked to add a parent relationship where the child role's `isAdmin` is `true` THEN the library SHALL reject it with a typed error — an admin role cannot be assigned a parent.
2. IF a role's `isAdmin` is changed to `true` after it already has one or more parents recorded THEN the library SHALL NOT retroactively remove those existing relationships itself; Requirement 6.1 only governs the moment a new relationship is added.

### Requirement 7: Schema mapping stays configurable

**User story:** As an integrator with pre-existing table/column names, I want the new table's names to be remappable the same way every other table already is, so that adopting this feature doesn't force specific naming on me.

**Acceptance criteria**
1. WHEN `resolveSchemaMapping` is called THEN `SchemaMapping` SHALL accept an optional section for the role-parent table/column names (table name, child-role-id column, parent-role-id column), with defaults, validated against the same identifier allow-list as every other mapped name.

## Out of scope

- **Per-ancestor exclusions narrower than "override by presence of a grant."** A role can only override a `(department, module)` pair by having its *own* grant row there (Requirement 3.1); there is no separate "explicitly deny this action" primitive distinct from simply granting a smaller `actions` array. This matches the library's existing purely-additive-within-a-single-grant model (one `grants` row's `actions` array is the complete allow-list for that row).
- **Inheriting `assignments` (org/department scoping) itself.** Only grants/the override behavior flow through the role graph; a user is still only considered "assigned" in the orgs/departments where an `assignments` row actually exists for them. A parent relationship does not implicitly assign a user to anything.
- **`isAdmin` inheritance.** Per Requirement 3.4, unchanged from today: a role is or isn't `isAdmin` as its own property.
- **UI for visualizing/editing the role graph.** Same as every other admin feature in this library — plain functions only, no admin UI shipped.
- **Changing `grants`' shape, primary key, or the `AccessRepository`/`AdminRepository` public interfaces' existing method signatures.** This feature is resolved entirely inside the Postgres adapter's SQL and new, additive `AdminRepository` methods; no existing method's signature changes.
