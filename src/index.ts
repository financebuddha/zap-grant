export * from '@/shared/types.js';
export * from '@/shared/errors.js';
export * from '@/engine/types.js';
export * from '@/engine/schema-mapping.js';
export type { AccessRepository, CheckRow, ExplainRow } from '@/engine/repository.js';
export type {
  AdminAssignment,
  AdminDepartment,
  AdminGrant,
  AdminModule,
  AdminOrg,
  AdminRepository,
  AdminRole,
  AdminUser,
} from '@/engine/admin-repository.js';
export { check } from '@/engine/check.js';
export { explain } from '@/engine/explain.js';
export { scopeWhere } from '@/engine/scope.js';
export * from '@/enforce/types.js';
export { enforce } from '@/enforce/enforce.js';
export { assignRole, copyAssignments, revokeRole, setGrants, syncUsers } from '@/admin/admin.js';
export type { ExternalUser } from '@/admin/admin.js';
export type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';
