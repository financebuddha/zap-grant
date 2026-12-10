import { createConfigError } from '@/shared/errors.js';
import type {
  RowPolicyBaseSqlOptions,
  RowPolicySessionConfig,
  RowPolicySqlResult,
  RowPolicyTableSqlOptions,
} from '@/engine/row-policies/types.js';
import { DEFAULT_CORE, DEFAULT_SESSION } from '@/engine/row-policies/sql-defaults.js';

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
  // safe literal for use in generated SQL (GUC names, fixed strings)
  return `'${value.replace(/'/g, "''")}'`;
}

function resolveBaseOptions(opts: RowPolicyBaseSqlOptions = {}) {
  const schema = assertIdentifier(opts.schema ?? 'public', 'rowPolicy.base.schema');
  const policyTable = assertIdentifier(opts.policyTable ?? 'row_policies', 'rowPolicy.base.policyTable');
  const core = opts.core ?? DEFAULT_CORE;
  const assignments = {
    schema: assertIdentifier(core.assignments.schema ?? 'public', 'rowPolicy.core.assignments.schema'),
    table: assertIdentifier(core.assignments.table, 'rowPolicy.core.assignments.table'),
    userId: assertIdentifier(core.assignments.userId, 'rowPolicy.core.assignments.userId'),
    roleId: assertIdentifier(core.assignments.roleId, 'rowPolicy.core.assignments.roleId'),
    orgId: assertIdentifier(core.assignments.orgId, 'rowPolicy.core.assignments.orgId'),
    departmentId: assertIdentifier(core.assignments.departmentId, 'rowPolicy.core.assignments.departmentId'),
    // Optional: only validated and emitted when the mapping carries it.
    active:
      core.assignments.active === undefined
        ? undefined
        : assertIdentifier(core.assignments.active, 'rowPolicy.core.assignments.active'),
  };
  const roles = {
    schema: assertIdentifier(core.roles.schema ?? 'public', 'rowPolicy.core.roles.schema'),
    table: assertIdentifier(core.roles.table, 'rowPolicy.core.roles.table'),
    id: assertIdentifier(core.roles.id, 'rowPolicy.core.roles.id'),
  };
  return { schema, policyTable, core: { assignments, roles } };
}

function resolveSession(opts?: RowPolicySessionConfig): Required<RowPolicySessionConfig> {
  const session = { ...DEFAULT_SESSION, ...opts };
  // GUC names: allow dotted names like zapgrant.user_id (letters/digits/_ and single dots)
  const gucPattern = /^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z_][a-zA-Z0-9_]*)*$/;
  if (!gucPattern.test(session.userIdGuc)) throw createConfigError('rowPolicy.session.userIdGuc');
  if (!gucPattern.test(session.orgIdGuc)) throw createConfigError('rowPolicy.session.orgIdGuc');
  return session;
}

/**
 * Renders the `zg_current_caller_id()` helper function definition
 * (README, "Created/updated metadata"): reads the `userIdGuc` session GUC
 * `zg_row_visible` already reads, returning `NULL` for anything not
 * UUID-shaped (unset, empty, garbage) instead of throwing. Shared by every
 * table's audit columns' defaults and the `zg_set_audit_columns()` trigger
 * function — rendered identically (and idempotently, via `CREATE OR
 * REPLACE`) by both `generateRowPolicyBaseSql` and
 * `generateColumnPolicyBaseSql` so neither generator depends on the other
 * having run first.
 */
export function buildCurrentCallerIdFunctionSql(
  schema: string,
  session: Required<RowPolicySessionConfig>
): string {
  const q = quoteIdent;
  const l = quoteLiteral;
  return `CREATE OR REPLACE FUNCTION ${q(schema)}.${q('zg_current_caller_id')}() RETURNS uuid
LANGUAGE sql
STABLE
AS $fn$
  SELECT CASE
    WHEN current_setting(${l(session.userIdGuc)}, true) ~* '^[0-9a-f-]{36}$'
    THEN current_setting(${l(session.userIdGuc)}, true)::uuid
  END;
$fn$;
`;
}

/**
 * Renders the shared `zg_set_audit_columns()` `BEFORE UPDATE` trigger
 * function definition (README, "Created/updated metadata"): keeps
 * `created_at`/`created_by` immutable (reasserted from `OLD`, overriding
 * whatever the `UPDATE` statement itself supplied), and stamps
 * `updated_at`/`updated_by` with the current time/caller on every update.
 * Insert-time values are handled entirely by column defaults (see
 * {@link buildAuditColumnsAndTriggerSql}), not this trigger — `OLD` doesn't
 * exist on insert, so this function is wired to `BEFORE UPDATE` only.
 * Reused by every table's trigger — one function body, not one per table.
 */
