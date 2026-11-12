# Design: Created/updated metadata via column defaults + one trigger

Traces to `specs/audit-metadata/requirements.md`. Section numbers reference
requirement numbers (e.g. "R2.2" = Requirement 2, criterion 2).

## Overview

Four new columns per table (`created_at`, `updated_at`, `created_by`,
`updated_by`), populated entirely by Postgres itself:

- `created_at`/`created_by`: plain **column defaults** — no trigger needed
  for insert at all.
- `updated_at`/`updated_by`, plus re-asserting `created_at`/`created_by`
  can't be overwritten by a stray `UPDATE`: a single **`BEFORE UPDATE`
  trigger**, reusing one shared trigger function across every table.

Both defaults and the trigger call a new, small helper function —
`zg_current_caller_id()` — that safely reads the `zapgrant.user_id` GUC
`zg_row_visible` already reads, returning `NULL` for anything not
UUID-shaped (unset, empty, garbage) instead of throwing. This is the only
new SQL function this feature introduces; everything else is column
defaults + one trigger function + one trigger per table.

```sql
-- shared helper, generated once (R2.4: GUC name configurable, same option
-- generateRowPolicyBaseSql/generateColumnPolicyBaseSql already expose)
CREATE OR REPLACE FUNCTION public.zg_current_caller_id() RETURNS uuid
LANGUAGE sql STABLE AS $fn$
  SELECT CASE
    WHEN current_setting('zapgrant.user_id', true) ~* '^[0-9a-f-]{36}$'
    THEN current_setting('zapgrant.user_id', true)::uuid
  END;
$fn$;
```

```sql
-- per table, e.g. "roles"
ALTER TABLE "roles" ADD COLUMN "created_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE "roles" ADD COLUMN "updated_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE "roles" ADD COLUMN "created_by" uuid DEFAULT public.zg_current_caller_id();
ALTER TABLE "roles" ADD COLUMN "updated_by" uuid DEFAULT public.zg_current_caller_id();

CREATE TRIGGER zg_audit_columns
  BEFORE UPDATE ON "roles"
  FOR EACH ROW EXECUTE FUNCTION public.zg_set_audit_columns();
```

```sql
-- shared trigger function, generated once
CREATE OR REPLACE FUNCTION public.zg_set_audit_columns() RETURNS trigger
LANGUAGE plpgsql AS $fn$
BEGIN
  NEW.created_at := OLD.created_at;   -- immutable after insert
  NEW.created_by := OLD.created_by;   -- immutable after insert
  NEW.updated_at := now();
  NEW.updated_by := public.zg_current_caller_id();
  RETURN NEW;
END;
$fn$;
```

**Why defaults for insert, a trigger only for update.** A column default
already runs exactly once, at insert, with no way for the inserting
statement to race it or need special-casing — simplest possible mechanism,
and it's literally how `grants`/`modules`/etc. already get their `id`-less
defaults today in spirit (the library already relies on Postgres defaults
elsewhere). Update has no equivalent "default" concept in Postgres — a
column keeps whatever value the `UPDATE` statement supplies (or its
current value if untouched) — so forcing `updated_at`/`updated_by` to
always reflect *this* write, and forcing `created_at`/`created_by` to
never change, needs the trigger. This also directly satisfies R1.3's "any
`UPDATE` statement whatsoever, not just this library's repositories" —
triggers fire regardless of which code path performs the write; column
defaults alone would only cover `INSERT`.

**Why one shared trigger function instead of ten.** Every table's
`BEFORE UPDATE` trigger does the exact same four lines — there is no
per-table variation to express, so a single function + ten `CREATE
TRIGGER ... EXECUTE FUNCTION` statements (R4.3) is strictly less generated
SQL than duplicating the function body per table, with identical
behavior.

**Why `created_by`/`updated_by` are nullable, unvalidated, unenforced.**
Directly mirrors `assignments.user_id`'s existing trust model (R2.5) — a
caller-asserted id, recorded as-is, never checked against another table.
Making it `NOT NULL` would force every insert made outside an
identity-bound session to fail, which would make this feature load-bearing
for every write path in the library — exactly the breaking-change outcome
Requirement 3 rules out.

