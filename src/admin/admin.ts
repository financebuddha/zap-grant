import type { AccessRepository } from '@/engine/repository.js';
import type {
  AssignRoleInput,
  CopyAssignmentsInput,
  RevokeRoleInput,
  SetGrantsInput,
} from '@/admin/types.js';

/**
 * Assigns a role to a user in an org (and optionally a department).
 * @param repository Backend access, injected by the app.
 * @throws {DuplicateAssignmentError} If this exact assignment already exists.
 * @example
 * await assignRole(repository, { userId, roleId, orgId, departmentId });
 */
export async function assignRole(repository: AccessRepository, input: AssignRoleInput): Promise<void> {
  await repository.assignRole(input);
}

/**
 * Revokes a role assignment, matching the department exactly (including null).
 * @param repository Backend access, injected by the app.
 * @example
 * await revokeRole(repository, { userId, roleId, orgId, departmentId: null });
 */
export async function revokeRole(repository: AccessRepository, input: RevokeRoleInput): Promise<void> {
  await repository.revokeRole(input);
}

/**
 * Copies one user's role assignments to another user, skipping any that
 * would duplicate an assignment the target user already has.
 * @param repository Backend access, injected by the app.
 * @example
 * await copyAssignments(repository, { fromUserId, toUserId, orgId });
 */
export async function copyAssignments(
  repository: AccessRepository,
  input: CopyAssignmentsInput
): Promise<void> {
  await repository.copyAssignments(input);
}

/**
 * Sets (inserts or replaces) the actions a role may perform on a module in a department.
 * @param repository Backend access, injected by the app.
 * @example
 * await setGrants(repository, { roleId, departmentId, moduleId, actions: ['read', 'update'] });
 */
export async function setGrants(repository: AccessRepository, input: SetGrantsInput): Promise<void> {
  await repository.setGrants(input);
}
