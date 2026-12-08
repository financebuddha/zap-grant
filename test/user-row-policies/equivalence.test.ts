/**
 * Task 9.1 — app-side filter equivalence (Requirement 11.2, 10.10).
 *
 * For every support shape × every fixture user (plus `null` = no identity) × a set of policy variants, the ids the
 * OWNER selects with `WHERE <userRowWhere(...)>` must equal the ids the app role sees through Postgres RLS with that
 * identity bound. Both paths go through the same database decision function, so any drift (type casts, NULL
 * handling, bypass, scope, multi-policy AND) shows up as a mismatch here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgUserRowPolicyRepository } from '@/adapters/backends/pg-user-row-policies.js';
import type { UserRowPolicyRepository } from '@/engine/user-row-policies/policy-types.js';
import { userRowWhere } from '@/engine/user-row-policies/where.js';
import {
  ALL_REPORT_IDS,
  BYPASS_ROLE_ID,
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
  type SupportShape,
  type UserRowPolicyRow,
} from './fixtures.js';

let pool: pg.Pool;
let repo: UserRowPolicyRepository;

beforeAll(async () => {
  pool = await setupUserRowFixtures();
  repo = createPgUserRowPolicyRepository(pool, { schema: URP_SCHEMA });
});

afterAll(async () => {
  await pool.end();
});

/** Every identity checked: each fixture user plus "no identity". */
const USERS: readonly { label: string; userId: string | null }[] = [
  { label: 'USER_A (has records)', userId: USER_A },
  { label: 'USER_B (no record)', userId: USER_B },
  { label: 'USER_EMPTY (empty records)', userId: USER_EMPTY },
  { label: 'USER_NULLS (NULL records)', userId: USER_NULLS },
  { label: 'USER_ADMIN (bypass role holder)', userId: USER_ADMIN },
  { label: 'no identity', userId: null },
];

const SHAPES = Object.keys(SHAPE_POLICIES) as SupportShape[];
/** Shapes whose support table has a `territory` scope column (see fixtureTablesSql). */
const SCOPED_SHAPES: readonly SupportShape[] = ['pairs', 'junction'];

interface Variant {
  label: string;
  row: Partial<UserRowPolicyRow>;
}

/** whenNoRecord × whenNoIdentity × (bypass on/off). */
const BASE_VARIANTS: Variant[] = (['deny', 'allow'] as const).flatMap((noRecord) =>
  (['deny', 'allow'] as const).flatMap((noIdentity) =>
    [false, true].map((bypass) => ({
      label: `noRecord=${noRecord} noIdentity=${noIdentity}${bypass ? ' +bypass' : ''}`,
      row: {
        when_no_record: noRecord,
        when_no_identity: noIdentity,
        bypass_role_ids: bypass ? [BYPASS_ROLE_ID] : [],
      },
    }))
  )
);

const SCOPE_VARIANTS: Variant[] = [
  { label: 'scope territory=north', row: { scope_column: 'territory', scope_value: 'north' } },
  { label: 'scope territory=south', row: { scope_column: 'territory', scope_value: 'south' } },
  {
    label: 'scope territory=north noRecord=allow noIdentity=allow +bypass',
    row: {
      scope_column: 'territory',
      scope_value: 'north',
      when_no_record: 'allow',
      when_no_identity: 'allow',
      bypass_role_ids: [BYPASS_ROLE_ID],
    },
  },
];

interface PolicySet {
  label: string;
  policies: Partial<UserRowPolicyRow>[];
}

const POLICY_SETS: PolicySet[] = [
  ...SHAPES.flatMap((shape) =>
    BASE_VARIANTS.map((v) => ({
      label: `${shape} | ${v.label}`,
      policies: [{ ...SHAPE_POLICIES[shape].row, ...v.row }],
    }))
  ),
  ...SCOPED_SHAPES.flatMap((shape) =>
    SCOPE_VARIANTS.map((v) => ({
      label: `${shape} | ${v.label}`,
      policies: [{ ...SHAPE_POLICIES[shape].row, ...v.row }],
    }))
  ),
  // Two active policies on the same table: the decision is the AND of both checks (multi-check WHERE).
  {
    label: 'two policies pairs AND valueArray | deny/deny',
    policies: [SHAPE_POLICIES.pairs.row, SHAPE_POLICIES.valueArray.row],
  },
  {
    label: 'two policies userJson AND junction | userJson noRecord=allow, junction +bypass',
    policies: [
      { ...SHAPE_POLICIES.userJson.row, when_no_record: 'allow' },
      { ...SHAPE_POLICIES.junction.row, bypass_role_ids: [BYPASS_ROLE_ID], when_no_identity: 'allow' },
    ],
  },
];

/** The ids the owner selects with the app-side WHERE fragment (RLS does not apply to the owner). */
async function idsViaWhere(userId: string | null): Promise<number[]> {
  const w = await userRowWhere(repo, { userId, schema: URP_SCHEMA, table: REPORTS_TABLE }, 'r', 1);
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM ${URP_SCHEMA}.${REPORTS_TABLE} r WHERE ${w.sql} ORDER BY id`,
    w.params
  );
  return rows.map((r) => r.id);
}

describe.each(POLICY_SETS)('userRowWhere ≡ RLS: $label', ({ policies }) => {
  beforeAll(async () => {
    await clearPolicies(pool);
    for (const p of policies) await insertPolicy(pool, p);
  });

  it.each(USERS)('$label', async ({ userId }) => {
    const viaRls = await reportIdsAs(pool, userId);
    const viaWhere = await idsViaWhere(userId);
    expect(viaWhere).toEqual(viaRls);
  });
});

// Guards against a vacuous pass (e.g. both paths always returning everything or nothing).
describe('equivalence sanity: the compared results are the expected ones', () => {
  beforeAll(async () => {
    await clearPolicies(pool);
  });

  it.each(SHAPES)('%s: USER_A gets its regions, USER_B nothing, bypass admin everything', async (shape) => {
    await clearPolicies(pool);
    await insertPolicy(pool, { ...SHAPE_POLICIES[shape].row, bypass_role_ids: [BYPASS_ROLE_ID] });
    expect(await idsViaWhere(USER_A)).toEqual(reportIdsFor(SHAPE_POLICIES[shape].userARegions));
    expect(await idsViaWhere(USER_B)).toEqual([]);
    expect(await idsViaWhere(null)).toEqual([]);
    expect(await idsViaWhere(USER_ADMIN)).toEqual(ALL_REPORT_IDS);
  });

  it('two policies AND their checks: pairs {L1,L2} ∩ valueArray {L1,L3} = L1', async () => {
    await clearPolicies(pool);
    await insertPolicy(pool, SHAPE_POLICIES.pairs.row);
    await insertPolicy(pool, SHAPE_POLICIES.valueArray.row);
    expect(await idsViaWhere(USER_A)).toEqual(reportIdsFor(['L1']));
    expect(await reportIdsAs(pool, USER_A)).toEqual(reportIdsFor(['L1']));
  });
});