## Public API

**None.** No new exported TypeScript function, type, or option. This is
pure SQL generation — an addition to the existing generated-SQL surface
only:

- `generateRowPolicyBaseSql(opts?)` and `generateColumnPolicyBaseSql(opts?)`
  gain the `zg_current_caller_id()` function and the audit columns +
  trigger on `row_policies`/`column_policies` themselves, in their existing
  returned `{ sql }` string. No new option beyond reusing `opts.session`
  (already there) for the GUC name.
- `src/adapters/backends/pg-schema.ts` gains the four columns on every
  Drizzle-managed table (`orgs`, `departments`, `modules`, `roles`,
  `grants`, `assignments`, `role_parents`, `module_field_catalog`); the
  resulting migration is hand-edited (same precedent as `migrations/
  0000_init.sql`'s hand-maintained `users` FK) to append the shared
  function definitions and ten `CREATE TRIGGER` statements, since
  `drizzle-kit` cannot generate trigger DDL from `pg-schema.ts` at all.

No repository implementation (`createPgAdapter`, `createPgAdminRepository`,
`createPgRowPolicyRepository`, etc.) changes — they already `SELECT *`-style
or explicit-column-list in ways that don't need to know about these four
columns to keep working, and none of them need to *write* to these columns
(R3.1), since the database populates them unconditionally.

## Architecture

```
src/adapters/backends/
  pg-schema.ts            # add createdAt/updatedAt/createdBy/updatedBy to every table
  (no new .ts files — this feature has no runtime code, only generated SQL)

src/engine/row-policies/
  sql.ts                   # generateRowPolicyBaseSql: add zg_current_caller_id()
                            #   + zg_set_audit_columns() + audit columns/trigger on row_policies

src/engine/column-policies/
  sql.ts                   # generateColumnPolicyBaseSql: add audit columns/trigger on column_policies
                            #   (reuses the same zg_current_caller_id()/zg_set_audit_columns()
                            #   created by generateRowPolicyBaseSql — see "Function ownership" below)

migrations/
  000N_audit_columns.sql   # NEW, drizzle-kit-generated column additions,
                            #   hand-edited to append the two shared functions
                            #   and ten CREATE TRIGGER statements
```

### Function ownership between row-policies and column-policies base SQL

`generateRowPolicyBaseSql` and `generateColumnPolicyBaseSql` are
independent, separately-callable generators (a consumer using only column
masking doesn't need row policies at all, per existing design precedent
in `specs/column-level-security/integration.md`). Both need
`zg_current_caller_id()`/`zg_set_audit_columns()` for their own table's
audit columns. Rather than one generator depending on the other having run
first, **both generators emit `CREATE OR REPLACE FUNCTION` for both shared
functions**, identically — idempotent by construction (`CREATE OR
REPLACE`), so applying both generators' output in either order, or
applying just one, always leaves exactly one correct copy of each
function. This duplicates ~10 lines of generated SQL text across two
generator outputs in the case where a consumer applies both — a trivial
cost compared to introducing an order dependency between two generators
designed to be independent.

## Data model

Added to all 10 tables identically:

```sql
"created_at" timestamptz NOT NULL DEFAULT now(),
"updated_at" timestamptz NOT NULL DEFAULT now(),
"created_by" uuid DEFAULT public.zg_current_caller_id(),
"updated_by" uuid DEFAULT public.zg_current_caller_id(),
```

Expressed in `pg-schema.ts` (core + the two Drizzle-managed feature
tables) as a small reusable column spread, since Drizzle table definitions
are plain object literals:

```ts
import { sql, timestamp, uuid } from 'drizzle-orm/pg-core'; // timestamp already available; uuid already imported

const auditColumns = {
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  createdBy: uuid('created_by').default(sql`public.zg_current_caller_id()`),
  updatedBy: uuid('updated_by').default(sql`public.zg_current_caller_id()`),
};

export const roles = pgTable('roles', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull().unique(),
  isAdmin: boolean('is_admin').notNull().default(false),
  ...auditColumns,
});
// ...spread onto orgs, departments, modules, grants, assignments, roleParents, moduleFieldCatalog
```

`drizzle-kit generate` will emit the `ALTER TABLE ... ADD COLUMN`
statements for all 8 Drizzle-managed tables correctly from this (column
defaults, including a `sql` default expression, are within Drizzle's
generation support) — only the function definitions and `CREATE TRIGGER`
statements need hand-appending to the generated file, exactly as
`migrations/0000_init.sql`'s existing hand-maintained FK note already
establishes as precedent for "one piece of DDL this schema file can't
express on its own."

## Error model

No new error types. Nothing in this feature can fail in a way the
TypeScript layer observes — `zg_current_caller_id()` never throws (the
`~*` regex guard means a malformed GUC value yields `NULL`, not an error),
and no repository code path writes to these columns, so there is no new
call site that could raise `ConfigError`/`InvalidReferenceError`/etc.

## Lifecycle

No new lifecycle concerns — this is schema + trigger only, applied once
via migration/generator SQL (same "developer reviews and applies" model as
every other DDL-producing function in this library). No connection
pooling, caching, or background process involved.

## Packaging

No new exports, no new entry points. `src/index.ts` is unchanged.

## Testing

- `test/row-policies/sql.test.ts` / `test/column-policies/sql.test.ts`:
  assert the generated SQL contains the new columns, the shared function
  definitions, and the `CREATE TRIGGER` statement for `row_policies`/
  `column_policies` respectively.
- New `test/audit-metadata/trigger-behavior.test.ts` (or extend
  `test/helpers/test-db.ts`'s applied-migrations fixture, since this needs
  a real Postgres instance, not a string assertion): for a representative
  table (`roles` is enough — the trigger is identical everywhere),
  (a) insert with no `zapgrant.user_id` GUC set → `created_by`/`updated_by`
  both `NULL`, `created_at`/`updated_at` both set and equal; (b) insert
  inside `withRowPolicyIdentity`/`SET LOCAL "zapgrant.user_id"` → both
  `created_by`/`updated_by` equal that id; (c) update that row inside a
  *different* bound identity → `updated_by` changes to the new id,
  `updated_at` advances, `created_by`/`created_at` are unchanged even if
  the `UPDATE` statement explicitly tries to set them.
- `test/helpers/test-db.ts`'s migration-apply path picks up the new
  migration automatically (it already applies every `.sql` file in
  `migrations/` in order) — no change needed there beyond the new file
  existing.

## Compatibility

Entirely additive: new columns (nullable or defaulted, never `NOT NULL`
without a default), new functions, new triggers, zero changed function
signatures, zero changed return types, zero changed error behavior for any
existing call. Ships as a **minor** version bump. `CHANGELOG.md` entry
under **Added**, per R5.2 — explicitly not **Breaking**/**Changed**.

## Open question for review before tasks.md

`AdminRole`/`AdminGrant`/etc. (the public read-side types returned by
`listRoles()`/`listGrants()`/etc.) do **not** currently expose
`createdAt`/`updatedAt`/`createdBy`/`updatedBy` — this design only makes
the columns exist and get populated; it does not surface them through any
existing read function's return shape. Two options:

1. **Leave read surfaces unchanged in this feature** (recommended) — the
   columns exist and are queryable by anyone with direct DB access
   (exactly the audience Requirement 5.3's `README.md` guidance targets),
   but `AdminRepository`'s typed listings don't grow new fields. Keeps
   this feature's diff minimal and non-breaking in the strictest sense
   (not even an additive type-widening).
2. **Widen `AdminRole`/`AdminDepartment`/`AdminModule`/`AdminOrg`/
   `AdminAssignment`/`AdminGrant`/`PersistedModuleFieldCatalogEntry`/
   `RowPolicy`/`ColumnPolicy` to include the four new fields** — a
   same-session follow-up, additive (new object properties, not a
   signature change), but touches every read path's row-mapping code
   (`pg-admin.ts`, `pg-row-policies.ts`, etc.) to `SELECT` and map four
   more columns each.

Recommend starting with option 1 for `tasks.md` (ships the DB-level
feature end-to-end, zero read-side risk) and treating option 2 as a
natural, separately-tasked follow-up once this lands. Confirm before I
write `tasks.md`.
