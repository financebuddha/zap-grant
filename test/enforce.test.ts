import { describe, expect, it } from 'vitest';
import { enforce } from '@/enforce/enforce.js';
import type { AccessMap } from '@/enforce/types.js';
import { isForbiddenError } from '@/shared/errors.js';
import type { AccessRepository } from '@/engine/repository.js';
import {
  FakeAdapter,
  FakeDataset,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  ORG_BANANA,
  scenarioDataset,
  USER_A,
  USER_Z,
} from './fixtures/fake-adapter.js';

/** Counts calls so a test can assert enforce() short-circuited without hitting the repository. */
class QuerySpyAdapter implements AccessRepository {
  calls = 0;
  private readonly inner: FakeAdapter;
  constructor(dataset: FakeDataset) {
    this.inner = new FakeAdapter(dataset);
  }
  findCheckRows(
    ...args: Parameters<AccessRepository['findCheckRows']>
  ): ReturnType<AccessRepository['findCheckRows']> {
    this.calls += 1;
    return this.inner.findCheckRows(...args);
  }
  findExplainRows(
    ...args: Parameters<AccessRepository['findExplainRows']>
  ): ReturnType<AccessRepository['findExplainRows']> {
    this.calls += 1;
    return this.inner.findExplainRows(...args);
  }
  moduleExists(
    ...args: Parameters<AccessRepository['moduleExists']>
  ): ReturnType<AccessRepository['moduleExists']> {
    this.calls += 1;
    return this.inner.moduleExists(...args);
  }
  assignRole(
    ...args: Parameters<AccessRepository['assignRole']>
  ): ReturnType<AccessRepository['assignRole']> {
    this.calls += 1;
    return this.inner.assignRole(...args);
  }
  revokeRole(
    ...args: Parameters<AccessRepository['revokeRole']>
  ): ReturnType<AccessRepository['revokeRole']> {
    this.calls += 1;
    return this.inner.revokeRole(...args);
  }
  copyAssignments(
    ...args: Parameters<AccessRepository['copyAssignments']>
  ): ReturnType<AccessRepository['copyAssignments']> {
    this.calls += 1;
    return this.inner.copyAssignments(...args);
  }
  setGrants(...args: Parameters<AccessRepository['setGrants']>): ReturnType<AccessRepository['setGrants']> {
    this.calls += 1;
    return this.inner.setGrants(...args);
  }
  removeGrant(
    ...args: Parameters<AccessRepository['removeGrant']>
  ): ReturnType<AccessRepository['removeGrant']> {
    this.calls += 1;
    return this.inner.removeGrant(...args);
  }
  setAssignmentActive(
    ...args: Parameters<AccessRepository['setAssignmentActive']>
  ): ReturnType<AccessRepository['setAssignmentActive']> {
    this.calls += 1;
    return this.inner.setAssignmentActive(...args);
  }
  setUserAssignmentsActive(
    ...args: Parameters<AccessRepository['setUserAssignmentsActive']>
  ): ReturnType<AccessRepository['setUserAssignmentsActive']> {
    this.calls += 1;
    return this.inner.setUserAssignmentsActive(...args);
  }
  setGrantActive(
    ...args: Parameters<AccessRepository['setGrantActive']>
  ): ReturnType<AccessRepository['setGrantActive']> {
    this.calls += 1;
    return this.inner.setGrantActive(...args);
  }
}

const accessMap: AccessMap = {
  'Query.marketingReports': [MODULE_DIGITAL_MARKETING, 'read'],
  'Mutation.updateCampaign': [MODULE_DIGITAL_MARKETING, 'update'],
};
const publicFields = ['Query.health'];

describe('enforce', () => {
  it('allows a mapped endpoint and returns the scope', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const enforceAccess = enforce(accessMap, publicFields, adapter);
    const scope = await enforceAccess('Query.marketingReports', { userId: USER_A, orgId: ORG_APPLE });
    expect(scope).toEqual({ orgId: ORG_APPLE, wholeOrg: false, departmentIds: ['dept-marketing'] });
  });

  it('throws ForbiddenError for a mapped endpoint that denies', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const enforceAccess = enforce(accessMap, publicFields, adapter);
    const err = await enforceAccess('Mutation.updateCampaign', { userId: USER_Z, orgId: ORG_APPLE }).catch(
      (e: unknown) => e
    );
    expect(isForbiddenError(err)).toBe(true);
  });

  it('bypasses the check entirely for a public field, without querying the adapter', async () => {
    const spy = new QuerySpyAdapter(scenarioDataset());
    const enforceAccess = enforce(accessMap, publicFields, spy);

    const scope = await enforceAccess('Query.health', { userId: USER_Z, orgId: ORG_APPLE });
    expect(scope).toBeNull();
    expect(spy.calls).toBe(0);
  });

  it('denies an endpoint absent from both accessMap and publicFields, without querying (blueprint #17)', async () => {
    const spy = new QuerySpyAdapter(scenarioDataset());
    const enforceAccess = enforce(accessMap, publicFields, spy);

    const err = await enforceAccess('Query.unlisted', { userId: USER_A, orgId: ORG_APPLE }).catch(
      (e: unknown) => e
    );
    expect(isForbiddenError(err)).toBe(true);
    expect(spy.calls).toBe(0);
  });

  it("denies when ctx.orgId does not match any of the user's assignments", async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const enforceAccess = enforce(accessMap, publicFields, adapter);
    const err = await enforceAccess('Query.marketingReports', { userId: USER_A, orgId: ORG_BANANA }).catch(
      (e: unknown) => e
    );
    expect(isForbiddenError(err)).toBe(true);
  });
});
