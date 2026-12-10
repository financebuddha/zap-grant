/**
 * Task 7 — enforcement behaviour of user row policies on a real database, queried AS THE APP ROLE
 * (`zg_urp_app`, non-owner, NOBYPASSRLS). Every write runs inside `withAppRole`, which rolls back, so the
 * fixture data stays as seeded between tests.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { generateUserRowPolicyTableSql } from '@/engine/user-row-policies/sql-table.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';
import {
  ALL_REPORT_IDS,
  BYPASS_ROLE_ID,
  ORG_ID,
  URP_APP_ROLE,
  URP_SCHEMA,
  USER_A,
  USER_ADMIN,
  USER_B,
  USER_NULLS,
  applyUserRowFixtures,
  clearPolicies,
  insertPolicy,
  protectReports,
  reportIdsAs,
  reportIdsFor,
  withAppRole,
} from './fixtures.js';

const S = quoteIdent(URP_SCHEMA);
const REPORTS = `${S}.reports`;

let pool: pg.Pool;

async function idsIn(client: pg.PoolClient): Promise<number[]> {
  const { rows } = await client.query<{ id: number }>(`SELECT id FROM ${REPORTS} ORDER BY id`);
  return rows.map((r) => r.id);
}

/** Runs `work` and returns the SQLSTATE it failed with (or `undefined` when it succeeded). */
async function sqlStateOf(work: Promise<unknown>): Promise<string | undefined> {
  try {
    await work;
    return undefined;
  } catch (err) {
    return (err as { code?: string }).code;
  }
}

beforeAll(async () => {
  pool = await freshTestPool();
});

afterAll(async () => {
  await pool.end();
});

describe('Task 7.1: filtering when the user has records', () => {
  beforeAll(async () => {
    await applyUserRowFixtures(pool);
    // A typed table for cross-type comparisons: integer target vs text support value, uuid target vs varchar.
    await pool.query(`
      CREATE TABLE ${S}.typed_items (id int PRIMARY KEY, region_num int, owner_ref uuid);
      INSERT INTO ${S}.typed_items VALUES
        (1, 10, '11111111-1111-4111-8111-111111111111'),
        (2, 20, '22222222-2222-4222-8222-222222222222'),
        (3, 30, '33333333-3333-4333-8333-333333333333'),
        (4, NULL, NULL);
      CREATE TABLE ${S}.user_typed (user_id uuid NOT NULL, num_code text, ref varchar(64));
      INSERT INTO ${S}.user_typed VALUES
        ('${USER_A}', '10', '22222222-2222-4222-8222-222222222222'),
        ('${USER_A}', '30', '33333333-3333-4333-8333-333333333333');
      GRANT SELECT ON ${S}.typed_items, ${S}.user_typed TO ${quoteIdent(URP_APP_ROLE)};
    `);
    await pool.query(
      generateUserRowPolicyTableSql({ schema: URP_SCHEMA, table: 'typed_items', policySchema: URP_SCHEMA })
        .sql
    );
  });

  beforeEach(async () => {
    await clearPolicies(pool);
  });

  async function typedIdsAs(userId: string): Promise<number[]> {
    return withAppRole(pool, userId, async (client) => {
      const { rows } = await client.query<{ id: number }>(`SELECT id FROM ${S}.typed_items ORDER BY id`);
      return rows.map((r) => r.id);
    });
  }

  it('Req 3.1, 3.2: a user with records sees only rows of their values (union of rows, duplicates harmless)', async () => {
    await insertPolicy(pool);
    // USER_A's user_regions rows: L1 (twice) and L2 → ids 1, 6 and 2; L3, L4 and NULL are hidden.
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1', 'L2']));
    expect(reportIdsFor(['L1', 'L2'])).toEqual([1, 2, 6]);
  });

  it('Req 3.3: supportScope narrows both the values and "has a record"', async () => {
    await insertPolicy(pool, { scope_column: 'territory', scope_value: 'north' });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1']));
    await clearPolicies(pool);
    await insertPolicy(pool, { scope_column: 'territory', scope_value: 'south' });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L2']));
    // No row in scope "west" → USER_A has no record for this policy → when_no_record decides.
    await clearPolicies(pool);
    await insertPolicy(pool, { scope_column: 'territory', scope_value: 'west' });
    expect(await reportIdsAs(pool, USER_A)).toEqual([]);
    await clearPolicies(pool);
    await insertPolicy(pool, { scope_column: 'territory', scope_value: 'west', when_no_record: 'allow' });
    expect(await reportIdsAs(pool, USER_A)).toEqual(ALL_REPORT_IDS);
  });

  it('Req 3.5: a NULL target value is never visible to a restricted user', async () => {
    await insertPolicy(pool);
    expect(await reportIdsAs(pool, USER_A)).not.toContain(5);
    // USER_NULLS' only pair row has a NULL value: that is "no record", not "matches NULL".
    expect(await reportIdsAs(pool, USER_NULLS)).toEqual([]);
  });

  it('Req 3.4: varchar support values match a text target column', async () => {
    // user_regions.region_code is varchar(20), reports.region_code is text.
    await insertPolicy(pool);
    expect(await reportIdsAs(pool, USER_A)).toEqual([1, 2, 6]);
  });

  it('Req 3.4: text support values match an integer target column', async () => {
    await insertPolicy(pool, {
      table_name: 'typed_items',
      target_column: 'region_num',
      support_table: 'user_typed',
      support_value_column: 'num_code',
    });
    expect(await typedIdsAs(USER_A)).toEqual([1, 3]);
    expect(await typedIdsAs(USER_B)).toEqual([]);
  });

  it('Req 3.4: varchar support values match a uuid target column', async () => {
    await insertPolicy(pool, {
      table_name: 'typed_items',
      target_column: 'owner_ref',
      support_table: 'user_typed',
      support_value_column: 'ref',
    });
    expect(await typedIdsAs(USER_A)).toEqual([2, 3]);
  });
});