export function buildSetAuditColumnsFunctionSql(schema: string): string {
  const q = quoteIdent;
  return `CREATE OR REPLACE FUNCTION ${q(schema)}.${q('zg_set_audit_columns')}() RETURNS trigger
LANGUAGE plpgsql
AS $fn$
BEGIN
  NEW.created_at := OLD.created_at;
  NEW.created_by := OLD.created_by;
  NEW.updated_at := now();
  NEW.updated_by := ${q(schema)}.${q('zg_current_caller_id')}();
  RETURN NEW;
END;
$fn$;
`;
}

/**
 * Renders the four audit columns (`created_at`/`updated_at`/`created_by`/
 * `updated_by`) and the `BEFORE UPDATE` trigger wiring them to
 * {@link buildSetAuditColumnsFunctionSql}, for one table
 * (README, "Created/updated metadata"). Used both for the two
 * manually-applied policy tables (`row_policies`/`column_policies`, via
 * this function) and hand-appended to the Drizzle-generated migration for
 * every Drizzle-managed table (core tables plus `role_parents`/
 * `module_field_catalog`).
 */
export function buildAuditColumnsAndTriggerSql(schema: string, table: string): string {
  const q = quoteIdent;
  const qualifiedTable = `${q(schema)}.${q(table)}`;
  return `ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now();
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "created_by" uuid DEFAULT ${q(schema)}.${q('zg_current_caller_id')}();
ALTER TABLE ${qualifiedTable} ADD COLUMN IF NOT EXISTS "updated_by" uuid DEFAULT ${q(schema)}.${q('zg_current_caller_id')}();

DROP TRIGGER IF EXISTS ${q('zg_audit_columns')} ON ${qualifiedTable};
CREATE TRIGGER ${q('zg_audit_columns')}
  BEFORE UPDATE ON ${qualifiedTable}
  FOR EACH ROW EXECUTE FUNCTION ${q(schema)}.${q('zg_set_audit_columns')}();
`;
}

/**
 * Generates SQL for shared/base row-policy objects: the policy storage table and
 * helper functions used to evaluate policies against session identity.
 *
 * The returned SQL is intended for developer review and manual application; it is
 * never executed by the library.
 */
export function generateRowPolicyBaseSql(opts: RowPolicyBaseSqlOptions = {}): RowPolicySqlResult {
  const { schema, policyTable, core } = resolveBaseOptions(opts);
  const session = resolveSession(opts.session);
  const q = quoteIdent;
  const l = quoteLiteral;

  const qualifiedTable = `${q(schema)}.${q(policyTable)}`;
  const a = core.assignments;
  const qualifiedAssignments = `${q(a.schema)}.${q(a.table)}`;
  const sql = `-- zap-grant row-level policies: shared/base objects (review and apply manually)
CREATE TABLE IF NOT EXISTS ${qualifiedTable} (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  table_name text NOT NULL,
  role_id uuid NOT NULL,
  org_id uuid NULL,
  department_id uuid NULL,
  constraints jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS ${q(`${policyTable}_table_role_idx`)}
  ON ${qualifiedTable} (table_name, role_id);

-- Returns true if a row (as jsonb) is visible to the current session identity
-- for the given target table, based on stored policy rows. Fails closed.
-- Security/privileges: runs as INVOKER by default; callers evaluating RLS must be able to
-- read the policy table and core assignment/role data referenced here. Review/grant the
-- minimum required privileges and ensure the app role cannot bypass RLS or base-table access.
CREATE OR REPLACE FUNCTION ${q(schema)}.${q('zg_row_visible')}(
  target_table text,
  row_data jsonb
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
  ),
  matching AS (
    SELECT p.constraints
    FROM ${qualifiedTable} p
    JOIN ctx_uuid c ON c.user_id IS NOT NULL AND c.org_id IS NOT NULL
    WHERE p.table_name = target_table
      AND (p.org_id IS NULL OR p.org_id = c.org_id)
      AND EXISTS (
        SELECT 1
        FROM ${qualifiedAssignments} a
        WHERE a.${q(a.userId)} = c.user_id
          AND a.${q(a.orgId)} = c.org_id
          AND a.${q(a.roleId)} = p.role_id
          AND (p.department_id IS NULL OR a.${q(a.departmentId)} = p.department_id)${a.active ? `\n          AND a.${q(a.active)}` : ''}
      )
  )
  SELECT EXISTS (
    SELECT 1
    FROM matching m
    WHERE NOT EXISTS (
      -- for each constrained column, row value must be in allowed values
      SELECT 1
      FROM jsonb_each(m.constraints) AS c(col, allowed)
      -- A constraint on a column the row does not have is a violation, never skipped:
      -- without the key test and COALESCE, (row_data -> c.col) is NULL and the whole
      -- NOT (...) is NULL, which this WHERE would read as "no violation" (fail-open).
      WHERE NOT COALESCE(
        jsonb_typeof(allowed) = 'array'
        AND row_data ? c.col
        AND (row_data -> c.col) IN (
          SELECT value FROM jsonb_array_elements(allowed) AS value
        ),
        false
      )
    )
  );
$fn$;

-- Created/updated metadata (see the zap-grant README): same two shared functions
-- generateColumnPolicyBaseSql also emits (idempotent CREATE OR REPLACE, so
-- applying either or both generators' output, in either order, always leaves
-- exactly one correct copy of each) plus the audit columns/trigger for this
-- generator's own policy table.
${buildCurrentCallerIdFunctionSql(schema, session)}
${buildSetAuditColumnsFunctionSql(schema)}
${buildAuditColumnsAndTriggerSql(schema, policyTable)}`;

  return { sql };
}

