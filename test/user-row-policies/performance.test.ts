/**
 * Task 9.2 — the support-table lookup runs once per statement, not once per row (Requirement 12.1, 12.2, 10.10).
 *
 * Method: function-call statistics. `track_functions = 'pl'` is set transaction-locally (the test connection is a
 * superuser) in the same transaction that switches to the app role and runs the query, so the plpgsql
 * `zg_user_row_filter` calls made by the RLS policy are counted. Pending function stats are only flushed to shared
 * memory when the backend goes idle after the transaction ends (and are rate-limited), so after COMMIT we call
 * `pg_stat_force_next_flush()` (Postgres ≥ 15) on the same session; the flush has happened by the time that statement
 * returns. The counter is then read in a new transaction after `pg_stat_clear_snapshot()`, so no cached snapshot is
 * reused. The before/after delta must be exactly 1 for a scan of a handful of rows and for a scan of 1 000+ rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { setCallerIdentity } from '@/engine/row-policies/session.js';
import {
  REPORTS_TABLE,
  SHAPE_POLICIES,
  URP_SCHEMA,
  USER_A,
  clearPolicies,
  insertPolicy,
  setupUserRowFixtures,
  URP_APP_ROLE,
  type SupportShape,
} from './fixtures.js';

const EXTRA_ROWS = 1000;
const REPORTS = `${URP_SCHEMA}.${REPORTS_TABLE}`;

let pool: pg.Pool;

beforeAll(async () => {
  pool = await setupUserRowFixtures();
  const { rows } = await pool.query<{ v: number }>("SELECT current_setting('server_version_num')::int AS v");
  if ((rows[0]?.v ?? 0) < 150000)
    throw new Error('performance.test needs Postgres >= 15 (pg_stat_force_next_flush)');
  // 1 000 extra rows cycling through L1..L4 and NULL, so every shape's filter keeps some and drops others.
  await pool.query(
    `INSERT INTO ${REPORTS} (id, region_code)
     SELECT g, (ARRAY['L1', 'L2', 'L3', 'L4', NULL])[1 + g % 5] FROM generate_series(1001, ${1000 + EXTRA_ROWS}) g`
  );
});

afterAll(async () => {
  await pool.end();
});

/** `calls` of `zg_urp.zg_user_row_filter` in this database (0 before its first tracked call), from fresh stats. */
async function filterCalls(): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_stat_clear_snapshot()');
    const { rows } = await client.query<{ calls: string | null }>(
      `SELECT sum(calls) AS calls FROM pg_stat_user_functions
       WHERE schemaname = $1 AND funcname = 'zg_user_row_filter'`,
      [URP_SCHEMA]
    );
    await client.query('COMMIT');
    return Number(rows[0]?.calls ?? 0);
  } finally {
    client.release();
  }
}

/**
 * Runs `sql` as the app role for USER_A with function tracking on, commits, forces the stats flush, and returns the
 * number of rows selected plus the increase in `zg_user_row_filter` calls. Not `withAppRole`: `track_functions` is
 * superuser-only, so it must be set in the same transaction *before* `SET LOCAL ROLE`.
 */
async function measure(sql: string): Promise<{ rows: number; calls: number }> {
  const before = await filterCalls();
  const client = await pool.connect();
  let rows: number;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL track_functions = 'pl'");
    await client.query(`SET LOCAL ROLE ${quoteIdent(URP_APP_ROLE)}`);
    await setCallerIdentity(client, { userId: USER_A });
    rows = (await client.query(sql)).rowCount ?? 0;
    await client.query('COMMIT');
    // Flushes this backend's pending function stats when it next goes idle, i.e. before this call returns.
    await client.query('SELECT pg_stat_force_next_flush()');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  const after = await filterCalls();
  return { rows, calls: after - before };
}

describe.each(Object.keys(SHAPE_POLICIES) as SupportShape[])(
  'zg_user_row_filter once per statement: %s',
  (shape) => {
    beforeAll(async () => {
      await clearPolicies(pool);
      await insertPolicy(pool, SHAPE_POLICIES[shape].row);
    });

    it('is called exactly once for a scan of 1 006 rows, and once for a scan of 6 rows', async () => {
      const small = await measure(`SELECT id FROM ${REPORTS} WHERE id <= 6`);
      const large = await measure(`SELECT id FROM ${REPORTS}`);
      expect(small.calls).toBe(1);
      expect(large.calls).toBe(1);
      // The scan really did filter over the large table (USER_A keeps two of the five region codes in every shape).
      expect(large.rows).toBeGreaterThan(EXTRA_ROWS / 5);
      expect(large.rows).toBeLessThan(EXTRA_ROWS);
    });
  }
);

// Control: proves the counter really counts per-row calls, so the "exactly 1" above is not an artefact of
// stats being dropped or collapsed. Calling the function in the select list runs it once per visible row (plus the
// once-per-statement call from the RLS policy).
describe('measurement control', () => {
  beforeAll(async () => {
    await clearPolicies(pool);
    await insertPolicy(pool, SHAPE_POLICIES.pairs.row);
  });

  it('counts one call per row when the function is evaluated per row', async () => {
    const perRow = await measure(
      `SELECT ${URP_SCHEMA}.zg_user_row_filter('${URP_SCHEMA}', '${REPORTS_TABLE}') FROM ${REPORTS}`
    );
    expect(perRow.rows).toBeGreaterThan(EXTRA_ROWS / 5);
    expect(perRow.calls).toBe(perRow.rows + 1);
  });
});
