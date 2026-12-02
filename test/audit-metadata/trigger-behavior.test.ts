import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { generateRowPolicyBaseSql } from '@/engine/row-policies/sql.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';

let pool: pg.Pool;

beforeAll(async () => {
  pool = await freshTestPool();
  // row_policies is a manually-applied table (not Drizzle-managed) — apply
  // its base SQL (including the audit columns/trigger) so task 5.5 can
  // prove the shared trigger function behaves identically on both DDL
  // paths.
  const { sql } = generateRowPolicyBaseSql({ core: testPolicyCore() });
  await pool.query(sql);
});

afterAll(async () => {
  await pool.end();
});

interface AuditRow {
  id: string;
  created_at: Date;
  updated_at: Date;
  created_by: string | null;
  updated_by: string | null;
}

describe('audit-metadata trigger behavior (roles — a core, Drizzle-managed table)', () => {
  it('insert with no identity bound: created_by/updated_by both NULL, created_at/updated_at both set and equal', async () => {
    const id = randomUUID();
    await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [id, `r-${id}`]);
    const { rows } = await pool.query<AuditRow>(
      'SELECT id, created_at, updated_at, created_by, updated_by FROM roles WHERE id = $1',
      [id]
    );
    const row = rows[0];
    expect(row).toBeDefined();
    expect(row?.created_by).toBeNull();
    expect(row?.updated_by).toBeNull();
    expect(row?.created_at).toBeInstanceOf(Date);
    expect(row?.updated_at).toBeInstanceOf(Date);
    expect(row?.created_at.getTime()).toBe(row?.updated_at.getTime());
  });

  it('insert inside an identity-bound session: created_by/updated_by both equal the bound id', async () => {
    const id = randomUUID();
    const userId = randomUUID();
    const orgId = randomUUID();

    await withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
      await client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [id, `r-${id}`]);
    });

    const { rows } = await pool.query<AuditRow>(
      'SELECT id, created_at, updated_at, created_by, updated_by FROM roles WHERE id = $1',
      [id]
    );
    const row = rows[0];
    expect(row?.created_by).toBe(userId);
    expect(row?.updated_by).toBe(userId);
  });

  it('update inside a different bound identity: updated_by changes, updated_at advances, created_by/created_at unchanged', async () => {
    const id = randomUUID();
    const creatorId = randomUUID();
    const updaterId = randomUUID();
    const orgId = randomUUID();

    await withRowPolicyIdentity(pool, { userId: creatorId, orgId }, async (client) => {
      await client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [id, `r-${id}`]);
    });
    const before = (
      await pool.query<AuditRow>(
        'SELECT id, created_at, updated_at, created_by, updated_by FROM roles WHERE id = $1',
        [id]
      )
    ).rows[0];

    await new Promise((resolve) => setTimeout(resolve, 5)); // ensure a distinguishable updated_at

    await withRowPolicyIdentity(pool, { userId: updaterId, orgId }, async (client) => {
      await client.query('UPDATE roles SET name = $2 WHERE id = $1', [id, `renamed-${id}`]);
    });
    const after = (
      await pool.query<AuditRow>(
        'SELECT id, created_at, updated_at, created_by, updated_by FROM roles WHERE id = $1',
        [id]
      )
    ).rows[0];

    expect(after?.updated_by).toBe(updaterId);
    expect(after?.created_by).toBe(creatorId);
    expect(after?.created_at.getTime()).toBe(before?.created_at.getTime());
    expect(after?.updated_at.getTime()).toBeGreaterThan(before?.updated_at.getTime() ?? 0);
  });

  it('an UPDATE that explicitly tries to set created_at/created_by to different values is overwritten back by the trigger', async () => {
    const id = randomUUID();
    const creatorId = randomUUID();
    const orgId = randomUUID();

    await withRowPolicyIdentity(pool, { userId: creatorId, orgId }, async (client) => {
      await client.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [id, `r-${id}`]);
    });
    const before = (
      await pool.query<AuditRow>('SELECT created_at, created_by FROM roles WHERE id = $1', [id])
    ).rows[0];

    const spooferId = randomUUID();
    const spoofedCreatedAt = new Date('2000-01-01T00:00:00Z');
    await pool.query('UPDATE roles SET created_at = $2, created_by = $3 WHERE id = $1', [
      id,
      spoofedCreatedAt,
      spooferId,
    ]);

    const after = (await pool.query<AuditRow>('SELECT created_at, created_by FROM roles WHERE id = $1', [id]))
      .rows[0];
    expect(after?.created_at.getTime()).toBe(before?.created_at.getTime());
    expect(after?.created_by).toBe(creatorId);
  });
});

