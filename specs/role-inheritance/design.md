# Design: Multi-parent role inheritance with grant overriding

Traces to `specs/role-inheritance/requirements.md`. Section numbers below
reference requirement numbers (e.g. "R3.1" = Requirement 3, criterion 1).

## Overview

Add one new table, `zg_role_parents(child_role_id, parent_role_id)` —
a many-to-many edge list over `roles`. No change to `grants`' or `roles`'
existing columns/primary key (R1.1).

Grant resolution happens entirely inside the Postgres adapter's SQL
(`src/adapters/backends/pg.ts`): `buildCheckQuery`/`buildExplainRowsQuery`
walk the role graph with a recursive CTE, but — unlike a plain closure-and-
union — resolution **stops extending a branch as soon as it finds a role
with its own grant for the `(department, module)` pair being resolved**
(R3.1), and only continues up through a role's parents for pairs that role
has no grant for (R3.2). Branches that converge on the same ancestor
contribute that ancestor's result once (R2.2), and independent branches
that each bottom out with a contributing grant are unioned (R2.1, R3.3).
`check()`/`explain()` (`src/engine/check.ts`/`explain.ts`) and the shared
predicate `matchesCheckRow` (`src/engine/repository.ts`) do not change at
all — they already just consume whatever rows `findCheckRows`/
`findExplainRows` return, and a role with no declared parents resolves to
exactly itself, so their output is unchanged for every role that doesn't
use this feature (R1.2, R1.3).

**Why a join table, not a single `parent_role_id` column.** A single
self-referencing column (considered first, see prior discussion) can only
express a tree — one parent per role. Requirement 2 is explicit that a
role must be able to inherit from more than one unrelated role at once
(e.g. "Regional Manager" from both "Manager" and "Finance Viewer"), which a
single column cannot represent. A many-to-many edge table is the minimal
structure that supports that, and the table stays empty (zero rows) for
any consumer who doesn't use the feature, preserving R1.2/R1.3 exactly the
same way an unused `zg_row_policies`/`zg_module_field_catalog` table does
for those features.

**Why override-by-presence, not union-everything.** Requirement 3 is a
deliberate departure from "inheritance only ever adds" — a role's own
explicit grant for a module is final for that module, so a more senior
role can *redefine* (including narrow) what it exposes for a module
without a parent's broader grant leaking back in. This also composes
naturally with multiple inheritance: it's defined per-branch ("does this
specific role in the graph have its own grant for this pair"), not as a
single global "nearest wins" computed over the whole graph — so two
unrelated parents can each contribute their own un-overridden grants for
the same pair (R3.3) while a role that *does* override a pair blocks
only the branches that pass through it.

**Alternative rejected: resolving in application code** (fetch the whole
role graph, then compute closures in TypeScript). Rejected: it would need
either N+1 queries (one per role visited) or fetching the entire
`zg_role_parents`/`grants` tables per check — both worse than one
recursive-CTE round-trip, and it would leak role-graph-walking logic out
of the adapter layer that every other feature keeps contained there.

**Alternative rejected: a single `isAdmin`-like "inherited" flag per
grant.** Considered making override opt-in per grant row (e.g. an
`overrides_parent boolean` column) instead of implicit-by-presence.
Rejected as unnecessary complexity: Requirement 3 only needs "a role's own
row for this pair is authoritative," which is already uniquely determined
by whether a row exists — adding a second signal to the same decision
would let the two disagree with no clear resolution rule, for no
expressive benefit.

## Public API

New exports, all additive:

```ts
// src/admin/types.ts
export interface AddRoleParentInput {
  childRoleId: string;
  parentRoleId: string;
}

export interface RemoveRoleParentInput {
  childRoleId: string;
  parentRoleId: string;
}
```

```ts
// src/admin/admin.ts
export async function addRoleParent(repository: AdminRepository, input: AddRoleParentInput): Promise<void>;
export async function removeRoleParent(repository: AdminRepository, input: RemoveRoleParentInput): Promise<void>;
export async function listRoleParents(repository: AdminRepository, roleId: string): Promise<AdminRole[]>; // direct parents only (R4.3)
export async function listRoleAncestors(repository: AdminRepository, roleId: string): Promise<AdminRole[]>; // full transitive set, each once (R4.4)
```