/**
 * Generates per-table SQL to enable RLS and create a generic policy — covering
 * `SELECT`/`INSERT`/`UPDATE`/`DELETE` — that delegates both read visibility and
 * write eligibility to stored row-policy data and session identity.
 *
 * The returned SQL is intended for developer review and manual application; it is
 * never executed by the library.
 *
 * @remarks
 * **Rollout safety:** this is a default-deny system. The moment the generated
 * SQL is applied to a table that already has live traffic, every caller with
 * no matching {@link createRowPolicy} row becomes unable to see, insert,
 * update, or delete any row in that table — instantly, for everyone, until
 * policies are seeded. Seed row policies matching your current intended
 * access *before* applying this SQL in production; this library does not
 * (and structurally cannot) prevent the ordering mistake for you.
 *
 * **Role separation is required, not optional.** This generated SQL uses
 * plain `ENABLE ROW LEVEL SECURITY` — deliberately never `FORCE` — because
 * Postgres never subjects a table's owner, or a `BYPASSRLS`/superuser role,
 * to row-level security regardless of `FORCE`. If your application's own
 * database connection uses the same role that owns this table (the common
 * default for a single-role setup), none of these policies will have any
 * effect on your app's queries — `SELECT`/`INSERT`/`UPDATE`/`DELETE` will
 * all silently bypass them. Before applying this SQL, provision a
 * dedicated, non-owner Postgres role for your application's runtime
 * connection pool (`CREATE ROLE app_user; GRANT SELECT, INSERT, UPDATE,
 * DELETE ON <table> TO app_user;`), and point only that connection at it.
 * Every other system touching this database — pgAdmin, migrations, cron
 * jobs, data-export tools — keeps using whatever role it already does,
 * completely unaffected, with no code change required: Postgres's
 * owner/superuser exemption is exactly what this design relies on for every
 * caller except the app itself.
 */
export function generateRowPolicyTableSql(opts: RowPolicyTableSqlOptions): RowPolicySqlResult {
  const rawOpts = opts as RowPolicyTableSqlOptions | undefined;
  if (rawOpts == null || typeof rawOpts.table !== 'string') {
    throw createConfigError('rowPolicy.table.table');
  }
  const schema = assertIdentifier(rawOpts.schema ?? 'public', 'rowPolicy.table.schema');
  const table = assertIdentifier(rawOpts.table, 'rowPolicy.table.table');
  const policySchema = assertIdentifier(rawOpts.policySchema ?? 'public', 'rowPolicy.table.policySchema');
  assertIdentifier(rawOpts.policyTable ?? 'row_policies', 'rowPolicy.table.policyTable');
  const policyName = assertIdentifier(rawOpts.policyName ?? 'zg_row_access', 'rowPolicy.table.policyName');
  // Validate session options for API consistency even if per-table SQL does not embed GUC names.
  resolveSession(rawOpts.session);

  const q = quoteIdent;
  const l = quoteLiteral;
  const qualifiedTarget = `${q(schema)}.${q(table)}`;
  const qualifiedFn = `${q(policySchema)}.${q('zg_row_visible')}`;

  const sql = `-- zap-grant row-level policies: enable RLS for ${qualifiedTarget} (review and apply manually)
-- Role separation required: this uses ENABLE, not FORCE — see this function's
-- TSDoc for why your app's connection must use a dedicated, non-owner role.
ALTER TABLE ${qualifiedTarget} ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS ${q(policyName)} ON ${qualifiedTarget};
CREATE POLICY ${q(policyName)} ON ${qualifiedTarget}
  FOR ALL
  USING (${qualifiedFn}(${l(table)}, to_jsonb(${q(table)}.*)))
  WITH CHECK (${qualifiedFn}(${l(table)}, to_jsonb(${q(table)}.*)));
`;

  return { sql };
}