describe('Task 7.2: no record and no identity', () => {
  beforeAll(async () => {
    await applyUserRowFixtures(pool);
  });

  beforeEach(async () => {
    await clearPolicies(pool);
  });

  it("Req 4.1: no record with when_no_record 'deny' → zero rows", async () => {
    await insertPolicy(pool);
    expect(await reportIdsAs(pool, USER_B)).toEqual([]);
  });

  it("Req 4.2: no record with when_no_record 'allow' → unrestricted", async () => {
    await insertPolicy(pool, { when_no_record: 'allow' });
    expect(await reportIdsAs(pool, USER_B)).toEqual(ALL_REPORT_IDS);
    // A user with records is still restricted.
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1', 'L2']));
  });

  it.each([
    ['deny', [] as number[]],
    ['allow', ALL_REPORT_IDS],
  ] as const)(
    "Req 4.3: deleting the last support record applies when_no_record='%s' on the very next query",
    async (whenNoRecord, afterDelete) => {
      await insertPolicy(pool, { when_no_record: whenNoRecord });
      const seen = await withAppRole(pool, USER_A, async (client) => {
        const before = await idsIn(client);
        await client.query(`DELETE FROM ${S}.user_regions WHERE user_id = $1 AND region_code = 'L1'`, [
          USER_A,
        ]);
        const oneLeft = await idsIn(client);
        await client.query(`DELETE FROM ${S}.user_regions WHERE user_id = $1`, [USER_A]);
        const none = await idsIn(client);
        return { before, oneLeft, none };
      });
      expect(seen.before).toEqual(reportIdsFor(['L1', 'L2']));
      expect(seen.oneLeft).toEqual(reportIdsFor(['L2']));
      expect(seen.none).toEqual(afterDelete);
    }
  );

  it.each([
    ['unbound', null],
    ['empty', ''],
    ['malformed', 'not-a-uuid'],
  ] as const)(
    'Req 5.1, 5.2: %s identity → deny by default, even when when_no_record is allow',
    async (_label, identity) => {
      await insertPolicy(pool);
      expect(await reportIdsAs(pool, identity)).toEqual([]);
      await clearPolicies(pool);
      await insertPolicy(pool, { when_no_record: 'allow' });
      expect(await reportIdsAs(pool, identity)).toEqual([]);
    }
  );

  it.each([
    ['unbound', null],
    ['empty', ''],
    ['malformed', 'not-a-uuid'],
  ] as const)(
    "Req 5.1, 5.3: %s identity with when_no_identity 'allow' → unrestricted",
    async (_label, identity) => {
      await insertPolicy(pool, { when_no_identity: 'allow' });
      expect(await reportIdsAs(pool, identity)).toEqual(ALL_REPORT_IDS);
    }
  );
});

