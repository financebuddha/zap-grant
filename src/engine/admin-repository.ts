import type {
  AddRoleParentInput,
  RemoveRoleParentInput,
  UpdateDepartmentInput,
  UpdateRoleInput,
} from '@/admin/types.js';

/** A plain scalar value for an extra, consumer-defined column. */
export type ExtraColumnValue = string | number | boolean | null;

/** Extra columns to include on an insert/upsert, beyond the ones this library's own concept needs. */
export type ExtraColumns = Record<string, ExtraColumnValue>;

/** Overrides the default single-column `ON CONFLICT` target for an upsert helper. */
export interface ConflictTargetOptions {
  /** Column names forming the real unique constraint. Defaults to the helper's single name/key column. */
  conflictTarget?: string[];
}

/** Sort one column of a list's own table (`created_at`, `name`, ...). */
export interface ListOrderBy {
  /** Column of the listed table; validated as an identifier (`ConfigError` naming the field if not). */
  column: string;
  /** Defaults to `'asc'`. Rows with a null in the column always come last. */
  direction?: 'asc' | 'desc';
}

/**
 * The created/updated metadata columns every table this library owns carries (see README "Created/updated
 * metadata"). Pass as `extraColumns` to read them back under `extra`, e.g.
 * `listGrants({ extraColumns: [...AUDIT_COLUMNS], orderBy: { column: 'created_at', direction: 'desc' } })`.
 */
export const AUDIT_COLUMNS = ['created_at', 'updated_at', 'created_by', 'updated_by'] as const;

/** Options for the `list*` methods (roles, departments, modules, users, orgs, assignments, grants). */
export interface ListOptions {
  /**
   * Sort the list by a column of its own table (e.g. newest first by `created_at`). It comes before the list's
   * default order, which still breaks ties, so the result stays deterministic. Omitted: the default order.
   */
  orderBy?: ListOrderBy;
  /**
   * Extra column names to read back, beyond the fixed ones. Each name is
   * validated as an identifier (`ConfigError` naming the field if not) and the
   * values come back under the row's `extra` object. Pairs with the
   * `extraColumns` that `createModule` / `upsertOrg` / `createRole` can write.
   */
  extraColumns?: string[];
}

/** Values of the extra columns requested through {@link ListOptions.extraColumns}, keyed by column name. */
export type ExtraValues = Record<string, unknown>;

export interface AdminRole {
  id: string;
  name: string;
  isAdmin: boolean;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
}

export interface AdminDepartment {
  id: string;
  name: string;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
}

export interface AdminModule {
  id: string;
  key: string;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
}

export interface AdminUser {
  id: string;
  email: string | null;
  name: string | null;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
}

