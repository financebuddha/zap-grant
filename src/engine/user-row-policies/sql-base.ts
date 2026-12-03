import { createConfigError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import { DEFAULT_CORE, DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';
import {
  buildAuditColumnsAndTriggerSql,
  buildCurrentCallerIdFunctionSql,
  buildSetAuditColumnsFunctionSql,
} from '@/engine/row-policies/sql.js';
import type { RowPolicyCoreMapping, RowPolicySessionConfig } from '@/engine/row-policies/types.js';
import {
  buildCheckFunctionSql,
  buildFilterFunctionSql,
  type UserRowFunctionNames,
} from '@/engine/user-row-policies/sql-functions.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const GUC_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
/** The same pattern, as a Postgres regex literal, for the storage table's CHECK constraint. */
const SQL_IDENTIFIER_REGEX = `'^[a-zA-Z_][a-zA-Z0-9_]*$'`;

/** Options for {@link generateUserRowPolicyBaseSql}. */
export interface UserRowPolicyBaseSqlOptions {
  /** Schema for the policy table and the evaluation functions. Defaults to `public`. */
  schema?: string;
  /** Policy storage table. Defaults to `user_row_policies`. */
  policyTable?: string;
  /**
   * Core assignments table read for `bypassRoleIds` (same shape as the row-policy option; use
   * `toRowPolicyCoreMapping(schemaMapping)` for a custom mapping). Defaults to zap-grant's standard tables.
   */
  core?: RowPolicyCoreMapping;
  /** Session GUC names. Only `userIdGuc` is used (no organization is needed). Defaults to `zapgrant.user_id`. */
  session?: RowPolicySessionConfig;
}

function assertIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) throw createConfigError(field);
  return value;
}

function resolveNames(opts: UserRowPolicyBaseSqlOptions): UserRowFunctionNames {
  const schema = assertIdentifier(opts.schema ?? 'public', 'userRowPolicy.base.schema');
  const policyTable = assertIdentifier(
    opts.policyTable ?? 'user_row_policies',
    'userRowPolicy.base.policyTable'
  );
  const session = { ...DEFAULT_SESSION, ...opts.session };
  if (!GUC_PATTERN.test(session.userIdGuc)) throw createConfigError('userRowPolicy.session.userIdGuc');
  const a = (opts.core ?? DEFAULT_CORE).assignments;
  return {
    schema,
    policyTable,
    userIdGuc: session.userIdGuc,
    assignments: {
      schema: assertIdentifier(a.schema ?? 'public', 'userRowPolicy.core.assignments.schema'),
      table: assertIdentifier(a.table, 'userRowPolicy.core.assignments.table'),
      userId: assertIdentifier(a.userId, 'userRowPolicy.core.assignments.userId'),
      roleId: assertIdentifier(a.roleId, 'userRowPolicy.core.assignments.roleId'),
      active:
        a.active === undefined
          ? undefined
          : assertIdentifier(a.active, 'userRowPolicy.core.assignments.active'),
    },
  };
}

/** Identifier columns of the storage table; the nullable ones may be NULL, the rest must match the pattern. */
const REQUIRED_NAME_COLUMNS = [
  'table_schema',
  'table_name',
  'target_column',
  'support_schema',
  'support_table',
  'support_user_column',
  'support_value_column',
];
const OPTIONAL_NAME_COLUMNS = [
  'support_key_column',
  'scope_column',
  'junction_schema',
  'junction_table',
  'junction_user_column',
  'junction_key_column',
];

