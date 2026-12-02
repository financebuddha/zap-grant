# Requirements: Extensible admin-repository entity helpers

## Introduction

The Postgres admin repository's entity-creation helpers —
`upsertOrg(id, name)`, `createDepartment(name)`, `createModule(key)`, and
`createRole(name, isAdmin)` — only read and write the minimal column set the
library's own org/department/module/role concept needs. Any consumer schema
with additional required (`NOT NULL`, no default) business columns on these
tables breaks all four helpers: `upsertOrg` fails on a missing required
column, `createDepartment` and `createRole` fail because their `ON CONFLICT`
upsert targets a single-column unique constraint (`name`) that a reasonable
multi-tenant schema won't have — department/role names are typically unique
per-org, not globally. This was confirmed directly against three separate
helpers (`ZAP-GRANT-INTEGRATION-NOTES.md` items 2–3); the current workaround
is to bypass these helpers entirely and write raw SQL.

Consumers: backend engineers whose `organizations`/`departments`/`modules`/
`roles` tables have extra required columns, or whose uniqueness constraints
are scoped (e.g. per-org) rather than global.

## Requirements

### Requirement 1: Extra-column support on entity-creation helpers

**User story:** As a backend engineer, I want to pass additional
column values through `upsertOrg`/`createDepartment`/`createModule`, so a
`NOT NULL` business column on my table doesn't force me to bypass the helper
entirely.

**Acceptance criteria**

1. WHEN calling `upsertOrg`/`createDepartment`/`createModule` THEN the
   library SHALL accept an optional extra-columns argument (a plain object
   of column name → value) that is included in the generated `INSERT`/
   `UPDATE`.
2. IF an extra-column name fails the library's identifier allow-list THEN the
   library SHALL throw a `ConfigError` naming the field, not emit unsafe SQL.
3. IF the extra-columns argument is omitted THEN the helper SHALL behave
   exactly as it does today, so existing consumers see no behavior change.

### Requirement 2: Configurable conflict target for upsert helpers

**User story:** As a backend engineer whose department/role names are unique
per-org rather than globally, I want to tell the library what the actual
unique constraint is, so `createDepartment`/`createRole` generate a
matching `ON CONFLICT` clause instead of assuming a single-column unique
index on `name`.

**Acceptance criteria**

1. WHEN constructing the admin repository (or calling
   `createDepartment`/`createRole`) THEN the library SHALL accept an optional
   conflict-target column list (e.g. `['orgId', 'deptCode']`) used to build
   the `ON CONFLICT (...)` clause.
2. IF no conflict-target is supplied THEN the helper SHALL default to today's
   behavior (single-column conflict on the name/key column), so existing
   consumers see no behavior change.
3. IF a supplied conflict-target column fails the identifier allow-list THEN
   the library SHALL throw a `ConfigError` naming the field.

### Requirement 3: Documentation of helper scope

**User story:** As a backend engineer evaluating whether these helpers fit
my schema, I want the docs to state plainly what column set and uniqueness
assumptions they make by default, so I don't discover a mismatch only by
reading a Postgres error at runtime.

**Acceptance criteria**

1. The TSDoc for `upsertOrg`, `createDepartment`, `createModule`, and
   `createRole` SHALL state the exact columns each touches by default and the
   default conflict target, and SHALL point to Requirements 1 and 2's
   extension points for schemas that don't match.

## Out of scope

- **Rewriting these helpers as a general-purpose query builder.** They remain
  thin, opinionated helpers for the library's own minimal org/department/
  module/role concept; arbitrary schema customization beyond extra columns
  and a configurable conflict target is still expected to use raw SQL.
- **`upsertUser`** — already columns-compatible per the integration notes; no
  change needed.
