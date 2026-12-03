import type { PoolClient } from 'pg';
import { createConfigError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';
import type { PgQueryable } from '@/adapters/backends/pg.js';
import {
  checkNoRecursion,
  checkPolicyAgainstCatalog,
} from '@/adapters/backends/pg-user-row-introspection.js';
import {
  type PolicyRow,
  toNormalized,
  toPolicy,
  WRITE_COLUMNS,
  writeValues,
} from '@/adapters/backends/pg-user-row-mapping.js';
import { mergeUpdate, normalizeCreateInput } from '@/engine/user-row-policies/normalize.js';
import { parseUserRowDecision } from '@/engine/user-row-policies/decision.js';
import { USER_ROW_ACCESS_POLICY } from '@/engine/user-row-policies/sql-table.js';
import type { NormalizedUserRowPolicy } from '@/engine/user-row-policies/validation.js';
import type {
  CreateUserRowPolicyInput,
  ListUserRowPoliciesFilter,
  UpdateUserRowPolicyInput,
  UserRowDecision,
  UserRowPolicy,
  UserRowPolicyRepository,
  UserRowPolicyStoreOptions,
  UserRowTableRef,
} from '@/engine/user-row-policies/policy-types.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const GUC_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) throw createConfigError(field);
  return value;
}

/** `pg.Pool`-like: can hand out a dedicated client. A `PoolClient` / `Client` also has `connect`, but has `release`. */
function asPool(db: PgQueryable): { connect(): Promise<PoolClient> } | null {
  const candidate = db as unknown as { connect?: unknown; release?: unknown };
  return typeof candidate.connect === 'function' && typeof candidate.release !== 'function'
    ? (db as unknown as { connect(): Promise<PoolClient> })
    : null;
}

/**
 * Postgres-backed {@link UserRowPolicyRepository}: data-only CRUD on the policy table (never DDL, never the support
 * tables' rows), every write checked against the database catalog first, plus `resolveDecision` for `userRowWhere`.
 *
 * CRUD works with a pool or a client. `resolveDecision` needs a **pool**: it binds the user id on a dedicated,
 * short transaction that it rolls back, which must never be the caller's own transaction.
 *
 * @param db a `pg` `Pool` (or `Client` / `PoolClient` for CRUD only).
 * @param opts policy schema/table, RLS policy name (for `enforced`), session GUC names — all matching the SQL the
 *   developer generated and applied.
 * @returns the repository.
 * @throws {ConfigError} if `db` has no `query` function or an option is not a valid name.
 * @example
 * const repo = createPgUserRowPolicyRepository(pool, { schema: 'mis_ingestion' });
 * await createUserRowPolicy(repo, {
 *   table: { schema: 'mis_ingestion', name: 'processing_email' },
 *   targetColumn: 'lender_code',
 *   support: { schema: 'mis_ingestion', table: 'mis_lender_assignments', userColumn: 'user_id', valueColumn: 'lender_code' },
 * });
 */
