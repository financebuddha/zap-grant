# Design: Write-path enforcement + role separation (Requirements 7 & 8)

Traces to `specs/row-level-policies/requirements.md`. Requirements 1–6's
original design is documented in `integration.md`/`progress.md` (this
feature predates the `design.md` convention) and is **unchanged** by this
addition except where noted below. Section numbers reference requirement
numbers (e.g. "R7.2" = Requirement 7, criterion 2).

## Overview

Two changes to `generateRowPolicyTableSql`'s generated SQL, both inside the
same existing function — no new exported function, no signature change:

1. **Drop `FORCE ROW LEVEL SECURITY`** (R8.1) — emit plain `ENABLE ROW
   LEVEL SECURITY` only.
2. **Widen the single generated policy from `FOR SELECT` to `FOR ALL`, with
   both `USING` and `WITH CHECK` clauses calling the same `zg_row_visible`
   function** (R7.1–R7.4).

**Why `FOR ALL` with both clauses, not four separate policies.** Postgres's
`USING` clause governs existing rows for `SELECT`/`UPDATE`/`DELETE`;
`WITH CHECK` governs the proposed row for `INSERT`/`UPDATE`. A single
`FOR ALL` policy carrying both clauses covers all four commands from one
`CREATE POLICY` statement — `UPDATE` is the only command subject to both
(the existing row must already be visible, and the new row must remain
visible). This is simpler than generating four named policies
(`zg_row_select`/`zg_row_insert`/`zg_row_update`/`zg_row_delete`) for
identical effect, and keeps "one policy per table" as a mental model
instead of four.

**Why this doesn't need a new SQL-evaluation function.** `zg_row_visible(target_table,
row_data)` already takes the row as a `jsonb` argument rather than reading
it implicitly — `to_jsonb(<table>)` resolves to the existing row under
`USING` and to the proposed row under `WITH CHECK` automatically (Postgres
substitutes the correct row for whichever clause is being evaluated); the
SQL text is identical in both places. Requirement 7's "same policy data,
same visibility rule for writes as for reads" falls out of reusing the
exact same `USING (zg_row_visible(...))` expression as `WITH CHECK
(zg_row_visible(...))`, not from writing new matching logic.

**Why dropping `FORCE` is safe and not a security regression.** `FORCE`'s
only effect beyond plain `ENABLE` is removing the table owner's exemption.
It was never providing security for the *app's* role — a correctly
provisioned app role (R8.2: not the table owner) is already fully subject
to RLS under plain `ENABLE`, with or without `FORCE`. `FORCE` was
incidentally also catching the table owner, which is the actual cause of
Requirement 7's original bug report (writes breaking) whenever the app's
connection and the table owner were the same role. Removing `FORCE` and
requiring role separation (R8.2) achieves the intended security property
(the app's own writes are checked) without the collateral damage
(everything else sharing the owner role also gets checked, and fails,
since nothing generates write policies for "unaware" callers to pass).

## Public API

No new exports. `generateRowPolicyTableSql(opts)`'s return shape
(`{ sql }`) and `RowPolicyTableSqlOptions` are unchanged — only the SQL
text inside the returned string changes.

## Generated SQL

Before (current, `FOR SELECT` only, `FORCE` applied):

```sql
ALTER TABLE "public"."marketing_reports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."marketing_reports" FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "zg_row_access" ON "public"."marketing_reports";
CREATE POLICY "zg_row_access" ON "public"."marketing_reports"
  FOR SELECT
  USING ("public"."zg_row_visible"('marketing_reports', to_jsonb("marketing_reports")));
```

After:

```sql
ALTER TABLE "public"."marketing_reports" ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "zg_row_access" ON "public"."marketing_reports";
CREATE POLICY "zg_row_access" ON "public"."marketing_reports"
  FOR ALL
  USING ("public"."zg_row_visible"('marketing_reports', to_jsonb("marketing_reports")))
  WITH CHECK ("public"."zg_row_visible"('marketing_reports', to_jsonb("marketing_reports")));
