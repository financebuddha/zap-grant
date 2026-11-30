/* eslint-disable @typescript-eslint/unbound-method -- asserting on repository-interface mock calls via vi.fn() */
import { describe, expect, it, vi } from 'vitest';
import { addRoleParent, listRoleAncestors, listRoleParents, removeRoleParent } from '@/admin/admin.js';
import type { AdminRepository } from '@/engine/admin-repository.js';

function fakeAdminRepository(): AdminRepository &
  Record<
    'addRoleParent' | 'removeRoleParent' | 'listRoleParents' | 'listRoleAncestors',
    ReturnType<typeof vi.fn>
  > {
  return {
    listRoles: vi.fn(),
    listDepartments: vi.fn(),
    listModules: vi.fn(),
    listUsers: vi.fn(),
    listOrgs: vi.fn(),
    listAssignments: vi.fn(),
    listGrants: vi.fn(),
    upsertUser: vi.fn(),
    upsertOrg: vi.fn(),
    createRole: vi.fn(),
    createDepartment: vi.fn(),
    createModule: vi.fn(),
    updateRole: vi.fn(),
    updateDepartment: vi.fn(),
    addRoleParent: vi.fn(() => Promise.resolve(undefined)),
    removeRoleParent: vi.fn(() => Promise.resolve(true)),
    listRoleParents: vi.fn(() => Promise.resolve([])),
    listRoleAncestors: vi.fn(() => Promise.resolve([])),
  };
}

describe('role-inheritance admin pass-through functions', () => {
  it('addRoleParent delegates to admin.addRoleParent', async () => {
    const admin = fakeAdminRepository();
    const input = { childRoleId: 'c', parentRoleId: 'p' };
    await addRoleParent(admin, input);
    expect(admin.addRoleParent).toHaveBeenCalledWith(input);
  });

  it('removeRoleParent delegates to admin.removeRoleParent and returns its result', async () => {
    const admin = fakeAdminRepository();
    const input = { childRoleId: 'c', parentRoleId: 'p' };
    const removed = await removeRoleParent(admin, input);
    expect(admin.removeRoleParent).toHaveBeenCalledWith(input);
    expect(removed).toBe(true);
  });

  it('listRoleParents delegates to admin.listRoleParents', async () => {
    const admin = fakeAdminRepository();
    await listRoleParents(admin, 'r');
    expect(admin.listRoleParents).toHaveBeenCalledWith('r');
  });

  it('listRoleAncestors delegates to admin.listRoleAncestors', async () => {
    const admin = fakeAdminRepository();
    await listRoleAncestors(admin, 'r');
    expect(admin.listRoleAncestors).toHaveBeenCalledWith('r');
  });
});