describe('audit-metadata trigger behavior (module_field_catalog — a Drizzle-managed feature table)', () => {
  it('insert with no identity bound → created_by/updated_by NULL; insert with identity bound → both equal the bound id', async () => {
    const moduleId = randomUUID();
    const moduleKey = `mod-${moduleId}`;
    await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [moduleId, moduleKey]);

    const noIdentityId = randomUUID();
    await pool.query(
      'INSERT INTO module_field_catalog (id, module_key, field_key, table_name, column_name) VALUES ($1, $2, $3, $4, $5)',
      [noIdentityId, moduleKey, 'f1', 't1', 'c1']
    );
    const noIdentityRow = (
      await pool.query<AuditRow>('SELECT created_by, updated_by FROM module_field_catalog WHERE id = $1', [
        noIdentityId,
      ])
    ).rows[0];
    expect(noIdentityRow?.created_by).toBeNull();
    expect(noIdentityRow?.updated_by).toBeNull();

    const userId = randomUUID();
    const orgId = randomUUID();
    const boundId = randomUUID();
    await withRowPolicyIdentity(pool, { userId, orgId }, async (client) => {
      await client.query(
        'INSERT INTO module_field_catalog (id, module_key, field_key, table_name, column_name) VALUES ($1, $2, $3, $4, $5)',
        [boundId, moduleKey, 'f2', 't1', 'c2']
      );
    });
    const boundRow = (
      await pool.query<AuditRow>('SELECT created_by, updated_by FROM module_field_catalog WHERE id = $1', [
        boundId,
      ])
    ).rows[0];
    expect(boundRow?.created_by).toBe(userId);
    expect(boundRow?.updated_by).toBe(userId);
  });
});

describe('audit-metadata trigger behavior (row_policies — a manually-generated table)', () => {
  it('insert with no identity bound → created_by/updated_by NULL; update with a different bound identity → updated_by changes, created_by/created_at unchanged', async () => {
    const id = randomUUID();
    await pool.query(
      'INSERT INTO row_policies (id, table_name, role_id, constraints) VALUES ($1, $2, $3, $4::jsonb)',
      [id, 'some_table', randomUUID(), '{}']
    );
    const noIdentityRow = (
      await pool.query<AuditRow>(
        'SELECT created_at, created_by, updated_by FROM row_policies WHERE id = $1',
        [id]
      )
    ).rows[0];
    expect(noIdentityRow?.created_by).toBeNull();
    expect(noIdentityRow?.updated_by).toBeNull();

    await new Promise((resolve) => setTimeout(resolve, 5));

    const updaterId = randomUUID();
    const orgId = randomUUID();
    await withRowPolicyIdentity(pool, { userId: updaterId, orgId }, async (client) => {
      await client.query('UPDATE row_policies SET table_name = $2 WHERE id = $1', [id, 'other_table']);
    });
    const after = (
      await pool.query<AuditRow>(
        'SELECT created_at, created_by, updated_by FROM row_policies WHERE id = $1',
        [id]
      )
    ).rows[0];
    expect(after?.updated_by).toBe(updaterId);
    expect(after?.created_by).toBeNull();
    expect(after?.created_at.getTime()).toBe(noIdentityRow?.created_at.getTime());
  });
});
