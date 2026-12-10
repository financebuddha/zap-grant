# Column-Level Write Permission Check — Progress

Tracks `specs/column-level-crud/requirements.md`/`design.md`/`tasks.md`.

## Status
- [x] Original `INSTEAD OF` trigger approach: implemented, reviewed, **discarded**.
- [x] Requirements/design/tasks rewritten around a plain permission-check function.
- [x] `assertColumnsWritable` implemented and tested.
- [ ] Docs follow-up (this entry).

## Log

- **Initial (discarded path):** Implemented `can_read`/`can_write` on
  `zg_column_policies`, `zg_column_writable(table, column)` helper, and
  `generateColumnMaskWriteSql` generating `INSTEAD OF INSERT/UPDATE/DELETE`
  triggers on `<table>_secured` that routed writes to the base table with
  fail-closed column checks and read-masked `RETURNING`.
- **Review found confirmed, serious bugs, not edge cases:**
  - **Data loss on `UPDATE`:** Postgres fills an `INSTEAD OF UPDATE`
    trigger's `NEW` for unmentioned columns from the view's current `OLD`
    row — which is the *masked* row. The trigger's blanket
    `UPDATE base SET <every column> = NEW.<col>` therefore wrote `NULL`
    into any column the caller couldn't read, on every ordinary
    single-column update, regardless of whether the write-permission check
    passed (it compared two already-masked `NULL`s and saw "no change").
  - **Broken `RETURNING` on `DELETE`:** the re-mask step re-queried the base
    table by key *after* the row was deleted, so it always matched zero
    rows and returned an all-`NULL` row instead of the deleted data.
  - **Null-unsafe re-mask join:** the same re-query used `=` across every
    column (not just the key), which fails to match whenever any column is
    `NULL` — common — breaking masked `RETURNING` on `INSERT`/`UPDATE` too,
    not just `DELETE`.
  - **Ignored server-side defaults on `INSERT`:** every column was always
    listed with `NEW.<col>`, and an omitted column resolves to `NULL` in a
    view's `NEW` (views don't inherit base-table `DEFAULT` expressions) —
    breaking inserts against any table with a default-valued primary key,
    `created_at`, etc.
  - **Unresolvable privilege-model contradiction:** the trigger function
    was `SECURITY INVOKER` and ran raw DML against the base table, which
    requires the app's DB role to have direct write privilege on that base
    table — the exact privilege that would let it bypass the trigger
    entirely by skipping the view. Requirement 2.2 ("app role cannot
    bypass by writing base tables directly") was not actually achievable
    without `SECURITY DEFINER` plus revoked base-table grants, which was
    never implemented (flagged as an open question, not resolved).
  - **Process gap:** the generator's tests only asserted the generated SQL
    *string* contained certain substrings — nothing applied it to a real
    database and ran `INSERT`/`UPDATE`/`DELETE` through it, so none of the
    above were caught before review.
- **Decision:** discard the `INSTEAD OF` trigger approach entirely rather
  than patch it — the failure modes are inherent to "reconstruct a row
  inside a trigger on every write", not implementation slips fixable in
  place.
- **Replacement implemented:** `assertColumnsWritable(db, { tableName,
  columns })` in `src/engine/column-policies/write-guard.ts` — a read-only
  check against the existing `zg_column_writable(table, column)` function,
  using the caller identity already bound to the current transaction. Only
  evaluates columns the app explicitly passes, so there is no
  defaults/generated-column/`ON CONFLICT` case to get right: the app's own
  `INSERT`/`UPDATE` runs afterward completely unmodified. `canWrite` on
  `ColumnPolicy` (already built for the discarded approach) needed no
  changes — it simply started being consulted.
  - Removed: `generateColumnMaskWriteSql`, `ColumnMaskWriteSqlOptions`, and
    their tests.
  - Added: `test/column-policies/write-guard.test.ts` (8 tests) —
    default-deny, `canWrite: true` allows, `canWrite: false` denies even
    with `canRead: true`, any-of-several-columns-denied fails the whole
    check, omitted columns never checked, non-matching role denied,
    invalid identifiers, empty columns list.
  - Exported from `src/engine/column-policies/index.ts` and `src/index.ts`.
  - Full suite (lint, format, typecheck, tests) green after the swap.