export interface AdminOrg {
  id: string;
  name: string;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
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
  /** `false` if the assignment was switched off with `setAssignmentActive`; always `true` when `assignments.active` is not mapped. */
  active: boolean;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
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
  /** `false` if the grant was switched off with `setGrantActive`; always `true` when `grants.active` is not mapped. */
  active: boolean;
  /** The org this grant is scoped to; `null` for an org-less grant (applies in every org) or when `grants.orgId` is not mapped. */
  orgId: string | null;
  /** Name of {@link AdminGrant.orgId}'s org; `null` when `orgId` is `null`. */
  orgName: string | null;
  /** Present only when `extraColumns` was passed to the list call. */
  extra?: ExtraValues;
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
  listRoles(opts?: ListOptions): Promise<AdminRole[]>;
  listDepartments(opts?: ListOptions): Promise<AdminDepartment[]>;
  listModules(opts?: ListOptions): Promise<AdminModule[]>;
  listUsers(opts?: ListOptions): Promise<AdminUser[]>;
  listOrgs(opts?: ListOptions): Promise<AdminOrg[]>;
  listAssignments(opts?: ListOptions): Promise<AdminAssignment[]>;
  listGrants(opts?: ListOptions): Promise<AdminGrant[]>;
  /**
   * Creates or updates a user record — call before `assignRole` for a user it's never seen.
   * Only writes `id`/`email`/`name` — this table has no extra-columns extension point
   * since it's already columns-compatible with every schema seen in practice.
   */
  upsertUser(id: string, email: string | null, name: string | null): Promise<AdminUser>;
  /**
   * Creates or updates an org record (`id`, `name`) — call before `assignRole` for an org
   * it's never seen. `ON CONFLICT (id)`, not configurable — `id` is always the primary key.
   * @param extraColumns Additional columns to include on the insert/update, for a
   *   schema with its own required business columns on this table (e.g. `org_code`).
   *   Each key is validated as an identifier before being spliced into SQL.
   */
  upsertOrg(id: string, name: string, extraColumns?: ExtraColumns): Promise<AdminOrg>;
  /**
   * Creates a role, or updates `isAdmin` if the name already exists.
   * Default conflict target: `(name)` — a single-column unique constraint on the name
   * column. Pass `opts.conflictTarget` if your schema's real unique constraint is
   * different (e.g. role names unique per-org, not globally).
   * @param extraColumns Additional columns to include on the insert/update (e.g. a
   *   required `org_id` for per-org-unique role names — combine with `opts.conflictTarget`).
   */
  createRole(
    name: string,
    isAdmin: boolean,
    extraColumns?: ExtraColumns,
    opts?: ConflictTargetOptions
  ): Promise<AdminRole>;
  /**
   * Creates a department, or returns the existing one if the name already exists.
   * Default conflict target: `(name)` — a single-column unique constraint on the name
   * column. Pass `opts.conflictTarget` if your schema's real unique constraint is a
   * composite one instead (e.g. `(org_id, dept_code)`).
   * @param extraColumns Additional columns to include on the insert/update, for a
   *   schema with its own required business columns on this table (e.g. `dept_code`).
   */
  createDepartment(
    name: string,
    extraColumns?: ExtraColumns,
    opts?: ConflictTargetOptions
  ): Promise<AdminDepartment>;
  /**
   * Creates a module, or returns the existing one if the key already exists.
   * @param extraColumns Additional columns to include on the insert/update, for a
   *   schema with its own required business columns on this table (e.g. `display_name`).
   */
  createModule(key: string, extraColumns?: ExtraColumns): Promise<AdminModule>;
  /**
   * Renames a role and/or changes `isAdmin` in place, so assignments, grants and
   * inheritance edges that reference its id stay intact. Returns the updated
   * role, or `null` if no role has that id. Runs under the role-parents advisory
   * lock, so promoting a role to admin cannot race with `addRoleParent`.
   * @throws {DuplicateNameError} If the new name collides with another role's unique name.
   * @throws {ConfigError} If `isAdmin` is set to `true` for a role that has parents
   *   (an admin role cannot be assigned a parent, per `addRoleParent`), or an extra-column name is invalid.
   */
  updateRole(input: UpdateRoleInput): Promise<AdminRole | null>;
  /**
   * Renames a department in place, so assignments and grants that reference its
   * id stay intact. Returns the updated department, or `null` if no department has that id.
   * @throws {DuplicateNameError} If the new name collides with another department's unique name.
   * @throws {ConfigError} If an extra-column name is invalid.
   */
  updateDepartment(input: UpdateDepartmentInput): Promise<AdminDepartment | null>;
  /**
   * Records that `childRoleId` inherits from `parentRoleId`.
   * @throws {ConfigError} If the child role's `isAdmin` is `true`.
   * @throws {CyclicRoleInheritanceError} If the edge is a self-reference, or would close a cycle.
   * @throws {DuplicateRoleParentError} If this exact edge already exists.
   */
  addRoleParent(input: AddRoleParentInput): Promise<void>;
  /**
   * Removes a specific parent relationship; a role's other parents, if any,
   * are unaffected. Returns `true` if the edge existed and was removed,
   * `false` if no matching edge existed (not an error).
   */
  removeRoleParent(input: RemoveRoleParentInput): Promise<boolean>;
  /** Returns a role's direct parents only (no transitive ancestors). */
  listRoleParents(roleId: string): Promise<AdminRole[]>;
  /** Returns every role reachable from `roleId` by following parent relationships transitively, each once. */
  listRoleAncestors(roleId: string): Promise<AdminRole[]>;
}
