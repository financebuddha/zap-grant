/**
 * Task 8 (specs/user-row-policies/tasks.md): every support shape of Requirement 10 against a real database, queried
 * as the non-owner `NOBYPASSRLS` app role. Runs unmapped and under `ZG_TEST_SCHEMA_MAPPING=admin-ui` (the mapped
 * `core` only matters for the bypass-role lookup, Requirement 9.3).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { createPgUserRowPolicyRepository } from '@/adapters/backends/pg-user-row-policies.js';
import { createUserRowPolicy } from '@/engine/user-row-policies/admin.js';
import type {
  CreateUserRowPolicyInput,
  UserRowPolicyRepository,
} from '@/engine/user-row-policies/policy-types.js';
import {
  ALL_REPORT_IDS,
  BYPASS_ROLE_ID,
  QUALIFIED_POLICY_TABLE,
  REPORTS_TABLE,
  SHAPE_POLICIES,
  URP_SCHEMA,
  USER_A,
  USER_ADMIN,
  USER_B,
  USER_EMPTY,
  USER_NULLS,
  clearPolicies,
  insertPolicy,
  reportIdsAs,
  reportIdsFor,
  setupUserRowFixtures,
  withAppRole,
  type SupportShape,
  type UserRowPolicyRow,
} from './fixtures.js';

const S = quoteIdent(URP_SCHEMA);
const SHAPES = Object.keys(SHAPE_POLICIES) as SupportShape[];
const NO_RECORD_USERS = [
  ['USER_B (no row at all)', USER_B],
  ['USER_EMPTY (empty arrays / dangling junction)', USER_EMPTY],
  ['USER_NULLS (NULL values, NULL arrays, {NULL}, [null], non-array jsonb)', USER_NULLS],
] as const;

/** One extra support row per shape that only repeats values USER_A already has (inserted inside a rolled-back
 * transaction as the app role). */
const DUPLICATE_SQL: Record<SupportShape, string> = {
  pairs: `INSERT INTO ${S}.user_regions VALUES ('${USER_A}', 'L2', 'south'), ('${USER_A}', 'L1', 'north')`,
  valueArray: `INSERT INTO ${S}.user_region_arrays VALUES ('${USER_A}', '{L3,L3,L1}')`,
  valueJson: `INSERT INTO ${S}.user_region_json VALUES ('${USER_A}', '["L2", "L2", "L3"]')`,
  userArray: `INSERT INTO ${S}.region_managers VALUES ('L1', ARRAY['${USER_A}', '${USER_A}']::uuid[])`,
  userJson: `INSERT INTO ${S}.region_managers_json VALUES ('L2', '["${USER_A}", "${USER_A}"]')`,
  junction: `INSERT INTO ${S}.user_teams VALUES ('${USER_A}', 1), ('${USER_A}', 2)`,
};

/** The support table (and, for the junction shape, the junction table) of a shape. */
function shapeTables(shape: SupportShape): { support: string; junction: string | null } {
  const row = { ...SHAPE_POLICIES[shape].row };
  return { support: row.support_table ?? 'user_regions', junction: row.junction_table ?? null };
}

interface Decision {
  kind: string;
  checks?: { column: string; values: string[] }[];
}

/** The decision `zg_user_row_filter` returns for `reports` when called as the app role for `userId`. */
async function decisionAs(pool: pg.Pool, userId: string, setup?: string): Promise<Decision> {
  return withAppRole(pool, userId, async (c) => {
    if (setup) await c.query(setup);
    const { rows } = await c.query<{ d: Decision }>(`SELECT ${S}.zg_user_row_filter($1, $2) AS d`, [
      URP_SCHEMA,
      REPORTS_TABLE,
    ]);
    return rows[0]?.d ?? { kind: 'missing' };
  });
}

/** `reports` ids the app role sees for `userId` after running `setup` in the same (rolled-back) transaction. */
async function reportIdsAfter(pool: pg.Pool, userId: string, setup: string): Promise<number[]> {
  return withAppRole(pool, userId, async (c) => {
    await c.query(setup);
    const { rows } = await c.query<{ id: number }>(`SELECT id FROM ${S}.${REPORTS_TABLE} ORDER BY id`);
    return rows.map((r) => r.id);
  });
}

let pool: pg.Pool;
let repo: UserRowPolicyRepository;

beforeAll(async () => {
  pool = await setupUserRowFixtures();
  repo = createPgUserRowPolicyRepository(pool, { schema: URP_SCHEMA });
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await clearPolicies(pool);
});

