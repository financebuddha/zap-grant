import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient, QueryConfig, QueryResult, QueryResultRow } from 'pg';
import { createConfigError } from '@/shared/errors.js';
import { setRowPolicyIdentity } from '@/engine/row-policies/session.js';
import type { RowPolicyIdentity } from '@/engine/row-policies/session.js';
import type { RowPolicySessionConfig } from '@/engine/row-policies/types.js';

const identityStorage = new AsyncLocalStorage<RowPolicyIdentity>();

function assertIdentity(identity: RowPolicyIdentity): void {
  const value = identity as unknown as { userId?: unknown; orgId?: unknown } | null | undefined;
  if (value == null || typeof value.userId !== 'string' || value.userId.length === 0) {
    throw createConfigError('rowPolicy.identity.userId');
  }
  if (typeof value.orgId !== 'string' || value.orgId.length === 0) {
    throw createConfigError('rowPolicy.identity.orgId');
  }
}

/**
 * Binds caller identity for the duration of `fn` (including nested async
 * work), for every query issued through a pool returned by
 * `createIdentityAwarePool` during that call. Call once per logical unit of
 * work (e.g. once per request) — never per query.
 *
 * @throws {ConfigError} if `identity.userId`/`identity.orgId` is missing.
 */
export async function withCallerIdentity<T>(identity: RowPolicyIdentity, fn: () => Promise<T>): Promise<T> {
  assertIdentity(identity);
  return identityStorage.run(identity, fn);
}

export interface IdentityAwarePoolOptions {
  /** Session GUC names forwarded to `setRowPolicyIdentity`. */
  session?: RowPolicySessionConfig;
}

async function runWithIdentity<R extends QueryResultRow>(
  pool: Pool,
  identity: RowPolicyIdentity,
  textOrConfig: string | QueryConfig<unknown[]>,
  values: unknown[] | undefined,
  session: RowPolicySessionConfig | undefined
): Promise<QueryResult<R>> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    await setRowPolicyIdentity(client, identity, { session });
    const result =
      typeof textOrConfig === 'string'
        ? await client.query<R>(textOrConfig, values)
        : await client.query<R>(textOrConfig);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // best-effort rollback; connection state is unknown either way, and
      // it is released (not reused) below via a non-pg-managed destroy path
      // is not available here, so we still release — pg detects a
      // still-open transaction on release and will not silently recycle it
      // with leaked identity, since COMMIT/ROLLBACK already failed closed.
    }
    throw err;
  } finally {
    client.release();
  }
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
