import type { AddRoleParentInput, RemoveRoleParentInput } from '@/admin/types.js';

export interface AdminRole {
  id: string;
  name: string;
  isAdmin: boolean;
}

export interface AdminDepartment {
  id: string;
  name: string;
}

export interface AdminModule {
  id: string;
  key: string;
}

export interface AdminUser {
  id: string;
  email: string | null;
  name: string | null;
}

export interface AdminOrg {
  id: string;
  name: string;
}

/** One role assignment, joined with role/org/department names for display. */
export interface AdminAssignment {
  userId: string;
  userEmail: string | null;
  roleId: string;
  roleName: string;
  orgId: string;
  orgName: string;
  departmentId: string | null;
  departmentName: string | null;
}

/** One grant row, joined with role/department/module names for display. */
export interface AdminGrant {
  roleId: string;
  roleName: string;
  departmentId: string;
  departmentName: string;
  moduleId: string;
  moduleKey: string;
  actions: string[];
}

/**
 * Read/write access to the library's own tables (roles, departments,
 * modules, users, orgs) that {@link AccessRepository} deliberately doesn't
 * own — it's scoped to `check`/`explain`/`assignRole`/`revokeRole`/
 * `copyAssignments`/`setGrants`, not generic CRUD or joined listings for an
 * admin UI. This is the admin-backoffice half: list everything for display,
 * and create/upsert the reference data `assignRole`/`setGrants` need to
 * point at (a role, a department, a module, a user, an org).
 *
 * Every shipped adapter (`pg`, `mongo`, `memory`) implements this the same
 * way it implements `AccessRepository` — same backend, same connection,
 * just a different named-operations surface for a different job.
 */
export interface AdminRepository {
  listRoles(): Promise<AdminRole[]>;
  listDepartments(): Promise<AdminDepartment[]>;
  listModules(): Promise<AdminModule[]>;
  listUsers(): Promise<AdminUser[]>;
  listOrgs(): Promise<AdminOrg[]>;
  listAssignments(): Promise<AdminAssignment[]>;
  listGrants(): Promise<AdminGrant[]>;
  /** Creates or updates a user record — call before `assignRole` for a user it's never seen. */
  upsertUser(id: string, email: string | null, name: string | null): Promise<AdminUser>;
  /** Creates or updates an org record — call before `assignRole` for an org it's never seen. */
  upsertOrg(id: string, name: string): Promise<AdminOrg>;
  /** Creates a role, or updates `isAdmin` if the name already exists. */
  createRole(name: string, isAdmin: boolean): Promise<AdminRole>;
  /** Creates a department, or returns the existing one if the name already exists. */
  createDepartment(name: string): Promise<AdminDepartment>;
  /** Creates a module, or returns the existing one if the key already exists. */
  createModule(key: string): Promise<AdminModule>;
  /**
   * Records that `childRoleId` inherits from `parentRoleId`.
   * @throws {ConfigError} If the child role's `isAdmin` is `true`.
   * @throws {CyclicRoleInheritanceError} If the edge is a self-reference, or would close a cycle.
   * @throws {DuplicateRoleParentError} If this exact edge already exists.
   */
  addRoleParent(input: AddRoleParentInput): Promise<void>;
  /** Removes a specific parent relationship; a role's other parents, if any, are unaffected. */
  removeRoleParent(input: RemoveRoleParentInput): Promise<void>;
  /** Returns a role's direct parents only (no transitive ancestors). */
  listRoleParents(roleId: string): Promise<AdminRole[]>;
  /** Returns every role reachable from `roleId` by following parent relationships transitively, each once. */
  listRoleAncestors(roleId: string): Promise<AdminRole[]>;
}
