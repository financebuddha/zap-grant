# Design: Column-level write permission check (revised)

## Overview

One function, `assertColumnsWritable(db, { tableName, columns })`, checks
the already-bound caller identity against stored column policies'
`canWrite` flag for exactly the columns the app passes in, then either
resolves (write permitted) or throws `ForbiddenError` (denied). The app's
own `INSERT`/`UPDATE` runs immediately after, completely unmodified, against
the base table it always wrote to. No view, trigger, rule, or generated
function performs a write on the app's behalf.

```ts
await assertColumnsWritable(pool, { tableName: 'processing_emails', columns: ['lender_code'] });
await pool.query('UPDATE processing_emails SET lender_code = $1 WHERE id = $2', [value, id]);
```

**Why this replaces the `INSTEAD OF` trigger design (not an iteration on
it):** that design tried to make Postgres reconstruct a full row inside a
trigger on every write, which collided with three things Postgres is
specifically bad at getting right automatically: distinguishing "caller
omitted this column" from "caller set it to NULL" (breaks server-side
defaults), returning a masked row from an `INSTEAD OF DELETE` trigger after
the row no longer exists (breaks `RETURNING`), and running the trigger with
enough privilege to write the base table without that same privilege being
usable to bypass the trigger entirely (breaks the privilege-separation
requirement). All three go away the moment the write itself is just the
app's own ordinary statement — there's no row to reconstruct, no privilege
boundary to maintain, because there's exactly one way to write the table,
guarded by one check that happens to run first.

## Public API

```ts
export interface AssertColumnsWritableOptions {
  /** Schema containing `zg_column_writable(...)`. Defaults to `public`. */
  policySchema?: string;
}

/**
 * Checks whether the caller (identity already bound via
 * withCallerIdentity/withRowPolicyIdentity) may write every column in
 * `columns` on `tableName`. Does not perform or construct any write itself —
 * call this immediately before the app's own INSERT/UPDATE against the base
 * table, passing exactly the columns that statement sets.
 *
 * @throws {ConfigError} invalid tableName/column identifier, or empty columns.
 * @throws {ForbiddenError} naming the denied column(s) if any is not writable.
 */
export async function assertColumnsWritable(
  db: Pick<Pool, 'query'> | Pick<PoolClient, 'query'>,
  input: { tableName: string; columns: string[] },
  opts?: AssertColumnsWritableOptions
): Promise<void>;
```

No new types beyond this — `ColumnPolicy`/`canWrite`/`createColumnPolicy`
etc. already exist from `specs/column-level-security/`.

## Architecture

```
app code:
  await assertColumnsWritable(pool, { tableName: 'orders', columns: ['total', 'status'] });
  // ^ one query: SELECT col, zg_column_writable('orders', col) AS ok FROM unnest($1::text[]) AS col
  //   reads session GUCs already bound by withCallerIdentity/withRowPolicyIdentity — no new identity call.
  // throws ForbiddenError('columnPolicy.write:orders.status') if 'status' isn't writable, say.

  await pool.query('UPDATE orders SET total = $1, status = $2 WHERE id = $3', [t, s, id]);
  // ^ completely ordinary write — Postgres handles defaults/constraints/RETURNING/ON CONFLICT
  //   exactly as it always would, since nothing is intercepting this statement.

  const { rows } = await pool.query('SELECT * FROM orders_secured WHERE id = $1', [id]);
  // ^ if a masked view of the written row is wanted, read it back through the
  //   existing, already-correct read-masking view — not a new mechanism.
```

`assertColumnsWritable` is pure plumbing around one `SELECT`: it builds
`unnest($2::text[])` over the supplied column list, calls
`zg_column_writable(tableName, col)` per row (the same function
`generateColumnPolicyBaseSql` already generates for the read/write split),
and throws if any row's result isn't `true`. No SQL generation, no DDL, no
new identity propagation — this is the smallest possible feature that
makes the existing `canWrite` field do something.

## Configuration

`AssertColumnsWritableOptions.policySchema` mirrors the same option already
present on `generateColumnPolicyBaseSql`/`generateColumnMaskViewSql` — no
new config shape.

## Error model

- `createConfigError(field)` — invalid `tableName`/column identifier, or an
  empty `columns` array.
- `createForbiddenError(label)` — thrown with
  `columnPolicy.write:<table>.<denied columns, comma-joined>` when any
  column isn't writable. No new error type; reuses the existing factory.

## Lifecycle

None beyond the call itself — no connection, transaction, or identity
lifecycle of its own. It reads whatever identity the surrounding
`withCallerIdentity`/`withRowPolicyIdentity` already bound to the current
transaction, the same as any other query made inside one.

## Packaging

No new entry point — exported from the existing `zap-grant` package
alongside the rest of `column-policies`.

## Testing

- **Integration (real Postgres):** default-deny with no policy row;
  allowed when a matching policy has `canWrite: true`; denied when
  `canWrite` is false even if `canRead` is true; denied when *any* of
  several supplied columns lacks permission; omitted columns never checked
  (confirms Requirement 1.4 directly — no defaults/generated-column edge
  case exists to test because there's nothing there to go wrong); denied
  for a non-matching role; invalid identifiers rejected with `ConfigError`;
  empty `columns` rejected.
- No trigger/view execution tests needed — there's no generated DML
  artifact to exercise. This is itself a design property worth noting: the
  discarded approach needed real-database tests for `INSERT`/`UPDATE`/
  `DELETE`/`RETURNING` combinations to catch its bugs, and even then missed
  several (string-matching the generated SQL wasn't enough). This design
  has no equivalent surface to miss.

## Compatibility

Purely additive — one new function, no changes to `ColumnPolicy`,
`createColumnPolicy`, or any existing export. A consumer who never calls
`assertColumnsWritable` sees no behavior difference; `canWrite` already
existed and defaulted to `false`, so this isn't retroactively changing what
any existing policy row permits.
