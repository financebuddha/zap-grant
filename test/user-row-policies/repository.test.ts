import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgUserRowPolicyRepository } from '@/adapters/backends/pg-user-row-policies.js';
import {
  createUserRowPolicy,
  deleteUserRowPolicy,
  getUserRowPolicy,
  listUserRowPolicies,
  updateUserRowPolicy,
} from '@/engine/user-row-policies/admin.js';
import { userRowWhere } from '@/engine/user-row-policies/where.js';
import type {
  CreateUserRowPolicyInput,
  UserRowPolicyRepository,
} from '@/engine/user-row-policies/policy-types.js';
import { withCallerTransaction } from '@/engine/row-policies/session.js';
import { isConfigError, isInvalidReferenceError } from '@/shared/errors.js';
import {
  QUALIFIED_POLICY_TABLE,
  URP_SCHEMA,
  USER_A,
  USER_B,
  clearPolicies,
  protectReports,
  setupUserRowFixtures,
} from './fixtures.js';

const pairs = (over: Partial<CreateUserRowPolicyInput> = {}): CreateUserRowPolicyInput => ({
  table: { schema: URP_SCHEMA, name: 'reports' },
  targetColumn: 'region_code',
  support: { schema: URP_SCHEMA, table: 'user_regions', userColumn: 'user_id', valueColumn: 'region_code' },
  ...over,
});

async function errorOf(p: Promise<unknown>): Promise<{ kind: string; field: string }> {
  try {
    await p;
  } catch (err) {
    if (isInvalidReferenceError(err)) return { kind: 'InvalidReferenceError', field: err.field };
    if (isConfigError(err)) return { kind: 'ConfigError', field: err.field };
    throw err;
  }
  throw new Error('expected an error');
}

let pool: pg.Pool;
let repo: UserRowPolicyRepository;

beforeAll(async () => {
  pool = await setupUserRowFixtures({ protectReports: false });
  repo = createPgUserRowPolicyRepository(pool, { schema: URP_SCHEMA });
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await clearPolicies(pool);
});

