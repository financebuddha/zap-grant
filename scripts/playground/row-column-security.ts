import type { FakeDataset } from '../../test/fixtures/fake-adapter.js';
import { addAssignment, addRole, type Result } from './store.js';

/**
 * In-memory simulation of the three Postgres-level security features
 * (`specs/row-level-policies/`, `specs/column-level-security/`,
 * `specs/column-level-crud/`), for the playground only. Reimplements the
 * exact matching semantics the generated SQL uses — dimension wildcarding,
 * live role resolution via the shared `assignments` table, AND-within-a-
 * policy / OR-across-policies, default deny — so what you see here behaves
 * identically to a real database, just without one.
 */

export interface RowPolicy {
  id: string;
  tableName: string;
  roleId: string;
  orgId: string | null;
  departmentId: string | null;
  /** Column name -> allowed values. Every entry must match (AND); no entries = dimension-only match. */
  constraints: Record<string, (string | number | boolean | null)[]>;
}

export interface ColumnPolicy {
  id: string;
  tableName: string;
  columnName: string;
  roleId: string;
  orgId: string | null;
  departmentId: string | null;
  canRead: boolean;
  canWrite: boolean;
}

export type TableRow = Record<string, string | number | boolean | null>;

export interface SecurityDataset {
  /** table name -> exempt (never-masked) columns, e.g. primary/foreign keys. */
  exemptColumns: Record<string, string[]>;
  tables: Record<string, TableRow[]>;
  rowPolicies: RowPolicy[];
  columnPolicies: ColumnPolicy[];
}

export interface SecurityContext {
  userId: string;
  orgId: string;
}

function roleMatchesAssignment(
  data: FakeDataset,
  ctx: SecurityContext,
  roleId: string,
  departmentId: string | null
): boolean {
  return data.assignments.some(
    (a) =>
      a.userId === ctx.userId &&
      a.orgId === ctx.orgId &&
      a.roleId === roleId &&
      (departmentId === null || a.departmentId === departmentId)
  );
}

function dimensionsMatch(
  data: FakeDataset,
  ctx: SecurityContext,
  policy: { roleId: string; orgId: string | null; departmentId: string | null }
): boolean {
  if (policy.orgId !== null && policy.orgId !== ctx.orgId) return false;
  return roleMatchesAssignment(data, ctx, policy.roleId, policy.departmentId);
}

function rowSatisfiesConstraints(row: TableRow, constraints: RowPolicy['constraints']): boolean {
  return Object.entries(constraints).every(([col, allowed]) => allowed.includes(row[col] ?? null));
}

/** Mirrors `zg_row_visible`: a row is visible if any matching policy's constraints all pass. */
export function visibleRows(
  data: FakeDataset,
  security: SecurityDataset,
  ctx: SecurityContext,
  tableName: string
): TableRow[] {
  const rows = security.tables[tableName] ?? [];
  const policies = security.rowPolicies.filter((p) => p.tableName === tableName);
  return rows.filter((row) =>
    policies.some((p) => dimensionsMatch(data, ctx, p) && rowSatisfiesConstraints(row, p.constraints))
  );
}

/** Mirrors `zg_column_visible`: true if any matching column policy grants `canRead`. */
export function columnReadable(
  data: FakeDataset,
  security: SecurityDataset,
  ctx: SecurityContext,
  tableName: string,
  columnName: string
): boolean {
  return security.columnPolicies.some(
    (p) =>
      p.tableName === tableName && p.columnName === columnName && p.canRead && dimensionsMatch(data, ctx, p)
  );
}

/** Mirrors `zg_column_writable`. */
export function columnWritable(
  data: FakeDataset,
  security: SecurityDataset,
  ctx: SecurityContext,
  tableName: string,
  columnName: string
): boolean {
  return security.columnPolicies.some(
    (p) =>
      p.tableName === tableName && p.columnName === columnName && p.canWrite && dimensionsMatch(data, ctx, p)
  );
}

/** Mirrors `<table>_secured`: NULLs out every non-exempt column that isn't readable for `ctx`. */
export function maskedRow(
  data: FakeDataset,
  security: SecurityDataset,
  ctx: SecurityContext,
  tableName: string,
  row: TableRow
): TableRow {
  const exempt = new Set(security.exemptColumns[tableName] ?? []);
  const out: TableRow = {};
  for (const col of Object.keys(row)) {
    out[col] =
      exempt.has(col) || columnReadable(data, security, ctx, tableName, col) ? (row[col] ?? null) : null;
  }
  return out;
}

/** Row filtering (RLS) + column masking composed, exactly as `SELECT * FROM <table>_secured` would. */
export function querySecuredView(
  data: FakeDataset,
  security: SecurityDataset,
  ctx: SecurityContext,
  tableName: string
): TableRow[] {
  return visibleRows(data, security, ctx, tableName).map((row) =>
    maskedRow(data, security, ctx, tableName, row)
  );
}

