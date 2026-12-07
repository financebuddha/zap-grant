/**
 * User row policies must fail CLOSED on inputs that used to fail open (review of PR #4). Queried as the app role
 * (non-owner, NOBYPASSRLS) through `withAppRole`, which rolls every write back.
 * - A protected table with a column named like the table: `to_jsonb("t")` resolved to that column, so a user who
 *   controls it could read and write any row.
 * - A text support column storing the user id in upper case: the id was compared case-sensitively, so the user
 *   "had no record" and `whenNoRecord: 'allow'` let them see every row.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { generateUserRowPolicyTableSql } from '@/engine/user-row-policies/sql-table.js';
import { freshTestPool } from '../helpers/test-db.js';
import {
  URP_APP_ROLE,
  URP_SCHEMA,
  USER_A,
  applyUserRowFixtures,
  clearPolicies,
  insertPolicy,
  reportIdsAs,
  reportIdsFor,
  withAppRole,
} from './fixtures.js';

const S = quoteIdent(URP_SCHEMA);
const APP = quoteIdent(URP_APP_ROLE);

let pool: pg.Pool;

/** Runs `sql` as the app role bound to `userId`; returns the rows, or the SQLSTATE it failed with. */
async function asUser(
  userId: string,
  sql: string,
  params: unknown[] = []
): Promise<{ rows: pg.QueryResultRow[] } | { code: string }> {
  try {
    return await withAppRole(pool, userId, async (client) => ({
      rows: (await client.query(sql, params)).rows,
    }));
  } catch (err) {
    return { code: (err as { code?: string }).code ?? 'unknown' };
  }
}

beforeAll(async () => {
  pool = await freshTestPool();
  await applyUserRowFixtures(pool);
  await pool.query(`
    -- "ledger" is both the table and a jsonb column the user can write.
    CREATE TABLE ${S}.ledger (id int PRIMARY KEY, lender_code text, ledger jsonb);
    INSERT INTO ${S}.ledger VALUES (1, 'L1', NULL), (2, 'L3', '{"lender_code": "L1"}');

    -- The same user ids as user_lenders, stored as upper-case text (scalar, text[] and jsonb array shapes).
    CREATE TABLE ${S}.user_lenders_text (user_id text NOT NULL, lender_code text);
    INSERT INTO ${S}.user_lenders_text VALUES (upper('${USER_A}'), 'L2');
    CREATE TABLE ${S}.lender_users_text (lender_code text NOT NULL, user_ids text[]);
    INSERT INTO ${S}.lender_users_text VALUES ('L2', ARRAY[upper('${USER_A}')]);
    CREATE TABLE ${S}.lender_users_json (lender_code text NOT NULL, user_ids jsonb);
    INSERT INTO ${S}.lender_users_json VALUES ('L2', jsonb_build_array(upper('${USER_A}')));

    GRANT SELECT, INSERT, UPDATE ON ${S}.ledger TO ${APP};
    GRANT SELECT ON ${S}.user_lenders_text, ${S}.lender_users_text, ${S}.lender_users_json TO ${APP};
  `);
  await pool.query(
    generateUserRowPolicyTableSql({ schema: URP_SCHEMA, table: 'ledger', policySchema: URP_SCHEMA }).sql
  );
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await clearPolicies(pool);
});

describe('user row policies: a column named like its table', () => {
  it('generates a whole-row reference that cannot resolve to the column', () => {
    const { sql } = generateUserRowPolicyTableSql({
      schema: URP_SCHEMA,
      table: 'ledger',
      policySchema: URP_SCHEMA,
    });
    expect(sql).toContain('to_jsonb("ledger".*)');
  });

  it('filters by the real target column, not by values planted in the same-named column', async () => {
    await insertPolicy(pool, { table_name: 'ledger' });
    // USER_A may see L1 and L2: row 1 (L1) is visible; row 2 (L3, with a planted "L1") is not.
    expect(await asUser(USER_A, `SELECT id FROM ${S}.ledger ORDER BY id`)).toEqual({
      rows: [{ id: 1 }],
    });
  });

  it('rejects a write of another lender with a planted value', async () => {
    await insertPolicy(pool, { table_name: 'ledger' });
    const insert = await asUser(USER_A, `INSERT INTO ${S}.ledger VALUES (9, 'L3', '{"lender_code": "L1"}')`);
    expect(insert).toEqual({ code: '42501' });
  });
});

describe('user row policies: a user id stored in a different letter case', () => {
  // whenNoRecord 'allow' is where a missed match fails open: "no record" means "see everything".
  const allow = { when_no_record: 'allow' as const };

  it('matches a scalar text user column', async () => {
    await insertPolicy(pool, { ...allow, support_table: 'user_lenders_text' });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L2']));
  });

  it('matches a text[] user column', async () => {
    await insertPolicy(pool, {
      ...allow,
      support_table: 'lender_users_text',
      support_user_column: 'user_ids',
      support_user_kind: 'pg_array',
    });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L2']));
  });

  it('matches a jsonb array user column', async () => {
    await insertPolicy(pool, {
      ...allow,
      support_table: 'lender_users_json',
      support_user_column: 'user_ids',
      support_user_kind: 'jsonb_array',
    });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L2']));
  });
});