describe('user row policy repository: CRUD', () => {
  it('creates a policy with every default and reads it back', async () => {
    const created = await createUserRowPolicy(repo, pairs());
    expect(created).toMatchObject({
      table: { schema: URP_SCHEMA, name: 'reports' },
      targetColumn: 'region_code',
      support: {
        schema: URP_SCHEMA,
        table: 'user_regions',
        userColumn: 'user_id',
        userKind: 'scalar',
        valueColumn: 'region_code',
        valueKind: 'scalar',
        keyColumn: null,
        scope: null,
      },
      junction: null,
      whenNoRecord: 'deny',
      whenNoIdentity: 'deny',
      bypassRoleIds: [],
      active: true,
      enforced: false,
      createdBy: null,
    });
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Date.parse(created.createdAt)).not.toBeNaN();
    expect(await getUserRowPolicy(repo, created.id)).toEqual(created);
  });

  it('resolves declared array kinds from the real column types', async () => {
    const pgArray = await createUserRowPolicy(
      repo,
      pairs({
        support: {
          schema: URP_SCHEMA,
          table: 'user_region_arrays',
          userColumn: 'user_id',
          valueColumn: 'region_codes',
          valueKind: 'array',
        },
      })
    );
    expect(pgArray.support.valueKind).toBe('array');
    const stored = await pool.query<{ k: string }>(
      `SELECT support_value_kind AS k FROM ${QUALIFIED_POLICY_TABLE} WHERE id = $1`,
      [pgArray.id]
    );
    expect(stored.rows[0]?.k).toBe('pg_array');

    const jsonUsers = await createUserRowPolicy(
      repo,
      pairs({
        support: {
          schema: URP_SCHEMA,
          table: 'region_managers_json',
          userColumn: 'manager_ids',
          userKind: 'array',
          valueColumn: 'region_code',
        },
      })
    );
    const k2 = await pool.query<{ k: string }>(
      `SELECT support_user_kind AS k FROM ${QUALIFIED_POLICY_TABLE} WHERE id = $1`,
      [jsonUsers.id]
    );
    expect(k2.rows[0]?.k).toBe('jsonb_array');
  });

  it('stores a junction and a scope', async () => {
    const p = await createUserRowPolicy(repo, {
      ...pairs(),
      support: {
        schema: URP_SCHEMA,
        table: 'team_regions',
        userColumn: 'team_id',
        valueColumn: 'region_code',
        keyColumn: 'team_id',
        scope: { column: 'territory', value: 'north' },
      },
      junction: { schema: URP_SCHEMA, table: 'user_teams', userColumn: 'user_id', keyColumn: 'team_id' },
      whenNoRecord: 'allow',
    });
    expect(p.junction).toEqual({
      schema: URP_SCHEMA,
      table: 'user_teams',
      userColumn: 'user_id',
      keyColumn: 'team_id',
    });
    expect(p.support.scope).toEqual({ column: 'territory', value: 'north' });
    expect(p.whenNoRecord).toBe('allow');
  });

  it('fills created_by from the bound caller', async () => {
    const created = await withCallerTransaction(pool, { userId: USER_A }, (client) =>
      createPgUserRowPolicyRepository(client, { schema: URP_SCHEMA }).createPolicy(pairs())
    );
    expect(created.createdBy).toBe(USER_A);
  });

  it('updates: merges, re-validates, re-resolves kinds; unknown id → null', async () => {
    const p = await createUserRowPolicy(repo, pairs());
    const updated = await updateUserRowPolicy(repo, { id: p.id, whenNoRecord: 'allow', active: false });
    expect(updated).toMatchObject({
      id: p.id,
      whenNoRecord: 'allow',
      active: false,
      targetColumn: 'region_code',
    });

    const toArray = await updateUserRowPolicy(repo, {
      id: p.id,
      support: {
        schema: URP_SCHEMA,
        table: 'user_region_json',
        userColumn: 'user_id',
        valueColumn: 'region_codes',
        valueKind: 'array',
      },
    });
    expect(toArray?.support).toMatchObject({ table: 'user_region_json', valueKind: 'array' });

    // An invalid update throws and leaves the stored policy as it was.
    expect(await errorOf(updateUserRowPolicy(repo, { id: p.id, targetColumn: 'nope' }))).toEqual({
      kind: 'InvalidReferenceError',
      field: 'userRowPolicy.targetColumn',
    });
    expect((await getUserRowPolicy(repo, p.id))?.support.table).toBe('user_region_json');

    expect(
      await updateUserRowPolicy(repo, { id: '00000000-0000-4000-8000-000000000000', active: true })
    ).toBeNull();
    expect(await updateUserRowPolicy(repo, { id: 'not-a-uuid', active: true })).toBeNull();
  });

  it('deletes; unknown or malformed id → false; get → null', async () => {
    const p = await createUserRowPolicy(repo, pairs());
    expect(await deleteUserRowPolicy(repo, p.id)).toBe(true);
    expect(await deleteUserRowPolicy(repo, p.id)).toBe(false);
    expect(await deleteUserRowPolicy(repo, 'x')).toBe(false);
    expect(await getUserRowPolicy(repo, p.id)).toBeNull();
    expect(await getUserRowPolicy(repo, 'x')).toBeNull();
  });

  it('lists all, by table and by active state', async () => {
    const a = await createUserRowPolicy(repo, pairs());
    const b = await createUserRowPolicy(repo, pairs({ active: false }));
    expect((await listUserRowPolicies(repo)).map((p) => p.id)).toEqual([a.id, b.id]);
    expect(await listUserRowPolicies(repo, { table: { schema: URP_SCHEMA, name: 'other' } })).toEqual([]);
    expect(
      (
        await listUserRowPolicies(repo, { table: { schema: URP_SCHEMA, name: 'reports' }, active: false })
      ).map((p) => p.id)
    ).toEqual([b.id]);
    expect(await errorOf(listUserRowPolicies(repo, { table: { name: 'bad name' } }))).toEqual({
      kind: 'ConfigError',
      field: 'userRowPolicy.filter.table.name',
    });
  });

  it('reports enforced only once the table SQL is applied', async () => {
    const p = await createUserRowPolicy(repo, pairs());
    expect(p.enforced).toBe(false);
    await protectReports(pool);
    expect((await getUserRowPolicy(repo, p.id))?.enforced).toBe(true);
    expect((await listUserRowPolicies(repo))[0]?.enforced).toBe(true);
    // A differently named RLS policy is not "the" user row policy.
    const other = createPgUserRowPolicyRepository(pool, { schema: URP_SCHEMA, policyName: 'something_else' });
    expect((await other.getPolicy(p.id))?.enforced).toBe(false);
  });

  it('never touches the support tables', async () => {
    const count = async () =>
      (await pool.query<{ n: string }>(`SELECT count(*)::text AS n FROM ${URP_SCHEMA}.user_regions`)).rows[0]
        ?.n;
    const before = await count();
    const p = await createUserRowPolicy(repo, pairs());
    await updateUserRowPolicy(repo, { id: p.id, whenNoRecord: 'allow' });
    await deleteUserRowPolicy(repo, p.id);
    expect(await count()).toBe(before);
  });
});

