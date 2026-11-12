import type { FakeDataset } from '../../test/fixtures/fake-adapter.js';
import type { Result } from './store.js';

/**
 * In-memory simulation of row-level policies, column-level masking, and
 * the module field catalog (`specs/row-level-policies/`,
 * `specs/column-level-security/`, `specs/module-field-catalog/`), for the
 * playground only. Reimplements the exact matching semantics the real
 * generated SQL/admin functions use — dimension wildcarding, live role
 * resolution via the shared `assignments` table, default deny, and
 * module→table/column resolution via a catalog — so what you build here
 * behaves identically to the real library, just without a database.
 *
 * Two fixed, generic data tables back every module's fields — you don't
 * define tables/rows yourself (that's schema, out of scope here); you only
 * ever work in terms of modules and field names, exactly like the real
 * `grantModuleColumnAccess`/`grantModuleRowConstraint`/`grantModuleScope`.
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
  exemptColumns: Record<string, string[]>;
  tables: Record<string, TableRow[]>;
  rowPolicies: RowPolicy[];
  columnPolicies: ColumnPolicy[];
}

export interface SecurityContext {
  userId: string;
  orgId: string;
}

// ---------- Fixed generic data tables (not user-configurable — the catalog maps fields onto these) ----------

export const TABLE_ONE = 'table_one';
export const TABLE_TWO = 'table_two';

export function createSecurityDataset(): SecurityDataset {
  return {
    exemptColumns: {
      [TABLE_ONE]: ['id', 'org_id', 'department_id'],
      [TABLE_TWO]: ['id', 'org_id', 'department_id'],
    },
    tables: {
      [TABLE_ONE]: [],
      [TABLE_TWO]: [],
    },
    rowPolicies: [],
    columnPolicies: [],
  };
}

/** Seeds the two fixed tables with a few generic rows spanning two orgs/departments, for a chosen (org, department) pair. */
export function seedGenericRows(
  security: SecurityDataset,
  rows: { tableName: string; row: TableRow }[]
): void {
  for (const { tableName, row } of rows) {
    (security.tables[tableName] ??= []).push(row);
  }
}

// ---------- Low-level matching (internal) ----------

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

/** Mirrors `zg_row_visible`. */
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

/** Mirrors `zg_column_visible`. */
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

// ---------- Admin-style CRUD on raw table/column policies (mirrors createRowPolicy/createColumnPolicy) ----------

let policyCounter = 0;
function nextPolicyId(prefix: string): string {
  policyCounter += 1;
  return `${prefix}-${String(policyCounter)}`;
}

function addRowPolicy(security: SecurityDataset, policy: RowPolicy): void {
  security.rowPolicies.push(policy);
}

export function removeRowPolicy(security: SecurityDataset, id: string): Result<void, string> {
  if (!security.rowPolicies.some((p) => p.id === id)) {
    return { ok: false, error: `unknown row policy: ${id}` };
  }
  security.rowPolicies = security.rowPolicies.filter((p) => p.id !== id);
  return { ok: true, value: undefined };
}

function addColumnPolicy(security: SecurityDataset, policy: ColumnPolicy): void {
  security.columnPolicies.push(policy);
}

export function removeColumnPolicy(security: SecurityDataset, id: string): Result<void, string> {
  if (!security.columnPolicies.some((p) => p.id === id)) {
    return { ok: false, error: `unknown column policy: ${id}` };
  }
  security.columnPolicies = security.columnPolicies.filter((p) => p.id !== id);
  return { ok: true, value: undefined };
}

// ---------- Module field catalog (mirrors specs/module-field-catalog/) ----------

export interface CatalogEntry {
  id: string;
  moduleKey: string;
  fieldKey: string;
  tableName: string;
  columnName: string;
}

export interface Catalog {
  entries: CatalogEntry[];
}

export function createCatalog(): Catalog {
  return { entries: [] };
}

export function addCatalogEntry(
  catalog: Catalog,
  entry: Omit<CatalogEntry, 'id'>
): Result<CatalogEntry, string> {
  if (catalog.entries.some((e) => e.moduleKey === entry.moduleKey && e.fieldKey === entry.fieldKey)) {
    return { ok: false, error: `field already registered: ${entry.moduleKey}.${entry.fieldKey}` };
  }
  const created: CatalogEntry = { id: nextPolicyId('cat'), ...entry };
  catalog.entries.push(created);
  return { ok: true, value: created };
}

export function removeCatalogEntry(catalog: Catalog, id: string): Result<void, string> {
  if (!catalog.entries.some((e) => e.id === id)) {
    return { ok: false, error: `unknown catalog entry: ${id}` };
  }
  catalog.entries = catalog.entries.filter((e) => e.id !== id);
  return { ok: true, value: undefined };
}

