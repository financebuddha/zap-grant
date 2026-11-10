import type { Pool, PoolClient } from 'pg';
import { createConfigError } from '@/shared/errors.js';
import { DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';
import type { RowPolicySessionConfig } from '@/engine/row-policies/types.js';

export interface RowPolicyIdentity {
  userId: string;
  orgId: string;
}

export type PgExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;

export interface PgPoolLike {
  connect(): Promise<PoolClient>;
}

function resolveSession(opts?: RowPolicySessionConfig): Required<RowPolicySessionConfig> {
  const session = { ...DEFAULT_SESSION, ...opts };
  const gucPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
  if (!gucPattern.test(session.userIdGuc)) throw createConfigError('rowPolicy.session.userIdGuc');
  if (!gucPattern.test(session.orgIdGuc)) throw createConfigError('rowPolicy.session.orgIdGuc');
  return session;
}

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
 * Binds caller identity for row-policy evaluation on the current database session/transaction.
 *
 * Uses transaction-local settings (`set_config(..., true)`), so it MUST be called within an
 * explicit transaction on the given connection/client to satisfy "no leakage after unit of work"
 * (settings are cleared on commit/rollback).
 */
export async function setRowPolicyIdentity(
  db: PgExecutor,
  identity: RowPolicyIdentity,
  opts?: { session?: RowPolicySessionConfig }
): Promise<void> {
  if (typeof (db as unknown as { query?: unknown }).query !== 'function') {
    throw createConfigError('rowPolicy.db');
  }
  assertIdentity(identity);
  const session = resolveSession(opts?.session);
  await db.query('SELECT set_config($1, $2, true), set_config($3, $4, true)', [
    session.userIdGuc,
    identity.userId,
    session.orgIdGuc,
    identity.orgId,
  ]);
}

/**
 * Runs `work` within a transaction with row-policy identity bound for that unit of work.
 * Commits on success, rolls back on error, always releases the client. Transaction-local
 * settings ensure identity does not leak to later pooled uses of the connection.
 */
export async function withRowPolicyIdentity<T>(
  pool: PgPoolLike,
  identity: RowPolicyIdentity,
  work: (client: PoolClient) => Promise<T>,
  opts?: { session?: RowPolicySessionConfig }
): Promise<T> {
  if (typeof (pool as unknown as { connect?: unknown }).connect !== 'function') {
    throw createConfigError('rowPolicy.pool');
  }
  assertIdentity(identity);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await setRowPolicyIdentity(client, identity, opts);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback errors, rethrow original
    }
    throw err;
  } finally {
    client.release();
  }
}
