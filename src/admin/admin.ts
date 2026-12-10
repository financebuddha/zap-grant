import type { AccessRepository } from '@/engine/repository.js';
import type { AdminDepartment, AdminRepository, AdminRole, AdminUser } from '@/engine/admin-repository.js';
import type {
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
 *
 * When `schemaMapping.assignments.active` is mapped, only the source user's
 * **active** assignments are copied, so a copy never turns inactive access into
 * active access. Copying from a fully deactivated user therefore copies nothing,
 * and returns no count or error. Copies are created active.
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
 *
 * An empty `actions` list keeps a row with no actions (the role has a grant
 * for the pair, so it still blocks inheritance). To delete the row instead,
 * use {@link removeGrant}. An existing grant keeps its `active` flag.
 *
 * With `schemaMapping.grants.orgId` mapped, pass `orgId` to set the grant for
 * one org only; omit it for the org-less grant that applies in every org.
 * @param repository Backend access, injected by the app.
 * @throws {ConfigError} Naming `schemaMapping.grants.orgId` if `orgId` is given but that column is not mapped.
 * @throws {InvalidReferenceError} With field `orgId` if the org does not exist.
 * @example
 * await setGrants(repository, { roleId, departmentId, moduleId, actions: ['read', 'update'] });
 */
export async function setGrants(repository: AccessRepository, input: SetGrantsInput): Promise<void> {
  await repository.setGrants(input);
}

/**
 * Deletes a role's grant for a (department, module) pair, so the role has no
 * entry for it at all (unlike `setGrants` with an empty list, which leaves a
 * row behind). Afterwards `check` denies and `explain` reports
 * `no_grant_for_role_department`, unless the role inherits a grant from a parent.
 *
 * Without `orgId` it removes the org-less grant; with `orgId` (requires
 * `schemaMapping.grants.orgId`) it removes only that org's grant.
 * @param repository Backend access, injected by the app.
 * @throws {ConfigError} Naming `schemaMapping.grants.orgId` if `orgId` is given but that column is not mapped.
 * @returns `true` if the grant existed and was removed, `false` if it did not
 *   exist: a no-op removal is not an error (same as {@link revokeRole}).
 * @example
 * const removed = await removeGrant(repository, { roleId, departmentId, moduleId });
 */
export async function removeGrant(repository: AccessRepository, input: RemoveGrantInput): Promise<boolean> {
  return repository.removeGrant(input);
}

/**
 * Switches one assignment on or off without deleting it, so an admin can
 * deactivate access temporarily and restore exactly what was there. Inactive
 * assignments are ignored by `check`, `explain` and the generated row/column
 * policy SQL. Requires `schemaMapping.assignments.active` (see
 * `ADMIN_UI_SCHEMA_MAPPING`).
 *
 * `assignRole` on an inactive assignment throws `DuplicateAssignmentError`
 * (the slot is taken); re-activate it with this function instead.
 * @param repository Backend access, injected by the app.
 * @returns `true` if a matching assignment existed (even if it already had that
 *   value), `false` if none matched.
 * @throws {ConfigError} Naming `schemaMapping.assignments.active` if that column is not mapped.
 * @example
 * await setAssignmentActive(repository, { userId, roleId, orgId, departmentId, active: false });
 */
export async function setAssignmentActive(
  repository: AccessRepository,
  input: SetAssignmentActiveInput
): Promise<boolean> {
  return repository.setAssignmentActive(input);
}

/**
 * Switches every assignment of a user on or off, optionally limited to one
 * org. This is how "deactivate a user" is expressed without touching the
 * app-owned `users` table. Requires `schemaMapping.assignments.active`.
 * @param repository Backend access, injected by the app.
 * @returns The number of assignments matched (including ones already in that state).
 * @throws {ConfigError} Naming `schemaMapping.assignments.active` if that column is not mapped.
 * @example
 * const n = await setUserAssignmentsActive(repository, { userId, active: false });
 */
export async function setUserAssignmentsActive(
  repository: AccessRepository,
  input: SetUserAssignmentsActiveInput
): Promise<number> {
  return repository.setUserAssignmentsActive(input);
}

/**
 * Switches one grant on or off without deleting it. An inactive grant still
 * counts as the role's own grant (so it blocks inheritance from a parent, and
 * the org-less fallback when it is org-specific) but contributes no actions.
 * Requires `schemaMapping.grants.active`. Without `orgId` it targets the
 * org-less grant; with `orgId` it targets that org's grant.
 * @param repository Backend access, injected by the app.
 * @returns `true` if a matching grant existed (even if it already had that value), else `false`.
 * @throws {ConfigError} Naming `schemaMapping.grants.active` if that column is not mapped,
 *   or `schemaMapping.grants.orgId` if `orgId` is given but that column is not mapped.
 * @example
 * await setGrantActive(repository, { roleId, departmentId, moduleId, active: false });
 */
export async function setGrantActive(
  repository: AccessRepository,
  input: SetGrantActiveInput
): Promise<boolean> {
  return repository.setGrantActive(input);
}

/** The subset of a user's data an external identity provider (your auth or SSO provider) hands you, for {@link syncUsers}. */
export interface ExternalUser {
  id: string;
  email: string | null;
  name: string | null;
}

/**
 * Upserts a batch of users from an external identity provider into
 * {@link AdminRepository}'s `users` table — the "write to our tables" half
 * of syncing from your identity provider. Fetching the users themselves is
 * necessarily provider-specific and stays your code; this is just the
 * "loop and upsert" boilerplate that's otherwise identical across apps.
 *
 * @param admin Admin access, injected by the app.
 * @param users Already-fetched users from your identity provider.
 * @returns The upserted {@link AdminUser} rows, in the same order as `users`.
 * @example
 * const providerUsers = await fetchFromYourIdentityProvider(orgId); // your own provider-specific code
 * await syncUsers(admin, providerUsers.map((u) => ({ id: u.id, email: u.email, name: u.name })));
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
 * inheritance, managed with `addRoleParent` / `removeRoleParent`). A role's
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

/**
 * Renames a role and/or changes its `isAdmin` flag in place, so assignments,
 * grants and inheritance edges that reference its id stay intact (unlike
 * `createRole`, which only updates `isAdmin` on a name conflict).
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function; deciding who may call it is your application's job.
 *
 * @param admin Admin access, injected by the app.
 * @returns The updated role, or `null` if no role has that id.
 * @throws {DuplicateNameError} If the new name collides with another role's unique name.
 * @throws {ConfigError} If `isAdmin` is set to `true` for a role that has parents,
 *   or an extra-column name is not a valid identifier.
 * @example
 * const role = await updateRole(admin, { id: roleId, name: 'Regional head' });
 */
export async function updateRole(admin: AdminRepository, input: UpdateRoleInput): Promise<AdminRole | null> {
  return admin.updateRole(input);
}

/**
 * Renames a department in place, so assignments and grants that reference its
 * id stay intact.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function; deciding who may call it is your application's job.
 *
 * @param admin Admin access, injected by the app.
 * @returns The updated department, or `null` if no department has that id.
 * @throws {DuplicateNameError} If the new name collides with another department's unique name.
 * @throws {ConfigError} If an extra-column name is not a valid identifier.
 * @example
 * const dept = await updateDepartment(admin, { id: departmentId, name: 'Marketing & Growth' });
 */
export async function updateDepartment(
  admin: AdminRepository,
  input: UpdateDepartmentInput
): Promise<AdminDepartment | null> {
  return admin.updateDepartment(input);
}
