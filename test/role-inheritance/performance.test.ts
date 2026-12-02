import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgAdapter, createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import { check } from '@/engine/check.js';
import { freshTestPool, testSchemaMapping } from '../helpers/test-db.js';

/**
 * Lightweight regression guard (specs/role-inheritance R5.4), not a
 * benchmark: a graph where most roles have 2 parents (overlapping
 * diamonds converging on one grant-holder) must resolve in roughly the
 * same order of magnitude as a same-depth single-parent chain. This
 * catches a regression back to the rejected per-path `visited`-array /
 * `UNION ALL` approach, which would instead blow up combinatorially with
 * depth (2^depth path-rows) instead of staying roughly linear in the
 * number of distinct roles.
 */

let pool: pg.Pool;
let repository: AccessRepository;
let admin: AdminRepository;

const ORG = randomUUID();
const MODULE = 'digital_marketing';
const DEPARTMENT = randomUUID();
const DEPTH = 12;

beforeAll(async () => {
  pool = await freshTestPool();
  repository = createPgAdapter(pool, testSchemaMapping());
  admin = createPgAdminRepository(pool, testSchemaMapping());
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Acme']);
  await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [DEPARTMENT, 'tech']);
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [randomUUID(), MODULE]);
});

afterAll(async () => {
  await pool.end();
});

async function grant(roleId: string, actions: string[]) {
  const moduleRow = await pool.query<{ id: string }>('SELECT id FROM modules WHERE key = $1', [MODULE]);
  const moduleRowFirst = moduleRow.rows[0];
  if (!moduleRowFirst) throw new Error('module not found');
  await pool.query(
    'INSERT INTO grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4)',
    [roleId, DEPARTMENT, moduleRowFirst.id, actions]
  );
}

async function assign(userId: string, roleId: string) {
  await pool.query('INSERT INTO users (id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
    [userId, roleId, ORG, DEPARTMENT]
  );
}

/** Builds `count` levels, each with 2 roles, every role at level N+1 having both level-N roles as parents (a chain of diamonds). Returns the deepest (origin) level's two role ids. */
async function buildDiamondChain(count: number): Promise<[string, string]> {
  let level: [string, string] = [
    (await admin.createRole(`g-a-${randomUUID()}`, false)).id,
    (await admin.createRole(`g-b-${randomUUID()}`, false)).id,
  ];
  await grant(level[0], ['read']);

  for (let i = 0; i < count; i++) {
    const next: [string, string] = [
      (await admin.createRole(`l${i}-a-${randomUUID()}`, false)).id,
      (await admin.createRole(`l${i}-b-${randomUUID()}`, false)).id,
    ];
    for (const childId of next) {
      for (const parentId of level) {
        await admin.addRoleParent({ childRoleId: childId, parentRoleId: parentId });
      }
    }
    level = next;
  }
  return [level[0], level[1]];
}

async function buildSingleParentChain(count: number): Promise<string> {
  let current = (await admin.createRole(`chain-root-${randomUUID()}`, false)).id;
  await grant(current, ['read']);
  for (let i = 0; i < count; i++) {
    const next = (await admin.createRole(`chain-${i}-${randomUUID()}`, false)).id;
    await admin.addRoleParent({ childRoleId: next, parentRoleId: current });
    current = next;
  }
  return current;
}

describe('role inheritance: diamond-graph performance regression guard', () => {
  it('resolves a deep diamond graph in roughly the same order of magnitude as a single-parent chain', async () => {
    const [diamondLeaf] = await buildDiamondChain(DEPTH);
    const diamondUser = randomUUID();
    await assign(diamondUser, diamondLeaf);

    const chainLeaf = await buildSingleParentChain(DEPTH);
    const chainUser = randomUUID();
    await assign(chainUser, chainLeaf);

    const diamondStart = performance.now();
    const diamondResult = await check(repository, {
      userId: diamondUser,
      orgId: ORG,
      module: MODULE,
      action: 'read',
    });
    const diamondMs = performance.now() - diamondStart;

    const chainStart = performance.now();
    const chainResult = await check(repository, {
      userId: chainUser,
      orgId: ORG,
      module: MODULE,
      action: 'read',
    });
    const chainMs = performance.now() - chainStart;

    expect(diamondResult.allowed).toBe(true);
    expect(chainResult.allowed).toBe(true);

    // Not a strict benchmark — just guards against the rejected approach's
    // combinatorial blowup (which at DEPTH=12 would mean thousands of times
    // slower, not a small constant factor).
    expect(diamondMs).toBeLessThan(chainMs * 10 + 200);
  });
});
