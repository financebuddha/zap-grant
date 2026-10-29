import { describe, expect, it } from 'vitest';
import { enforce } from '#enforce/enforce.js';
import type { AccessMap } from '#enforce/types.js';
import { ForbiddenError } from '#shared/errors.js';
import type { DbAdapter } from '#shared/types.js';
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

/** Counts queries so a test can assert enforce() short-circuited without hitting the adapter. */
class QuerySpyAdapter implements DbAdapter {
  calls = 0;
  private readonly inner: FakeAdapter;
  constructor(dataset: FakeDataset) {
    this.inner = new FakeAdapter(dataset);
  }
  async query<Row = Record<string, unknown>>(sql: string, params: unknown[]): Promise<Row[]> {
    this.calls += 1;
    return this.inner.query<Row>(sql, params);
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
    await expect(
      enforceAccess('Mutation.updateCampaign', { userId: USER_Z, orgId: ORG_APPLE })
    ).rejects.toBeInstanceOf(ForbiddenError);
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

    await expect(
      enforceAccess('Query.unlisted', { userId: USER_A, orgId: ORG_APPLE })
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(spy.calls).toBe(0);
  });

  it("denies when ctx.orgId does not match any of the user's assignments", async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const enforceAccess = enforce(accessMap, publicFields, adapter);
    await expect(
      enforceAccess('Query.marketingReports', { userId: USER_A, orgId: ORG_BANANA })
    ).rejects.toBeInstanceOf(ForbiddenError);
  });
});
