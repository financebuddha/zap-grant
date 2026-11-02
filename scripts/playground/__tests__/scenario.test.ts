import { describe, expect, it } from 'vitest';
import {
  DEPT_MARKETING,
  FakeAdapter,
  MODULE_DIGITAL_MARKETING,
  MODULE_UNKNOWN,
  ORG_APPLE,
  USER_A,
  USER_AA,
  USER_AAA,
  USER_X,
  USER_Z,
  scenarioDataset,
} from '../../../test/fixtures/fake-adapter.js';
import { runScenario } from '../scenario.js';
import { inspectScope } from '../scope.js';

describe('runScenario', () => {
  it('reports whole-org admin allow', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await runScenario(adapter, {
      userId: USER_X,
      orgId: ORG_APPLE,
      moduleKey: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result).toEqual({
      allowed: true,
      reason: 'allowed — whole-org admin',
      scope: { orgId: ORG_APPLE, wholeOrg: true, departmentIds: [] },
      explainReason: null,
    });
  });

  it('reports department-grant allow', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await runScenario(adapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      moduleKey: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result.allowed).toBe(true);
    expect(result.reason).toBe(`allowed — department grant (${DEPT_MARKETING})`);
    expect(result.explainReason).toBeNull();
  });

  it('reports unknown_module deny', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await runScenario(adapter, {
      userId: USER_A,
      orgId: ORG_APPLE,
      moduleKey: MODULE_UNKNOWN,
      action: 'read',
    });
    expect(result).toEqual({
      allowed: false,
      reason: 'denied — module is not registered',
      scope: null,
      explainReason: 'unknown_module',
    });
  });

  it('reports no_assignment_in_org deny', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await runScenario(adapter, {
      userId: USER_Z,
      orgId: ORG_APPLE,
      moduleKey: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result.explainReason).toBe('no_assignment_in_org');
  });

  it('reports no_grant_for_role_department deny', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await runScenario(adapter, {
      userId: USER_AA,
      orgId: ORG_APPLE,
      moduleKey: MODULE_DIGITAL_MARKETING,
      action: 'read',
    });
    expect(result.explainReason).toBe('no_grant_for_role_department');
  });

  it('reports action_not_granted deny', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const result = await runScenario(adapter, {
      userId: USER_AAA,
      orgId: ORG_APPLE,
      moduleKey: MODULE_DIGITAL_MARKETING,
      action: 'delete',
    });
    expect(result.explainReason).toBe('action_not_granted');
  });
});

describe('inspectScope', () => {
  it('builds a condition with default column mapping', () => {
    const result = inspectScope({
      scope: { orgId: ORG_APPLE, wholeOrg: false, departmentIds: [DEPT_MARKETING] },
      decl: { org: 'org_id', department: 'department_id' },
      alias: 'r',
      paramOffset: 1,
    });
    expect(result.sql).toBe('(r.org_id = $1 AND (r.department_id = ANY($2)))');
    expect(result.params).toEqual([ORG_APPLE, [DEPT_MARKETING]]);
  });

  it('builds a condition with custom column names', () => {
    const result = inspectScope({
      scope: { orgId: ORG_APPLE, wholeOrg: false, departmentIds: [DEPT_MARKETING] },
      decl: { org: 'tenant_id', department: 'team_id' },
      alias: 'r',
      paramOffset: 1,
    });
    expect(result.sql).toBe('(r.tenant_id = $1 AND (r.team_id = ANY($2)))');
  });
});
