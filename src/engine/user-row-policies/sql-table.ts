import { createConfigError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/** Name of the permissive allow-all policy created when `standalone` is true. */
export const USER_ROW_BASE_POLICY = 'zg_user_row_base';
/** Default name of the restrictive user row policy (what `enforced` looks for). */
export const USER_ROW_ACCESS_POLICY = 'zg_user_row_access';

/** Options for {@link generateUserRowPolicyTableSql}. */
export interface UserRowPolicyTableSqlOptions {
  /** Schema of the protected table. Defaults to `public`. */
  schema?: string;
  /** The protected table. */
  table: string;
  /** Schema holding `zg_user_row_filter` / `zg_user_row_check` (the base SQL's `schema`). Defaults to `public`. */
  policySchema?: string;
  /** Name of the restrictive policy. Defaults to `zg_user_row_access`. */
  policyName?: string;
  /**
   * Filter writes too: `UPDATE` / `DELETE` reach only visible rows and an `INSERT` / `UPDATE` producing a row the
   * caller could not see is rejected. Defaults to `true`. `false` makes it a `SELECT`-only policy, which leaves writes
   * effectively unprotected (see the remarks).
   */
  includeWrites?: boolean;
  /**
   * Add a permissive allow-all policy so the table is not hidden when it has no other permissive policy. Defaults to
   * `true`. Set `false` when the table already has permissive policies (e.g. role-based row policies) that the user
   * row policy should narrow; any base policy from an earlier standalone apply is then dropped.
   */
  standalone?: boolean;
}

function assertIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) throw createConfigError(field);
  return value;
}

function assertOptionalBoolean(value: unknown, fallback: boolean, field: string): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== 'boolean') throw createConfigError(field);
  return value;
}

/**
 * Generates the per-table SQL that enables row-level security and adds the user row policy: one `RESTRICTIVE` policy
 * whose decision (`zg_user_row_filter`) is computed once per statement in a sub-select, with a cheap per-row check.
 * Restrictive means it only ever narrows what other policies allow; with `standalone` (the default) a permissive
 * allow-all policy is added so the table stays readable for users the user row policy allows. Re-runnable.
 *
 * The SQL is returned for review and is never executed by the library.
 *
 * @remarks
 * **Rollout:** once applied, the table's active user row policies take effect at once; with the default
 * `whenNoRecord: 'deny'`, a user without support records sees no rows. Create the policies (and their support data)
 * first.
 *
 * **Role separation is required.** Plain `ENABLE ROW LEVEL SECURITY` (never `FORCE`): Postgres never applies row-level
 * security to the table owner, superusers or `BYPASSRLS` roles. The application must connect as a non-owner role
 * with `SELECT` on the protected table, the support tables, the policy table and (for bypass roles) the assignments
 * table; migrations and admin tools keep their own role and are unaffected.
 *
 * **Writes (default: filtered).** With `includeWrites` (the default) the policy covers every command: `UPDATE` /
 * `DELETE` reach only rows the caller can see, and an `INSERT` / `UPDATE` producing a row the caller could not see is
 * rejected (SQLSTATE 42501). `includeWrites: false` makes it a `SELECT` policy, and then writes are **not**
 * protected: Postgres applies `SELECT` policies to an `UPDATE` / `DELETE` only when the statement reads columns, so a
 * bare `DELETE FROM t` or `UPDATE t SET c = 'x'` reaches every row, while an `UPDATE` that reads columns and moves a
 * row out of view, or an `INSERT … RETURNING` of an invisible row, is rejected. Run background writers as the owner
 * role in either mode.
 *
 * @param opts protected table, policy schema/name, `includeWrites`, `standalone`.
 * @returns `{ sql }` to apply.
 * @throws {ConfigError} if a name is not a plain identifier or a flag is not a boolean.
 * @example
 * const { sql } = generateUserRowPolicyTableSql({
 *   schema: 'mis_ingestion',
 *   table: 'processing_email',
 *   policySchema: 'mis_ingestion',
 * });
 */
export function generateUserRowPolicyTableSql(opts: UserRowPolicyTableSqlOptions): { sql: string } {
  const raw = opts as UserRowPolicyTableSqlOptions | null | undefined;
  if (raw == null) throw createConfigError('userRowPolicy.table.table');
  const schema = assertIdentifier(raw.schema ?? 'public', 'userRowPolicy.table.schema');
  const table = assertIdentifier(raw.table, 'userRowPolicy.table.table');
  const policySchema = assertIdentifier(raw.policySchema ?? 'public', 'userRowPolicy.table.policySchema');
  const policyName = assertIdentifier(
    raw.policyName ?? USER_ROW_ACCESS_POLICY,
    'userRowPolicy.table.policyName'
  );
  if (policyName === USER_ROW_BASE_POLICY) throw createConfigError('userRowPolicy.table.policyName');
  const includeWrites = assertOptionalBoolean(raw.includeWrites, true, 'userRowPolicy.table.includeWrites');
  const standalone = assertOptionalBoolean(raw.standalone, true, 'userRowPolicy.table.standalone');

  const q = quoteIdent;
  const target = `${q(schema)}.${q(table)}`;
  const fn = (name: string): string => `${q(policySchema)}.${q(name)}`;
  // Literals are validated identifiers; doubling quotes is defense in depth.
  const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
  // `table.*`, never bare `table`: a bare name resolves to a same-named column before the row (fail-open).
  const visible = `${fn('zg_user_row_check')}((SELECT ${fn('zg_user_row_filter')}(${lit(schema)}, ${lit(table)})), to_jsonb(${q(table)}.*))`;

  const base = standalone
    ? `-- Standalone: a permissive allow-all policy, so the restrictive one below decides alone.
DROP POLICY IF EXISTS ${q(USER_ROW_BASE_POLICY)} ON ${target};
CREATE POLICY ${q(USER_ROW_BASE_POLICY)} ON ${target} AS PERMISSIVE
  FOR ALL
  USING (true)
  WITH CHECK (true);
`
    : `-- Not standalone: the table's other permissive policies decide what may be visible; drop any earlier base policy.
DROP POLICY IF EXISTS ${q(USER_ROW_BASE_POLICY)} ON ${target};
`;

  const access = includeWrites
    ? `CREATE POLICY ${q(policyName)} ON ${target} AS RESTRICTIVE
  FOR ALL
  USING (${visible})
  WITH CHECK (${visible});
`
    : `CREATE POLICY ${q(policyName)} ON ${target} AS RESTRICTIVE
  FOR SELECT
  USING (${visible});
`;

  const sql = `-- zap-grant user row policies: enable for ${target} (review and apply manually)
-- Role separation required: ENABLE, never FORCE; owners, superusers and BYPASSRLS roles are not filtered.
ALTER TABLE ${target} ENABLE ROW LEVEL SECURITY;

${base}
-- The user row policy only ever narrows access (RESTRICTIVE); its decision is computed once per statement.
DROP POLICY IF EXISTS ${q(policyName)} ON ${target};
${access}`;
  return { sql };
}
