import { describe, expect, it } from 'vitest';
import { check } from '@/engine/check.js';
import {
  DEPT_MARKETING,
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  MODULE_UNKNOWN,
  ORG_APPLE,
  ORG_BANANA,
  scenarioDataset,
  USER_A,
  USER_A7,
  USER_AA,
  USER_AAA,
  USER_X,
  USER_Y,
  USER_Z,
} from './fixtures/fake-adapter.js';

describe('check — blueprint scenario matrix (section 6, #1-10)', () => {
  it('#1 head in own org: read allowed, scope marketing', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({
      allowed: true,
      scope: { orgId: ORG_APPLE, wholeOrg: false, departmentIds: [DEPT_MARKETING] },
    });
  });

  it('#2 same role, other org: update allowed', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: 'user-b',
      orgId: ORG_BANANA,
      module: MODULE_DIGITAL_MARKETING,
      action: 'update',
    });
    expect(result.allowed).toBe(true);
  });

  it('#3 head asks for another org: denied, no assignment in Banana', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: USER_A,
      orgId: ORG_BANANA,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#4 other department: denied, no grant for member in tech', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: USER_AA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#5 trainee, view only: read allowed, update denied', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const read = await check(adapter, {
      userId: USER_AAA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(read.allowed).toBe(true);

    const update = await check(adapter, {
      userId: USER_AAA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'update',
    });
    expect(update).toEqual({ allowed: false });
  });

  it('#6 org admin: whole-org scope in own org, denied in another org', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const inApple = await check(adapter, {
      userId: USER_X,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'delete',
    });
    expect(inApple).toEqual({
      allowed: true,
      scope: { orgId: ORG_APPLE, wholeOrg: true, departmentIds: [] },
    });

    const inBanana = await check(adapter, {
      userId: USER_X,
      orgId: ORG_BANANA,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(inBanana).toEqual({ allowed: false });
  });

  it('#7 multiple roles in multiple orgs: update in Apple allowed, update in Banana denied, read in Banana allowed', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const updateApple = await check(adapter, {
      userId: USER_A7,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'update',
    });
    expect(updateApple.allowed).toBe(true);

    const updateBanana = await check(adapter, {
      userId: USER_A7,
      orgId: ORG_BANANA,
      module: MODULE_DIGITAL_MARKETING,
      action: 'update',
    });
    expect(updateBanana).toEqual({ allowed: false });

    const readBanana = await check(adapter, {
      userId: USER_A7,
      orgId: ORG_BANANA,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(readBanana.allowed).toBe(true);
  });

  it('#8 admin role scoped to one department: denied, admin only applies org-wide', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: USER_Y,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'update',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#9 no assignments: denied', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: USER_Z,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#10 unknown module: denied', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await check(adapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      module: MODULE_UNKNOWN,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });
});
