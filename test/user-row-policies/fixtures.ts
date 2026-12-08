/**
 * Real-database fixtures for the user-row-policy suites (tasks 6–9: repository, enforcement, shapes, equivalence,
 * performance). Everything user-row-specific — the policy table, `zg_user_row_filter` / `zg_user_row_check`,
 * `reports` and the support tables — lives in the dedicated {@link URP_SCHEMA} schema, which
 * {@link applyUserRowFixtures} drops and recreates, so these suites never collide with the role-based ones. Only the
 * core zap-grant tables (`users`, `roles`, `orgs`, `assignments`) are shared, via `freshTestPool()`.
 *
 * Privilege model under test: the connecting test user is a superuser (and owns every table), so RLS never applies
 * to it. Queries that must be filtered go through {@link withAppRole} / {@link queryAsApp}, which `SET LOCAL ROLE`
 * to {@link URP_APP_ROLE} (non-owner, `NOBYPASSRLS`).
 */
import type pg from 'pg';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { DEFAULT_CORE, DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';
import { setCallerIdentity } from '@/engine/row-policies/session.js';
import { generateUserRowPolicyBaseSql } from '@/engine/user-row-policies/sql-base.js';
import {
  generateUserRowPolicyTableSql,
  type UserRowPolicyTableSqlOptions,
} from '@/engine/user-row-policies/sql-table.js';
import { freshTestPool, testPolicyCore } from '../helpers/test-db.js';
import {
  BYPASS_ROLE_ID,
  DEFAULT_POLICY_ROW,
  FIXTURE_USERS,
  ORG_ID,
  REPORTS_TABLE,
  URP_APP_ROLE,
  URP_SCHEMA,
  USER_ADMIN,
  fixtureTablesSql,
  type UserRowPolicyRow,
} from './fixtures-data.js';

export * from './fixtures-data.js';

/** Name of the policy storage table inside {@link URP_SCHEMA}. */
export const POLICY_TABLE = 'user_row_policies';
/** Fully quoted `"zg_urp"."user_row_policies"`, for direct SQL in tests. */
export const QUALIFIED_POLICY_TABLE = `${quoteIdent(URP_SCHEMA)}.${quoteIdent(POLICY_TABLE)}`;

const S = quoteIdent(URP_SCHEMA);
const APP = quoteIdent(URP_APP_ROLE);

/** The core assignments table the base SQL reads for bypass roles (mapped under `npm run test:mapped`). */
function assignmentsRef(): { schema: string; table: string } {
  const a = (testPolicyCore() ?? DEFAULT_CORE).assignments;
  return { schema: a.schema ?? 'public', table: a.table };
}

/**
 * Creates {@link URP_APP_ROLE} if it does not exist yet (roles are cluster-global and survive schema drops), and
 * makes sure it is `NOBYPASSRLS` and not a superuser. Safe to call concurrently.
 */
async function ensureAppRole(pool: pg.Pool): Promise<void> {
  await pool.query(`DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${URP_APP_ROLE}') THEN
    CREATE ROLE ${APP} NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$`);
  await pool.query(`ALTER ROLE ${APP} NOSUPERUSER NOBYPASSRLS`);
}

/** Seeds the core rows bypass-role tests need: every fixture user, {@link ORG_ID}, {@link BYPASS_ROLE_ID} and
 * USER_ADMIN's active assignment to it. Idempotent (`ON CONFLICT DO NOTHING`). */
async function seedCoreRows(pool: pg.Pool): Promise<void> {
  for (const id of FIXTURE_USERS) {
    await pool.query('INSERT INTO users (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
  }
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    ORG_ID,
    'zg_urp_org',
  ]);
  await pool.query('INSERT INTO roles (id, name) VALUES ($1, $2) ON CONFLICT DO NOTHING', [
    BYPASS_ROLE_ID,
    'zg_urp_bypass',
  ]);
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    [USER_ADMIN, BYPASS_ROLE_ID, ORG_ID]
  );
}

/**
 * (Re)builds the whole fixture on `pool`: drops {@link URP_SCHEMA} (CASCADE) and recreates it with the generated
 * base SQL (policy table + functions; `core` from `testPolicyCore()` so it also works mapped), `reports`, every
 * support table and their seed rows; seeds the core rows for bypass tests; ensures the app role and grants it
 * USAGE on the schemas, `SELECT/INSERT/UPDATE/DELETE` on every table in the schema and on the core assignments
 * table, and EXECUTE on the schema's functions. With `protectReports` (default `true`) it also applies the
 * per-table SQL to `reports` via {@link protectReports}. Safe to call repeatedly.
 *
 * @param pool a pool from `freshTestPool()` (core tables must exist).
 * @param opts `protectReports: false` leaves `reports` without RLS; `table` overrides the per-table SQL options.
 */
