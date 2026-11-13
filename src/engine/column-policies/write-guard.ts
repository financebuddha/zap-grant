import { createConfigError, createForbiddenError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { assertPolicyIdentifier } from '@/engine/column-policies/validation.js';
import type { ColumnPolicyLocation } from '@/engine/column-policies/sql.js';

export interface AssertColumnsWritableOptions {
  /** Schema containing `zg_column_writable(...)`. Defaults to `public`. */
  policySchema?: string;
  /** Shared location config — see {@link ColumnPolicyLocation}. `policySchema` above still wins if also set. */
  location?: ColumnPolicyLocation;
}

/** Narrowest query shape `assertColumnsWritable` needs — a `pg.Pool`/`pg.PoolClient` both satisfy it. */
export interface WritableQueryExecutor {
  query(text: string, values?: unknown[]): Promise<{ rows: { col: string; ok: boolean }[] }>;
}

/**
 * Checks whether the caller (identity already bound on `db`'s current
 * transaction, via `withCallerIdentity`/`withRowPolicyIdentity`) is permitted
 * to write every column in `columns` on `tableName`, per stored column
 * policies' `canWrite` flag. Call this with exactly the columns an
 * `INSERT`/`UPDATE` actually supplies — omitted columns are never checked,
 * so database defaults for columns the caller didn't touch are never
 * affected by this check.
 *
 * Deliberately does not intercept or construct the write itself: run the
 * app's own plain `INSERT`/`UPDATE` against the base table immediately
 * after this resolves, so Postgres handles defaults, `RETURNING`, and
 * constraints exactly as it always would with no masking/view involved.
 * For a masked view of the written row afterward, `SELECT` it back through
 * the existing `<table>_secured` view like any other read.
 *
 * @throws {ConfigError} if `tableName` or a column name is not a valid identifier.
 * @throws {ForbiddenError} naming the denied column(s) if any column in
 *   `columns` is not writable for the caller (including missing/invalid
 *   identity, which fails closed the same as read-path masking).
 */
export async function assertColumnsWritable(
  db: WritableQueryExecutor,
  input: { tableName: string; columns: string[] },
  opts: AssertColumnsWritableOptions = {}
): Promise<void> {
  const tableName = assertPolicyIdentifier(input.tableName, 'columnPolicy.write.tableName');
  if (!Array.isArray(input.columns) || input.columns.length === 0) {
    throw createConfigError('columnPolicy.write.columns');
  }
  const columns = input.columns.map((c, i) =>
    assertPolicyIdentifier(c, `columnPolicy.write.columns[${String(i)}]`)
  );
  const policySchema = assertPolicyIdentifier(
    opts.policySchema ?? opts.location?.schema ?? 'public',
    'columnPolicy.write.policySchema'
  );
  const qualifiedFn = `${quoteIdent(policySchema)}.${quoteIdent('zg_column_writable')}`;

  const { rows } = await db.query(
    `SELECT col, ${qualifiedFn}($1, col) AS ok FROM unnest($2::text[]) AS col`,
    [tableName, columns]
  );
  const okByColumn = new Map(rows.map((r) => [r.col, r.ok]));
  const denied = columns.filter((c) => okByColumn.get(c) !== true);
  if (denied.length > 0) {
    throw createForbiddenError(`columnPolicy.write:${tableName}.${denied.join(',')}`);
  }
}