describe.each(SHAPES)('support shape %s', (shape) => {
  const { row, userARegions } = SHAPE_POLICIES[shape];
  const policy = (over: Partial<UserRowPolicyRow> = {}): Promise<string> =>
    insertPolicy(pool, { ...row, ...over });

  it('Req 10.1–10.4, 3.1, 3.5: USER_A sees exactly the rows of its regions (never the NULL-region row)', async () => {
    await policy();
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(userARegions));
    expect(await reportIdsAs(pool, USER_A)).not.toContain(5);
  });

  it('Req 3.2 / 10: duplicate support rows, array elements and junction paths have no effect', async () => {
    await policy();
    const expected = [...userARegions].sort();
    // The fixture's own duplicates ({L1,L3,L1}, the repeated L1 pair, L2 via teams 1 and 2) collapse to one value.
    expect(await decisionAs(pool, USER_A)).toEqual({
      kind: 'filter',
      checks: [{ column: 'region_code', values: expected }],
    });
    // Adding more duplicates changes neither the decision nor the visible rows.
    expect(await decisionAs(pool, USER_A, DUPLICATE_SQL[shape])).toEqual({
      kind: 'filter',
      checks: [{ column: 'region_code', values: expected }],
    });
    expect(await reportIdsAfter(pool, USER_A, DUPLICATE_SQL[shape])).toEqual(reportIdsFor(userARegions));
  });

  it.each(NO_RECORD_USERS)(
    'Req 10.8, 4.1: %s has no record, so whenNoRecord=deny shows nothing',
    async (_label, userId) => {
      await policy({ when_no_record: 'deny' });
      expect(await decisionAs(pool, userId)).toEqual({ kind: 'deny' });
      expect(await reportIdsAs(pool, userId)).toEqual([]);
    }
  );

  it.each(NO_RECORD_USERS)(
    'Req 10.8, 4.2: %s has no record, so whenNoRecord=allow shows every row',
    async (_label, userId) => {
      await policy({ when_no_record: 'allow' });
      expect(await decisionAs(pool, userId)).toEqual({ kind: 'allow' });
      expect(await reportIdsAs(pool, userId)).toEqual(ALL_REPORT_IDS);
      // A user with records is still filtered under 'allow'.
      expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(userARegions));
    }
  );

  it('Req 10.9: supportScope filters support rows (not junction rows) as records and as values', async () => {
    const { support, junction } = shapeTables(shape);
    // A scope column on the support table that every existing row matches ('on'); for the junction shape, the
    // junction table gets the same column but holding 'off' — if the scope touched junction rows USER_A would
    // lose every record.
    await pool.query(`ALTER TABLE ${S}.${quoteIdent(support)} ADD COLUMN zz_scope text DEFAULT 'on'`);
    if (junction) {
      await pool.query(`ALTER TABLE ${S}.${quoteIdent(junction)} ADD COLUMN zz_scope text DEFAULT 'off'`);
    }
    try {
      const id = await policy({ scope_column: 'zz_scope', scope_value: 'on' });
      expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(userARegions));

      // No support row matches: no record → deny / allow.
      await pool.query(`UPDATE ${QUALIFIED_POLICY_TABLE} SET scope_value = 'off' WHERE id = $1`, [id]);
      expect(await reportIdsAs(pool, USER_A)).toEqual([]);
      await pool.query(`UPDATE ${QUALIFIED_POLICY_TABLE} SET when_no_record = 'allow' WHERE id = $1`, [id]);
      expect(await reportIdsAs(pool, USER_A)).toEqual(ALL_REPORT_IDS);
    } finally {
      await clearPolicies(pool);
      await pool.query(`ALTER TABLE ${S}.${quoteIdent(support)} DROP COLUMN IF EXISTS zz_scope`);
      if (junction)
        await pool.query(`ALTER TABLE ${S}.${quoteIdent(junction)} DROP COLUMN IF EXISTS zz_scope`);
    }
  });

  it('Req 9.1, 9.3: USER_ADMIN bypasses the policy through the (possibly mapped) core assignments table', async () => {
    await policy({ bypass_role_ids: [BYPASS_ROLE_ID] });
    expect(await reportIdsAs(pool, USER_ADMIN)).toEqual(ALL_REPORT_IDS);
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(userARegions));
    expect(await reportIdsAs(pool, USER_B)).toEqual([]);
  });
});

