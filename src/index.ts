export * from '@/shared/types.js';
export * from '@/shared/errors.js';
export * from '@/engine/types.js';
export * from '@/engine/schema-mapping.js'; // includes loadSchemaMappingFromFile
export type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
/**
 * `AdminRepository` and its row types are defined here, but Postgres
 * implementations (`createPgAdminRepository`, `createPgAdapter`,
 * `createPgRowPolicyRepository`, `createPgColumnPolicyRepository`, `createPgUserRowPolicyRepository`,
 * `createPgModuleFieldCatalogRepository`) are NOT exported from this root
 * entry point — import them from `zap-grant/adapters/backends/pg`.
 */
export type {
  AdminAssignment,
  AdminDepartment,
  AdminGrant,
  AdminModule,
  AdminOrg,
  AdminRepository,
  AdminRole,
  AdminUser,
  ExtraValues,
  ListOptions,
  ListOrderBy,
} from '@/engine/admin-repository.js';
export { AUDIT_COLUMNS } from '@/engine/admin-repository.js';
export { check } from '@/engine/check.js';
export { explain } from '@/engine/explain.js';
export { scopeWhere } from '@/engine/scope.js';
export * from '@/enforce/types.js';
export { enforce } from '@/enforce/enforce.js';
export {
  addRoleParent,
  assignRole,
  copyAssignments,
  listRoleAncestors,
  listRoleParents,
  removeGrant,
  removeRoleParent,
  revokeRole,
  setAssignmentActive,
  setGrantActive,
  setGrants,
  setUserAssignmentsActive,
  syncUsers,
  updateDepartment,
  updateRole,
} from '@/admin/admin.js';
export type { ExternalUser } from '@/admin/admin.js';
export type {
  AddRoleParentInput,
  AssignRoleInput,
  CopyAssignmentsInput,
  RemoveGrantInput,
  RemoveRoleParentInput,
  RevokeRoleInput,
  SetAssignmentActiveInput,
  SetGrantActiveInput,
  SetGrantsInput,
  SetUserAssignmentsActiveInput,
  UpdateDepartmentInput,
  UpdateRoleInput,
} from '@/admin/types.js';

