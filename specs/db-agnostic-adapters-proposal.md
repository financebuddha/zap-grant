# Proposal: database-agnostic adapters (pointer doc, not a committed spec)

## The ask

Support "any backend, just add an adapter" — SQL or NoSQL (Postgres, MySQL,
MongoDB, IndexedDB, in-memory, etc.) — instead of being locked to Postgres.

## Current state (verified, not assumed)

The library's `DbAdapter` interface is `query(sql: string, params: unknown[])`
— it looks backend-agnostic, but it isn't. The SQL text itself is generated
inside the library (`src/engine/queries.ts`) and is **Postgres-specific**:

```sql
WHERE a.user_id = $1 AND a.org_id = $2
  AND ((r.is_admin AND a.department_id IS NULL) OR $4 = ANY(g.actions))
```

- `$1, $2, ...` positional placeholders — Postgres-only syntax (MySQL/SQLite
  use `?`).
- `$4 = ANY(g.actions)` — Postgres array-containment syntax. MySQL/SQLite
  have no equivalent without a schema redesign (e.g. a join table).

**Conclusion: today you cannot swap in MySQL, SQLite, or any NoSQL store —
only Postgres.** "Adapter" currently means "SQL driver," not "storage
backend." This is worth stating plainly: the ask isn't just about NoSQL
support, it's about *any* database other than Postgres.

## Why "just add an adapter" doesn't work as-is

An adapter can only swap *how a SQL string gets executed* (e.g. via `pg` vs.
`mysql2`). It can't change *what language the query is written in*. A NoSQL
store has no SQL to execute at all, so no adapter — however written — can
satisfy the current contract.

## The fix: move the boundary up one level

Replace "execute this literal SQL" with "do this access-control operation,"
and let each adapter translate that into whatever its backend understands:

```ts
interface AccessRepository {
  findAssignments(userId, orgId, moduleKey): Promise<{ departmentId: string | null; isAdmin: boolean; actions: string[] }[]>;
  moduleExists(moduleKey): Promise<boolean>;
  assignRole(...): Promise<void>;
  revokeRole(...): Promise<void>;
  setGrants(...): Promise<void>;
  copyAssignments(...): Promise<void>;
}
```

- `createPgAdapter` implements this with Postgres SQL (today's behavior,
  unchanged from the outside).
- A `createMysqlAdapter`, `createMongoAdapter`, `createIndexedDbAdapter`,
  etc. each implement the same interface with their own query mechanics.
  **This is what actually delivers "just add an adapter."**
- `check()` / `explain()` / the admin functions call the interface instead
  of building SQL — they become fully backend-agnostic.

## What stays unchanged (scope decision already made)

`scopeWhere()` — the function that builds a `WHERE` fragment for *your own
app's* protected tables (e.g. `marketing_reports`) — stays SQL-only. It's a
separate concern from where the *library itself* stores roles/grants. If an
app's own business data later needs a NoSQL-flavored scoping helper, that's
a distinct, bigger feature, not required for "pluggable role/grant storage."

Also in scope later, not now: a true zero-backend / prototype-on-UI mode
(e.g. an in-memory or IndexedDB-backed `AccessRepository` with no server at
all) falls out of this same design for free — `check()`/`explain()` call
sites don't change when you later swap in a real backend.

## Cost (sized against the actual codebase, not a guess)

| Area | Change |
|---|---|
| `src/engine/queries.ts`, `src/admin/queries.ts` (135 lines) | Deleted — logic moves into `createPgAdapter` |
| `src/engine/check.ts`, `explain.ts`, `src/admin/admin.ts` (~210 lines) | Small rewrites: call repository methods instead of building+running SQL |
| `src/adapters/pg.ts` (37 lines) | Grows — now owns the SQL that used to live in `queries.ts` |
| `src/engine/schema-mapping.ts` (84 lines) | Hardest conceptual part — today lets consumers remap *table/column names*; that concept doesn't exist in NoSQL. Becomes Postgres-adapter-specific config. |
| `test/fixtures/fake-adapter.ts` (247 lines) | Gets *simpler* — no more exact-SQL-string dispatch |
| New work (non-optional) | Must ship a second real adapter to prove the abstraction actually holds, not just the interface |
| **Total estimate** | **~2–4 focused engineer-days**, one person, including tests |

**This is a breaking public API change** (`DbAdapter`'s shape changes
entirely) — per this repo's own contribution rules, that means a major
version bump, a `CHANGELOG.md` entry, and the full requirements → design →
tasks spec cycle before any code is touched.

## Decision needed from leadership

1. Is "any SQL database" (not just NoSQL) the actual driver here? (Given the
   Postgres-only finding above, this may already justify the work on its
   own, independent of NoSQL/client-side use cases.)
2. Is `scopeWhere()` (the app's-own-data filtering) in scope now, or strictly
   later? (Recommended: later — it's a separate, larger feature.)
3. Which second adapter proves the design — in-memory (cheapest, good for
   tests/prototyping), IndexedDB (supports the "build on UI first" case), or
   a second real SQL DB like MySQL (proves the "any SQL" case directly)?