export async function applyUserRowFixtures(
  pool: pg.Pool,
  opts: { protectReports?: boolean; table?: Partial<UserRowPolicyTableSqlOptions> } = {}
): Promise<void> {
  await pool.query(`DROP SCHEMA IF EXISTS ${S} CASCADE`);
  await pool.query(`CREATE SCHEMA ${S}`);
  await pool.query(generateUserRowPolicyBaseSql({ schema: URP_SCHEMA, core: testPolicyCore() }).sql);
  await pool.query(fixtureTablesSql(S));
  await seedCoreRows(pool);

  await ensureAppRole(pool);
  const a = assignmentsRef();
  const assignments = `${quoteIdent(a.schema)}.${quoteIdent(a.table)}`;
  await pool.query(`GRANT USAGE ON SCHEMA ${S}, ${quoteIdent(a.schema)} TO ${APP}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${S} TO ${APP}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${assignments} TO ${APP}`);
  await pool.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${S} TO ${APP}`);

  if (opts.protectReports ?? true) await protectReports(pool, opts.table);
}

/**
 * Applies `generateUserRowPolicyTableSql` to a fixture table (default `reports`) with the functions in
 * {@link URP_SCHEMA}. Re-runnable; pass e.g. `{ includeWrites: true }` or `{ standalone: false }` to switch modes.
 */
export async function protectReports(
  pool: pg.Pool,
  opts: Partial<UserRowPolicyTableSqlOptions> = {}
): Promise<void> {
  const sql = generateUserRowPolicyTableSql({
    schema: URP_SCHEMA,
    table: REPORTS_TABLE,
    policySchema: URP_SCHEMA,
    ...opts,
  }).sql;
  await pool.query(sql);
}

/**
 * Shortcut used by most suites: `freshTestPool()` followed by {@link applyUserRowFixtures}. Close the returned pool
 * in `afterAll`.
 */
export async function setupUserRowFixtures(
  opts: Parameters<typeof applyUserRowFixtures>[1] = {}
): Promise<pg.Pool> {
  const pool = await freshTestPool();
  await applyUserRowFixtures(pool, opts);
  return pool;
}

const POLICY_COLUMNS = new Set<string>(['id', ...Object.keys(DEFAULT_POLICY_ROW)]);

/**
 * Inserts one row straight into the policy table (as the owner, no validation beyond the table's CHECK
 * constraints) — a stand-in until the task-6 repository exists. Omitted fields take `DEFAULT_POLICY_ROW` (a
 * pair-rows policy on `reports.region_code` via `user_regions`, deny/deny, active); spread a
 * `SHAPE_POLICIES[shape].row` to target another shape.
 *
 * @returns the new policy id.
 */
export async function insertPolicy(pool: pg.Pool, row: Partial<UserRowPolicyRow> = {}): Promise<string> {
  const full: Record<string, unknown> = { ...DEFAULT_POLICY_ROW, ...row };
  const columns = Object.keys(full).filter((c) => full[c] !== undefined);
  for (const c of columns) {
    if (!POLICY_COLUMNS.has(c)) throw new Error(`insertPolicy: unknown column ${c}`);
  }
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO ${QUALIFIED_POLICY_TABLE} (${columns.map(quoteIdent).join(', ')})
     VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    columns.map((c) => full[c])
  );
  const [inserted] = rows;
  if (!inserted) throw new Error('insertPolicy: no row returned');
  return inserted.id;
}

/** Deletes every stored user row policy (call in `beforeEach` to start each test from "no policies"). */
export async function clearPolicies(pool: pg.Pool): Promise<void> {
  await pool.query(`DELETE FROM ${QUALIFIED_POLICY_TABLE}`);
}

/** Options for {@link withAppRole}. */
export interface AppRoleOptions {
  /** Commit the transaction instead of rolling it back (default `false`: every change is discarded). */
  commit?: boolean;
}

/**
 * Runs `work` on one client, inside one transaction, as {@link URP_APP_ROLE} — the only way these suites see RLS.
 * Order: `BEGIN`, `SET LOCAL ROLE`, then bind the user id: a non-empty string through `setCallerIdentity` (no
 * `orgId`; malformed values such as `'not-a-uuid'` are bound as-is), `''` through a raw transaction-local
 * `set_config`, `null` leaves it unbound. Rolls back (or commits with `commit: true`) and always releases the
 * client; a client whose ROLLBACK fails is destroyed rather than reused.
 *
 * @param userId the user id to bind, `''` for an empty binding, or `null` for no identity.
 */
export async function withAppRole<T>(
  pool: pg.Pool,
  userId: string | null,
  work: (client: pg.PoolClient) => Promise<T>,
  opts: AppRoleOptions = {}
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL ROLE ${APP}`);
    if (userId === '') await client.query("SELECT set_config($1, '', true)", [DEFAULT_SESSION.userIdGuc]);
    else if (userId !== null) await setCallerIdentity(client, { userId });
    const result = await work(client);
    await client.query(opts.commit ? 'COMMIT' : 'ROLLBACK');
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

/** Runs one query as the app role (see {@link withAppRole}) and returns its rows. */
export async function queryAsApp<R extends pg.QueryResultRow = pg.QueryResultRow>(
  pool: pg.Pool,
  userId: string | null,
  sql: string,
  params: unknown[] = []
): Promise<R[]> {
  return withAppRole(pool, userId, async (client) => (await client.query<R>(sql, params)).rows);
}

/** The `reports` ids the app role sees for `userId` (`null` = no identity), sorted ascending. */
export async function reportIdsAs(pool: pg.Pool, userId: string | null): Promise<number[]> {
  const rows = await queryAsApp<{ id: number }>(
    pool,
    userId,
    `SELECT id FROM ${S}.${REPORTS_TABLE} ORDER BY id`
  );
  return rows.map((r) => r.id);
}
