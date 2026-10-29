import { resolveSchemaMapping } from '#engine/schema-mapping.js';
import type { PartialSchemaMapping } from '#engine/schema-mapping.js';
import type { DbAdapter } from '#shared/types.js';
import {
  buildAssignRoleQuery,
  buildCopyAssignmentsQuery,
  buildRevokeRoleQuery,
  buildSetGrantsQuery,
} from './queries.js';
import type { AssignRoleInput, CopyAssignmentsInput, RevokeRoleInput, SetGrantsInput } from './types.js';

/**
 * Assigns a role to a user in an org (and optionally a department).
 * @param schemaMapping Optional table/column name overrides for pre-existing tables (Requirement 10).
 * @throws The underlying driver error on a uniqueness violation (duplicate assignment).
 * @example
 * await assignRole(adapter, { userId, roleId, orgId, departmentId });
 */
export async function assignRole(
  adapter: DbAdapter,
  input: AssignRoleInput,
  schemaMapping?: PartialSchemaMapping
): Promise<void> {
  const mapping = resolveSchemaMapping(schemaMapping);
  await adapter.query(buildAssignRoleQuery(mapping), [
    input.userId,
    input.roleId,
    input.orgId,
    input.departmentId ?? null,
  ]);
}

/**
 * Revokes a role assignment, matching the department exactly (including null).
 * @param schemaMapping Optional table/column name overrides for pre-existing tables (Requirement 10).
 * @example
 * await revokeRole(adapter, { userId, roleId, orgId, departmentId: null });
 */
export async function revokeRole(
  adapter: DbAdapter,
  input: RevokeRoleInput,
  schemaMapping?: PartialSchemaMapping
): Promise<void> {
  const mapping = resolveSchemaMapping(schemaMapping);
  await adapter.query(buildRevokeRoleQuery(mapping), [
    input.userId,
    input.roleId,
    input.orgId,
    input.departmentId ?? null,
  ]);
}

/**
 * Copies one user's role assignments to another user, skipping any that
 * would duplicate an assignment the target user already has.
 * @param schemaMapping Optional table/column name overrides for pre-existing tables (Requirement 10).
 * @example
 * await copyAssignments(adapter, { fromUserId, toUserId, orgId });
 */
export async function copyAssignments(
  adapter: DbAdapter,
  input: CopyAssignmentsInput,
  schemaMapping?: PartialSchemaMapping
): Promise<void> {
  const mapping = resolveSchemaMapping(schemaMapping);
  await adapter.query(buildCopyAssignmentsQuery(mapping), [
    input.fromUserId,
    input.toUserId,
    input.orgId ?? null,
  ]);
}

/**
 * Sets (inserts or replaces) the actions a role may perform on a module in a department.
 * @param schemaMapping Optional table/column name overrides for pre-existing tables (Requirement 10).
 * @example
 * await setGrants(adapter, { roleId, departmentId, moduleId, actions: ['read', 'update'] });
 */
export async function setGrants(
  adapter: DbAdapter,
  input: SetGrantsInput,
  schemaMapping?: PartialSchemaMapping
): Promise<void> {
  const mapping = resolveSchemaMapping(schemaMapping);
  await adapter.query(buildSetGrantsQuery(mapping), [
    input.roleId,
    input.departmentId,
    input.moduleId,
    input.actions,
  ]);
}