export interface WriteCheckResult {
  ok: boolean;
  deniedColumns: string[];
}

/** Mirrors `assertColumnsWritable`: checks exactly the columns supplied, nothing else. */
export function checkColumnsWritable(
  data: FakeDataset,
  security: SecurityDataset,
  ctx: SecurityContext,
  tableName: string,
  columns: string[]
): WriteCheckResult {
  const deniedColumns = columns.filter((col) => !columnWritable(data, security, ctx, tableName, col));
  return { ok: deniedColumns.length === 0, deniedColumns };
}

// ---------- Admin-style CRUD (mirrors createRowPolicy/createColumnPolicy) ----------

export function addRowPolicy(security: SecurityDataset, policy: RowPolicy): Result<void, string> {
  if (security.rowPolicies.some((p) => p.id === policy.id)) {
    return { ok: false, error: `row policy already exists: ${policy.id}` };
  }
  security.rowPolicies.push(policy);
  return { ok: true, value: undefined };
}

export function removeRowPolicy(security: SecurityDataset, id: string): Result<void, string> {
  if (!security.rowPolicies.some((p) => p.id === id)) {
    return { ok: false, error: `unknown row policy: ${id}` };
  }
  security.rowPolicies = security.rowPolicies.filter((p) => p.id !== id);
  return { ok: true, value: undefined };
}

export function addColumnPolicy(security: SecurityDataset, policy: ColumnPolicy): Result<void, string> {
  if (security.columnPolicies.some((p) => p.id === policy.id)) {
    return { ok: false, error: `column policy already exists: ${policy.id}` };
  }
  security.columnPolicies.push(policy);
  return { ok: true, value: undefined };
}

export function removeColumnPolicy(security: SecurityDataset, id: string): Result<void, string> {
  if (!security.columnPolicies.some((p) => p.id === id)) {
    return { ok: false, error: `unknown column policy: ${id}` };
  }
  security.columnPolicies = security.columnPolicies.filter((p) => p.id !== id);
  return { ok: true, value: undefined };
}

// ---------- Seed data ----------

export const ORG_A = 'org-a';
export const ORG_B = 'org-b';
export const DEPT_MARKETING = 'dept-marketing-sec';
export const DEPT_FINANCE = 'dept-finance-sec';
export const ROLE_AGENT = 'role-agent';
export const ROLE_COMPLIANCE = 'role-compliance';
export const TABLE_PROCESSING_EMAILS = 'processing_emails';
export const TABLE_MARKETING_REPORTS = 'marketing_reports';

export const USER_AGENT_ORG_A = 'user-agent-org-a';
export const USER_AGENT_ORG_B = 'user-agent-org-b';
export const USER_COMPLIANCE = 'user-compliance';
export const USER_SALES_A = 'user-sales-a'; // in org A, no row/column policy at all — demonstrates default deny

/**
 * Seeds `data` (the same shared dataset the base check/enforce tab uses —
 * role resolution is a live join against these same `assignments`, exactly
 * like the real `zg_row_visible`/`zg_column_visible`) with the roles and
 * assignments the row/column security scenarios need, and returns a fresh
 * `SecurityDataset` covering every use case from
 * `docs/Row & Column Security Integration.md`:
 *
 * - UC2 (same role, different orgs, disjoint allowed values): `role-agent`
 *   in Org A only sees `lender_code = 'OrgAz_marketing_mis'` rows; in Org B,
 *   only `'OrgBz_marketing_mis'` — never the other org's.
 * - UC1 (dept-scoped row visibility): `marketing_reports` scoped by
 *   `department_id` alone, no column constraint.
 * - UC5 (PII column masking): `ssn` readable only by `role-compliance`.
 * - UC7 (write-permission check): `lender_code` writable only by
 *   `role-compliance`; `role-agent` can read it but not write it.
 * - UC8 (default deny): `user-sales-a` holds no row/column policy at all —
 *   every query returns nothing, every column stays masked.
 * - `role-compliance`'s policies are org-wildcarded (`orgId: null`) but
 *   still require a real assignment in the caller's *current* org to
 *   resolve — demonstrating that org-wildcarding a policy never skips live
 *   role resolution.
 */
