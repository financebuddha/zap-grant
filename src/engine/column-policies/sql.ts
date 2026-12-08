import { createConfigError } from '@/shared/errors.js';
import type {
  RowPolicyCoreMapping,
  RowPolicySessionConfig,
  RowPolicySqlResult,
} from '@/engine/row-policies/types.js';
import { DEFAULT_CORE, DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';
import {
  buildAuditColumnsAndTriggerSql,
  buildCurrentCallerIdFunctionSql,
  buildSetAuditColumnsFunctionSql,
} from '@/engine/row-policies/sql.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

function assertIdentifier(value: string, label: string): string {
  if (!IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(label);
  }
  return value;
}

function quoteIdent(identifier: string): string {
  // identifier must already be validated; escape " as defense in depth
  return `"${identifier.replace(/"/g, '""')}"`;
}

function quoteLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function resolveSession(opts?: RowPolicySessionConfig): Required<RowPolicySessionConfig> {
  const session = { ...DEFAULT_SESSION, ...opts };
  const gucPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
  if (!gucPattern.test(session.userIdGuc)) throw createConfigError('columnPolicy.session.userIdGuc');
  if (!gucPattern.test(session.orgIdGuc)) throw createConfigError('columnPolicy.session.orgIdGuc');
  return session;
}

/**
 * Shared schema/table-name location for column-policy objects, so a
 * consumer configures it once and passes the same value to
 * {@link generateColumnPolicyBaseSql}, {@link generateColumnMaskViewSql},
 * `assertColumnsWritable`, and `createPgColumnPolicyRepository` — instead
 * of repeating (or forgetting to repeat) a bare `schema`/`policySchema`
 * string at each of those four call sites independently. An explicit
 * `schema`/`policySchema`/`policyTable` option passed directly to any of
 * those functions still wins over the matching field on `location` when
 * both are given.
 */
export interface ColumnPolicyLocation {
  /** Schema containing column-policy objects (table, functions). Defaults to `public`. */
  schema?: string;
  /** Name of the policy storage table. Defaults to `column_policies`. */
  policyTable?: string;
}

export interface ColumnPolicyBaseSqlOptions {
  /** Schema containing the shared column-policy objects. Defaults to `public`. */
  schema?: string;
  /** Name of the policy storage table. Defaults to `column_policies`. */
  policyTable?: string;
  /** Shared location config — see {@link ColumnPolicyLocation}. `schema`/`policyTable` above still win if also set. */
  location?: ColumnPolicyLocation;
  /** Mapping of core zap-grant tables/columns used to resolve caller roles. Reuses the row-policies shape. */
  core?: RowPolicyCoreMapping;
  /** Session identity GUC names embedded in generated evaluation SQL. Reuses the row-policies shape. */
  session?: RowPolicySessionConfig;
}

function resolveBaseOptions(opts: ColumnPolicyBaseSqlOptions = {}) {
  const schema = assertIdentifier(
    opts.schema ?? opts.location?.schema ?? 'public',
    'columnPolicy.base.schema'
  );
  const policyTable = assertIdentifier(
    opts.policyTable ?? opts.location?.policyTable ?? 'column_policies',
    'columnPolicy.base.policyTable'
  );
  const core = opts.core ?? DEFAULT_CORE;
  const assignments = {
    schema: assertIdentifier(core.assignments.schema ?? 'public', 'columnPolicy.core.assignments.schema'),
    table: assertIdentifier(core.assignments.table, 'columnPolicy.core.assignments.table'),
    userId: assertIdentifier(core.assignments.userId, 'columnPolicy.core.assignments.userId'),
    roleId: assertIdentifier(core.assignments.roleId, 'columnPolicy.core.assignments.roleId'),
    orgId: assertIdentifier(core.assignments.orgId, 'columnPolicy.core.assignments.orgId'),
    departmentId: assertIdentifier(
      core.assignments.departmentId,
      'columnPolicy.core.assignments.departmentId'
    ),
    // Optional: only validated and emitted when the mapping carries it.
    active:
      core.assignments.active === undefined
        ? undefined
        : assertIdentifier(core.assignments.active, 'columnPolicy.core.assignments.active'),
  };
  return { schema, policyTable, core: { assignments } };
}

/**
 * Generates SQL for the shared/base column-policy objects: the policy
 * storage table and the `zg_column_visible(...)` helper used to evaluate
 * column permissions against session identity.
 *
 * The returned SQL is intended for developer review and manual application;
 * it is never executed by the library.
 */
export function generateColumnPolicyBaseSql(opts: ColumnPolicyBaseSqlOptions = {}): RowPolicySqlResult {
  const { schema, policyTable, core } = resolveBaseOptions(opts);
  const session = resolveSession(opts.session);
  const q = quoteIdent;
  const l = quoteLiteral;

  const qualifiedTable = `${q(schema)}.${q(policyTable)}`;
  const a = core.assignments;
  const qualifiedAssignments = `${q(a.schema)}.${q(a.table)}`;

  const sql = `-- zap-grant column-level masking/write policies: shared/base objects (review and apply manually)
CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL,
  column_name text NOT NULL,
  role_id uuid NOT NULL,
  org_id uuid NULL,
  department_id uuid NULL,
  can_read boolean NOT NULL DEFAULT true,
  can_write boolean NOT NULL DEFAULT false
);

-- Backward-compatible evolution for deployments created before read/write split (D2).
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS can_read boolean NOT NULL DEFAULT true;
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS can_write boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS ${q(`${policyTable}_table_column_role_idx`)}
  ON ${qualifiedTable} (table_name, column_name, role_id);

-- Returns true if the given column of target_table is visible (read) to the
-- current session identity, based on stored column-policy rows. Fails closed.
-- Security/privileges: runs as INVOKER by default; callers evaluating the secured view
-- must be able to read the policy table and core assignment/role data referenced here.
-- Review/grant the minimum required privileges and ensure the app role cannot bypass
-- secured-view/base-table protections outside the intended threat model.
CREATE OR REPLACE FUNCTION ${q(schema)}.${q('zg_column_visible')}(
  target_table text,
  target_column text
) RETURNS boolean
LANGUAGE sql
STABLE
AS $fn$
  WITH ctx AS (
    SELECT
      NULLIF(current_setting(${l(session.userIdGuc)}, true), '') AS user_id_text,
      NULLIF(current_setting(${l(session.orgIdGuc)}, true), '') AS org_id_text
  ),
  ctx_uuid AS (
    SELECT
      CASE WHEN user_id_text ~* '^[0-9a-f-]{36}$' THEN user_id_text::uuid END AS user_id,
      CASE WHEN org_id_text ~* '^[0-9a-f-]{36}$' THEN org_id_text::uuid END AS org_id
    FROM ctx
  )
  SELECT EXISTS (
    SELECT 1
    FROM ${qualifiedTable} p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND p.column_name = target_column
      AND p.can_read
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1
        FROM ${qualifiedAssignments} a
        WHERE a.${q(a.userId)} = c.user_id
          AND a.${q(a.orgId)} = c.org_id
          AND a.${q(a.roleId)} = p.role_id
          AND (p.department_id IS NULL OR a.${q(a.departmentId)} = p.department_id)${a.active ? `\n          AND a.${q(a.active)}` : ''}
      )
  );
$fn$;

-- Returns true if the given column of target_table is writable (INSERT/UPDATE set, D3)
-- for the current session identity, based on stored column-policy rows. Fails closed.
-- Security/privileges: runs as INVOKER by default; callers evaluating write paths must be
-- able to read the policy table and core assignment/role data referenced here.
CREATE OR REPLACE FUNCTION ${q(schema)}.${q('zg_column_writable')}(
  target_table text,
  target_column text
) RETURNS boolean
LANGUAGE sql
STABLE
AS $fn$
  WITH ctx AS (
    SELECT
      NULLIF(current_setting(${l(session.userIdGuc)}, true), '') AS user_id_text,
      NULLIF(current_setting(${l(session.orgIdGuc)}, true), '') AS org_id_text
  ),
  ctx_uuid AS (
    SELECT
      CASE WHEN user_id_text ~* '^[0-9a-f-]{36}$' THEN user_id_text::uuid END AS user_id,
      CASE WHEN org_id_text ~* '^[0-9a-f-]{36}$' THEN org_id_text::uuid END AS org_id
    FROM ctx
  )
  SELECT EXISTS (
    SELECT 1
    FROM ${qualifiedTable} p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND p.column_name = target_column
      AND p.can_write
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1
        FROM ${qualifiedAssignments} a
        WHERE a.${q(a.userId)} = c.user_id
          AND a.${q(a.orgId)} = c.org_id
          AND a.${q(a.roleId)} = p.role_id
          AND (p.department_id IS NULL OR a.${q(a.departmentId)} = p.department_id)${a.active ? `\n          AND a.${q(a.active)}` : ''}
      )
  );
$fn$;

-- Created/updated metadata (see the zap-grant README): same two shared functions
-- generateRowPolicyBaseSql also emits (idempotent CREATE OR REPLACE, so
-- applying either or both generators' output, in either order, always leaves
-- exactly one correct copy of each) plus the audit columns/trigger for this
-- generator's own policy table.
${buildCurrentCallerIdFunctionSql(schema, session)}
${buildSetAuditColumnsFunctionSql(schema)}
${buildAuditColumnsAndTriggerSql(schema, policyTable)}`;

  return { sql };
}

export interface ColumnMaskViewSqlOptions {
  /** Schema of the protected table. Defaults to `public`. */
  schema?: string;
  /** Protected table name. */
  table: string;
  /** Every column of the table, in the order the view should list them. */
  columns: string[];
  /** Columns never masked regardless of role (e.g. primary/foreign keys). */
  exemptColumns?: string[];
  /** Name of the generated view. Defaults to `<table>_secured`. */
  viewName?: string;
  /**
   * Schema the generated view itself is created in. Defaults to `schema`
   * (the protected table's schema) — set this to put the view in a
   * different schema than the table it reads from (e.g. a separate,
   * more-restricted schema for masked views).
   */
  viewSchema?: string;
  /** Schema containing the shared column-policy objects. Defaults to `public`. */
  policySchema?: string;
  /** Name of the shared policy storage table. Defaults to `column_policies`. */
  policyTable?: string;
  /** Shared location config — see {@link ColumnPolicyLocation}. `policySchema`/`policyTable` above still win if also set. */
  location?: ColumnPolicyLocation;
  /** Session GUC names used by `zg_column_visible`. Reuses the row-policies shape. */
  session?: RowPolicySessionConfig;
}

/**
 * Generates `CREATE VIEW <table>_secured ...` SQL: every column in
 * `columns`, each one not listed in `exemptColumns` wrapped in a masking
 * expression backed by `zg_column_visible(...)`. The base table is never
 * modified.
 *
 * The returned SQL is intended for developer review and manual application;
 * it is never executed by the library.
 *
 * @remarks
 * **Rollout safety:** masking is default-deny — a column with zero matching
 * {@link createColumnPolicy} rows is `NULL` for every caller, not just
 * unmatched ones. If application code switches from querying the base table
 * to this view before policies are seeded, every non-exempt column goes
 * `NULL` for everyone at once. Seed column policies matching current
 * intended visibility *before* pointing app queries at the generated view.
 */
export function generateColumnMaskViewSql(opts: ColumnMaskViewSqlOptions): RowPolicySqlResult {
  const rawOpts = opts as ColumnMaskViewSqlOptions | undefined;
  if (rawOpts == null || typeof rawOpts.table !== 'string') {
    throw createConfigError('columnPolicy.view.table');
  }
  if (!Array.isArray(rawOpts.columns) || rawOpts.columns.length === 0) {
    throw createConfigError('columnPolicy.view.columns');
  }

  const schema = assertIdentifier(rawOpts.schema ?? 'public', 'columnPolicy.view.schema');
  const table = assertIdentifier(rawOpts.table, 'columnPolicy.view.table');
  const policySchema = assertIdentifier(
    rawOpts.policySchema ?? rawOpts.location?.schema ?? 'public',
    'columnPolicy.view.policySchema'
  );
  assertIdentifier(
    rawOpts.policyTable ?? rawOpts.location?.policyTable ?? 'column_policies',
    'columnPolicy.view.policyTable'
  );
  const viewName = assertIdentifier(rawOpts.viewName ?? `${table}_secured`, 'columnPolicy.view.viewName');
  const viewSchema = assertIdentifier(rawOpts.viewSchema ?? schema, 'columnPolicy.view.viewSchema');
  resolveSession(rawOpts.session);

  const columns = rawOpts.columns.map((c, i) =>
    assertIdentifier(c, `columnPolicy.view.columns[${String(i)}]`)
  );
  const exemptColumns = new Set(
    (rawOpts.exemptColumns ?? []).map((c, i) =>
      assertIdentifier(c, `columnPolicy.view.exemptColumns[${String(i)}]`)
    )
  );

  const q = quoteIdent;
  const l = quoteLiteral;
  const qualifiedTarget = `${q(schema)}.${q(table)}`;
  const qualifiedView = `${q(viewSchema)}.${q(viewName)}`;
  const qualifiedFn = `${q(policySchema)}.${q('zg_column_visible')}`;

  const selectList = columns
    .map((col) => {
      if (exemptColumns.has(col)) {
        return `  ${q(col)}`;
      }
      return `  CASE WHEN ${qualifiedFn}(${l(table)}, ${l(col)}) THEN ${q(col)} END AS ${q(col)}`;
    })
    .join(',\n');

  const sql = `-- zap-grant column-level masking: masked view for ${qualifiedTarget} (review and apply manually)
-- Base table is never modified; application code queries ${qualifiedView} instead.
CREATE OR REPLACE VIEW ${qualifiedView}
WITH (security_invoker = true) AS
SELECT
${selectList}
FROM ${qualifiedTarget};
`;

  return { sql };
}