```

`policyName` option (default `zg_row_access`) and `policyTable`/`schema`
options are unchanged. The TSDoc "Rollout safety" warning on
`generateRowPolicyTableSql` gets a second paragraph: applying this to a
table with live traffic now also blocks every `INSERT`/`UPDATE`/`DELETE`
from any caller with no matching row policy, not just `SELECT` — the same
seed-policies-first ordering advice now applies to writes too.

## Role separation (R8)

This is documentation + a TSDoc/README addition, not new generated SQL —
R8.5 is explicit that the library never manages roles/grants itself.

`generateRowPolicyTableSql`'s TSDoc gains a new section:

> **Role separation is required, not optional.** This generated SQL uses
> plain `ENABLE ROW LEVEL SECURITY`, which Postgres never applies to the
> table's owner or to any `BYPASSRLS`/superuser role. If your application's
> own database connection uses the same role that owns this table (the
> common default for a single-role setup), none of these policies will
> have any effect on your app's queries — `SELECT`/`INSERT`/`UPDATE`/
> `DELETE` will all silently bypass them. Before applying this SQL,
> provision a dedicated, non-owner Postgres role for your application's
> runtime connection pool (`CREATE ROLE app_user; GRANT SELECT, INSERT,
> UPDATE, DELETE ON <table> TO app_user;`), and point only that connection
> at it. Every other system touching this database — pgAdmin, migrations,
> cron jobs, data-export tools — keeps using whatever role it already
> does, completely unaffected, with no code change: Postgres exempts the
> owner and superusers from row-level security by default, which is
> exactly the exemption this design relies on for every caller except the
> app itself.

`README.md`'s row-level-policies section gets the same guidance inline,
plus a short "Why not `BYPASSRLS`?" aside: a `BYPASSRLS` role requires every
non-app caller to be deliberately granted that attribute (opt-in, easy to
forget for a new tool); owner-exemption is opt-out-by-default (new tools
inherit it automatically unless someone deliberately creates and uses a
restricted role) — the direction that fails safe for callers nobody
thought to update.

## Error model

No new error types. Identifier validation (table/column names,
`ConfigError`) is unchanged — the new `WITH CHECK` clause reuses the exact
same validated `table`/`schema`/`policyName` inputs as the existing
`USING` clause.

## Lifecycle

No change. Still a one-time, developer-applied, reviewed migration
(R1.1/R1.2) — the per-table function's contract (generate once, no further
DDL needed for future policy data changes) is unaffected by widening what
the one generated policy covers.

## Testing

- `test/row-policies/sql.test.ts`: update existing `FOR SELECT`/`FORCE`
  assertions to the new `FOR ALL`/`USING`+`WITH CHECK`/no-`FORCE` shape.
- `test/row-policies/enforcement.test.ts`: new cases — (a) a role with a
  matching row policy can `INSERT` a row satisfying its constraints and
  cannot `INSERT` one that doesn't (R7.2); (b) that role can `UPDATE` a
  visible row into another visible shape, cannot `UPDATE` a row outside
  its policy, and cannot `UPDATE` a visible row into a shape outside its
  policy (R7.3, both halves); (c) can `DELETE` a visible row, cannot
  `DELETE` an invisible one (R7.4); (d) a role with zero matching policies
  is denied all four commands, not just `SELECT` (R7.5); (e) a connection
  using the table owner role is unaffected by any policy, for all four
  commands, with no identity bound at all (R8.3/R8.4) — this test is the
  concrete proof role separation achieves what `FORCE` previously
  attempted.

## Compatibility

This changes already-generated-but-not-yet-applied SQL output — anyone who
already ran the *old* generated SQL (with `FORCE` and `FOR SELECT`) against
a real database has writes broken today and needs to apply a follow-up
migration (`DROP POLICY zg_row_access; ALTER TABLE ... NO FORCE ROW LEVEL
SECURITY;` then re-run the new generator's output) to adopt this fix — this
is a bug-fix migration, not a new opt-in feature. `CHANGELOG.md` documents
this as a "Fixed" entry (not "Added") with the remediation SQL, since the
previous behavior was a defect (writes silently broken on apply), not a
documented trade-off someone could have knowingly accepted.