export function seedSecurityDataset(data: FakeDataset): SecurityDataset {
  addRole(data, { id: ROLE_AGENT, name: 'agent', isAdmin: false });
  addRole(data, { id: ROLE_COMPLIANCE, name: 'compliance', isAdmin: false });

  addAssignment(data, {
    userId: USER_AGENT_ORG_A,
    roleId: ROLE_AGENT,
    orgId: ORG_A,
    departmentId: DEPT_MARKETING,
  });
  addAssignment(data, {
    userId: USER_AGENT_ORG_B,
    roleId: ROLE_AGENT,
    orgId: ORG_B,
    departmentId: DEPT_MARKETING,
  });
  addAssignment(data, { userId: USER_COMPLIANCE, roleId: ROLE_COMPLIANCE, orgId: ORG_A, departmentId: null });
  addAssignment(data, { userId: USER_SALES_A, roleId: ROLE_AGENT, orgId: ORG_A, departmentId: DEPT_FINANCE });

  const security: SecurityDataset = {
    exemptColumns: {
      [TABLE_PROCESSING_EMAILS]: ['id', 'org_id', 'department_id'],
      [TABLE_MARKETING_REPORTS]: ['id', 'department_id'],
    },
    tables: {
      [TABLE_PROCESSING_EMAILS]: [
        {
          id: 'pe-1',
          org_id: ORG_A,
          department_id: DEPT_MARKETING,
          lender_code: 'OrgAz_marketing_mis',
          ssn: '111-11-1111',
        },
        {
          id: 'pe-2',
          org_id: ORG_A,
          department_id: DEPT_MARKETING,
          lender_code: 'OrgAz_other_mis',
          ssn: '222-22-2222',
        },
        {
          id: 'pe-3',
          org_id: ORG_B,
          department_id: DEPT_MARKETING,
          lender_code: 'OrgBz_marketing_mis',
          ssn: '333-33-3333',
        },
        {
          id: 'pe-4',
          org_id: ORG_A,
          department_id: DEPT_FINANCE,
          lender_code: 'OrgAz_marketing_mis',
          ssn: '444-44-4444',
        },
      ],
      [TABLE_MARKETING_REPORTS]: [
        { id: 'mr-1', department_id: DEPT_MARKETING, headline: 'Q3 campaign results' },
        { id: 'mr-2', department_id: DEPT_FINANCE, headline: 'Q3 budget review' },
      ],
    },
    rowPolicies: [
      {
        // Dimensions gate WHO this applies to (role=agent, assigned in org A,
        // dept marketing); constraints gate WHICH ROWS — both are needed for
        // a true per-row filter, dimensions alone only scope the caller.
        id: 'rp-agent-org-a',
        tableName: TABLE_PROCESSING_EMAILS,
        roleId: ROLE_AGENT,
        orgId: ORG_A,
        departmentId: DEPT_MARKETING,
        constraints: { lender_code: ['OrgAz_marketing_mis'], department_id: [DEPT_MARKETING] },
      },
      {
        id: 'rp-agent-org-b',
        tableName: TABLE_PROCESSING_EMAILS,
        roleId: ROLE_AGENT,
        orgId: ORG_B,
        departmentId: DEPT_MARKETING,
        constraints: { lender_code: ['OrgBz_marketing_mis'], department_id: [DEPT_MARKETING] },
      },
      {
        // Org-wildcarded (orgId: null) and zero row constraints — compliance
        // sees every org's rows, unlike agent's per-org isolation above. Still
        // requires a real assignment in the CALLER's current org to resolve
        // (see USER_COMPLIANCE's seeded assignment, ORG_A only).
        id: 'rp-compliance-all',
        tableName: TABLE_PROCESSING_EMAILS,
        roleId: ROLE_COMPLIANCE,
        orgId: null,
        departmentId: null,
        constraints: {},
      },
      {
        // UC1: dept-scoped visibility — the department_id CONSTRAINT (not
        // just the dimension) is what actually filters rows by their own
        // department_id column.
        id: 'rp-marketing-dept',
        tableName: TABLE_MARKETING_REPORTS,
        roleId: ROLE_AGENT,
        orgId: null,
        departmentId: DEPT_MARKETING,
        constraints: { department_id: [DEPT_MARKETING] },
      },
    ],
    columnPolicies: [
      {
        id: 'cp-agent-lender-read',
        tableName: TABLE_PROCESSING_EMAILS,
        columnName: 'lender_code',
        roleId: ROLE_AGENT,
        orgId: null,
        departmentId: null,
        canRead: true,
        canWrite: false,
      },
      {
        id: 'cp-compliance-lender-write',
        tableName: TABLE_PROCESSING_EMAILS,
        columnName: 'lender_code',
        roleId: ROLE_COMPLIANCE,
        orgId: null,
        departmentId: null,
        canRead: true,
        canWrite: true,
      },
      {
        id: 'cp-compliance-ssn-read',
        tableName: TABLE_PROCESSING_EMAILS,
        columnName: 'ssn',
        roleId: ROLE_COMPLIANCE,
        orgId: null,
        departmentId: null,
        canRead: true,
        canWrite: false,
      },
    ],
  };

  return security;
}
