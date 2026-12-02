import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, QueryConfig, QueryResult, QueryResultRow } from 'pg';
import { createConfigError } from '@/shared/errors.js';
import { assertCallerIdentity, withCallerTransaction } from '@/engine/row-policies/session.js';
import type { CallerIdentity } from '@/engine/row-policies/session.js';
import type { RowPolicySessionConfig } from '@/engine/row-policies/types.js';

const identityStorage = new AsyncLocalStorage<CallerIdentity>();

/**
 * Binds caller identity for the duration of `fn` (including nested async
 * work), for every query issued through a pool returned by
 * `createIdentityAwarePool` during that call. Call once per logical unit of
 * work (e.g. once per request) — never per query.
 *
 * Each query is wrapped in its OWN transaction (that is how the identity reaches the database), so two queries
 * are not atomic together. For multi-statement work that must commit or roll back as one, use
 * `withCallerTransaction`, which holds one connection and one transaction for the whole unit.
 *
 * `orgId` is optional: leave it out for work with no organization (audit columns only).
 *
 * @throws {ConfigError} if `identity.userId` is missing, or `identity.orgId` is given but empty.
 */
export async function withCallerIdentity<T>(identity: CallerIdentity, fn: () => Promise<T>): Promise<T> {
  assertCallerIdentity(identity);
  return identityStorage.run(identity, fn);
}

export interface IdentityAwarePoolOptions {
  /** Session GUC names forwarded to `setRowPolicyIdentity`. */
  session?: RowPolicySessionConfig;
}

async function runWithIdentity<R extends QueryResultRow>(
  pool: Pool,
  identity: CallerIdentity,
  textOrConfig: string | QueryConfig<unknown[]>,
  values: unknown[] | undefined,
  session: RowPolicySessionConfig | undefined
): Promise<QueryResult<R>> {
  return withCallerTransaction(
    pool,
    identity,
    (client) =>
      typeof textOrConfig === 'string'
        ? client.query<R>(textOrConfig, values)
        : client.query<R>(textOrConfig),
    { session }
  );
}

/**
 * Wraps a `pg.Pool` so every query issued through the returned pool's
 * `.query()` runs with whatever caller identity `withCallerIdentity` bound
 * for the current async context — transparently, with no change required at
 * any existing call site. A query issued with no identity bound (no
 * enclosing `withCallerIdentity`) passes through to the pool unchanged.
 *
 * Every other property/method of the pool (`connect`, `end`, `on`, event
 * emission, etc.) is forwarded to the original pool untouched, always
 * running with its real internal state — the wrapper only ever intercepts
 * `.query()`.
 *
 * Only the promise-returning form of `.query()` is supported while identity
 * is bound (`query(text, values?)` / `query(config)`); the callback form is
 * not, and throws a `ConfigError` — convert that call site to the
 * promise-based form, or issue it outside `withCallerIdentity`.
 */
export function createIdentityAwarePool(pool: Pool, opts: IdentityAwarePoolOptions = {}): Pool {
  const originalQuery = pool.query.bind(pool) as (
    textOrConfig: string | QueryConfig<unknown[]>,
    values?: unknown[]
  ) => Promise<QueryResult>;

  function wrappedQuery(
    textOrConfig: string | QueryConfig<unknown[]>,
    values?: unknown[] | ((...args: unknown[]) => unknown)
  ): Promise<QueryResult> {
    if (typeof values === 'function') {
      throw createConfigError('rowPolicy.identityAwarePool.callbackStyleQueryNotSupported');
    }
    const identity = identityStorage.getStore();
    if (!identity) {
      return originalQuery(textOrConfig, values);
    }
    return runWithIdentity(pool, identity, textOrConfig, values, opts.session);
  }

  const handler: ProxyHandler<Pool> = {
    get(target, prop) {
      if (prop === 'query') return wrappedQuery;
      const value: unknown = Reflect.get(target, prop, target);
      if (typeof value === 'function') {
        return value.bind(target) as unknown;
      }
      return value;
    },
  };

  return new Proxy(pool, handler);
}