function resolveCatalogField(
  catalog: Catalog,
  moduleKey: string,
  fieldKey: string
): Result<{ tableName: string; columnName: string }, string> {
  const entry = catalog.entries.find((e) => e.moduleKey === moduleKey && e.fieldKey === fieldKey);
  if (!entry) return { ok: false, error: `field not registered: ${moduleKey}.${fieldKey}` };
  return { ok: true, value: { tableName: entry.tableName, columnName: entry.columnName } };
}

export function tablesForModule(catalog: Catalog, moduleKey: string): string[] {
  return Array.from(
    new Set(catalog.entries.filter((e) => e.moduleKey === moduleKey).map((e) => e.tableName))
  );
}

export function fieldsForModule(catalog: Catalog, moduleKey: string): CatalogEntry[] {
  return catalog.entries.filter((e) => e.moduleKey === moduleKey);
}

// ---------- Catalog-aware admin functions (mirror grantModule{ColumnAccess,RowConstraint,Scope}) ----------

export interface GrantModuleColumnAccessInput {
  moduleKey: string;
  fieldKey: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
  canRead?: boolean;
  canWrite?: boolean;
}

export function grantModuleColumnAccess(
  catalog: Catalog,
  security: SecurityDataset,
  input: GrantModuleColumnAccessInput
): Result<ColumnPolicy, string> {
  const resolved = resolveCatalogField(catalog, input.moduleKey, input.fieldKey);
  if (!resolved.ok) return resolved;
  const policy: ColumnPolicy = {
    id: nextPolicyId('cp'),
    tableName: resolved.value.tableName,
    columnName: resolved.value.columnName,
    roleId: input.roleId,
    orgId: input.orgId ?? null,
    departmentId: input.departmentId ?? null,
    canRead: input.canRead ?? true,
    canWrite: input.canWrite ?? false,
  };
  addColumnPolicy(security, policy);
  return { ok: true, value: policy };
}