function buildPolicyTableSql(schema: string, policyTable: string): string {
  const q = quoteIdent;
  const table = `${q(schema)}.${q(policyTable)}`;
  const names = [
    ...REQUIRED_NAME_COLUMNS.map((c) => `${c} ~ ${SQL_IDENTIFIER_REGEX}`),
    ...OPTIONAL_NAME_COLUMNS.map((c) => `(${c} IS NULL OR ${c} ~ ${SQL_IDENTIFIER_REGEX})`),
  ].join('\n      AND ');
  return `CREATE TABLE IF NOT EXISTS ${table} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_schema text NOT NULL,
  table_name text NOT NULL,
  target_column text NOT NULL,
  support_schema text NOT NULL,
  support_table text NOT NULL,
  support_user_column text NOT NULL,
  support_user_kind text NOT NULL,
  support_value_column text NOT NULL,
  support_value_kind text NOT NULL,
  support_key_column text NULL,
  scope_column text NULL,
  scope_value text NULL,
  junction_schema text NULL,
  junction_table text NULL,
  junction_user_column text NULL,
  junction_key_column text NULL,
  when_no_record text NOT NULL DEFAULT 'deny',
  when_no_identity text NOT NULL DEFAULT 'deny',
  bypass_role_ids uuid[] NOT NULL DEFAULT '{}',
  active boolean NOT NULL DEFAULT true,
  -- Defense in depth: stored names are only ever plain identifiers, even when written without the library.
  CONSTRAINT ${q(`${policyTable}_names_check`)} CHECK (
      ${names}
  ),
  CONSTRAINT ${q(`${policyTable}_modes_check`)} CHECK (
    when_no_record IN ('deny', 'allow') AND when_no_identity IN ('deny', 'allow')
  ),
  CONSTRAINT ${q(`${policyTable}_kinds_check`)} CHECK (
    support_user_kind IN ('scalar', 'pg_array', 'jsonb_array')
    AND support_value_kind IN ('scalar', 'pg_array', 'jsonb_array')
  ),
  CONSTRAINT ${q(`${policyTable}_junction_check`)} CHECK (
    (junction_table IS NULL) = (support_key_column IS NULL)
    AND (junction_table IS NULL) = (junction_schema IS NULL)
    AND (junction_table IS NULL) = (junction_user_column IS NULL)
    AND (junction_table IS NULL) = (junction_key_column IS NULL)
    AND (junction_table IS NULL OR support_user_kind = 'scalar')
  ),
  CONSTRAINT ${q(`${policyTable}_scope_check`)} CHECK ((scope_column IS NULL) = (scope_value IS NULL))
);

CREATE INDEX IF NOT EXISTS ${q(`${policyTable}_table_idx`)}
  ON ${table} (table_schema, table_name) WHERE active;
`;
}

/**
 * Generates the shared objects for user row policies: the policy storage table (with CHECK constraints on every
 * stored name, mode and kind), its audit columns and trigger, `zg_user_row_check` and `zg_user_row_filter`.
 * Re-runnable: every statement is `IF NOT EXISTS`, `OR REPLACE` or `DROP … IF EXISTS` first.
 *
 * The SQL is returned for review and is never executed by the library. Apply it once per database, then enable each
 * protected table with {@link generateUserRowPolicyTableSql}.
 *
 * @param opts schema, policy table, core assignments mapping (for bypass roles) and session GUC names.
 * @returns `{ sql }` to apply.
 * @throws {ConfigError} if a name is not a plain identifier or the GUC name is malformed.
 * @example
 * const { sql } = generateUserRowPolicyBaseSql({ schema: 'mis_ingestion' });
 * // review, then apply in a migration
 */
export function generateUserRowPolicyBaseSql(opts: UserRowPolicyBaseSqlOptions = {}): { sql: string } {
  const names = resolveNames(opts);
  const sql = `-- zap-grant user row policies: shared objects (review and apply manually)
${buildPolicyTableSql(names.schema, names.policyTable)}
-- Shared caller-id / audit helpers (same definitions the row- and column-policy generators emit).
${buildCurrentCallerIdFunctionSql(names.schema, { ...DEFAULT_SESSION, userIdGuc: names.userIdGuc })}
${buildSetAuditColumnsFunctionSql(names.schema)}
${buildAuditColumnsAndTriggerSql(names.schema, names.policyTable)}
-- Per-row check (cheap) and per-statement decision (reads the support tables).
${buildCheckFunctionSql(names.schema)}
${buildFilterFunctionSql(names)}`;
  return { sql };
}
