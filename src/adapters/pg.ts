import type { Pool, PoolClient } from 'pg';
import { ConfigError } from '#shared/errors.js';
import type { DbAdapter } from '#shared/types.js';

/** Either a `pg` Pool or a single Client/PoolClient — anything with a compatible `.query`. */
export type PgQueryable = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

/**
 * Wraps a `pg` `Pool` (or `Client`/`PoolClient`) supplied by the consumer
 * into a {@link DbAdapter}. This is the only file in the library that
 * imports `pg`; `pg` is a peer dependency, not a runtime dependency of core.
 *
 * The library never creates, pools, or owns the connection — the consumer
 * constructs it and is responsible for closing it.
 *
 * @param pool A `pg` `Pool`, `Client`, or `PoolClient`.
 * @throws {ConfigError} If `pool` is missing.
 * @example
 * import { Pool } from 'pg';
 * import { createPgAdapter } from 'access-control/adapters/pg';
 * const adapter = createPgAdapter(new Pool({ connectionString: process.env.DATABASE_URL }));
 */
export function createPgAdapter(pool: PgQueryable): DbAdapter {
  // TS sees `pool` as always truthy here, but a JS (non-TS) caller can pass
  // undefined/null at runtime — this guard is for them, per Requirement 2.3.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!pool) {
    throw new ConfigError('pool');
  }

  return {
    async query<Row = Record<string, unknown>>(sql: string, params: unknown[]): Promise<Row[]> {
      const result = await pool.query(sql, params);
      return result.rows as Row[];
    },
  };
}