export interface GrantModuleRowConstraintInput {
  moduleKey: string;
  fields: { fieldKey: string; allowedValues: (string | number | boolean | null)[] }[];
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

export function grantModuleRowConstraint(
  catalog: Catalog,
  security: SecurityDataset,
  input: GrantModuleRowConstraintInput
): Result<RowPolicy, string> {
  if (input.fields.length === 0) return { ok: false, error: 'at least one field is required' };
  const resolvedFields: {
    columnName: string;
    tableName: string;
    allowedValues: RowPolicy['constraints'][string];
  }[] = [];
  for (const f of input.fields) {
    const resolved = resolveCatalogField(catalog, input.moduleKey, f.fieldKey);
    if (!resolved.ok) return resolved;
    resolvedFields.push({ ...resolved.value, allowedValues: f.allowedValues });
  }
  const tableNames = new Set(resolvedFields.map((f) => f.tableName));
  if (tableNames.size > 1) {
    return { ok: false, error: `fields resolve to different tables: ${[...tableNames].join(', ')}` };
  }
  const [tableName] = tableNames;
  if (!tableName) return { ok: false, error: 'no table resolved' };
  const constraints: RowPolicy['constraints'] = {};
  for (const f of resolvedFields) constraints[f.columnName] = f.allowedValues;
  const policy: RowPolicy = {
    id: nextPolicyId('rp'),
    tableName,
    roleId: input.roleId,
    orgId: input.orgId ?? null,
    departmentId: input.departmentId ?? null,
    constraints,
  };
  addRowPolicy(security, policy);
  return { ok: true, value: policy };
}

export interface GrantModuleScopeInput {
  moduleKey: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

export function grantModuleScope(
  catalog: Catalog,
  security: SecurityDataset,
  input: GrantModuleScopeInput
): RowPolicy[] {
  const created: RowPolicy[] = [];
  for (const tableName of tablesForModule(catalog, input.moduleKey)) {
    const policy: RowPolicy = {
      id: nextPolicyId('rp'),
      tableName,
      roleId: input.roleId,
      orgId: input.orgId ?? null,
      departmentId: input.departmentId ?? null,
      constraints: {},
    };
    addRowPolicy(security, policy);
    created.push(policy);
  }
  return created;
}

// ---------- The one thing the user actually runs: pick a user + module, see what happened ----------

export interface ModuleAccessStep {
  label: string;
  detail: string;
  ok: boolean;
}

export interface ModuleAccessTableResult {
  tableName: string;
  fields: string[];
  records: Record<string, string | number | boolean | null>[];
}

export interface ModuleAccessResult {
  steps: ModuleAccessStep[];
  denied: boolean;
  tables: ModuleAccessTableResult[];
}

/**
 * The single entry point the playground's "Run" view calls: given a user
 * acting in an org, and a module, walks the real pipeline end to end —
 * resolve identity, check the grant, look up the module's catalog, apply
 * row/column policies per table — and returns a short, linear log of what
 * happened plus the actual resulting data, reshaped into the module's own
 * field vocabulary (never raw table/column names).
 */
export function runModuleAccess(
  data: FakeDataset,
  security: SecurityDataset,
  catalog: Catalog,
  input: { userId: string; orgId: string; moduleKey: string }
): ModuleAccessResult {
  const steps: ModuleAccessStep[] = [];
  const ctx: SecurityContext = { userId: input.userId, orgId: input.orgId };

  // Step 1: resolve identity.
  const assignments = data.assignments.filter((a) => a.userId === ctx.userId && a.orgId === ctx.orgId);
  if (assignments.length === 0) {
    steps.push({
      label: 'Resolve identity',
      detail: `no assignment found for ${ctx.userId} in ${ctx.orgId}`,
      ok: false,
    });
    return { steps, denied: true, tables: [] };
  }
  steps.push({
    label: 'Resolve identity',
    detail: assignments.map((a) => `role='${a.roleId}', dept=${a.departmentId ?? 'whole org'}`).join('; '),
    ok: true,
  });

  // Step 2: grant check for this module.
  const grantedActions = new Set<string>();
  let wholeOrgAdmin = false;
  for (const a of assignments) {
    const role = data.roles.find((r) => r.id === a.roleId);
    if (role?.isAdmin && a.departmentId === null) {
      wholeOrgAdmin = true;
      continue;
    }
    const grant = data.grants.find(
      (g) => g.roleId === a.roleId && g.departmentId === a.departmentId && g.moduleKey === input.moduleKey
    );
    if (grant) for (const action of grant.actions) grantedActions.add(action);
  }
  if (!wholeOrgAdmin && grantedActions.size === 0) {
    steps.push({
      label: 'Grant check',
      detail: `no grant for module '${input.moduleKey}' matches this role/department`,
      ok: false,
    });
    return { steps, denied: true, tables: [] };
  }
  steps.push({
    label: 'Grant check',
    detail: wholeOrgAdmin
      ? 'whole-org admin — full access to every module'
      : `allowed actions for '${input.moduleKey}': ${[...grantedActions].join(', ')}`,
    ok: true,
  });

  // Step 3: catalog lookup.
  const tables = tablesForModule(catalog, input.moduleKey);
  if (tables.length === 0) {
    steps.push({
      label: 'Module field catalog',
      detail: `no fields registered for module '${input.moduleKey}' — nothing to show`,
      ok: false,
    });
    return { steps, denied: false, tables: [] };
  }
  steps.push({
    label: 'Module field catalog',
    detail: `'${input.moduleKey}' maps to ${String(tables.length)} table(s): ${tables.join(', ')}`,
    ok: true,
  });

  // Step 4 + 5: per table, row visibility; per field, column read access.
  const resultTables: ModuleAccessTableResult[] = [];
  for (const tableName of tables) {
    const rows = visibleRows(data, security, ctx, tableName);
    steps.push({
      label: `Row policy — ${tableName}`,
      detail: `${String(rows.length)} of ${String((security.tables[tableName] ?? []).length)} row(s) visible`,
      ok: rows.length > 0,
    });

    const fields = fieldsForModule(catalog, input.moduleKey).filter((f) => f.tableName === tableName);
    const exempt = new Set(security.exemptColumns[tableName] ?? []);
    for (const field of fields) {
      const readable =
        exempt.has(field.columnName) || columnReadable(data, security, ctx, tableName, field.columnName);
      steps.push({
        label: `Column policy — ${field.fieldKey}`,
        detail: readable
          ? `readable (${tableName}.${field.columnName})`
          : 'masked — no column policy grants read',
        ok: readable,
      });
    }

    const records = rows.map((row) => {
      const record: Record<string, string | number | boolean | null> = {};
      for (const field of fields) {
        const readable =
          exempt.has(field.columnName) || columnReadable(data, security, ctx, tableName, field.columnName);
        record[field.fieldKey] = readable ? (row[field.columnName] ?? null) : null;
      }
      return record;
    });
    resultTables.push({ tableName, fields: fields.map((f) => f.fieldKey), records });
  }

  return { steps, denied: false, tables: resultTables };
}