// Row-level policies (Postgres RLS), experimental / in-progress API
export { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
export {
  createRowPolicy,
  deleteRowPolicy,
  getRowPolicy,
  listRowPolicies,
  updateRowPolicy,
} from '@/engine/row-policies/admin.js';
export {
  setCallerIdentity,
  setRowPolicyIdentity,
  withCallerTransaction,
  withRowPolicyIdentity,
} from '@/engine/row-policies/session.js';
export { createIdentityAwarePool, withCallerIdentity } from '@/engine/row-policies/async-pool.js';
export type { IdentityAwarePoolOptions } from '@/engine/row-policies/async-pool.js';
export type {
  RowPolicyBaseSqlOptions,
  RowPolicyCoreMapping,
  RowPolicySessionConfig,
  RowPolicySqlResult,
  RowPolicyTableSqlOptions,
} from '@/engine/row-policies/types.js';
export type {
  CreateRowPolicyInput,
  ListRowPoliciesFilter,
  RowPolicy,
  RowPolicyConstraintValue,
  RowPolicyConstraints,
  RowPolicyRepository,
  RowPolicyStoreOptions,
  UpdateRowPolicyInput,
} from '@/engine/row-policies/policy-types.js';
export type {
  CallerIdentity,
  RowPolicyIdentity,
  PgExecutor,
  PgPoolLike,
} from '@/engine/row-policies/session.js';
export { toRowPolicyCoreMapping } from '@/engine/row-policies/schema-mapping-bridge.js';
export type { ToRowPolicyCoreMappingOptions } from '@/engine/row-policies/schema-mapping-bridge.js';

// Column-level masking (Postgres secured view), experimental / in-progress API
export { generateColumnPolicyBaseSql, generateColumnMaskViewSql } from '@/engine/column-policies/sql.js';
export {
  createColumnPolicy,
  deleteColumnPolicy,
  getColumnPolicy,
  listColumnPolicies,
  updateColumnPolicy,
} from '@/engine/column-policies/admin.js';
export { assertColumnsWritable } from '@/engine/column-policies/write-guard.js';
export type {
  ColumnMaskViewSqlOptions,
  ColumnPolicyBaseSqlOptions,
  ColumnPolicyLocation,
} from '@/engine/column-policies/sql.js';
export type {
  AssertColumnsWritableOptions,
  WritableQueryExecutor,
} from '@/engine/column-policies/write-guard.js';
export type {
  ColumnPolicy,
  ColumnPolicyRepository,
  ColumnPolicyStoreOptions,
  CreateColumnPolicyInput,
  ListColumnPoliciesFilter,
  UpdateColumnPolicyInput,
} from '@/engine/column-policies/policy-types.js';

// Module field catalog (bridges modules to row-level policies/column masking)
export { generateModuleFieldCatalogBaseSql } from '@/engine/module-field-catalog/sql.js';
export type { ModuleFieldCatalogBaseSqlOptions } from '@/engine/module-field-catalog/sql.js';
export { createModuleFieldCatalog, loadModuleFieldCatalog } from '@/engine/module-field-catalog/catalog.js';
export type {
  ModuleFieldCatalog,
  ModuleFieldCatalogEntry,
  ModuleFieldLocation,
} from '@/engine/module-field-catalog/catalog.js';
export {
  grantModuleColumnAccess,
  grantModuleRowConstraint,
  grantModuleScope,
} from '@/engine/module-field-catalog/admin.js';
export type {
  GrantModuleColumnAccessInput,
  GrantModuleRowConstraintInput,
  GrantModuleScopeInput,
} from '@/engine/module-field-catalog/admin.js';
export {
  createModuleFieldCatalogEntry,
  updateModuleFieldCatalogEntry,
  deleteModuleFieldCatalogEntry,
  listModuleFieldCatalogEntries,
  getModuleFieldCatalogEntry,
} from '@/engine/module-field-catalog/catalog-admin.js';
export type {
  PersistedModuleFieldCatalogEntry,
  CreateModuleFieldCatalogEntryInput,
  UpdateModuleFieldCatalogEntryInput,
  ListModuleFieldCatalogEntriesFilter,
  ModuleFieldCatalogRepository,
  ModuleFieldCatalogStoreOptions,
} from '@/engine/module-field-catalog/policy-types.js';

// User row policies: userId-based row-level security from an integrator-owned support table
// (specs/user-row-policies). The Postgres repository lives in `zap-grant/adapters/backends/pg`.
export { generateUserRowPolicyBaseSql } from '@/engine/user-row-policies/sql-base.js';
export type { UserRowPolicyBaseSqlOptions } from '@/engine/user-row-policies/sql-base.js';
export { generateUserRowPolicyTableSql } from '@/engine/user-row-policies/sql-table.js';
export type { UserRowPolicyTableSqlOptions } from '@/engine/user-row-policies/sql-table.js';
export {
  createUserRowPolicy,
  deleteUserRowPolicy,
  getUserRowPolicy,
  listUserRowPolicies,
  updateUserRowPolicy,
} from '@/engine/user-row-policies/admin.js';
export { userRowWhere } from '@/engine/user-row-policies/where.js';
export type {
  CreateUserRowPolicyInput,
  ListUserRowPoliciesFilter,
  UpdateUserRowPolicyInput,
  UserRowColumnKind,
  UserRowDecision,
  UserRowJunction,
  UserRowNoMatch,
  UserRowPolicy,
  UserRowPolicyRepository,
  UserRowPolicyStoreOptions,
  UserRowSupport,
  UserRowTableRef,
} from '@/engine/user-row-policies/policy-types.js';
