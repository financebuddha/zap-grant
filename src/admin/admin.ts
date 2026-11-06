import type { AccessRepository } from '@/engine/repository.js';
import type { AdminRepository, AdminUser } from '@/engine/admin-repository.js';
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

/** The subset of a user's data an external identity provider (Clerk, Auth0, etc.) hands you, for {@link syncUsers}. */
export interface ExternalUser {
  id: string;
  email: string | null;
  name: string | null;
}

/**
 * Upserts a batch of users from an external identity provider into
 * {@link AdminRepository}'s `users` table — the "write to our tables" half
 * of syncing from Clerk/Auth0/whatever. Fetching the users themselves is
 * necessarily provider-specific and stays your code; this is just the
 * "loop and upsert" boilerplate that's otherwise identical across apps.
 *
 * @param admin Admin access, injected by the app.
 * @param users Already-fetched users from your identity provider.
 * @returns The upserted {@link AdminUser} rows, in the same order as `users`.
 * @example
 * const clerkUsers = await fetchFromClerk(orgId); // your own provider-specific code
 * await syncUsers(admin, clerkUsers.map((u) => ({ id: u.id, email: u.primaryEmail, name: u.fullName })));
 */
export async function syncUsers(admin: AdminRepository, users: ExternalUser[]): Promise<AdminUser[]> {
  const results: AdminUser[] = [];
  for (const u of users) {
    results.push(await admin.upsertUser(u.id, u.email, u.name));
  }
  return results;
}
