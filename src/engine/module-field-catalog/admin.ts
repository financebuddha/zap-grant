import { createConfigError } from '@/shared/errors.js';
import type { ModuleFieldCatalog } from '@/engine/module-field-catalog/catalog.js';
import type { ColumnPolicy, ColumnPolicyRepository } from '@/engine/column-policies/policy-types.js';
import type {
  RowPolicy,
  RowPolicyConstraintValue,
  RowPolicyRepository,
} from '@/engine/row-policies/policy-types.js';

export interface GrantModuleColumnAccessInput {
  moduleKey: string;
  fieldKey: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
  /** Defaults to true, same as {@link ColumnPolicyRepository}'s own default. */
  canRead?: boolean;
  /** Defaults to false, same as {@link ColumnPolicyRepository}'s own default. */
  canWrite?: boolean;
}

/**
 * Grants column-level access to a named field for a role, resolving
 * `fieldKey` via `catalog` and delegating to `repo.createPolicy` with the
 * real `tableName`/`columnName` — the caller never supplies either.
 *
 * @throws {ConfigError} if `fieldKey` is not registered under `moduleKey`.
 * @example
 * await grantModuleColumnAccess(catalog, columnPolicyRepo, {
 *   moduleKey: 'email_management', fieldKey: 'age', roleId, orgId, canRead: true,
 * });
 */
export async function grantModuleColumnAccess(
  catalog: ModuleFieldCatalog,
  repo: ColumnPolicyRepository,
  input: GrantModuleColumnAccessInput
): Promise<ColumnPolicy> {
  const { tableName, columnName } = catalog.resolve(input.moduleKey, input.fieldKey);
  return repo.createPolicy({
    tableName,
    columnName,
    roleId: input.roleId,
    orgId: input.orgId,
    departmentId: input.departmentId,
    canRead: input.canRead,
    canWrite: input.canWrite,
  });
}

export interface GrantModuleRowConstraintInput {
  moduleKey: string;
  /** Every field here must resolve to the same table. */
  fields: { fieldKey: string; allowedValues: RowPolicyConstraintValue[] }[];
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

/**
 * Creates a row policy constraining visibility by one or more named
 * fields' values, resolving each `fieldKey` via `catalog`.
 *
 * @throws {ConfigError} if any `fieldKey` is not registered under
 *   `moduleKey`, or if the supplied fields resolve to more than one table.
 * @example
 * await grantModuleRowConstraint(catalog, rowPolicyRepo, {
 *   moduleKey: 'processing', fields: [{ fieldKey: 'lenderCode', allowedValues: ['X'] }], roleId, orgId,
 * });
 */
export async function grantModuleRowConstraint(
  catalog: ModuleFieldCatalog,
  repo: RowPolicyRepository,
  input: GrantModuleRowConstraintInput
): Promise<RowPolicy> {
  if (input.fields.length === 0) {
    throw createConfigError(`moduleFieldCatalog.rowConstraint.fields:${input.moduleKey}`);
  }

  const resolved = input.fields.map((f) => ({
    fieldKey: f.fieldKey,
    allowedValues: f.allowedValues,
    location: catalog.resolve(input.moduleKey, f.fieldKey),
  }));

  const tableNames = new Set(resolved.map((r) => r.location.tableName));
  if (tableNames.size > 1) {
    throw createConfigError(
      `moduleFieldCatalog.rowConstraint.crossTable:${input.moduleKey}:${[...tableNames].join(',')}`
    );
  }
  const [tableName] = tableNames;
  if (!tableName) {
    throw createConfigError(`moduleFieldCatalog.rowConstraint.fields:${input.moduleKey}`);
  }

  const constraints: Record<string, RowPolicyConstraintValue[]> = {};
  for (const r of resolved) {
    constraints[r.location.columnName] = r.allowedValues;
  }

  return repo.createPolicy({
    tableName,
    roleId: input.roleId,
    orgId: input.orgId,
    departmentId: input.departmentId,
    constraints,
  });
}

export interface GrantModuleScopeInput {
  moduleKey: string;
  roleId: string;
  orgId?: string | null;
  departmentId?: string | null;
}

/**
 * Scopes a role to an org/department across an entire module in one call:
 * creates one dimension-only row policy (no value constraints) per
 * distinct table the module's catalog entries reference.
 *
 * The returned `RowPolicy[]` (and the `tableName` each one carries) is
 * developer-facing — plain internal application code. It must not be
 * forwarded verbatim to an admin-facing response; this library has no
 * HTTP layer of its own to enforce that boundary.
 */
export async function grantModuleScope(
  catalog: ModuleFieldCatalog,
  repo: RowPolicyRepository,
  input: GrantModuleScopeInput
): Promise<RowPolicy[]> {
  const tableNames = catalog.tablesForModule(input.moduleKey);
  const created: RowPolicy[] = [];
  for (const tableName of tableNames) {
    created.push(
      await repo.createPolicy({
        tableName,
        roleId: input.roleId,
        orgId: input.orgId,
        departmentId: input.departmentId,
        constraints: {},
      })
    );
  }
  return created;
}
