import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import {
  createRowPolicy,
  deleteRowPolicy,
  getRowPolicy,
  listRowPolicies,
  updateRowPolicy,
} from '@/engine/row-policies/admin.js';
import { generateRowPolicyBaseSql } from '@/engine/row-policies/sql.js';
import { isConfigError } from '@/shared/errors.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshTestPool();
  const { sql } = generateRowPolicyBaseSql({ core: testPolicyCore() });
  await pool.query(sql);
});

afterAll(async () => {
  await pool.end();
});

const ROLE_A = randomUUID();
const ROLE_B = randomUUID();
const ORG_1 = randomUUID();
const DEPT_1 = randomUUID();

describe('pg row policy repository (data-only CRUD)', () => {
  it('creates, gets, lists, updates, and deletes a policy', async () => {
    const repo = createPgRowPolicyRepository(pool);

    const created = await createRowPolicy(repo, {
      tableName: 'marketing_reports',
      roleId: ROLE_A,
      orgId: ORG_1,
      departmentId: null,
      constraints: { lender_code: ['X', 'Y'] },
    });

    expect(created.id).toBeTruthy();
    expect(created.tableName).toBe('marketing_reports');
    expect(created.roleId).toBe(ROLE_A);
    expect(created.orgId).toBe(ORG_1);
    expect(created.departmentId).toBeNull();
    expect(created.constraints).toEqual({ lender_code: ['X', 'Y'] });

    const fetched = await getRowPolicy(repo, created.id);
    expect(fetched).toEqual(created);

    const listed = await listRowPolicies(repo, { tableName: 'marketing_reports' });
    expect(listed.map((p) => p.id)).toContain(created.id);

    const updated = await updateRowPolicy(repo, {
      id: created.id,
      departmentId: DEPT_1,
      constraints: { lender_code: ['Z'] },
    });
    expect(updated).not.toBeNull();
    expect(updated?.departmentId).toBe(DEPT_1);
    expect(updated?.constraints).toEqual({ lender_code: ['Z'] });
    expect(updated?.roleId).toBe(ROLE_A); // unchanged

    const deleted = await deleteRowPolicy(repo, created.id);
    expect(deleted).toBe(true);
    expect(await getRowPolicy(repo, created.id)).toBeNull();
    expect(await deleteRowPolicy(repo, created.id)).toBe(false);
  });

  it('filters list results', async () => {
    const repo = createPgRowPolicyRepository(pool);
    const p1 = await createRowPolicy(repo, {
      tableName: 't1',
      roleId: ROLE_A,
      constraints: { c: ['a'] },
    });
    const p2 = await createRowPolicy(repo, {
      tableName: 't2',
      roleId: ROLE_B,
      constraints: { c: ['b'] },
    });

    expect((await listRowPolicies(repo, { tableName: 't1' })).map((p) => p.id)).toEqual([p1.id]);
    expect((await listRowPolicies(repo, { roleId: ROLE_B })).map((p) => p.id)).toEqual([p2.id]);

    await deleteRowPolicy(repo, p1.id);
    await deleteRowPolicy(repo, p2.id);
  });

  it('validates identifiers and constraints at write time (Req 2.3)', async () => {
    const repo = createPgRowPolicyRepository(pool);

    await expect(
      createRowPolicy(repo, {
        tableName: 'bad-name',
        roleId: ROLE_A,
        constraints: { c: ['x'] },
      })
    ).rejects.toSatisfy(isConfigError);

    await expect(
      createRowPolicy(repo, {
        tableName: 'ok_table',
        roleId: ROLE_A,
        constraints: { 'bad-col': ['x'] },
      })
    ).rejects.toSatisfy(isConfigError);
  });

  it('allows an empty constraints object — a dimension-only policy, satisfied by every row', async () => {
    const repo = createPgRowPolicyRepository(pool);
    const policy = await createRowPolicy(repo, {
      tableName: 'ok_table',
      roleId: ROLE_A,
      constraints: {},
    });
    expect(policy.constraints).toEqual({});
    await deleteRowPolicy(repo, policy.id);
  });

  it('update returns null for unknown id', async () => {
    const repo = createPgRowPolicyRepository(pool);
    const res = await updateRowPolicy(repo, { id: randomUUID(), roleId: ROLE_B });
    expect(res).toBeNull();
  });
});