describe('USER_ADMIN as a real record in the user-array shapes', () => {
  it.each(['userArray', 'userJson'] as const)(
    'Req 10.3: %s — USER_ADMIN (in the L4 manager array) sees only L4, even with whenNoRecord=allow',
    async (shape) => {
      await insertPolicy(pool, { ...SHAPE_POLICIES[shape].row, when_no_record: 'allow' });
      expect(await reportIdsAs(pool, USER_ADMIN)).toEqual(reportIdsFor(['L4']));
    }
  );

  it.each(['pairs', 'valueArray', 'valueJson', 'junction'] as const)(
    'Req 10.8, 4.1: %s — USER_ADMIN has no record there (deny → nothing)',
    async (shape) => {
      await insertPolicy(pool, SHAPE_POLICIES[shape].row);
      expect(await reportIdsAs(pool, USER_ADMIN)).toEqual([]);
    }
  );
});

describe('Req 10.9: supportScope on the fixture territory columns', () => {
  it('pairs: territory=north leaves USER_A only L1, territory=south only L2; USER_NULLS stays without a record', async () => {
    const id = await insertPolicy(pool, { scope_column: 'territory', scope_value: 'north' });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1']));
    expect(await reportIdsAs(pool, USER_NULLS)).toEqual([]);
    await pool.query(`UPDATE ${QUALIFIED_POLICY_TABLE} SET scope_value = 'south' WHERE id = $1`, [id]);
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L2']));
  });

  it('junction: scope on team_regions.territory — north gives L1,L2 (team 1), south gives only L2 (team 2)', async () => {
    const id = await insertPolicy(pool, {
      ...SHAPE_POLICIES.junction.row,
      scope_column: 'territory',
      scope_value: 'north',
    });
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1', 'L2']));
    await pool.query(`UPDATE ${QUALIFIED_POLICY_TABLE} SET scope_value = 'south' WHERE id = $1`, [id]);
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L2']));
    await pool.query(`UPDATE ${QUALIFIED_POLICY_TABLE} SET scope_value = 'west' WHERE id = $1`, [id]);
    expect(await reportIdsAs(pool, USER_A)).toEqual([]);
  });
});

describe('Req 10.2, 10.3, 10.5: array kinds created through the repository', () => {
  const base = (support: CreateUserRowPolicyInput['support']): CreateUserRowPolicyInput => ({
    table: { schema: URP_SCHEMA, name: REPORTS_TABLE },
    targetColumn: 'region_code',
    support: { schema: URP_SCHEMA, ...support },
  });
  const cases: [SupportShape, CreateUserRowPolicyInput, 'pg_array' | 'jsonb_array'][] = [
    [
      'valueArray',
      base({
        table: 'user_region_arrays',
        userColumn: 'user_id',
        valueColumn: 'region_codes',
        valueKind: 'array',
      }),
      'pg_array',
    ],
    [
      'valueJson',
      base({
        table: 'user_region_json',
        userColumn: 'user_id',
        valueColumn: 'region_codes',
        valueKind: 'array',
      }),
      'jsonb_array',
    ],
    [
      'userArray',
      base({
        table: 'region_managers',
        userColumn: 'manager_ids',
        userKind: 'array',
        valueColumn: 'region_code',
      }),
      'pg_array',
    ],
    [
      'userJson',
      base({
        table: 'region_managers_json',
        userColumn: 'manager_ids',
        userKind: 'array',
        valueColumn: 'region_code',
      }),
      'jsonb_array',
    ],
  ];

  it.each(cases)(
    '%s: the declared array kind resolves to %s and filters exactly like the raw-inserted policy',
    async (shape, input, kind) => {
      const users = [USER_A, USER_B, USER_EMPTY, USER_NULLS, USER_ADMIN];
      const raw: number[][] = [];
      await insertPolicy(pool, SHAPE_POLICIES[shape].row);
      for (const u of users) raw.push(await reportIdsAs(pool, u));
      await clearPolicies(pool);

      const created = await createUserRowPolicy(repo, input);
      expect(created.enforced).toBe(true);
      const column = input.support.valueKind === 'array' ? 'support_value_kind' : 'support_user_kind';
      const { rows } = await pool.query<{ k: string }>(
        `SELECT ${column} AS k FROM ${QUALIFIED_POLICY_TABLE} WHERE id = $1`,
        [created.id]
      );
      expect(rows[0]?.k).toBe(kind);

      const viaRepo: number[][] = [];
      for (const u of users) viaRepo.push(await reportIdsAs(pool, u));
      expect(viaRepo).toEqual(raw);
      expect(viaRepo[0]).toEqual(reportIdsFor(SHAPE_POLICIES[shape].userARegions));
    }
  );
});