```ts
// src/engine/admin-repository.ts (addition to AdminRepository; AdminRole itself is unchanged)
export interface AdminRepository {
  // ...existing methods unchanged...
  addRoleParent(input: AddRoleParentInput): Promise<void>;
  removeRoleParent(input: RemoveRoleParentInput): Promise<void>;
  listRoleParents(roleId: string): Promise<AdminRole[]>;
  listRoleAncestors(roleId: string): Promise<AdminRole[]>;
}
```

```ts
// src/engine/schema-mapping.ts (addition)
export interface SchemaMapping {
  // ...existing sections unchanged...
  roleParents: { table: string; childRoleId: string; parentRoleId: string }; // NEW section
}
// DEFAULT_SCHEMA_MAPPING.roleParents = { table: 'zg_role_parents', childRoleId: 'child_role_id', parentRoleId: 'parent_role_id' }
```

`addRoleParent`/`removeRoleParent`/`listRoleParents`/`listRoleAncestors`
carry the same "this library does not gate, check, or assume any
particular caller role for this function" TSDoc paragraph as every other
admin function (R4.6), verbatim per the precedent in `catalog-admin.ts`.

### New error types

```ts
// src/shared/errors.ts
export interface CyclicRoleInheritanceError extends Error {
  name: 'CyclicRoleInheritanceError';
  childRoleId: string;
  parentRoleId: string;
}
export function createCyclicRoleInheritanceError(childRoleId: string, parentRoleId: string): CyclicRoleInheritanceError;
export function isCyclicRoleInheritanceError(err: unknown): err is CyclicRoleInheritanceError;

export interface DuplicateRoleParentError extends Error {
  name: 'DuplicateRoleParentError';
  childRoleId: string;
  parentRoleId: string;
  cause?: unknown;
}
export function createDuplicateRoleParentError(childRoleId: string, parentRoleId: string, cause?: unknown): DuplicateRoleParentError;
export function isDuplicateRoleParentError(err: unknown): err is DuplicateRoleParentError;
```

`CyclicRoleInheritanceError` is thrown by `addRoleParent` for both
self-reference (R5.1: `childRoleId === parentRoleId`) and transitive
cycles (R5.2: `childRoleId` is already reachable as an ancestor of
`parentRoleId`). `DuplicateRoleParentError` is thrown when the exact
`(childRoleId, parentRoleId)` edge already exists (R4.5) — a separate type
from `CyclicRoleInheritanceError` because it's a different situation (the
edge is valid and non-cyclic, it's simply already there), the same way
`DuplicateCatalogEntryError` is distinct from `InvalidReferenceError` for
the module-field-catalog-persistence feature. Both follow the existing
`createXError`/`isXError` convention.

## Architecture

```
src/adapters/backends/
  pg-schema.ts    # NEW roleParents table (zg_role_parents)
  pg.ts            # buildCheckQuery/buildExplainRowsQuery: per-branch override-aware graph walk
  pg-admin.ts      # addRoleParent/removeRoleParent/listRoleParents/listRoleAncestors

src/engine/
  schema-mapping.ts     # roleParents section + column-name overrides

src/admin/
  types.ts   # AddRoleParentInput / RemoveRoleParentInput
  admin.ts   # addRoleParent/removeRoleParent/listRoleParents/listRoleAncestors pass-throughs

src/shared/
  errors.ts  # CyclicRoleInheritanceError

migrations/
  000N_role_inheritance.sql   # NEW, drizzle-kit generated (CREATE TABLE zg_role_parents ...)
```

`check.ts`/`explain.ts`/`repository.ts` (`matchesCheckRow`) are listed for
completeness and are **unchanged** — the whole feature is contained in the
adapter layer, consistent with the library's functional-core/imperative-
shell split.

## Data model

```sql
CREATE TABLE "zg_role_parents" (
  "child_role_id" uuid NOT NULL REFERENCES "roles"("id"),
  "parent_role_id" uuid NOT NULL REFERENCES "roles"("id"),
  CONSTRAINT "zg_role_parents_child_role_id_parent_role_id_pk" PRIMARY KEY ("child_role_id", "parent_role_id"),
  CONSTRAINT "zg_role_parents_no_self_reference" CHECK ("child_role_id" <> "parent_role_id")
);
```

Expressed in `pg-schema.ts` as:

```ts
export const roleParents = pgTable(
  'zg_role_parents',
  {
    childRoleId: uuid('child_role_id').notNull().references(() => roles.id),
    parentRoleId: uuid('parent_role_id').notNull().references(() => roles.id),
  },
  (table) => [
    primaryKey({ columns: [table.childRoleId, table.parentRoleId] }),
    check('zg_role_parents_no_self_reference', sql`${table.childRoleId} <> ${table.parentRoleId}`),
  ]
);
```

