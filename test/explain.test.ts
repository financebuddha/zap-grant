import { describe, expect, it } from 'vitest';
import { explain } from '@/engine/explain.js';
import {
  DEPT_MARKETING,
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  MODULE_UNKNOWN,
  ORG_APPLE,
  scenarioDataset,
  USER_A,
  USER_AA,
  USER_AAA,
  USER_Z,
} from './fixtures/fake-adapter.js';

describe('explain', () => {
  it('reports unknown_module when the module is not registered', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await explain(adapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      module: MODULE_UNKNOWN,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false, reason: 'unknown_module' });
  });

  it('reports no_assignment_in_org when the user has no assignment there', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await explain(adapter, {
      userId: USER_Z,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false, reason: 'no_assignment_in_org' });
  });

  it('reports no_grant_for_role_department when the role/department has no grant row', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await explain(adapter, {
      userId: USER_AA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({ allowed: false, reason: 'no_grant_for_role_department' });
  });

  it('reports action_not_granted when the grant exists but lacks the action', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await explain(adapter, {
      userId: USER_AAA,
      orgId: ORG_APPLE,
      module: MODULE_DIGITAL_MARKETING,
      action: 'update',
    });
    expect(result).toEqual({ allowed: false, reason: 'action_not_granted' });
  });

  it('reports the matching scope on allow, matching check', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await explain(adapter, {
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
});