describe('user row policy repository: validation against the catalog', () => {
  it.each<[string, Partial<CreateUserRowPolicyInput>, { kind: string; field: string }]>([
    [
      'missing protected table',
      { table: { schema: URP_SCHEMA, name: 'nope' } },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.table' },
    ],
    [
      'missing target column',
      { targetColumn: 'nope' },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.targetColumn' },
    ],
    [
      'missing support table',
      { support: { schema: URP_SCHEMA, table: 'nope', userColumn: 'user_id', valueColumn: 'v' } },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.support.table' },
    ],
    [
      'missing support user column',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'user_regions',
          userColumn: 'nope',
          valueColumn: 'region_code',
        },
      },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.support.userColumn' },
    ],
    [
      'missing scope column',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'user_regions',
          userColumn: 'user_id',
          valueColumn: 'region_code',
          scope: { column: 'nope', value: 'x' },
        },
      },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.support.scope.column' },
    ],
    [
      'array declared on a scalar column',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'user_regions',
          userColumn: 'user_id',
          valueColumn: 'region_code',
          valueKind: 'array',
        },
      },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.support.valueColumn' },
    ],
    [
      'scalar declared on an array column',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'user_region_arrays',
          userColumn: 'user_id',
          valueColumn: 'region_codes',
        },
      },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.support.valueColumn' },
    ],
    [
      'scalar user declared on a uuid[] column',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'region_managers',
          userColumn: 'manager_ids',
          valueColumn: 'region_code',
        },
      },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.support.userColumn' },
    ],
    [
      'a jsonb value compared as a scalar',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'user_region_json',
          userColumn: 'user_id',
          valueColumn: 'region_codes',
        },
      },
      { kind: 'ConfigError', field: 'userRowPolicy.support.valueColumn' },
    ],
    [
      'a junction without support.keyColumn',
      { junction: { schema: URP_SCHEMA, table: 'user_teams', userColumn: 'user_id', keyColumn: 'team_id' } },
      { kind: 'ConfigError', field: 'userRowPolicy.support.keyColumn' },
    ],
    [
      'a missing junction column',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'team_regions',
          userColumn: 'team_id',
          valueColumn: 'region_code',
          keyColumn: 'team_id',
        },
        junction: { schema: URP_SCHEMA, table: 'user_teams', userColumn: 'user_id', keyColumn: 'nope' },
      },
      { kind: 'InvalidReferenceError', field: 'userRowPolicy.junction.keyColumn' },
    ],
    [
      'the support table is the protected table',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'reports',
          userColumn: 'region_code',
          valueColumn: 'region_code',
        },
      },
      { kind: 'ConfigError', field: 'userRowPolicy.support.table' },
    ],
    // A user column that cannot hold a uuid matches nobody, so the policy silently became "no record" for everyone.
    [
      'a support user column that cannot hold a user id (int)',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'team_regions',
          userColumn: 'team_id',
          valueColumn: 'region_code',
        },
      },
      { kind: 'ConfigError', field: 'userRowPolicy.support.userColumn' },
    ],
    [
      'a junction user column that cannot hold a user id (int)',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'team_regions',
          userColumn: 'team_id',
          valueColumn: 'region_code',
          keyColumn: 'team_id',
        },
        junction: { schema: URP_SCHEMA, table: 'user_teams', userColumn: 'team_id', keyColumn: 'team_id' },
      },
      { kind: 'ConfigError', field: 'userRowPolicy.junction.userColumn' },
    ],
    [
      'a junction user column that is an array (compared as one value, it never matches)',
      {
        support: {
          schema: URP_SCHEMA,
          table: 'team_regions',
          userColumn: 'team_id',
          valueColumn: 'region_code',
          keyColumn: 'team_id',
        },
        junction: {
          schema: URP_SCHEMA,
          table: 'region_managers',
          userColumn: 'manager_ids',
          keyColumn: 'region_code',
        },
      },
      { kind: 'ConfigError', field: 'userRowPolicy.junction.userColumn' },
    ],
  ])('rejects %s', async (_label, over, expected) => {
    expect(await errorOf(createUserRowPolicy(repo, pairs(over)))).toEqual(expected);
    expect(await listUserRowPolicies(repo)).toEqual([]);
  });

  it('rejects an unsupported target column type (ConfigError)', async () => {
    expect(
      await errorOf(
        createUserRowPolicy(repo, {
          table: { schema: URP_SCHEMA, name: 'user_region_json' },
          targetColumn: 'region_codes',
          support: {
            schema: URP_SCHEMA,
            table: 'user_regions',
            userColumn: 'user_id',
            valueColumn: 'region_code',
          },
        })
      )
    ).toEqual({ kind: 'ConfigError', field: 'userRowPolicy.targetColumn' });
  });

  it('rejects recursion in both directions', async () => {
    await createUserRowPolicy(repo, pairs()); // protects reports, reads user_regions
    // Protecting a table another policy reads from.
    expect(
      await errorOf(
        createUserRowPolicy(repo, {
          table: { schema: URP_SCHEMA, name: 'user_regions' },
          targetColumn: 'region_code',
          support: {
            schema: URP_SCHEMA,
            table: 'user_region_arrays',
            userColumn: 'user_id',
            valueColumn: 'region_codes',
            valueKind: 'array',
          },
        })
      )
    ).toEqual({ kind: 'ConfigError', field: 'userRowPolicy.table' });
    // Reading from a table another policy protects.
    expect(
      await errorOf(
        createUserRowPolicy(repo, {
          table: { schema: URP_SCHEMA, name: 'team_regions' },
          targetColumn: 'region_code',
          support: {
            schema: URP_SCHEMA,
            table: 'reports',
            userColumn: 'region_code',
            valueColumn: 'region_code',
          },
        })
      )
    ).toEqual({ kind: 'ConfigError', field: 'userRowPolicy.support.table' });
  });

  it('allows an update that keeps a policy’s own tables', async () => {
    const p = await createUserRowPolicy(repo, pairs());
    await expect(updateUserRowPolicy(repo, { id: p.id, whenNoIdentity: 'allow' })).resolves.toMatchObject({
      whenNoIdentity: 'allow',
    });
  });

  it('rejects a hostile name written straight into the table (CHECK constraint)', async () => {
    await expect(
      pool.query(
        `INSERT INTO ${QUALIFIED_POLICY_TABLE}
           (table_schema, table_name, target_column, support_schema, support_table, support_user_column,
            support_user_kind, support_value_column, support_value_kind)
         VALUES ('zg_urp', 'reports', 'region_code', 'zg_urp', 'x"; drop table t; --', 'u', 'scalar', 'v', 'scalar')`
      )
    ).rejects.toMatchObject({ code: '23514' });
  });
});

