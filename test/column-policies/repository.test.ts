import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import {
  createColumnPolicy,
  deleteColumnPolicy,
  getColumnPolicy,
  listColumnPolicies,
  updateColumnPolicy,
} from '@/engine/column-policies/admin.js';
import { generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { isConfigError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshTestPool();
  const { sql } = generateColumnPolicyBaseSql();
  await pool.query(sql);
});

afterAll(async () => {
  await pool.end();
});

const ROLE_A = randomUUID();
const ROLE_B = randomUUID();
const ORG_1 = randomUUID();
const DEPT_1 = randomUUID();

describe('pg column policy repository (data-only CRUD)', () => {
  it('creates, gets, lists, updates, and deletes a policy', async () => {
    const repo = createPgColumnPolicyRepository(pool);

    const created = await createColumnPolicy(repo, {
      tableName: 'processing_emails',
      columnName: 'lender_code',
      roleId: ROLE_A,
      orgId: ORG_1,
      departmentId: null,
    });

    expect(created.id).toBeTruthy();
    expect(created.tableName).toBe('processing_emails');
    expect(created.columnName).toBe('lender_code');
    expect(created.roleId).toBe(ROLE_A);
    expect(created.orgId).toBe(ORG_1);
    expect(created.departmentId).toBeNull();

    const fetched = await getColumnPolicy(repo, created.id);
    expect(fetched).toEqual(created);

    const listed = await listColumnPolicies(repo, { tableName: 'processing_emails' });
    expect(listed.map((p) => p.id)).toContain(created.id);

    const updated = await updateColumnPolicy(repo, { id: created.id, departmentId: DEPT_1 });
    expect(updated).not.toBeNull();
    expect(updated?.departmentId).toBe(DEPT_1);
    expect(updated?.roleId).toBe(ROLE_A); // unchanged

    const deleted = await deleteColumnPolicy(repo, created.id);
    expect(deleted).toBe(true);
    expect(await getColumnPolicy(repo, created.id)).toBeNull();
    expect(await deleteColumnPolicy(repo, created.id)).toBe(false);
  });

  it('filters list results', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    const p1 = await createColumnPolicy(repo, { tableName: 't1', columnName: 'c1', roleId: ROLE_A });
    const p2 = await createColumnPolicy(repo, { tableName: 't2', columnName: 'c2', roleId: ROLE_B });

    expect((await listColumnPolicies(repo, { tableName: 't1' })).map((p) => p.id)).toEqual([p1.id]);
    expect((await listColumnPolicies(repo, { roleId: ROLE_B })).map((p) => p.id)).toEqual([p2.id]);
    expect((await listColumnPolicies(repo, { columnName: 'c1' })).map((p) => p.id)).toEqual([p1.id]);

    await deleteColumnPolicy(repo, p1.id);
    await deleteColumnPolicy(repo, p2.id);
  });

  it('validates identifiers at write time (Req 2.3)', async () => {
    const repo = createPgColumnPolicyRepository(pool);

    await expect(
      createColumnPolicy(repo, { tableName: 'bad-name', columnName: 'c', roleId: ROLE_A })
    ).rejects.toSatisfy(isConfigError);

    await expect(
      createColumnPolicy(repo, { tableName: 'ok_table', columnName: 'bad-col', roleId: ROLE_A })
    ).rejects.toSatisfy(isConfigError);
  });

  it('update returns null for unknown id', async () => {
    const repo = createPgColumnPolicyRepository(pool);
    const res = await updateColumnPolicy(repo, { id: randomUUID(), roleId: ROLE_B });
    expect(res).toBeNull();
  });
});
