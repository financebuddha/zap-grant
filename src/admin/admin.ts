import type { AccessRepository } from '@/engine/repository.js';
import type { AdminRepository, AdminRole, AdminUser } from '@/engine/admin-repository.js';
import type {
  AddRoleParentInput,
  AssignRoleInput,
  CopyAssignmentsInput,
  RemoveRoleParentInput,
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
 * @returns `true` if a matching assignment existed and was removed, `false`
 *   if no matching assignment existed — a no-op revoke is not an error.
 * @example
 * const removed = await revokeRole(repository, { userId, roleId, orgId, departmentId: null });
 */
export async function revokeRole(repository: AccessRepository, input: RevokeRoleInput): Promise<boolean> {
  return repository.revokeRole(input);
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

/**
 * Records that `childRoleId` inherits grants from `parentRoleId` (role
 * inheritance — see `specs/role-inheritance` for the full model). A role's
 * own grant for a given `(department, module)` pair is always final for
 * that pair; inheritance only fills in pairs the role has no grant of its
 * own for.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 *
 * @throws {ConfigError} If the child role's `isAdmin` is `true` — an admin
 *   role already has unconditional whole-org access and cannot be assigned a parent.
 * @throws {CyclicRoleInheritanceError} If the edge is a self-reference, or would close a cycle.
 * @throws {DuplicateRoleParentError} If this exact edge already exists.
 * @example
 * await addRoleParent(admin, { childRoleId, parentRoleId });
 */
export async function addRoleParent(admin: AdminRepository, input: AddRoleParentInput): Promise<void> {
  await admin.addRoleParent(input);
}

/**
 * Removes a specific parent relationship; a role's other parents, if any, are unaffected.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 *
 * @returns `true` if the edge existed and was removed, `false` if no
 *   matching edge existed — a no-op removal is not an error.
 * @example
 * const removed = await removeRoleParent(admin, { childRoleId, parentRoleId });
 */
export async function removeRoleParent(
  admin: AdminRepository,
  input: RemoveRoleParentInput
): Promise<boolean> {
  return admin.removeRoleParent(input);
}

/**
 * Lists a role's direct parents only (no transitive ancestors).
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 *
 * @example
 * const parents = await listRoleParents(admin, roleId);
 */
export async function listRoleParents(admin: AdminRepository, roleId: string): Promise<AdminRole[]> {
  return admin.listRoleParents(roleId);
}

/**
 * Lists every role reachable from `roleId` by following parent
 * relationships transitively, each once, regardless of how many paths reach it.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 *
 * @example
 * const ancestors = await listRoleAncestors(admin, roleId);
 */
export async function listRoleAncestors(admin: AdminRepository, roleId: string): Promise<AdminRole[]> {
  return admin.listRoleAncestors(roleId);
}