describe('resolveDecision and userRowWhere', () => {
  it('returns the decision the database function makes', async () => {
    await createUserRowPolicy(repo, pairs());
    const table = { schema: URP_SCHEMA, name: 'reports' };
    expect(await repo.resolveDecision({ userId: USER_A, table })).toEqual({
      kind: 'filter',
      checks: [{ column: 'region_code', values: ['L1', 'L2'] }],
    });
    expect(await repo.resolveDecision({ userId: USER_B, table })).toEqual({ kind: 'deny' });
    expect(await repo.resolveDecision({ userId: null, table })).toEqual({ kind: 'deny' });
    expect(
      await repo.resolveDecision({ userId: USER_A, table: { schema: URP_SCHEMA, name: 'unprotected' } })
    ).toEqual({ kind: 'allow' });
  });

  it('needs a pool (never the caller’s own client/transaction)', async () => {
    const client = await pool.connect();
    try {
      const clientRepo = createPgUserRowPolicyRepository(client, { schema: URP_SCHEMA });
      expect(
        await errorOf(
          clientRepo.resolveDecision({ userId: USER_A, table: { schema: URP_SCHEMA, name: 'reports' } })
        )
      ).toMatchObject({ kind: 'ConfigError' });
    } finally {
      client.release();
    }
  });

  it('userRowWhere selects the user’s rows', async () => {
    await createUserRowPolicy(repo, pairs());
    const w = await userRowWhere(repo, { userId: USER_A, schema: URP_SCHEMA, table: 'reports' }, 'r', 1);
    expect(w).toEqual({ sql: '"r"."region_code"::text = ANY($1::text[])', params: [['L1', 'L2']] });
    const { rows } = await pool.query<{ id: number }>(
      `SELECT id FROM ${URP_SCHEMA}.reports r WHERE ${w.sql} ORDER BY id`,
      w.params
    );
    expect(rows.map((r) => r.id)).toEqual([1, 2, 6]);
    expect(
      await userRowWhere(repo, { userId: USER_B, schema: URP_SCHEMA, table: 'reports' }, 'r', 1)
    ).toEqual({
      sql: 'FALSE',
      params: [],
    });
    expect(await errorOf(userRowWhere(repo, { userId: USER_A, table: 'reports' }, 'bad alias', 1))).toEqual({
      kind: 'ConfigError',
      field: 'userRowPolicy.where.alias',
    });
  });

  it('rejects an invalid store option or a db without query', () => {
    expect(() => createPgUserRowPolicyRepository({} as never)).toThrow();
    expect(() => createPgUserRowPolicyRepository(pool, { schema: 'bad name' })).toThrow();
    expect(() => createPgUserRowPolicyRepository(pool, { session: { userIdGuc: 'bad guc' } })).toThrow();
  });
});