The `CHECK` constraint catches the trivial self-reference case (R5.1) at
the database level as a belt-and-suspenders backstop; `addRoleParent` also
checks it in application code first (see "Write-time cycle rejection"
below) so the error surfaced to the caller is always the typed
`CyclicRoleInheritanceError`, never a raw constraint-violation error. The
general transitive-cycle case (R5.2) can't be expressed as a `CHECK`
constraint (it depends on the rest of the table's contents), so it's
rejected in application code only.

## Grant resolution

Resolution is per `(originRole, department, module)` — module is fixed by
`check`'s/`explain`'s input, department varies per matching `assignments`
row, and `originRole` is the role actually assigned to the user. The
recursive CTE explores the role graph outward from `originRole`, and for
each role reached, decides whether to *contribute* its own grant (if one
exists for this department/module) or *continue* to that role's parents
(if it has none) — never both, which is exactly R3.1/R3.2:

```sql
WITH RECURSIVE frontier AS (
  -- Start at every role actually assigned to the user in this org (one row per assignment).
  SELECT a."role_id" AS role_id,
         a."department_id" AS department_id,
         0 AS depth -- cycle/blowup guard (R5.3, R5.4) — a counter, not a per-path array; see below
  FROM "assignments" a
  WHERE a."user_id" = $1 AND a."org_id" = $2

  UNION -- NOT UNION ALL: collapses two paths that reconverge on the same
        -- (role_id, department_id) into one row before the next level
        -- expands it again — this is what makes diamonds (R2.2) cheap
        -- instead of exponential. See "Diamond dedup" below.

  -- Continue only into parents of a role that has NO grant of its own
  -- for this (department, module) pair — the override rule (R3.1/R3.2).
  SELECT rp."parent_role_id", f.department_id, f.depth + 1
  FROM frontier f
  JOIN "zg_role_parents" rp ON rp."child_role_id" = f.role_id
  WHERE NOT EXISTS (
          SELECT 1 FROM "grants" g
          WHERE g."role_id" = f.role_id
            AND g."department_id" = f.department_id
            AND g."module_id" = (SELECT id FROM "modules" WHERE "key" = $3)
        )
    AND f.depth < 50 -- hard depth cap, the actual cycle backstop (R5.3) — see below
)
SELECT DISTINCT f.department_id,
       bool_or(r."is_admin" AND f.department_id IS NULL AND f.role_id = a_origin."role_id") AS is_admin,
       -- actions: union of every grants row belonging to a role present in `frontier`
       -- that itself had a contributing grant for this (department, module) pair
       ...
FROM frontier f
JOIN "grants" g ON g."role_id" = f.role_id
               AND g."department_id" = f.department_id
               AND g."module_id" = (SELECT id FROM "modules" WHERE "key" = $3)
...
```

(The exact final `SELECT`/grouping/array-aggregation to flatten into
`CheckRow`/`ExplainRow` shape is an implementation detail for the tasks
phase — the shape above establishes the resolution pattern: `frontier`
only ever advances past a role when that role contributes nothing for this
pair, so a role with its own grant is included in the final join but never
has its parents visited for that pair, which is R3.1/R3.2. Two independent
branches that each reach a different contributing role naturally both
survive into the final `JOIN "grants"`, giving the union behavior of
R2.1/R3.3.)

**Diamond dedup (R2.2, R5.4).** An earlier draft of this query tracked a
full per-path `visited` array and used `UNION ALL`, so two paths that
reconverge on the same ancestor (e.g. `R` inherits from both `P1` and
`P2`, which both inherit from `G`) produced two separate `frontier` rows
for `G` with different `visited` arrays — and kept re-diverging from both
copies at every subsequent level. For a graph where roles commonly have 2
parents, a `k`-level-deep hierarchy could make the recursion enumerate up
to `2^k` path-rows before the final `DISTINCT` ever gets a chance to clean
it up — correct, but a real performance cliff on an interconnected role
graph. Dropping the path array and switching the CTE's own `UNION` (plain,
not `UNION ALL`) to dedupe on `(role_id, department_id, depth)` fixes this
at the source: `R→P1→G` and `R→P2→G` collapse into one `G` row *before*
`G`'s own parents are expanded, so the recursion's cost tracks the number
of distinct roles in the graph, not the number of paths between them
(R5.4). The depth counter alone is sufficient to terminate a genuine cycle
(a cycle can't exceed the depth cap before `UNION` would in any case have
already deduped it back to a row it's seen at a shallower depth, at which
point `UNION`'s row-equality check stops it from recursing further on that
branch) — a per-path array was never pulling its weight for cycle safety
once `UNION` plus a depth cap are both in place (R5.3).

