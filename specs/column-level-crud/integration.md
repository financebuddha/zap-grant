# Column Write-Permission Check — Integration & Use Cases

**Status:** Implemented (see `progress.md`). Replaces a discarded
`INSTEAD OF` trigger design — see `requirements.md`'s "Status" section
before reading further if you're looking for a write-interception layer;
there isn't one, deliberately.
**Spec:** `specs/column-level-crud/requirements.md`
**See also:** `docs/Row & Column Security Integration.md` (UC7);
`specs/column-level-security/integration.md` for the read-masking
counterpart this reuses `canWrite` from.

## What this feature provides

- **One function, `assertColumnsWritable`, not a write surface.** Checks
  whether the caller may write a given set of columns, using the existing
  `canWrite` field on a column policy (`specs/column-level-security/`).
  Does not perform, intercept, or construct any write itself.
- **No new write path to bypass.** The app's own `INSERT`/`UPDATE` against
  the base table is unchanged — there is exactly one way to write the
  table, with this check as a gate in front of it, not a second path
  alongside it.
- **Reuses column-masking's identity and admin model as-is** — no new
  identity mechanism, no new policy table, no new admin functions.

## Intended integration flow

1. **No new one-time setup beyond column masking's own.** If you've already
   run `generateColumnPolicyBaseSql()` (which creates `zg_column_writable`
   alongside `zg_column_visible`), there's nothing further to apply for
   this feature specifically.

2. **Grant write permission as data, same as read visibility:**
   ```ts
   await createColumnPolicy(repo, {
     tableName: 'processing_emails', columnName: 'lender_code', roleId: complianceRoleId,
     canWrite: true, // canRead defaults to true; canWrite defaults to false (fail closed)
   });
   ```

3. **Check immediately before your own write, inside the same identity-bound unit of work:**
   ```ts
   import { assertColumnsWritable } from 'zap-grant';

   await withCallerIdentity({ userId, orgId }, async () => {
     await assertColumnsWritable(pool, { tableName: 'processing_emails', columns: ['lender_code'] });
     // throws ForbiddenError naming denied column(s); otherwise:
     await pool.query('UPDATE processing_emails SET lender_code = $1 WHERE id = $2', [value, id]);
   });
   ```
   Pass **exactly** the columns your statement sets — nothing more.
   Columns you don't pass are never checked and never a reason for denial.

4. **For a masked view of the written row, re-read through the existing read-masking view — not a new mechanism:**
   ```ts
   const { rows } = await pool.query('SELECT * FROM processing_emails_secured WHERE id = $1', [id]);
   ```

## Use cases

### UC1 — Gate a sensitive column's write access
- **Context:** `lender_code` should only be editable by `compliance`, not
  by `agent` (who may still read it, per a column-masking policy).
- **Setup:** `createColumnPolicy(repo, { tableName, columnName: 'lender_code', roleId: complianceRoleId, canWrite: true })` — no row for `agent` grants `canWrite`, so it defaults to denied.
- **Outcome:** `assertColumnsWritable` throws `ForbiddenError` for an
  `agent` caller attempting to set `lender_code`; resolves for `compliance`.

### UC2 — Read allowed, write denied (the common case)
- **Context:** Most roles should see a column but never change it.
- **Setup:** `createColumnPolicy(repo, { ..., canWrite: false })` (the
  default) — `canRead: true` (also the default) still grants visibility
  via the masked view.
- **Outcome:** The role sees the real value when reading
  `<table>_secured`, but any write attempt is denied.

### UC3 — Multi-column write, one denial blocks the whole attempt
- **Context:** An `UPDATE` sets both `status` (writable) and `lender_code`
  (not writable for this role).
- **Setup:** `assertColumnsWritable(pool, { tableName, columns: ['status', 'lender_code'] })`.
- **Outcome:** Throws, naming `lender_code` as denied — the app should not
  proceed with any part of the write; there's no partial-success mode.

### UC4 — Database defaults, `RETURNING`, `ON CONFLICT` just work
- **Context:** An `INSERT` omits a column with a server-side default
  (e.g. `id uuid DEFAULT gen_random_uuid()`), or uses `ON CONFLICT`.
- **Setup:** `assertColumnsWritable` is called with only the columns the
  `INSERT` actually sets — the default-valued column is never mentioned.
- **Outcome:** Postgres applies the default exactly as it always would;
  `ON CONFLICT` and `RETURNING` behave like any other unmodified `INSERT`,
  because nothing is intercepting the statement. (This is precisely the
  class of bug the discarded `INSTEAD OF` trigger design had — see
  `requirements.md`'s "Status".)

### UC5 — Default deny
- **Context:** No column policy exists for a table/column at all, or
  identity isn't bound.
- **Outcome:** `assertColumnsWritable` throws `ForbiddenError` — same
  fail-closed default as column masking's read path.

## Operational notes

- **No privilege separation claims.** Because there's no second write
  surface, there's nothing to say about "the app role bypassing the
  secured surface by writing the base table directly" — there's only one
  surface, and `assertColumnsWritable` is a voluntary gate in front of it.
  If application code skips the check, the write proceeds with whatever
  privileges the DB role already has — same as forgetting to call
  `enforce()` before a mutation today. This is a caller-discipline
  boundary, not a DB-enforced one; see `requirements.md`'s Requirement 2.2.
- **`DELETE` is unaffected** — governed entirely by existing row/module
  authorization, never by column-write grants.