export function createPgUserRowPolicyRepository(
  db: PgQueryable,
  opts: UserRowPolicyStoreOptions = {}
): UserRowPolicyRepository {
  if (typeof (db as unknown as { query?: unknown }).query !== 'function') {
    throw createConfigError('userRowPolicy.db');
  }
  const schema = assertIdentifier(opts.schema ?? 'public', 'userRowPolicy.store.schema');
  const policyTable = assertIdentifier(
    opts.policyTable ?? 'user_row_policies',
    'userRowPolicy.store.policyTable'
  );
  const policyName = assertIdentifier(
    opts.policyName ?? USER_ROW_ACCESS_POLICY,
    'userRowPolicy.store.policyName'
  );
  const userIdGuc = opts.session?.userIdGuc ?? DEFAULT_SESSION.userIdGuc;
  if (!GUC_PATTERN.test(userIdGuc)) throw createConfigError('userRowPolicy.session.userIdGuc');

  const q = quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;
  const filterFn = `${q(schema)}.${q('zg_user_row_filter')}`;
  // `enforced`: RLS on the protected table AND the generated policy present on it.
  const select = `SELECT p.*, EXISTS (
      SELECT 1
        FROM pg_catalog.pg_class c
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_policy pol ON pol.polrelid = c.oid
       WHERE n.nspname = p.table_schema AND c.relname = p.table_name
         AND c.relrowsecurity AND pol.polname = '${policyName}'
    ) AS enforced
    FROM ${table} p`;

  async function getPolicy(id: string): Promise<UserRowPolicy | null> {
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return null;
    const { rows } = await db.query<PolicyRow>(`${select} WHERE p.id = $1::uuid`, [id]);
    return rows[0] ? toPolicy(rows[0]) : null;
  }

  async function validateForWrite(p: NormalizedUserRowPolicy, excludeId: string | null) {
    const kinds = await checkPolicyAgainstCatalog(db, p);
    await checkNoRecursion(db, table, p, excludeId);
    return kinds;
  }

  return {
    async createPolicy(input: CreateUserRowPolicyInput): Promise<UserRowPolicy> {
      const p = normalizeCreateInput(input);
      const kinds = await validateForWrite(p, null);
      const values = writeValues(p, kinds);
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO ${table} (${WRITE_COLUMNS.join(', ')})
         VALUES (${WRITE_COLUMNS.map((_, i) => `$${String(i + 1)}`).join(', ')})
         RETURNING id::text AS id`,
        values
      );
      const created = rows[0] ? await getPolicy(rows[0].id) : null;
      if (!created) throw createConfigError('userRowPolicy.create returned no row');
      return created;
    },

    async updatePolicy(input: UpdateUserRowPolicyInput): Promise<UserRowPolicy | null> {
      const raw: unknown = input; // untyped callers
      if (raw == null || typeof raw !== 'object') throw createConfigError('userRowPolicy');
      if (typeof input.id !== 'string' || !UUID_PATTERN.test(input.id)) return null;
      const { rows } = await db.query<PolicyRow>(`${select} WHERE p.id = $1::uuid`, [input.id]);
      const stored = rows[0];
      if (!stored) return null;
      const p = mergeUpdate(toNormalized(stored), input);
      const kinds = await validateForWrite(p, input.id);
      const values = writeValues(p, kinds);
      const set = WRITE_COLUMNS.map((c, i) => `${c} = $${String(i + 2)}`).join(', ');
      const res = await db.query(`UPDATE ${table} SET ${set} WHERE id = $1::uuid`, [input.id, ...values]);
      return (res.rowCount ?? 0) > 0 ? getPolicy(input.id) : null;
    },

    async deletePolicy(id: string): Promise<boolean> {
      if (typeof id !== 'string' || !UUID_PATTERN.test(id)) return false;
      const res = await db.query(`DELETE FROM ${table} WHERE id = $1::uuid`, [id]);
      return (res.rowCount ?? 0) > 0;
    },

    getPolicy,

    async listPolicies(filter: ListUserRowPoliciesFilter = {}): Promise<UserRowPolicy[]> {
      const conds: string[] = [];
      const params: unknown[] = [];
      if (filter.table !== undefined) {
        params.push(assertIdentifier(filter.table.schema ?? 'public', 'userRowPolicy.filter.table.schema'));
        params.push(assertIdentifier(filter.table.name, 'userRowPolicy.filter.table.name'));
        conds.push(
          `p.table_schema = $${String(params.length - 1)} AND p.table_name = $${String(params.length)}`
        );
      }
      if (filter.active !== undefined) {
        params.push(filter.active);
        conds.push(`p.active = $${String(params.length)}`);
      }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const { rows } = await db.query<PolicyRow>(
        `${select} ${where} ORDER BY p.table_schema, p.table_name, p.created_at, p.id`,
        params
      );
      return rows.map(toPolicy);
    },

    async resolveDecision(input: {
      userId: string | null;
      table: UserRowTableRef;
    }): Promise<UserRowDecision> {
      const pool = asPool(db);
      if (!pool) throw createConfigError('userRowPolicy.db (resolveDecision needs a Pool)');
      const tSchema = assertIdentifier(input.table.schema ?? 'public', 'userRowPolicy.table.schema');
      const tName = assertIdentifier(input.table.name, 'userRowPolicy.table.name');
      if (input.userId !== null && typeof input.userId !== 'string') {
        throw createConfigError('userRowPolicy.userId');
      }
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // An empty value reads as "no identity", exactly like an unbound GUC.
        await client.query('SELECT pg_catalog.set_config($1, $2, true)', [userIdGuc, input.userId ?? '']);
        const { rows } = await client.query<{ d: unknown }>(`SELECT ${filterFn}($1, $2) AS d`, [
          tSchema,
          tName,
        ]);
        return parseUserRowDecision(rows[0]?.d);
      } finally {
        // A failed ROLLBACK leaves the connection in an unknown state (identity possibly still bound): destroy it.
        let broken: Error | undefined;
        await client.query('ROLLBACK').catch((err: unknown) => {
          broken = err instanceof Error ? err : new Error(String(err));
        });
        client.release(broken);
      }
    },
  };
}
