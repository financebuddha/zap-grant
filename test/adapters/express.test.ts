import { describe, expect, it, vi } from 'vitest';
import { accessMiddleware } from '@/adapters/frameworks/express.js';
import { ForbiddenError } from '@/shared/errors.js';
import type { AccessMap } from '@/enforce/types.js';
import type { Scope } from '@/engine/types.js';
import type { AccessRepository } from '@/engine/repository.js';
import {
  FakeAdapter,
  FakeDataset,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  scenarioDataset,
  USER_A,
  USER_Z,
} from '../fixtures/fake-adapter.js';

/** Counts calls so a test can assert accessMiddleware short-circuited without hitting the repository. */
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
}

const accessMap: AccessMap = {
  'GET /marketing-reports': [MODULE_DIGITAL_MARKETING, 'read'],
};
const publicFields = ['GET /health'];

function fakeReq(method: string, path: string) {
  return { method, path } as { method: string; path: string; accessScope?: Scope | null };
}

describe('accessMiddleware', () => {
  it('allows a mapped endpoint: attaches req.accessScope and calls next() with no args', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const middleware = accessMiddleware(accessMap, publicFields, adapter, {
      ctxFromRequest: () => ({ userId: USER_A, orgId: ORG_APPLE }),
    });
    const req = fakeReq('GET', '/marketing-reports');
    const next = vi.fn();

    await new Promise<void>((resolve) => {
      middleware(req, {}, (...args) => {
        next(...args);
        resolve();
      });
    });

    expect(next).toHaveBeenCalledWith();
    expect(req.accessScope).toEqual({ orgId: ORG_APPLE, wholeOrg: false, departmentIds: ['dept-marketing'] });
  });

  it('denies a mapped endpoint that fails check: calls next(ForbiddenError), never touches res', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const middleware = accessMiddleware(accessMap, publicFields, adapter, {
      ctxFromRequest: () => ({ userId: USER_Z, orgId: ORG_APPLE }),
    });
    const req = fakeReq('GET', '/marketing-reports');
    const res = new Proxy(
      {},
      {
        get() {
          throw new Error('middleware must not touch res');
        },
      }
    );

    const err = await new Promise((resolve) => {
      middleware(req, res, resolve);
    });
    expect(err).toBeInstanceOf(ForbiddenError);
  });

  it('denies an endpoint absent from accessMap/publicFields without querying the adapter', async () => {
    const spy = new QuerySpyAdapter(scenarioDataset());
    const middleware = accessMiddleware(accessMap, publicFields, spy, {
      ctxFromRequest: () => ({ userId: USER_A, orgId: ORG_APPLE }),
    });
    const req = fakeReq('DELETE', '/unlisted');

    const err = await new Promise((resolve) => {
      middleware(req, {}, resolve);
    });
    expect(err).toBeInstanceOf(ForbiddenError);
    expect(spy.calls).toBe(0);
  });

  it('bypasses the check for a public endpoint, without querying the adapter', async () => {
    const spy = new QuerySpyAdapter(scenarioDataset());
    const middleware = accessMiddleware(accessMap, publicFields, spy, {
      ctxFromRequest: () => ({ userId: USER_Z, orgId: ORG_APPLE }),
    });
    const req = fakeReq('GET', '/health');
    const next = vi.fn();

    await new Promise<void>((resolve) => {
      middleware(req, {}, (...args) => {
        next(...args);
        resolve();
      });
    });

    expect(next).toHaveBeenCalledWith();
    expect(req.accessScope).toBeNull();
    expect(spy.calls).toBe(0);
  });

  it('never calls ctxFromRequest for a public endpoint, even if it would throw', async () => {
    // A public endpoint (e.g. a health check hit by a load balancer) may have
    // no auth headers at all — ctxFromRequest must not be invoked for it.
    const adapter = new FakeAdapter(scenarioDataset());
    const middleware = accessMiddleware(accessMap, publicFields, adapter, {
      ctxFromRequest: () => {
        throw new Error('ctxFromRequest must not be called for a public endpoint');
      },
    });
    const req = fakeReq('GET', '/health');
    const next = vi.fn();

    await new Promise<void>((resolve) => {
      middleware(req, {}, (...args) => {
        next(...args);
        resolve();
      });
    });

    expect(next).toHaveBeenCalledWith();
    expect(req.accessScope).toBeNull();
  });

  it('supports a custom keyFromRequest', async () => {
    const adapter = new FakeAdapter(scenarioDataset());
    const middleware = accessMiddleware(accessMap, publicFields, adapter, {
      ctxFromRequest: () => ({ userId: USER_A, orgId: ORG_APPLE }),
      keyFromRequest: () => 'GET /marketing-reports',
    });
    const req = fakeReq('GET', '/reports/:templatedPath');
    const next = vi.fn();

    await new Promise<void>((resolve) => {
      middleware(req, {}, (...args) => {
        next(...args);
        resolve();
      });
    });

    expect(next).toHaveBeenCalledWith();
  });
});
