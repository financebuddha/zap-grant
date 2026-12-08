import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { freshTestPool } from '../helpers/test-db.js';
import {
  ALL_REPORT_IDS,
  QUALIFIED_POLICY_TABLE,
  SHAPE_POLICIES,
  URP_APP_ROLE,
  URP_SCHEMA,
  USER_A,
  USER_B,
  applyUserRowFixtures,
  clearPolicies,
  insertPolicy,
  protectReports,
  queryAsApp,
  reportIdsAs,
  reportIdsFor,
  withAppRole,
  type SupportShape,
} from './fixtures.js';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshTestPool();
});

afterAll(async () => {
  await pool.end();
});

describe('user-row-policy fixtures', () => {
  it('apply twice on a fresh schema, leaving one copy of each object', async () => {
    await applyUserRowFixtures(pool, { protectReports: false });
    await applyUserRowFixtures(pool);
    await protectReports(pool); // the per-table SQL is re-runnable too

    const { rows: fns } = await pool.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = $1 AND p.proname LIKE 'zg_user_row_%' ORDER BY 1`,
      [URP_SCHEMA]
    );
    expect(fns.map((f) => f.proname)).toEqual(['zg_user_row_check', 'zg_user_row_filter']);
    const { rows: policies } = await pool.query<{ policyname: string }>(
      `SELECT policyname FROM pg_policies WHERE schemaname = $1 AND tablename = 'reports' ORDER BY 1`,
      [URP_SCHEMA]
    );
    expect(policies.map((p) => p.policyname)).toEqual(['zg_user_row_access', 'zg_user_row_base']);
    const { rows: role } = await pool.query<{ rolsuper: boolean; rolbypassrls: boolean }>(
      'SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = $1',
      [URP_APP_ROLE]
    );
    expect(role).toEqual([{ rolsuper: false, rolbypassrls: false }]);
  });

  it('the app role sees every row while reports has no RLS', async () => {
    await applyUserRowFixtures(pool, { protectReports: false });
    await insertPolicy(pool); // stored but not enforced: no table SQL applied
    expect(await reportIdsAs(pool, USER_B)).toEqual(ALL_REPORT_IDS);
    expect(await reportIdsAs(pool, null)).toEqual(ALL_REPORT_IDS);
  });

  describe('with the table SQL applied', () => {
    beforeAll(async () => {
      await applyUserRowFixtures(pool);
    });

    it('sees every row while no policy is stored', async () => {
      await clearPolicies(pool);
      expect(await reportIdsAs(pool, USER_A)).toEqual(ALL_REPORT_IDS);
      expect(await reportIdsAs(pool, null)).toEqual(ALL_REPORT_IDS);
    });

    it('a pair-rows policy: a user with records sees only their regions, one without sees none', async () => {
      await clearPolicies(pool);
      await insertPolicy(pool);
      expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1', 'L2']));
      expect(await reportIdsAs(pool, USER_B)).toEqual([]);
      expect(await reportIdsAs(pool, null)).toEqual([]);
    });

    it.each(Object.keys(SHAPE_POLICIES) as SupportShape[])(
      'shape %s gives USER_A its documented regions',
      async (shape) => {
        await clearPolicies(pool);
        await insertPolicy(pool, SHAPE_POLICIES[shape].row);
        expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(SHAPE_POLICIES[shape].userARegions));
        expect(await reportIdsAs(pool, USER_B)).toEqual([]);
      }
    );

    it('withAppRole rolls back by default and binds the identity as the app role', async () => {
      await clearPolicies(pool);
      const [who] = await queryAsApp<{ role: string; uid: string }>(
        pool,
        USER_A,
        "SELECT current_user AS role, current_setting('zapgrant.user_id', true) AS uid"
      );
      expect(who).toEqual({ role: URP_APP_ROLE, uid: USER_A });

      await withAppRole(pool, USER_A, (c) => c.query(`DELETE FROM ${URP_SCHEMA}.reports WHERE id = 1`));
      expect(await reportIdsAs(pool, USER_A)).toEqual(ALL_REPORT_IDS);
      const { rows } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM ${QUALIFIED_POLICY_TABLE}`
      );
      expect(rows).toEqual([{ n: 0 }]);
    });
  });
});