describe('Task 7.3: writes', () => {
  beforeAll(async () => {
    await applyUserRowFixtures(pool);
    await insertPolicy(pool); // USER_A sees L1/L2 (ids 1, 2, 6); USER_B nothing.
  });

  // includeWrites: false makes a SELECT-only policy. Postgres then applies it to UPDATE / DELETE only when the
  // statement reads columns, so writes are NOT protected in this mode (Req 7.2, 13.4); these tests pin that down.
  describe('includeWrites: false (SELECT-only policy)', () => {
    beforeAll(async () => {
      await protectReports(pool, { includeWrites: false });
    });

    afterAll(async () => {
      await protectReports(pool);
    });

    it('Req 7.2: INSERT is not filtered — the app role inserts a row it cannot see', async () => {
      const seen = await withAppRole(pool, USER_A, async (client) => {
        const res = await client.query(`INSERT INTO ${REPORTS} VALUES (7, 'L3')`);
        return { inserted: res.rowCount, ids: await idsIn(client) };
      });
      expect(seen).toEqual({ inserted: 1, ids: reportIdsFor(['L1', 'L2']) });
      // Even a user with no records at all may insert.
      const byB = await withAppRole(
        pool,
        USER_B,
        async (c) => (await c.query(`INSERT INTO ${REPORTS} VALUES (8, 'L1')`)).rowCount
      );
      expect(byB).toBe(1);
    });

    it('Req 7.2: UPDATE and DELETE whose WHERE reads the table reach only rows the caller can see', async () => {
      const seen = await withAppRole(pool, USER_A, async (client) => {
        const updated = await client.query(
          `UPDATE ${REPORTS} SET region_code = region_code WHERE id IN (1, 3, 4)`
        );
        const deleted = await client.query(`DELETE FROM ${REPORTS} WHERE id > 0`);
        return { updated: updated.rowCount, deleted: deleted.rowCount };
      });
      expect(seen).toEqual({ updated: 1, deleted: 3 });
      const byB = await withAppRole(pool, USER_B, async (client) => {
        const deleted = await client.query(`DELETE FROM ${REPORTS} WHERE id > 0`);
        return deleted.rowCount;
      });
      expect(byB).toBe(0);
    });

    it('Req 7.2: an UPDATE that reads columns and moves a row out of view, and INSERT ... RETURNING of an invisible row, raise 42501', async () => {
      expect(
        await sqlStateOf(
          withAppRole(pool, USER_A, (c) => c.query(`UPDATE ${REPORTS} SET region_code = 'L3' WHERE id = 1`))
        )
      ).toBe('42501');
      expect(
        await sqlStateOf(
          withAppRole(pool, USER_A, (c) => c.query(`INSERT INTO ${REPORTS} VALUES (7, 'L3') RETURNING id`))
        )
      ).toBe('42501');
    });

    it('Req 7.2, 13.4: UPDATE / DELETE that read no column affect every row (writes unprotected in this mode)', async () => {
      const seen = await withAppRole(pool, USER_B, async (client) => {
        const updated = await client.query(`UPDATE ${REPORTS} SET region_code = 'L9'`);
        const deleted = await client.query(`DELETE FROM ${REPORTS}`);
        return { updated: updated.rowCount, deleted: deleted.rowCount };
      });
      expect(seen).toEqual({ updated: 6, deleted: 6 });
      const readsColumn = await withAppRole(
        pool,
        USER_A,
        async (c) => (await c.query(`UPDATE ${REPORTS} SET id = id`)).rowCount
      );
      expect(readsColumn).toBe(3);
    });
  });

  describe('default (includeWrites: true)', () => {
    beforeAll(async () => {
      await protectReports(pool); // the default filters writes
    });

    it('Req 7.1: a bare UPDATE / DELETE by a user who can see nothing affects no row', async () => {
      const seen = await withAppRole(pool, USER_B, async (client) => {
        const updated = await client.query(`UPDATE ${REPORTS} SET region_code = 'L9'`);
        const deleted = await client.query(`DELETE FROM ${REPORTS}`);
        return { updated: updated.rowCount, deleted: deleted.rowCount };
      });
      expect(seen).toEqual({ updated: 0, deleted: 0 });
    });

    it('Req 7.1: UPDATE and DELETE affect only visible rows', async () => {
      const seen = await withAppRole(pool, USER_A, async (client) => {
        const updated = await client.query(`UPDATE ${REPORTS} SET region_code = region_code`);
        const deleted = await client.query(`DELETE FROM ${REPORTS}`);
        return { updated: updated.rowCount, deleted: deleted.rowCount };
      });
      expect(seen).toEqual({ updated: 3, deleted: 3 });
      // Unlike the default mode, a bare UPDATE / DELETE (reading no column) is filtered too.
      const byB = await withAppRole(pool, USER_B, async (client) => {
        const updated = await client.query(`UPDATE ${REPORTS} SET region_code = 'L9'`);
        const deleted = await client.query(`DELETE FROM ${REPORTS}`);
        return { updated: updated.rowCount, deleted: deleted.rowCount };
      });
      expect(byB).toEqual({ updated: 0, deleted: 0 });
    });

    it('Req 7.1: an INSERT of a row the caller could not see is rejected (42501)', async () => {
      expect(
        await sqlStateOf(withAppRole(pool, USER_A, (c) => c.query(`INSERT INTO ${REPORTS} VALUES (7, 'L3')`)))
      ).toBe('42501');
      expect(
        await sqlStateOf(withAppRole(pool, USER_A, (c) => c.query(`INSERT INTO ${REPORTS} VALUES (7, NULL)`)))
      ).toBe('42501');
      // A visible row is accepted.
      expect(
        await sqlStateOf(withAppRole(pool, USER_A, (c) => c.query(`INSERT INTO ${REPORTS} VALUES (7, 'L2')`)))
      ).toBeUndefined();
    });

    it('Req 7.1: an UPDATE producing a row the caller could not see is rejected (42501)', async () => {
      expect(
        await sqlStateOf(
          withAppRole(pool, USER_A, (c) => c.query(`UPDATE ${REPORTS} SET region_code = 'L3' WHERE id = 1`))
        )
      ).toBe('42501');
      expect(
        await sqlStateOf(
          withAppRole(pool, USER_A, (c) => c.query(`UPDATE ${REPORTS} SET region_code = 'L2' WHERE id = 1`))
        )
      ).toBeUndefined();
    });
  });
});