`isAdmin` is read **only** from the originally-assigned role (`f.role_id =
a_origin.role_id`, i.e. depth-0 in `frontier`), never from an ancestor —
this directly encodes R3.4 ("not inherited") and is simpler than today's
code only in that there's no ancestor-admin case to consider at all; the
existing whole-org-bypass condition (`isAdmin AND departmentId IS NULL` on
the assigned role) is otherwise unchanged.

`buildExplainRowsQuery` gets the analogous shape. `explain()`'s
`unknown_module`/`no_assignment_in_org`/`no_grant_for_role_department`/
`action_not_granted` classification (`src/engine/explain.ts`) needs no
code change — the rows it receives already reflect the override-aware
resolution, the same way it already doesn't need to know *why* a row
matched today.

### Cycle safety at read time (R5.3)

The `UNION`-based dedup plus the `depth < 50` guard are the read-time
backstop, independent of write-time rejection — if a cycle is ever
introduced by any means other than `addRoleParent` (direct SQL, a future
bug), the recursion still terminates instead of running forever. 50 is an
arbitrary, generous ceiling on graph depth, not a user-facing
configuration value, just a safety valve.

## Write-time rejection (R5.1, R5.2, R6.1)

`addRoleParent({ childRoleId, parentRoleId })`:

1. Look up the child role. If its `isAdmin` is `true` → reject with `createConfigError('roleParents.childRoleId')` (R6.1) — an admin role already has unconditional whole-org access and cannot be assigned a parent. This check runs before any graph traversal, so it's cheap and fails fast.
2. If `parentRoleId === childRoleId` → `createCyclicRoleInheritanceError(childRoleId, parentRoleId)` (R5.1).
3. Otherwise, walk the ancestor set of `parentRoleId` (same `zg_role_parents` traversal as the read path, breadth-first, deduped on visited role id — a small, bounded, admin-operation-rate cost, not a hot path; a plain application-code `Set` of visited ids is sufficient here since there's no SQL-recursion blowup concern outside the hot `check`/`explain` path). If `childRoleId` appears anywhere in that set, adding `childRoleId → parentRoleId` would close a cycle (`childRoleId` would become reachable from itself) → same error as step 2 (R5.2).
4. Otherwise, `INSERT INTO zg_role_parents (child_role_id, parent_role_id) VALUES ($1, $2)`. If this violates the table's `(child_role_id, parent_role_id)` primary key — the exact edge already exists — translate the unique-violation into `createDuplicateRoleParentError(childRoleId, parentRoleId, cause)` (R4.5) rather than treating it as a no-op success; if it violates either foreign key (an unknown role id), translate into `createInvalidReferenceError`.

Reusing `ConfigError` for step 1 (rather than a new error type) follows
the library's existing practice of using `ConfigError` for "this input is
shaped validly but isn't an eligible value here" cases (e.g. an invalid
SQL identifier) — a dedicated error type would duplicate
`CyclicRoleInheritanceError`'s shape for a situation that isn't actually a
cycle, just a different kind of rejected edge. `DuplicateRoleParentError`
(step 4) is a genuinely new case — a `DuplicateAssignmentError`-shaped
situation (exact tuple already exists) on a table neither existing
duplicate error type targets.

`removeRoleParent` is a plain `DELETE ... WHERE child_role_id = $1 AND parent_role_id = $2` — removing an edge can never create a cycle, so no check is needed (R4.2).

## Error model

- **Cyclic role inheritance** (R5.1, R5.2): new `CyclicRoleInheritanceError`
  (`childRoleId`, `parentRoleId`), added to `src/shared/errors.ts`
  following the existing `createXError`/`isXError` convention. No existing
  error type's shape fits (`InvalidReferenceError` is about a reference to
  something that doesn't exist, not one that exists but would create a
  cycle).
- **Duplicate edge** (R4.5): new `DuplicateRoleParentError` (`childRoleId`,
  `parentRoleId`, `cause`), added alongside `CyclicRoleInheritanceError`
  following the same convention — distinct from it because a duplicate
  edge is valid and non-cyclic, just already present.
