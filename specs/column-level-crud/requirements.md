# Requirements: Column-level write permission check (Postgres, revised)

## Status

**Revised.** The original `INSTEAD OF` trigger approach (writes mediated
through `<table>_secured` via generated triggers) was implemented, reviewed,
and discarded — it had confirmed, serious bugs (silent data loss on
`UPDATE`, broken `RETURNING` under `NULL` columns, ignored server-side
defaults on `INSERT`) and a privilege model that couldn't actually prevent
the app role from bypassing it by writing the base table directly. See
`progress.md`'s log for the specifics. This document replaces that
approach entirely with a much smaller one.

## Introduction

Column-level masking for reads (`specs/column-level-security/`) already
distinguishes `canRead`/`canWrite` per column policy — `canWrite` just
wasn't consulted by anything yet. This feature adds exactly one thing: a
plain, read-only permission check the app calls before issuing its own
ordinary `INSERT`/`UPDATE` against the base table. It does **not** intercept,
rewrite, or mediate the write itself — the app's existing write code is
unchanged, so Postgres handles defaults, `RETURNING`, constraints, and
`ON CONFLICT` exactly as it always has, with zero new edge cases introduced
by this feature.

Consumers: backend engineers who already use column-level read masking and
want the same admin-managed, no-DDL-per-change model to also gate which
columns a role may write — without a second DML surface to maintain.

## Requirements

### Requirement 1: Plain write-permission check, not a write interceptor

**User story:** As a backend engineer, I want to check whether a caller may
write a set of columns before issuing my own `INSERT`/`UPDATE`, so that I
get fail-closed enforcement without changing how I write queries.

**Acceptance criteria**

1. WHEN an app calls the check function with a table name and the list of
   columns it intends to write THEN the library SHALL query stored column
   policies (via the existing `zg_column_writable(table, column)` function)
   for exactly those columns, using the caller identity already bound to
   the current session/transaction — no new identity mechanism.
2. IF every supplied column is writable for the caller THEN the function
   SHALL resolve with no error, and the app proceeds with its own unmodified
   `INSERT`/`UPDATE` against the base table.
3. IF any supplied column is not writable (including when no column policy
   exists for it at all) THEN the function SHALL throw a `ForbiddenError`
   naming the denied table/column(s), and the app's write SHALL NOT proceed
   (the library never runs the write itself, so a caller who doesn't check
   first, or ignores the error, is a caller-side bug, not this feature's
   responsibility — same boundary as `enforce()` today).
4. The function SHALL only ever evaluate the columns explicitly passed to
   it — a column the caller's write never touches SHALL NOT be checked,
   SHALL NOT affect the result, and SHALL NEVER be a reason a write is
   denied. This is what keeps database defaults, generated columns, and
   `ON CONFLICT`/upsert columns entirely out of scope for this feature:
   there is no "omitted column" case to get right, because the check never
   looks at columns the app doesn't mention.

### Requirement 2: No new write surface, no base-table bypass concern

**User story:** As a backend engineer, I don't want a second way to write
the same table, so there's nothing for column-write enforcement to get out
of sync with.

**Acceptance criteria**

1. The library SHALL NOT generate any view, trigger, rule, or function that
   itself performs `INSERT`/`UPDATE`/`DELETE` on a base table.
2. The app's DB role SHALL use exactly the same write path (direct
   `INSERT`/`UPDATE` against the base table) whether or not it calls this
   feature's check function — this feature adds a guard in front of an
   existing path, not a second path alongside it, so "bypass by writing the
   base table directly" is not a meaningful threat model distinction here
   (there is only one way to write, and the check is a gate in front of it,
   not a wall around a side door).
3. `DELETE` and `SELECT ... RETURNING` are unaffected by this feature —
   `RETURNING`'s masking, if wanted, is obtained by the app re-querying the
   row through the existing `<table>_secured` read view after the write
   completes, not through any new mechanism.

### Requirement 3: Admin-managed as data, consistent with read masking

**User story:** As an app admin, I want to grant/revoke write permission on
a column the same way I already manage read visibility, so there's one
mental model for both.

**Acceptance criteria**

1. Write permission SHALL be the existing `canWrite` field on
   `ColumnPolicy` (already implemented in `specs/column-level-security/`) —
   no new policy table, no new admin functions beyond what already exists
   (`createColumnPolicy`/`updateColumnPolicy`/etc. already accept
   `canWrite`).
2. Changing `canWrite` on a policy row SHALL take effect on the very next
   check call, with no cache, restart, deploy, or DDL — identical guarantee
   to read-path masking.

### Requirement 4: Default deny

**User story:** As a backend engineer, I want a missing permission or
missing identity to fail closed, so a configuration gap can't accidentally
allow a write.

**Acceptance criteria**

1. IF no column policy matches the caller's role (and org/department,
   where specified) for a given table/column THEN the check SHALL deny
   that column, the same default-deny semantics as `zg_column_visible`.
2. IF the caller's session identity is missing or invalid THEN every
   column SHALL be denied (the underlying `zg_column_writable` call already
   guarantees this, per `specs/column-level-security/requirements.md`'s
   read-path equivalent).

## Out of scope

- **`ON CONFLICT`/upserts, generated columns, multi-table statements.** Not
  specially handled, and don't need to be — Requirement 1.4 means the check
  function never looks at them; whatever columns the app's own statement
  touches are exactly what gets checked, same as any other write.
- **`DELETE` permission.** Governed entirely by existing module/action
  authorization and row-level policies, same as before this feature;
  column-write grants never affect whether a row can be deleted.
- **A write-masking/interception layer of any kind.** Deliberately rejected
  — see "Status" above for why the earlier approach was discarded.
- **Non-Postgres backends.** Postgres-only, consistent with the rest of
  `zap-grant`.
