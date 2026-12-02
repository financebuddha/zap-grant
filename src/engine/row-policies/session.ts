import type { Pool, PoolClient } from 'pg';
import { createConfigError } from '@/shared/errors.js';
import { DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';
import type { RowPolicySessionConfig } from '@/engine/row-policies/types.js';

export interface RowPolicyIdentity {
  userId: string;
  orgId: string;
}

/**
 * Who is making the change. `userId` is what the `created_by`/`updated_by` audit columns record. `orgId` is
 * only needed when row-level policies are in use (they scope by organization); leave it out for work that has
 * no organization, such as access-control administration.
 */
export interface CallerIdentity {
  userId: string;
  orgId?: string;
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

function assertNonEmpty(value: unknown, name: string): void {
  if (typeof value !== 'string' || value.length === 0) throw createConfigError(name);
}

/** `userId` is required; `orgId` may be omitted but, when given, must be a non-empty string. */
export function assertCallerIdentity(identity: CallerIdentity): void {
  const value = identity as unknown as { userId?: unknown; orgId?: unknown } | null | undefined;
  if (value == null) throw createConfigError('rowPolicy.identity.userId');
  assertNonEmpty(value.userId, 'rowPolicy.identity.userId');
  if (value.orgId !== undefined) assertNonEmpty(value.orgId, 'rowPolicy.identity.orgId');
}

function assertIdentity(identity: RowPolicyIdentity): void {
  const value = identity as unknown as { userId?: unknown; orgId?: unknown } | null | undefined;
  if (value == null) throw createConfigError('rowPolicy.identity.userId');
  assertNonEmpty(value.userId, 'rowPolicy.identity.userId');
  assertNonEmpty(value.orgId, 'rowPolicy.identity.orgId');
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
  await writeIdentity(db, identity, opts);
}

/**
 * Like {@link setRowPolicyIdentity}, but `orgId` is optional. Use it for writes that only need the audit
 * columns (`created_by`/`updated_by`) filled in, e.g. an admin API that has a caller but no organization.
 * Without an `orgId`, row policies see no organization and fail closed. Must be called inside a transaction
 * on `db` (the settings are transaction-local), or the values are discarded at once.
 *
 * @throws {ConfigError} if `identity.userId` is missing or empty, or `identity.orgId` is given but empty.
 * @example
 * await client.query('BEGIN');
 * await setCallerIdentity(client, { userId });
 * await assignRole(repository, { ... }); // created_by/updated_by = userId
 * await client.query('COMMIT');
 */
export async function setCallerIdentity(
  db: PgExecutor,
  identity: CallerIdentity,
  opts?: { session?: RowPolicySessionConfig }
): Promise<void> {
  if (typeof (db as unknown as { query?: unknown }).query !== 'function') {
    throw createConfigError('rowPolicy.db');
  }
  assertCallerIdentity(identity);
  await writeIdentity(db, identity, opts);
}

async function writeIdentity(
  db: PgExecutor,
  identity: CallerIdentity,
  opts?: { session?: RowPolicySessionConfig }
): Promise<void> {
  const session = resolveSession(opts?.session);
  await db.query('SELECT set_config($1, $2, true), set_config($3, $4, true)', [
    session.userIdGuc,
    identity.userId,
    session.orgIdGuc,
    // An empty value reads as "no organization" (the identity functions ignore non-uuid text), and also
    // clears an organization left by an earlier call in the same transaction.
    identity.orgId ?? '',
  ]);
}

/**
 * Runs `work` on one connection inside one transaction with `identity` bound. Commits on success and rolls back
 * on error. If the ROLLBACK itself fails, the connection state is unknown, so it is destroyed rather than
 * returned to the pool (`release(err)`), which is what keeps one caller's identity from reaching the next.
 */
async function runIdentityTransaction<T>(
  pool: PgPoolLike,
  bind: (client: PoolClient) => Promise<void>,
  work: (client: PoolClient) => Promise<T>
): Promise<T> {
  if (typeof (pool as unknown as { connect?: unknown }).connect !== 'function') {
    throw createConfigError('rowPolicy.pool');
  }
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    await bind(client);
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackErr) {
      broken = rollbackErr instanceof Error ? rollbackErr : new Error(String(rollbackErr));
    }
    throw err;
  } finally {
    client.release(broken);
  }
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
  return runIdentityTransaction(pool, (client) => setRowPolicyIdentity(client, identity, opts), work);
}

/**
 * Runs `work` in one transaction with the caller bound, so every write it makes through the repositories
 * fills `created_by`/`updated_by`. Build the repositories on the `client` passed to `work`
 * (`createPgAdminRepository(client)`); all of `work` commits or rolls back together. Unlike
 * {@link withCallerIdentity}, which wraps each query in its own transaction, this keeps multi-statement work
 * atomic. `orgId` is optional.
 *
 * @throws {ConfigError} for a bad pool or identity.
 * @example
 * await withCallerTransaction(pool, { userId }, async (client) => {
 *   const admin = createPgAdminRepository(client);
 *   await admin.createRole('Auditor', false); // created_by = userId
 * });
 */
export async function withCallerTransaction<T>(
  pool: PgPoolLike,
  identity: CallerIdentity,
  work: (client: PoolClient) => Promise<T>,
  opts?: { session?: RowPolicySessionConfig }
): Promise<T> {
  if (typeof (pool as unknown as { connect?: unknown }).connect !== 'function') {
    throw createConfigError('rowPolicy.pool');
  }
  assertCallerIdentity(identity);
  return runIdentityTransaction(pool, (client) => setCallerIdentity(client, identity, opts), work);
}
