import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import {
  isConfigError,
  isCyclicRoleInheritanceError,
  isDuplicateRoleParentError,
  isInvalidReferenceError,
} from '@/shared/errors.js';
import { freshTestPool, testSchemaMapping } from '../helpers/test-db.js';

let pool: pg.Pool;
let admin: AdminRepository;

beforeAll(async () => {
  pool = await freshTestPool();
  admin = createPgAdminRepository(pool, testSchemaMapping());
});

afterAll(async () => {
  await pool.end();
});

beforeEach(async () => {
  await pool.query('DELETE FROM role_parents');
  await pool.query('DELETE FROM roles');
});

async function makeRole(name: string, isAdmin = false) {
  return admin.createRole(name, isAdmin);
}

describe('role parent admin operations', () => {
  it('adds, lists, and removes a parent relationship', async () => {
    const child = await makeRole('child');
    const parent = await makeRole('parent');

    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    const parents = await admin.listRoleParents(child.id);
    expect(parents.map((r) => r.id)).toEqual([parent.id]);

    const removed = await admin.removeRoleParent({ childRoleId: child.id, parentRoleId: parent.id });
    expect(removed).toBe(true);
    expect(await admin.listRoleParents(child.id)).toEqual([]);
  });

  it('removeRoleParent returns false for an edge that never existed, not an error', async () => {
    const child = await makeRole('child');
    const parent = await makeRole('parent');

    const removed = await admin.removeRoleParent({ childRoleId: child.id, parentRoleId: parent.id });
    expect(removed).toBe(false);
  });

  it('removeRoleParent returns false on a second removal of the same edge', async () => {
    const child = await makeRole('child');
    const parent = await makeRole('parent');
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });

    expect(await admin.removeRoleParent({ childRoleId: child.id, parentRoleId: parent.id })).toBe(true);
    expect(await admin.removeRoleParent({ childRoleId: child.id, parentRoleId: parent.id })).toBe(false);
  });

  it('supports multiple parents on the same child', async () => {
    const child = await makeRole('child');
    const p1 = await makeRole('p1');
    const p2 = await makeRole('p2');

    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: p1.id });
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: p2.id });

    const parents = await admin.listRoleParents(child.id);
    expect(new Set(parents.map((r) => r.id))).toEqual(new Set([p1.id, p2.id]));
  });

  it('rejects adding a role as its own parent', async () => {
    const r = await makeRole('r');
    await expect(admin.addRoleParent({ childRoleId: r.id, parentRoleId: r.id })).rejects.toSatisfy(
      isCyclicRoleInheritanceError
    );
  });

  it('rejects a direct 2-role cycle', async () => {
    const a = await makeRole('a');
    const b = await makeRole('b');
    await admin.addRoleParent({ childRoleId: a.id, parentRoleId: b.id });
    await expect(admin.addRoleParent({ childRoleId: b.id, parentRoleId: a.id })).rejects.toSatisfy(
      isCyclicRoleInheritanceError
    );
  });

  it('rejects a 3-role cycle', async () => {
    const a = await makeRole('a');
    const b = await makeRole('b');
    const c = await makeRole('c');
    await admin.addRoleParent({ childRoleId: a.id, parentRoleId: b.id });
    await admin.addRoleParent({ childRoleId: b.id, parentRoleId: c.id });
    await expect(admin.addRoleParent({ childRoleId: c.id, parentRoleId: a.id })).rejects.toSatisfy(
      isCyclicRoleInheritanceError
    );
  });

  it('rejects a cycle introduced through a second parent (diamond-adjacent)', async () => {
    const r = await makeRole('r');
    const p1 = await makeRole('p1');
    const g = await makeRole('g');
    await admin.addRoleParent({ childRoleId: r.id, parentRoleId: p1.id });
    await admin.addRoleParent({ childRoleId: p1.id, parentRoleId: g.id });
    // g -> r would close a cycle: r -> p1 -> g -> r
    await expect(admin.addRoleParent({ childRoleId: g.id, parentRoleId: r.id })).rejects.toSatisfy(
      isCyclicRoleInheritanceError
    );
  });

  it('rejects adding the exact same edge twice', async () => {
    const child = await makeRole('child');
    const parent = await makeRole('parent');
    await admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id });
    await expect(admin.addRoleParent({ childRoleId: child.id, parentRoleId: parent.id })).rejects.toSatisfy(
      isDuplicateRoleParentError
    );
  });

  it('rejects adding a parent to an admin role', async () => {
    const admin_ = await makeRole('admin_role', true);
    const parent = await makeRole('parent');
    await expect(admin.addRoleParent({ childRoleId: admin_.id, parentRoleId: parent.id })).rejects.toSatisfy(
      isConfigError
    );
  });

  it('rejects an unknown childRoleId/parentRoleId', async () => {
    const r = await makeRole('r');
    await expect(
      admin.addRoleParent({ childRoleId: '00000000-0000-0000-0000-000000000000', parentRoleId: r.id })
    ).rejects.toSatisfy(isInvalidReferenceError);
    await expect(
      admin.addRoleParent({ childRoleId: r.id, parentRoleId: '00000000-0000-0000-0000-000000000000' })
    ).rejects.toSatisfy(isInvalidReferenceError);
  });

  it('listRoleAncestors returns the full transitive set exactly once for a diamond', async () => {
    const r = await makeRole('r');
    const p1 = await makeRole('p1');
    const p2 = await makeRole('p2');
    const g = await makeRole('g');
    await admin.addRoleParent({ childRoleId: r.id, parentRoleId: p1.id });
    await admin.addRoleParent({ childRoleId: r.id, parentRoleId: p2.id });
    await admin.addRoleParent({ childRoleId: p1.id, parentRoleId: g.id });
    await admin.addRoleParent({ childRoleId: p2.id, parentRoleId: g.id });

    const ancestors = await admin.listRoleAncestors(r.id);
    const ids = ancestors.map((a) => a.id);
    expect(new Set(ids)).toEqual(new Set([p1.id, p2.id, g.id]));
    expect(ids.filter((id) => id === g.id)).toHaveLength(1);
  });

  it('listRoleAncestors returns [] for a role with no parents', async () => {
    const r = await makeRole('r');
    expect(await admin.listRoleAncestors(r.id)).toEqual([]);
  });

  it('serializes concurrent addRoleParent calls so a cycle can never slip through a TOCTOU race', async () => {
    const a = await makeRole('a');
    const b = await makeRole('b');

    // Fired concurrently against the real pool (multiple connections):
    // without the transaction + advisory lock, both could read "no edges
    // yet", both pass their own cycle check, and both insert — producing
    // a -> b -> a. With it, the second call is forced to wait for the
    // first's commit and correctly sees the edge the first one created.
    const results = await Promise.allSettled([
      admin.addRoleParent({ childRoleId: a.id, parentRoleId: b.id }),
      admin.addRoleParent({ childRoleId: b.id, parentRoleId: a.id }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    if (rejected[0]?.status === 'rejected') {
      expect(isCyclicRoleInheritanceError(rejected[0].reason)).toBe(true);
    }

    // Exactly one edge exists — not both (which would be a committed cycle).
    const aParents = await admin.listRoleParents(a.id);
    const bParents = await admin.listRoleParents(b.id);
    expect(aParents.length + bParents.length).toBe(1);
  });
});