describe('Task 7.4: combining policies and bypass roles', () => {
  beforeAll(async () => {
    await applyUserRowFixtures(pool);
  });

  beforeEach(async () => {
    await clearPolicies(pool);
  });

  it('Req 8.4: two active policies on the same table AND together', async () => {
    await insertPolicy(pool); // pairs: L1, L2
    await insertPolicy(pool, {
      support_table: 'user_region_arrays',
      support_value_column: 'region_codes',
      support_value_kind: 'pg_array',
    }); // array: L1, L3
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1']));
  });

  it('Req 8.4: a second policy on another column narrows further', async () => {
    await insertPolicy(pool); // region_code ∈ {L1, L2} → ids 1, 2, 6
    // Second policy on reports.id: USER_A's team ids (1, 2) from user_teams, compared as text.
    await insertPolicy(pool, {
      target_column: 'id',
      support_table: 'user_teams',
      support_value_column: 'team_id',
    });
    expect(await reportIdsAs(pool, USER_A)).toEqual([1, 2]);
  });

  it('Req 8.4, 4.1: one policy denying (no record) hides everything even if another allows', async () => {
    await insertPolicy(pool, { when_no_record: 'allow' });
    await insertPolicy(pool, {
      support_table: 'user_region_json',
      support_value_column: 'region_codes',
      support_value_kind: 'jsonb_array',
    });
    expect(await reportIdsAs(pool, USER_B)).toEqual([]);
  });

  it('Req 8.5: an inactive policy restricts nothing', async () => {
    await insertPolicy(pool, { active: false });
    expect(await reportIdsAs(pool, USER_B)).toEqual(ALL_REPORT_IDS);
    expect(await reportIdsAs(pool, null)).toEqual(ALL_REPORT_IDS);
    await insertPolicy(pool, {
      support_table: 'user_region_arrays',
      support_value_column: 'region_codes',
      support_value_kind: 'pg_array',
    });
    // Only the active (array) policy applies: L1, L3.
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1', 'L3']));
  });

  describe('standalone: false', () => {
    beforeAll(async () => {
      await pool.query(
        `CREATE POLICY other_perm ON ${REPORTS} AS PERMISSIVE FOR ALL USING (id <= 2) WITH CHECK (true)`
      );
      await protectReports(pool, { standalone: false });
    });

    afterAll(async () => {
      await pool.query(`DROP POLICY IF EXISTS other_perm ON ${REPORTS}`);
      await protectReports(pool);
    });

    it('Req 8.2, 8.3: visibility is the intersection with the other permissive policy, never wider', async () => {
      const { rows } = await pool.query<{ policyname: string; permissive: string }>(
        `SELECT policyname, permissive FROM pg_policies WHERE schemaname = $1 AND tablename = 'reports' ORDER BY 1`,
        [URP_SCHEMA]
      );
      expect(rows).toEqual([
        { policyname: 'other_perm', permissive: 'PERMISSIVE' },
        { policyname: 'zg_user_row_access', permissive: 'RESTRICTIVE' },
      ]);

      // No user row policy stored: only other_perm decides.
      expect(await reportIdsAs(pool, USER_B)).toEqual([1, 2]);
      await insertPolicy(pool, { scope_column: 'territory', scope_value: 'north' }); // USER_A: L1 → ids 1, 6
      expect(await reportIdsAs(pool, USER_A)).toEqual([1]);
      expect(await reportIdsAs(pool, USER_B)).toEqual([]);
      // Even "allow" from the user row policy never widens beyond other_perm.
      await clearPolicies(pool);
      await insertPolicy(pool, { when_no_record: 'allow', when_no_identity: 'allow' });
      expect(await reportIdsAs(pool, USER_B)).toEqual([1, 2]);
      expect(await reportIdsAs(pool, null)).toEqual([1, 2]);
    });
  });

  it('Req 9.1: an active assignment to a bypass role sees every row', async () => {
    await insertPolicy(pool, { bypass_role_ids: [BYPASS_ROLE_ID] });
    expect(await reportIdsAs(pool, USER_ADMIN)).toEqual(ALL_REPORT_IDS);
    // Others are still restricted.
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1', 'L2']));
    expect(await reportIdsAs(pool, USER_B)).toEqual([]);
  });

  it('Req 9.2: without bypass_role_ids the admin is restricted like anyone else', async () => {
    await insertPolicy(pool);
    // USER_ADMIN has no user_regions rows.
    expect(await reportIdsAs(pool, USER_ADMIN)).toEqual([]);
  });

  it('Req 9.1, 9.3: an inactive bypass assignment bypasses only when `active` is unmapped', async () => {
    await insertPolicy(pool, { bypass_role_ids: [BYPASS_ROLE_ID] });
    await pool.query(
      'UPDATE assignments SET active = false WHERE user_id = $1 AND role_id = $2 AND org_id = $3',
      [USER_ADMIN, BYPASS_ROLE_ID, ORG_ID]
    );
    try {
      const seen = await reportIdsAs(pool, USER_ADMIN);
      // The base SQL checks assignments.active only when the core mapping names it (Req 9.3). Under the
      // admin-ui mapping (ZG_TEST_SCHEMA_MAPPING=admin-ui) it does, so the inactive assignment does not bypass.
      // Under the default mapping `active` is unmapped, so every assignment row counts as active and the admin
      // still bypasses — the documented behaviour for consumers whose core tables have no active column.
      if (testPolicyCore()?.assignments.active) expect(seen).toEqual([]);
      else expect(seen).toEqual(ALL_REPORT_IDS);
    } finally {
      await pool.query(
        'UPDATE assignments SET active = true WHERE user_id = $1 AND role_id = $2 AND org_id = $3',
        [USER_ADMIN, BYPASS_ROLE_ID, ORG_ID]
      );
    }
  });
});
