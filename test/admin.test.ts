import { describe, expect, it } from 'vitest';
import { assignRole, copyAssignments, revokeRole, setGrants } from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import { isDuplicateAssignmentError } from '@/shared/errors.js';
import {
  DEPT_MARKETING,
  DEPT_TECH,
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  ROLE_HEAD,
  ROLE_MEMBER,
  scenarioDataset,
  USER_A,
  USER_AA,
  USER_Z,
} from './fixtures/fake-adapter.js';

describe('assignRole', () => {
  it('inserts a new assignment, visible to a subsequent check', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    await assignRole(adapter, {
      userId: USER_Z,
      roleId: ROLE_HEAD,
      orgId: ORG_APPLE,
      departmentId: DEPT_MARKETING,
    });

    const result = await check(adapter, {
      userId: USER_Z,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result.allowed).toBe(true);
  });

  it('rejects a duplicate assignment', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    await assignRole(adapter, {
      userId: USER_Z,
      roleId: ROLE_HEAD,
      orgId: ORG_APPLE,
      departmentId: DEPT_MARKETING,
    });
    const err = await assignRole(adapter, {
      userId: USER_Z,
      roleId: ROLE_HEAD,
      orgId: ORG_APPLE,
      departmentId: DEPT_MARKETING,
    }).catch((e: unknown) => e);
    expect(isDuplicateAssignmentError(err)).toBe(true);
  });
});

describe('revokeRole', () => {
  it('removes a matching assignment', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    await revokeRole(adapter, {
      userId: USER_AA,
      roleId: ROLE_MEMBER,
      orgId: ORG_APPLE,
      departmentId: DEPT_TECH,
    });

    const result = await check(adapter, {
      userId: USER_AA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });
});

describe('copyAssignments', () => {
  it('duplicates assignments from one user to another', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    await copyAssignments(adapter, { fromUserId: USER_A, toUserId: USER_Z });

    const result = await check(adapter, {
      userId: USER_Z,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result.allowed).toBe(true);
  });
});

describe('setGrants', () => {
  it('upserts a grant, enabling access that was previously denied', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const before = await check(adapter, {
      userId: USER_AA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(before).toEqual({ allowed: false });

    await setGrants(adapter, {
      roleId: ROLE_MEMBER,
      departmentId: DEPT_TECH,
      moduleId: MODULE_DIGITAL_MARKETING,
      actions: ['read'],
    });

    const after = await check(adapter, {
      userId: USER_AA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(after.allowed).toBe(true);
  });

  it("replaces an existing grant's actions", async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    await setGrants(adapter, {
      roleId: ROLE_HEAD,
      departmentId: DEPT_MARKETING,
      moduleId: MODULE_DIGITAL_MARKETING,
      actions: ['read'],
    });

    const result = await check(adapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'delete',
    });
    expect(result).toEqual({ allowed: false });
  });
});