- **Unknown `childRoleId`/`parentRoleId`**: reuses existing
  `createInvalidReferenceError('parentRoleId', ...)`, surfaced the same way
  a foreign-key violation on `grants.role_id` already is today — no new
  error type needed.

## Lifecycle

No new lifecycle concerns: resolution happens per-call inside
`createPgAdapter`'s existing query functions; the new admin functions are
one-shot calls through `createPgAdminRepository`, same connection/pooling
model as every other admin operation. No caching, no background job, no
invalidation to manage — a role's effective grants are recomputed fresh on
every `check`/`explain` call, same as today.

## Packaging

No new entry points/subpaths. New symbols added to the existing
`src/index.ts` barrel (`addRoleParent`, `removeRoleParent`,
`listRoleParents`, `listRoleAncestors`, `AddRoleParentInput`,
`RemoveRoleParentInput`, and `CyclicRoleInheritanceError`/
`createCyclicRoleInheritanceError`/`isCyclicRoleInheritanceError`/
`DuplicateRoleParentError`/`createDuplicateRoleParentError`/
`isDuplicateRoleParentError` via the existing
`export * from '@/shared/errors.js'`, no extra line needed). No new
runtime dependency.

## Testing

- `test/role-inheritance/schema.test.ts` — migration applies cleanly on
  top of the existing schema; `zg_role_parents` rejects a self-reference
  row at the database level (the `CHECK` constraint).
- `test/role-inheritance/admin.test.ts` — `addRoleParent`/`removeRoleParent`
  add/remove edges; `addRoleParent` rejects self-reference (R5.1); rejects
  a 2-hop and 3-hop cycle (R5.2); rejects a cycle introduced through a
  *second* parent (diamond-adjacent case: `R`→`P1`→`G`, then attempting
  `G`→`R`); rejects adding the exact same edge twice with
  `DuplicateRoleParentError` (R4.5); `listRoleParents` returns only direct parents; `listRoleAncestors`
  returns the full transitive set exactly once each for a role reached via
  two different paths (R2.2/R4.4).
- `test/role-inheritance/check.test.ts` — against the real Postgres adapter
  (`test/helpers/test-db.ts`):
  - R2.1/R3.2: child role with no grant for a pair inherits a single
    parent's grant for that pair.
  - R2.1, R2.3: child role with two parents, each granting a different
    action on the same pair, with the child having no grant of its own for
    that pair → both actions allowed (union).
  - R3.1: child role has its *own* grant for a pair that's narrower than
    what a parent grants for the same pair → only the child's own actions
    are allowed; the parent's extra actions are **not** present (the
    override, confirmed by its absence — the one test most worth getting
    exactly right in this feature).
  - R3.3: two parents of the same child, neither of which has an
    overriding grant for a pair, both resolving (transitively, through
    different further ancestors) to a contribution for that pair → both
    unioned.
  - R2.2: diamond graph (`R` inherits from `P1` and `P2`, both inherit from
    `G`, only `G` has a grant for the pair) → `G`'s actions appear exactly
    once in the result, not duplicated.
  - R3.4: parent role has `isAdmin = true`; child role (with `isAdmin =
    false`) inherits from it and is assigned with `departmentId: null` →
    **not** whole-org scope (admin is not inherited) — the inverse of the
    old single-parent draft's R2.5, now deliberately testing the opposite.
  - R1.2/R1.3: a role with no `zg_role_parents` rows at all produces output
    byte-identical to the pre-feature query.
  - R2.6-equivalent: `explain()` on a role whose only path to a grant is
    through a parent reports an allow, not `no_grant_for_role_department`;
    a role with no grant anywhere in its reachable graph still reports
    that reason correctly.
  - R6.1: `addRoleParent` rejects adding a parent to a role whose `isAdmin`
    is `true`, before any graph traversal happens (assert it fails even
    when the proposed parent would otherwise be a perfectly valid, non-
    cyclic edge).
  - R5.4 (performance, not correctness — a lightweight regression guard,
    not a benchmark): build a graph a few levels deep where most roles
    have 2 parents (several overlapping diamonds converging on one root
    grant-holder) and assert the query returns in roughly the same time
    as a same-depth single-parent chain — catches a regression back to
    the per-path/`UNION ALL` approach, which would instead blow up
    with depth.

## Compatibility

Additive: one new table, four new admin functions, one new error type. No
existing export's signature changes. Ships as a **minor** version bump.
