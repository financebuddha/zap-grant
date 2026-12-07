import { C as CheckInput, a as CheckResult, E as ExplainResult, S as Scope, T as TableScopeDeclaration, b as ScopeWhereResult, A as AccessMap, c as EnforceOptions, d as EnforceContext } from './types-jDJifaaF.js';
export { e as Action, f as ExplainReason, L as Logger, n as noopLogger } from './types-jDJifaaF.js';
import { f as AccessRepository, A as AdminRepository, g as AddRoleParentInput, h as AssignRoleInput, i as CopyAssignmentsInput, j as AdminRole, k as RemoveGrantInput, l as RemoveRoleParentInput, m as RevokeRoleInput, S as SetAssignmentActiveInput, n as SetGrantActiveInput, o as SetGrantsInput, p as SetUserAssignmentsActiveInput, q as AdminUser, r as UpdateDepartmentInput, s as AdminDepartment, t as UpdateRoleInput, u as RowPolicyBaseSqlOptions, v as RowPolicySqlResult, w as RowPolicyTableSqlOptions, a as RowPolicyRepository, x as CreateRowPolicyInput, y as RowPolicy, L as ListRowPoliciesFilter, z as UpdateRowPolicyInput, B as RowPolicySessionConfig, D as SchemaMapping, E as RowPolicyCoreMapping, c as ColumnPolicyRepository, F as CreateColumnPolicyInput, G as ColumnPolicy, H as ListColumnPoliciesFilter, I as UpdateColumnPolicyInput, b as ColumnPolicyLocation, e as ModuleFieldCatalogRepository, J as ListModuleFieldCatalogEntriesFilter, K as RowPolicyConstraintValue, N as CreateModuleFieldCatalogEntryInput, O as PersistedModuleFieldCatalogEntry, Q as UpdateModuleFieldCatalogEntryInput, d as UserRowPolicyRepository, T as CreateUserRowPolicyInput, V as UserRowPolicy, W as ListUserRowPoliciesFilter, X as UpdateUserRowPolicyInput } from './policy-types-BlQefr3m.js';
export { Y as ADMIN_UI_SCHEMA_MAPPING, Z as AUDIT_COLUMNS, _ as AdminAssignment, $ as AdminGrant, a0 as AdminModule, a1 as AdminOrg, a2 as CheckRow, a3 as ColumnMaskViewSqlOptions, a4 as ColumnPolicyBaseSqlOptions, C as ColumnPolicyStoreOptions, a5 as DEFAULT_SCHEMA_MAPPING, a6 as ExplainRow, a7 as ExtraValues, a8 as ListOptions, a9 as ListOrderBy, M as ModuleFieldCatalogStoreOptions, P as PartialSchemaMapping, aa as RowPolicyConstraints, R as RowPolicyStoreOptions, ab as UserRowColumnKind, ac as UserRowDecision, ad as UserRowJunction, ae as UserRowNoMatch, U as UserRowPolicyStoreOptions, af as UserRowSupport, ag as UserRowTableRef, ah as generateColumnMaskViewSql, ai as generateColumnPolicyBaseSql, aj as loadSchemaMappingFromFile, ak as quoteIdent, al as quoteQualified, am as resolveSchemaMapping } from './policy-types-BlQefr3m.js';
import { Pool, PoolClient } from 'pg';

/**
 * This module exports only functions — no classes/constructors — per the
 * library's "export only functions" convention. Each error is still a real
 * `Error` instance (preserves `.stack`, works with `console.error`, passes
 * `instanceof Error`), built by a `createXError(...)` factory and
 * identified by a matching `isXError(err)` type guard instead of
 * `instanceof SomeErrorClass`. Every guard checks `err.name`, which is set
 * once by the factory and never reassigned — so forging a false positive
 * requires deliberately constructing an object with a matching `name`, the
 * same trust model `instanceof` has against a hand-rolled fake class.
 */
/**
 * Thrown when a required piece of configuration is missing or invalid, e.g.
 * constructing the Postgres adapter without a pool.
 */
interface ConfigError extends Error {
    name: 'ConfigError';
    field: string;
}
/**
 * Creates a {@link ConfigError}. Never a framework-specific error base (not
 * `GraphQLError`, not an Express error-handler shape) — translating this
 * into a transport-specific response is the consumer's or an adapter's job.
 *
 * @example
 * throw createConfigError('pool');
 */
declare function createConfigError(field: string): ConfigError;
declare function isConfigError(err: unknown): err is ConfigError;
/** Thrown by {@link enforce} when access is denied or an endpoint is not mapped. */
interface ForbiddenError extends Error {
    name: 'ForbiddenError';
    endpointKey?: string;
}
/**
 * Creates a {@link ForbiddenError}.
 * @example
 * throw createForbiddenError('Mutation.updateCampaign');
 */
declare function createForbiddenError(endpointKey?: string): ForbiddenError;
declare function isForbiddenError(err: unknown): err is ForbiddenError;
/** The (user, role, org, department) tuple that already existed, carried on {@link DuplicateAssignmentError}. */
interface DuplicateAssignment {
    userId: string;
    roleId: string;
    orgId: string;
    departmentId: string | null;
}
/**
 * Thrown by an `AccessRepository`'s `assignRole` when the exact
 * (user, role, org, department) assignment already exists. Every shipped
 * adapter normalizes its backend's native uniqueness error to this, so
 * consuming code can catch one error type regardless of backend. Names the
 * specific assignment that collided — same discipline as {@link ConfigError}
 * naming its field — so a caller doesn't have to re-derive it from their own
 * call site to log or report it usefully.
 */
interface DuplicateAssignmentError extends Error {
    name: 'DuplicateAssignmentError';
    assignment: DuplicateAssignment;
    cause?: unknown;
}
/**
 * Creates a {@link DuplicateAssignmentError}.
 * @example
 * try {
 *   await assignRole(repository, { userId, roleId, orgId, departmentId });
 * } catch (err) {
 *   if (isDuplicateAssignmentError(err)) {
 *     console.log(err.assignment.userId, err.assignment.roleId);
 *   }
 * }
 */
declare function createDuplicateAssignmentError(assignment: DuplicateAssignment, cause?: unknown): DuplicateAssignmentError;
declare function isDuplicateAssignmentError(err: unknown): err is DuplicateAssignmentError;
/**
 * Thrown by `assignRole`/`setGrants` when a referenced id doesn't exist —
 * e.g. a `roleId` nobody ever created, or an `orgId`/`departmentId` with no
 * matching row. Postgres enforces this via foreign keys; this normalizes
 * the raw constraint-violation driver error into one typed error, same
 * discipline as {@link DuplicateAssignmentError} normalizing unique-violation
 * errors.
 */
interface InvalidReferenceError extends Error {
    name: 'InvalidReferenceError';
    field: string;
    value: unknown;
    cause?: unknown;
}
/**
 * Creates an {@link InvalidReferenceError}.
 * @example
 * try {
 *   await assignRole(repository, { userId, roleId: 'role-does-not-exist', orgId, departmentId });
 * } catch (err) {
 *   if (isInvalidReferenceError(err)) {
 *     console.log(err.field, err.value); // 'roleId', 'role-does-not-exist'
 *   }
 * }
 */
declare function createInvalidReferenceError(field: string, value: unknown, cause?: unknown): InvalidReferenceError;
declare function isInvalidReferenceError(err: unknown): err is InvalidReferenceError;
/**
 * Thrown by `addRoleParent` when adding a `(childRoleId, parentRoleId)`
 * edge would create a cycle in the role-inheritance graph — either a
 * direct self-reference (`childRoleId === parentRoleId`) or a transitive
 * one (`childRoleId` is already reachable as an ancestor of
 * `parentRoleId`).
 */
interface CyclicRoleInheritanceError extends Error {
    name: 'CyclicRoleInheritanceError';
    childRoleId: string;
    parentRoleId: string;
}
/**
 * Creates a {@link CyclicRoleInheritanceError}.
 * @example
 * try {
 *   await addRoleParent(repo, { childRoleId, parentRoleId });
 * } catch (err) {
 *   if (isCyclicRoleInheritanceError(err)) {
 *     console.log(err.childRoleId, err.parentRoleId);
 *   }
 * }
 */
declare function createCyclicRoleInheritanceError(childRoleId: string, parentRoleId: string): CyclicRoleInheritanceError;
declare function isCyclicRoleInheritanceError(err: unknown): err is CyclicRoleInheritanceError;
/**
 * Thrown by `addRoleParent` when the exact `(childRoleId, parentRoleId)`
 * edge already exists — distinct from {@link CyclicRoleInheritanceError}
 * since a duplicate edge is valid and non-cyclic, just already present.
 */
interface DuplicateRoleParentError extends Error {
    name: 'DuplicateRoleParentError';
    childRoleId: string;
    parentRoleId: string;
    cause?: unknown;
}
/**
 * Creates a {@link DuplicateRoleParentError}.
 * @example
 * try {
 *   await addRoleParent(repo, { childRoleId, parentRoleId });
 * } catch (err) {
 *   if (isDuplicateRoleParentError(err)) {
 *     console.log(err.childRoleId, err.parentRoleId);
 *   }
 * }
 */
declare function createDuplicateRoleParentError(childRoleId: string, parentRoleId: string, cause?: unknown): DuplicateRoleParentError;
declare function isDuplicateRoleParentError(err: unknown): err is DuplicateRoleParentError;
/**
 * Thrown by a `ModuleFieldCatalogRepository`'s `createEntry` when the exact
 * `(moduleKey, fieldKey)` pair already has a stored catalog entry. Every
 * shipped adapter normalizes its backend's native uniqueness error to this,
 * same discipline as {@link DuplicateAssignmentError}.
 */
interface DuplicateCatalogEntryError extends Error {
    name: 'DuplicateCatalogEntryError';
    moduleKey: string;
    fieldKey: string;
    cause?: unknown;
}
/**
 * Creates a {@link DuplicateCatalogEntryError}.
 * @example
 * try {
 *   await createModuleFieldCatalogEntry(repo, { moduleKey, fieldKey, tableName, columnName });
 * } catch (err) {
 *   if (isDuplicateCatalogEntryError(err)) {
 *     console.log(err.moduleKey, err.fieldKey);
 *   }
 * }
 */
declare function createDuplicateCatalogEntryError(moduleKey: string, fieldKey: string, cause?: unknown): DuplicateCatalogEntryError;
declare function isDuplicateCatalogEntryError(err: unknown): err is DuplicateCatalogEntryError;
/**
 * Thrown by `updateRole` / `updateDepartment` when the new name collides with
 * another row's unique name. Every shipped adapter normalizes its backend's
 * native uniqueness error to this, same discipline as {@link DuplicateAssignmentError}.
 */
interface DuplicateNameError extends Error {
    name: 'DuplicateNameError';
    /** What was being renamed, e.g. `role` or `department`. */
    entity: string;
    /** The name that is already taken. */
    duplicateName: string;
    cause?: unknown;
}
/**
 * Creates a {@link DuplicateNameError}.
 * @example
 * try {
 *   await updateRole(admin, { id, name: 'head' });
 * } catch (err) {
 *   if (isDuplicateNameError(err)) {
 *     console.log(err.entity, err.duplicateName); // 'role', 'head'
 *   }
 * }
 */
declare function createDuplicateNameError(entity: string, duplicateName: string, cause?: unknown): DuplicateNameError;
/**
 * Type guard for {@link DuplicateNameError}; checks `err.name`, like every other guard here.
 * @param err Any caught value.
 * @returns `true` if `err` is a `DuplicateNameError`, narrowing it to expose `entity` and `duplicateName`.
 * @example
 * try {
 *   await updateDepartment(admin, { id, name });
 * } catch (err) {
 *   if (isDuplicateNameError(err)) showMessage(`"${err.duplicateName}" is already used`);
 *   else throw err;
 * }
 */
declare function isDuplicateNameError(err: unknown): err is DuplicateNameError;

/**
 * Checks whether a user may perform an action on a module in an org, and
 * with what scope.
 *
 * @param repository Backend access, injected by the app (e.g. `createPgAdapter(pool)`).
 * @param input The user, org, module, and action to check.
 * @returns A deny result, or an allow result carrying the matched {@link Scope}.
 * @example
 * const result = await check(repository, { userId, orgId, module: 'digital_marketing', action: 'read' });
 */
declare function check(repository: AccessRepository, input: CheckInput): Promise<CheckResult>;

/**
 * Same inputs as {@link check}, but on deny reports which rule failed:
 * no assignment in the org, no grant for the role and department, or
 * action not granted.
 *
 * @param repository Backend access, injected by the app (e.g. `createPgAdapter(pool)`).
 * @param input The user, org, module, and action to check.
 * @returns The matching {@link Scope} on allow, or a reasoned deny.
 * @example
 * const result = await explain(repository, { userId, orgId, module: 'digital_marketing', action: 'update' });
 * if (!result.allowed) console.log(result.reason);
 */
declare function explain(repository: AccessRepository, input: CheckInput): Promise<ExplainResult>;

/**
 * Builds the row-filter condition for a protected table from its scoping
 * declaration and the user's {@link Scope}. Column names come only from
 * `decl` (compile-time constants an app wrote), never from request input.
 *
 * @param scope The scope returned by {@link check} or {@link enforce}.
 * @param decl How the table is scoped: an org column with an optional department column, or `{}` for no filter.
 * @param alias The table alias used in the surrounding query, e.g. `'r'` for `... FROM marketing_reports r`.
 * @param paramOffset The next free positional parameter index (1-based) in the surrounding query.
 * @returns A SQL boolean condition and the params to splice in at `paramOffset`.
 * @throws {ConfigError} `field: 'scopeWhere.decl.org'` when `decl` declares a
 *   department (or `nullDepartmentIsShared`) without an org column;
 *   `'scopeWhere.decl.org'` / `'scopeWhere.decl.department'` when a declared
 *   column name is not a plain identifier (`/^[a-zA-Z_][a-zA-Z0-9_]*$/`);
 *   `'scopeWhere.decl.nullDepartmentIsShared'` when it is set but not a boolean;
 *   `'scopeWhere.alias'` for an alias that is not a plain identifier; and
 *   `'scopeWhere.paramOffset'` unless it is a positive integer. Only `{}` yields
 *   an unrestricted `TRUE`.
 * @example
 * const w = scopeWhere(scope, { org: 'org_id', department: 'department_id' }, 'r', 2);
 * db.query(`SELECT * FROM marketing_reports r WHERE r.org_id = $1 AND ${w.sql}`, [otherParam, ...w.params]);
 */
declare function scopeWhere(scope: Scope, decl: TableScopeDeclaration, alias: string, paramOffset: number): ScopeWhereResult;

/**
 * Builds a framework-agnostic enforcement function from a plain access map.
 * The returned function has no dependency on any transport, request, or
 * response type — call it from an Apollo/`graphql-middleware` hook, an
 * Express middleware, a Fastify hook, a gRPC interceptor, or directly from a
 * handler.
 *
 * @param accessMap Maps an app-defined endpoint key to the `[module, action]` it requires.
 * @param publicFields Endpoint keys that bypass the check entirely.
 * @param repository Backend access, injected by the app (e.g. `createPgAdapter(pool)`).
 * @param opts Optional injected logger.
 * @returns `(endpointKey, ctx) => Promise<Scope | null>` — `null` for public endpoints, a `Scope` on allow.
 * @throws {ForbiddenError} When the endpoint is denied or not found in `accessMap`/`publicFields`.
 * @example
 * const enforceAccess = enforce(accessMap, publicFields, repository);
 * const scope = await enforceAccess('Query.marketingReports', { userId, orgId });
 */
declare function enforce(accessMap: AccessMap, publicFields: string[], repository: AccessRepository, opts?: EnforceOptions): (endpointKey: string, ctx: EnforceContext) => Promise<Scope | null>;

/**
 * Assigns a role to a user in an org (and optionally a department).
 * @param repository Backend access, injected by the app.
 * @throws {DuplicateAssignmentError} If this exact assignment already exists.
 * @example
 * await assignRole(repository, { userId, roleId, orgId, departmentId });
 */
declare function assignRole(repository: AccessRepository, input: AssignRoleInput): Promise<void>;
/**
 * Revokes a role assignment, matching the department exactly (including null).
 * @param repository Backend access, injected by the app.
 * @returns `true` if a matching assignment existed and was removed, `false`
 *   if no matching assignment existed — a no-op revoke is not an error.
 * @example
 * const removed = await revokeRole(repository, { userId, roleId, orgId, departmentId: null });
 */
declare function revokeRole(repository: AccessRepository, input: RevokeRoleInput): Promise<boolean>;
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
declare function copyAssignments(repository: AccessRepository, input: CopyAssignmentsInput): Promise<void>;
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
declare function setGrants(repository: AccessRepository, input: SetGrantsInput): Promise<void>;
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
declare function removeGrant(repository: AccessRepository, input: RemoveGrantInput): Promise<boolean>;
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
declare function setAssignmentActive(repository: AccessRepository, input: SetAssignmentActiveInput): Promise<boolean>;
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
declare function setUserAssignmentsActive(repository: AccessRepository, input: SetUserAssignmentsActiveInput): Promise<number>;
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
declare function setGrantActive(repository: AccessRepository, input: SetGrantActiveInput): Promise<boolean>;
/** The subset of a user's data an external identity provider (Clerk, Auth0, etc.) hands you, for {@link syncUsers}. */
interface ExternalUser {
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
declare function syncUsers(admin: AdminRepository, users: ExternalUser[]): Promise<AdminUser[]>;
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
declare function addRoleParent(admin: AdminRepository, input: AddRoleParentInput): Promise<void>;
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
declare function removeRoleParent(admin: AdminRepository, input: RemoveRoleParentInput): Promise<boolean>;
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
declare function listRoleParents(admin: AdminRepository, roleId: string): Promise<AdminRole[]>;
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
declare function listRoleAncestors(admin: AdminRepository, roleId: string): Promise<AdminRole[]>;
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
declare function updateRole(admin: AdminRepository, input: UpdateRoleInput): Promise<AdminRole | null>;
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
declare function updateDepartment(admin: AdminRepository, input: UpdateDepartmentInput): Promise<AdminDepartment | null>;

/**
 * Generates SQL for shared/base row-policy objects: the policy storage table and
 * helper functions used to evaluate policies against session identity.
 *
 * The returned SQL is intended for developer review and manual application; it is
 * never executed by the library.
 */
declare function generateRowPolicyBaseSql(opts?: RowPolicyBaseSqlOptions): RowPolicySqlResult;
/**
 * Generates per-table SQL to enable RLS and create a generic policy — covering
 * `SELECT`/`INSERT`/`UPDATE`/`DELETE` — that delegates both read visibility and
 * write eligibility to stored row-policy data and session identity.
 *
 * The returned SQL is intended for developer review and manual application; it is
 * never executed by the library.
 *
 * @remarks
 * **Rollout safety:** this is a default-deny system. The moment the generated
 * SQL is applied to a table that already has live traffic, every caller with
 * no matching {@link createRowPolicy} row becomes unable to see, insert,
 * update, or delete any row in that table — instantly, for everyone, until
 * policies are seeded. Seed row policies matching your current intended
 * access *before* applying this SQL in production; this library does not
 * (and structurally cannot) prevent the ordering mistake for you.
 *
 * **Role separation is required, not optional.** This generated SQL uses
 * plain `ENABLE ROW LEVEL SECURITY` — deliberately never `FORCE` — because
 * Postgres never subjects a table's owner, or a `BYPASSRLS`/superuser role,
 * to row-level security regardless of `FORCE`. If your application's own
 * database connection uses the same role that owns this table (the common
 * default for a single-role setup), none of these policies will have any
 * effect on your app's queries — `SELECT`/`INSERT`/`UPDATE`/`DELETE` will
 * all silently bypass them. Before applying this SQL, provision a
 * dedicated, non-owner Postgres role for your application's runtime
 * connection pool (`CREATE ROLE app_user; GRANT SELECT, INSERT, UPDATE,
 * DELETE ON <table> TO app_user;`), and point only that connection at it.
 * Every other system touching this database — pgAdmin, migrations, cron
 * jobs, data-export tools — keeps using whatever role it already does,
 * completely unaffected, with no code change required: Postgres's
 * owner/superuser exemption is exactly what this design relies on for every
 * caller except the app itself.
 */
declare function generateRowPolicyTableSql(opts: RowPolicyTableSqlOptions): RowPolicySqlResult;

/** Creates a row-level policy (data-only, no DDL). */
declare function createRowPolicy(repository: RowPolicyRepository, input: CreateRowPolicyInput): Promise<RowPolicy>;
/** Updates a row-level policy by id (data-only, no DDL). Returns null if not found. */
declare function updateRowPolicy(repository: RowPolicyRepository, input: UpdateRowPolicyInput): Promise<RowPolicy | null>;
/** Deletes a row-level policy by id (data-only, no DDL). Returns true if deleted. */
declare function deleteRowPolicy(repository: RowPolicyRepository, id: string): Promise<boolean>;
/** Lists row-level policies, optionally filtered. */
declare function listRowPolicies(repository: RowPolicyRepository, filter?: ListRowPoliciesFilter): Promise<RowPolicy[]>;
/** Gets a single row-level policy by id. */
declare function getRowPolicy(repository: RowPolicyRepository, id: string): Promise<RowPolicy | null>;

interface RowPolicyIdentity {
    userId: string;
    orgId: string;
}
/**
 * Who is making the change. `userId` is what the `created_by`/`updated_by` audit columns record. `orgId` is
 * only needed when row-level policies are in use (they scope by organization); leave it out for work that has
 * no organization, such as access-control administration.
 */
interface CallerIdentity {
    userId: string;
    orgId?: string;
}
type PgExecutor = Pick<Pool, 'query'> | Pick<PoolClient, 'query'>;
interface PgPoolLike {
    connect(): Promise<PoolClient>;
}
/**
 * Binds caller identity for row-policy evaluation on the current database session/transaction.
 *
 * Uses transaction-local settings (`set_config(..., true)`), so it MUST be called within an
 * explicit transaction on the given connection/client to satisfy "no leakage after unit of work"
 * (settings are cleared on commit/rollback).
 */
declare function setRowPolicyIdentity(db: PgExecutor, identity: RowPolicyIdentity, opts?: {
    session?: RowPolicySessionConfig;
}): Promise<void>;
/**
 * Like {@link setRowPolicyIdentity}, but `orgId` is optional. Use it for writes that only need the audit
 * columns (`created_by`/`updated_by`) filled in, e.g. an admin API that has a caller but no organization.
 * Without an `orgId`, row policies see no organization and fail closed. Must be called inside a transaction
 * on `db` (the settings are transaction-local), or the values are discarded at once.
 *
 * @throws {ConfigError} if `identity.userId` is missing or empty, or `identity.orgId` is given but empty.
 * @example
 * await client.query('BEGIN');
 * await setCallerIdentity(client, { userId });
 * await assignRole(repository, { ... }); // created_by/updated_by = userId
 * await client.query('COMMIT');
 */
declare function setCallerIdentity(db: PgExecutor, identity: CallerIdentity, opts?: {
    session?: RowPolicySessionConfig;
}): Promise<void>;
/**
 * Runs `work` within a transaction with row-policy identity bound for that unit of work.
 * Commits on success, rolls back on error, always releases the client. Transaction-local
 * settings ensure identity does not leak to later pooled uses of the connection.
 */
declare function withRowPolicyIdentity<T>(pool: PgPoolLike, identity: RowPolicyIdentity, work: (client: PoolClient) => Promise<T>, opts?: {
    session?: RowPolicySessionConfig;
}): Promise<T>;
/**
 * Runs `work` in one transaction with the caller bound, so every write it makes through the repositories
 * fills `created_by`/`updated_by`. Build the repositories on the `client` passed to `work`
 * (`createPgAdminRepository(client)`); all of `work` commits or rolls back together. Unlike
 * {@link withCallerIdentity}, which wraps each query in its own transaction, this keeps multi-statement work
 * atomic. `orgId` is optional.
 *
 * @throws {ConfigError} for a bad pool or identity.
 * @example
 * await withCallerTransaction(pool, { userId }, async (client) => {
 *   const admin = createPgAdminRepository(client);
 *   await admin.createRole('Auditor', false); // created_by = userId
 * });
 */
declare function withCallerTransaction<T>(pool: PgPoolLike, identity: CallerIdentity, work: (client: PoolClient) => Promise<T>, opts?: {
    session?: RowPolicySessionConfig;
}): Promise<T>;

/**
 * Binds caller identity for the duration of `fn` (including nested async
 * work), for every query issued through a pool returned by
 * `createIdentityAwarePool` during that call. Call once per logical unit of
 * work (e.g. once per request) — never per query.
 *
 * Each query is wrapped in its OWN transaction (that is how the identity reaches the database), so two queries
 * are not atomic together. For multi-statement work that must commit or roll back as one, use
 * `withCallerTransaction`, which holds one connection and one transaction for the whole unit.
 *
 * `orgId` is optional: leave it out for work with no organization (audit columns only).
 *
 * @throws {ConfigError} if `identity.userId` is missing, or `identity.orgId` is given but empty.
 */
declare function withCallerIdentity<T>(identity: CallerIdentity, fn: () => Promise<T>): Promise<T>;
interface IdentityAwarePoolOptions {
    /** Session GUC names forwarded to `setRowPolicyIdentity`. */
    session?: RowPolicySessionConfig;
}
/**
 * Wraps a `pg.Pool` so every query issued through the returned pool's
 * `.query()` runs with whatever caller identity `withCallerIdentity` bound
 * for the current async context — transparently, with no change required at
 * any existing call site. A query issued with no identity bound (no
 * enclosing `withCallerIdentity`) passes through to the pool unchanged.
 *
 * Every other property/method of the pool (`connect`, `end`, `on`, event
 * emission, etc.) is forwarded to the original pool untouched, always
 * running with its real internal state — the wrapper only ever intercepts
 * `.query()`.
 *
 * Only the promise-returning form of `.query()` is supported while identity
 * is bound (`query(text, values?)` / `query(config)`); the callback form is
 * not, and throws a `ConfigError` — convert that call site to the
 * promise-based form, or issue it outside `withCallerIdentity`.
 */
declare function createIdentityAwarePool(pool: Pool, opts?: IdentityAwarePoolOptions): Pool;

interface ToRowPolicyCoreMappingOptions {
    /** Schema containing the mapped `assignments`/`roles` tables. Defaults to `public`. */
    schema?: string;
}
/**
 * Derives the `assignments`/`roles` mapping used by
 * `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`'s `core` option
 * from an existing {@link SchemaMapping} (the same mapping already passed to
 * `createPgAdapter`/`createPgAdminRepository`), so a consumer with a custom
 * `schemaMapping` configures their `assignments`/`roles` table and column
 * names once, not twice.
 *
 * Without this, a custom `schemaMapping` and the row/column-policy base SQL
 * generators are two independent config shapes — nothing keeps them in
 * sync, so a renamed `assignments` table configured only for `createPgAdapter`
 * would leave the generated RLS/masking SQL silently pointing at the
 * library's *default* `assignments` table/column names instead.
 *
 * `mapping.schema` (if set) flows through automatically, so a consumer who
 * already set `schema` on their `SchemaMapping` doesn't need to repeat it
 * here too. An explicit `opts.schema` always wins over `mapping.schema`
 * when both are given.
 *
 * @example
 * const schemaMapping = resolveSchemaMapping({ assignments: { table: 'role_assignments' } });
 * const repository = createPgAdapter(pool, schemaMapping);
 * const { sql } = generateRowPolicyBaseSql({ core: toRowPolicyCoreMapping(schemaMapping) });
 */
declare function toRowPolicyCoreMapping(mapping: SchemaMapping, opts?: ToRowPolicyCoreMappingOptions): RowPolicyCoreMapping;

/** Creates a column-level masking permission (data-only, no DDL). */
declare function createColumnPolicy(repository: ColumnPolicyRepository, input: CreateColumnPolicyInput): Promise<ColumnPolicy>;
/** Updates a column policy by id (data-only, no DDL). Returns null if not found. */
declare function updateColumnPolicy(repository: ColumnPolicyRepository, input: UpdateColumnPolicyInput): Promise<ColumnPolicy | null>;
/** Deletes a column policy by id (data-only, no DDL). Returns true if deleted. */
declare function deleteColumnPolicy(repository: ColumnPolicyRepository, id: string): Promise<boolean>;
/** Lists column policies, optionally filtered. */
declare function listColumnPolicies(repository: ColumnPolicyRepository, filter?: ListColumnPoliciesFilter): Promise<ColumnPolicy[]>;
/** Gets a single column policy by id. */
declare function getColumnPolicy(repository: ColumnPolicyRepository, id: string): Promise<ColumnPolicy | null>;

interface AssertColumnsWritableOptions {
    /** Schema containing `zg_column_writable(...)`. Defaults to `public`. */
    policySchema?: string;
    /** Shared location config — see {@link ColumnPolicyLocation}. `policySchema` above still wins if also set. */
    location?: ColumnPolicyLocation;
}
/** Narrowest query shape `assertColumnsWritable` needs — a `pg.Pool`/`pg.PoolClient` both satisfy it. */
interface WritableQueryExecutor {
    query(text: string, values?: unknown[]): Promise<{
        rows: {
            col: string;
            ok: boolean;
        }[];
    }>;
}
/**
 * Checks whether the caller (identity already bound on `db`'s current
 * transaction, via `withCallerIdentity`/`withRowPolicyIdentity`) is permitted
 * to write every column in `columns` on `tableName`, per stored column
 * policies' `canWrite` flag. Call this with exactly the columns an
 * `INSERT`/`UPDATE` actually supplies — omitted columns are never checked,
 * so database defaults for columns the caller didn't touch are never
 * affected by this check.
 *
 * Deliberately does not intercept or construct the write itself: run the
 * app's own plain `INSERT`/`UPDATE` against the base table immediately
 * after this resolves, so Postgres handles defaults, `RETURNING`, and
 * constraints exactly as it always would with no masking/view involved.
 * For a masked view of the written row afterward, `SELECT` it back through
 * the existing `<table>_secured` view like any other read.
 *
 * @throws {ConfigError} if `tableName` or a column name is not a valid identifier.
 * @throws {ForbiddenError} naming the denied column(s) if any column in
 *   `columns` is not writable for the caller (including missing/invalid
 *   identity, which fails closed the same as read-path masking).
 */
declare function assertColumnsWritable(db: WritableQueryExecutor, input: {
    tableName: string;
    columns: string[];
}, opts?: AssertColumnsWritableOptions): Promise<void>;

interface ModuleFieldCatalogBaseSqlOptions {
    /** Schema containing the catalog table. Defaults to `public`. Matches {@link ModuleFieldCatalogStoreOptions}. */
    schema?: string;
    /** Catalog table name. Defaults to `module_field_catalog`. Matches {@link ModuleFieldCatalogStoreOptions}. */
    catalogTable?: string;
}
/**
 * Generates `CREATE TABLE IF NOT EXISTS ...` SQL for the module field
 * catalog table — `id`, `module_key`, `field_key` (unique together),
 * `table_name`, `column_name` — matching {@link PersistedModuleFieldCatalogEntry}
 * field-by-field, plus a lookup index on `module_key`. Mirrors
 * `generateRowPolicyBaseSql`/`generateColumnPolicyBaseSql`'s pattern for the
 * other two policy subsystems: the returned SQL is for developer review and
 * manual application, never executed by the library itself.
 *
 * @throws {ConfigError} if `schema` or `catalogTable` is not a valid identifier.
 * @example
 * const { sql } = generateModuleFieldCatalogBaseSql({ schema: 'zg_sec' });
 */
declare function generateModuleFieldCatalogBaseSql(opts?: ModuleFieldCatalogBaseSqlOptions): RowPolicySqlResult;

/** A single developer-registered module-field mapping. */
interface ModuleFieldCatalogEntry {
    /** Business-facing module key, e.g. `'email_management'`. Not spliced into SQL — any non-empty string. */
    moduleKey: string;
    /** Business-facing field key, e.g. `'surname'`. Not spliced into SQL — any non-empty string. */
    fieldKey: string;
    /** Real table name this field lives on. Validated as a SQL identifier. */
    tableName: string;
    /** Real column name this field lives on. Validated as a SQL identifier. */
    columnName: string;
}
interface ModuleFieldLocation {
    tableName: string;
    columnName: string;
}
/**
 * A developer-built, read-only mapping from business-facing
 * `(moduleKey, fieldKey)` pairs to real `(tableName, columnName)` pairs.
 * Built once via {@link createModuleFieldCatalog}; never written to at
 * runtime by anyone, admin included.
 */
interface ModuleFieldCatalog {
    /** Field keys registered for a module — never includes table/column names. */
    listFields(moduleKey: string): string[];
    /** Every distinct table name referenced by a module's registered fields. */
    tablesForModule(moduleKey: string): string[];
    /** @internal Resolves a field to its real location. Not part of the admin-facing surface. */
    resolve(moduleKey: string, fieldKey: string): ModuleFieldLocation;
}
/**
 * Builds a {@link ModuleFieldCatalog} from developer-supplied entries. Call
 * once, at startup, from reviewed application code — never from a request
 * handler; there is no function anywhere in this library that adds to,
 * updates, or removes a catalog entry at runtime.
 *
 * @throws {ConfigError} if a `tableName`/`columnName` is not a valid SQL
 *   identifier, or if the same `(moduleKey, fieldKey)` pair is registered
 *   more than once.
 * @example
 * const catalog = createModuleFieldCatalog([
 *   { moduleKey: 'email_management', fieldKey: 'name', tableName: 'contacts', columnName: 'name' },
 *   { moduleKey: 'email_management', fieldKey: 'age', tableName: 'profiles', columnName: 'age' },
 * ]);
 */
declare function createModuleFieldCatalog(entries: ModuleFieldCatalogEntry[]): ModuleFieldCatalog;
/**
 * Fetches entries from a persisted {@link ModuleFieldCatalogRepository} and
 * builds a {@link ModuleFieldCatalog} from them — a one-shot, synchronous
 * snapshot built the same way {@link createModuleFieldCatalog} already
 * builds one. Does not reflect later writes to the repository; call this
 * again to see updates.
 *
 * @throws {ConfigError} same as {@link createModuleFieldCatalog}.
 * @example
 * const catalog = await loadModuleFieldCatalog(repository);
 */
declare function loadModuleFieldCatalog(repository: ModuleFieldCatalogRepository, filter?: ListModuleFieldCatalogEntriesFilter): Promise<ModuleFieldCatalog>;

interface GrantModuleColumnAccessInput {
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
declare function grantModuleColumnAccess(catalog: ModuleFieldCatalog, repo: ColumnPolicyRepository, input: GrantModuleColumnAccessInput): Promise<ColumnPolicy>;
interface GrantModuleRowConstraintInput {
    moduleKey: string;
    /** Every field here must resolve to the same table. */
    fields: {
        fieldKey: string;
        allowedValues: RowPolicyConstraintValue[];
    }[];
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
declare function grantModuleRowConstraint(catalog: ModuleFieldCatalog, repo: RowPolicyRepository, input: GrantModuleRowConstraintInput): Promise<RowPolicy>;
interface GrantModuleScopeInput {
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
declare function grantModuleScope(catalog: ModuleFieldCatalog, repo: RowPolicyRepository, input: GrantModuleScopeInput): Promise<RowPolicy[]>;

/**
 * Creates a module field catalog entry (data-only, no DDL).
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
declare function createModuleFieldCatalogEntry(repository: ModuleFieldCatalogRepository, input: CreateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry>;
/**
 * Updates a module field catalog entry by id (data-only, no DDL). Returns
 * null if not found.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
declare function updateModuleFieldCatalogEntry(repository: ModuleFieldCatalogRepository, input: UpdateModuleFieldCatalogEntryInput): Promise<PersistedModuleFieldCatalogEntry | null>;
/**
 * Deletes a module field catalog entry by id (data-only, no DDL). Returns
 * true if deleted.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
declare function deleteModuleFieldCatalogEntry(repository: ModuleFieldCatalogRepository, id: string): Promise<boolean>;
/**
 * Lists module field catalog entries, optionally filtered by `moduleKey`.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
declare function listModuleFieldCatalogEntries(repository: ModuleFieldCatalogRepository, filter?: ListModuleFieldCatalogEntriesFilter): Promise<PersistedModuleFieldCatalogEntry[]>;
/**
 * Gets a single module field catalog entry by id.
 *
 * This library does not gate, check, or assume any particular caller role
 * for this function — consistent with every other function on this admin
 * surface (`assignRole`, `setGrants`, `createRole`, `grantModuleColumnAccess`,
 * etc.; none of them restrict by role). Deciding which role(s) in your own
 * application — an "admin" role, a module-owner role, a seed/CI script, or
 * any other role you define — may call this is entirely your application's
 * responsibility.
 */
declare function getModuleFieldCatalogEntry(repository: ModuleFieldCatalogRepository, id: string): Promise<PersistedModuleFieldCatalogEntry | null>;

/** Options for {@link generateUserRowPolicyBaseSql}. */
interface UserRowPolicyBaseSqlOptions {
    /** Schema for the policy table and the evaluation functions. Defaults to `public`. */
    schema?: string;
    /** Policy storage table. Defaults to `user_row_policies`. */
    policyTable?: string;
    /**
     * Core assignments table read for `bypassRoleIds` (same shape as the row-policy option; use
     * `toRowPolicyCoreMapping(schemaMapping)` for a custom mapping). Defaults to zap-grant's standard tables.
     */
    core?: RowPolicyCoreMapping;
    /** Session GUC names. Only `userIdGuc` is used (no organization is needed). Defaults to `zapgrant.user_id`. */
    session?: RowPolicySessionConfig;
}
/**
 * Generates the shared objects for user row policies: the policy storage table (with CHECK constraints on every
 * stored name, mode and kind), its audit columns and trigger, `zg_user_row_check` and `zg_user_row_filter`.
 * Re-runnable: every statement is `IF NOT EXISTS`, `OR REPLACE` or `DROP … IF EXISTS` first.
 *
 * The SQL is returned for review and is never executed by the library. Apply it once per database, then enable each
 * protected table with {@link generateUserRowPolicyTableSql}.
 *
 * @param opts schema, policy table, core assignments mapping (for bypass roles) and session GUC names.
 * @returns `{ sql }` to apply.
 * @throws {ConfigError} if a name is not a plain identifier or the GUC name is malformed.
 * @example
 * const { sql } = generateUserRowPolicyBaseSql({ schema: 'mis_ingestion' });
 * // review, then apply in a migration
 */
declare function generateUserRowPolicyBaseSql(opts?: UserRowPolicyBaseSqlOptions): {
    sql: string;
};

/** Options for {@link generateUserRowPolicyTableSql}. */
interface UserRowPolicyTableSqlOptions {
    /** Schema of the protected table. Defaults to `public`. */
    schema?: string;
    /** The protected table. */
    table: string;
    /** Schema holding `zg_user_row_filter` / `zg_user_row_check` (the base SQL's `schema`). Defaults to `public`. */
    policySchema?: string;
    /** Name of the restrictive policy. Defaults to `zg_user_row_access`. */
    policyName?: string;
    /**
     * Filter writes too: `UPDATE` / `DELETE` reach only visible rows and an `INSERT` / `UPDATE` producing a row the
     * caller could not see is rejected. Defaults to `true`. `false` makes it a `SELECT`-only policy, which leaves writes
     * effectively unprotected (see the remarks).
     */
    includeWrites?: boolean;
    /**
     * Add a permissive allow-all policy so the table is not hidden when it has no other permissive policy. Defaults to
     * `true`. Set `false` when the table already has permissive policies (e.g. role-based row policies) that the user
     * row policy should narrow; any base policy from an earlier standalone apply is then dropped.
     */
    standalone?: boolean;
}
/**
 * Generates the per-table SQL that enables row-level security and adds the user row policy: one `RESTRICTIVE` policy
 * whose decision (`zg_user_row_filter`) is computed once per statement in a sub-select, with a cheap per-row check.
 * Restrictive means it only ever narrows what other policies allow; with `standalone` (the default) a permissive
 * allow-all policy is added so the table stays readable for users the user row policy allows. Re-runnable.
 *
 * The SQL is returned for review and is never executed by the library.
 *
 * @remarks
 * **Rollout:** once applied, the table's active user row policies take effect at once; with the default
 * `whenNoRecord: 'deny'`, a user without support records sees no rows. Create the policies (and their support data)
 * first.
 *
 * **Role separation is required.** Plain `ENABLE ROW LEVEL SECURITY` (never `FORCE`): Postgres never applies row-level
 * security to the table owner, superusers or `BYPASSRLS` roles. The application must connect as a non-owner role
 * with `SELECT` on the protected table, the support tables, the policy table and (for bypass roles) the assignments
 * table; migrations and admin tools keep their own role and are unaffected.
 *
 * **Writes (default: filtered).** With `includeWrites` (the default) the policy covers every command: `UPDATE` /
 * `DELETE` reach only rows the caller can see, and an `INSERT` / `UPDATE` producing a row the caller could not see is
 * rejected (SQLSTATE 42501). `includeWrites: false` makes it a `SELECT` policy, and then writes are **not**
 * protected: Postgres applies `SELECT` policies to an `UPDATE` / `DELETE` only when the statement reads columns, so a
 * bare `DELETE FROM t` or `UPDATE t SET c = 'x'` reaches every row, while an `UPDATE` that reads columns and moves a
 * row out of view, or an `INSERT … RETURNING` of an invisible row, is rejected. Run background writers as the owner
 * role in either mode.
 *
 * @param opts protected table, policy schema/name, `includeWrites`, `standalone`.
 * @returns `{ sql }` to apply.
 * @throws {ConfigError} if a name is not a plain identifier or a flag is not a boolean.
 * @example
 * const { sql } = generateUserRowPolicyTableSql({
 *   schema: 'mis_ingestion',
 *   table: 'processing_email',
 *   policySchema: 'mis_ingestion',
 * });
 */
declare function generateUserRowPolicyTableSql(opts: UserRowPolicyTableSqlOptions): {
    sql: string;
};

/**
 * Creates a user row policy (data only, no DDL). The policy filters nothing until its protected table's setup SQL
 * (`generateUserRowPolicyTableSql`) is applied; the result reports that as `enforced`.
 *
 * @param repository e.g. `createPgUserRowPolicyRepository(pool)`.
 * @param input protected table, target column, support table/columns, optional junction/scope, modes, bypass roles.
 * @returns the stored policy.
 * @throws {ConfigError} for an invalid name, mode, kind, role id, unsupported column type or a recursive setup.
 * @throws {InvalidReferenceError} for a missing table/column or a declared kind that does not match the column.
 * @example
 * await createUserRowPolicy(repo, {
 *   table: { schema: 'mis_ingestion', name: 'processing_email' },
 *   targetColumn: 'lender_code',
 *   support: { schema: 'mis_ingestion', table: 'mis_lender_assignments', userColumn: 'user_id', valueColumn: 'lender_code' },
 *   whenNoRecord: 'allow',
 * });
 */
declare function createUserRowPolicy(repository: UserRowPolicyRepository, input: CreateUserRowPolicyInput): Promise<UserRowPolicy>;
/**
 * Updates a user row policy: omitted fields keep their value, given nested objects replace the stored ones whole,
 * `junction: null` removes the junction; the merged policy is validated again in full.
 *
 * @returns the updated policy, or `null` when no policy has that id.
 * @throws {ConfigError} / {InvalidReferenceError} as {@link createUserRowPolicy}.
 * @example
 * await updateUserRowPolicy(repo, { id, whenNoRecord: 'deny', active: false });
 */
declare function updateUserRowPolicy(repository: UserRowPolicyRepository, input: UpdateUserRowPolicyInput): Promise<UserRowPolicy | null>;
/**
 * Deletes a user row policy (the support table is never touched).
 *
 * @returns `true` if it existed.
 * @example
 * await deleteUserRowPolicy(repo, id);
 */
declare function deleteUserRowPolicy(repository: UserRowPolicyRepository, id: string): Promise<boolean>;
/**
 * Gets one user row policy.
 *
 * @returns the policy, or `null` when no policy has that id.
 * @example
 * const policy = await getUserRowPolicy(repo, id);
 */
declare function getUserRowPolicy(repository: UserRowPolicyRepository, id: string): Promise<UserRowPolicy | null>;
/**
 * Lists user row policies, optionally for one protected table and/or by active state.
 *
 * @returns policies ordered by protected table, then creation time.
 * @throws {ConfigError} if the filter's table names are not plain identifiers.
 * @example
 * const policies = await listUserRowPolicies(repo, { table: { schema: 'mis_ingestion', name: 'processing_email' } });
 */
declare function listUserRowPolicies(repository: UserRowPolicyRepository, filter?: ListUserRowPoliciesFilter): Promise<UserRowPolicy[]>;

/**
 * The user row decision as a WHERE fragment, for queries that do not go through Postgres row-level security (or to
 * check what a user would see). The decision comes from the same database function RLS uses, so both select the same
 * rows. `FALSE` = nothing, `TRUE` = everything; otherwise `"alias"."column"::text = ANY($n::text[])` per check.
 *
 * @param repository a repository built on a **pool** (the decision is read on a short, rolled-back transaction).
 * @param input the user id (`null` = no identity) and protected table (`schema` defaults to `public`).
 * @param alias the protected table's alias in your query.
 * @param paramOffset `$n` of the first parameter, as in `scopeWhere`.
 * @returns `{ sql, params }`.
 * @throws {ConfigError} for an invalid alias, offset or table name, or a repository not built on a pool.
 * @example
 * const w = await userRowWhere(repo, { userId, schema: 'mis_ingestion', table: 'processing_email' }, 'e', 1);
 * await pool.query(`SELECT * FROM mis_ingestion.processing_email e WHERE ${w.sql}`, w.params);
 */
declare function userRowWhere(repository: UserRowPolicyRepository, input: {
    userId: string | null;
    schema?: string;
    table: string;
}, alias: string, paramOffset: number): Promise<ScopeWhereResult>;

export { AccessMap, AccessRepository, AddRoleParentInput, AdminDepartment, AdminRepository, AdminRole, AdminUser, type AssertColumnsWritableOptions, AssignRoleInput, type CallerIdentity, CheckInput, CheckResult, ColumnPolicy, ColumnPolicyLocation, ColumnPolicyRepository, type ConfigError, CopyAssignmentsInput, CreateColumnPolicyInput, CreateModuleFieldCatalogEntryInput, CreateRowPolicyInput, CreateUserRowPolicyInput, type CyclicRoleInheritanceError, type DuplicateAssignment, type DuplicateAssignmentError, type DuplicateCatalogEntryError, type DuplicateNameError, type DuplicateRoleParentError, EnforceContext, EnforceOptions, ExplainResult, type ExternalUser, type ForbiddenError, type GrantModuleColumnAccessInput, type GrantModuleRowConstraintInput, type GrantModuleScopeInput, type IdentityAwarePoolOptions, type InvalidReferenceError, ListColumnPoliciesFilter, ListModuleFieldCatalogEntriesFilter, ListRowPoliciesFilter, ListUserRowPoliciesFilter, type ModuleFieldCatalog, type ModuleFieldCatalogBaseSqlOptions, type ModuleFieldCatalogEntry, ModuleFieldCatalogRepository, type ModuleFieldLocation, PersistedModuleFieldCatalogEntry, type PgExecutor, type PgPoolLike, RemoveGrantInput, RemoveRoleParentInput, RevokeRoleInput, RowPolicy, RowPolicyBaseSqlOptions, RowPolicyConstraintValue, RowPolicyCoreMapping, type RowPolicyIdentity, RowPolicyRepository, RowPolicySessionConfig, RowPolicySqlResult, RowPolicyTableSqlOptions, SchemaMapping, Scope, ScopeWhereResult, SetAssignmentActiveInput, SetGrantActiveInput, SetGrantsInput, SetUserAssignmentsActiveInput, TableScopeDeclaration, type ToRowPolicyCoreMappingOptions, UpdateColumnPolicyInput, UpdateDepartmentInput, UpdateModuleFieldCatalogEntryInput, UpdateRoleInput, UpdateRowPolicyInput, UpdateUserRowPolicyInput, UserRowPolicy, type UserRowPolicyBaseSqlOptions, UserRowPolicyRepository, type UserRowPolicyTableSqlOptions, type WritableQueryExecutor, addRoleParent, assertColumnsWritable, assignRole, check, copyAssignments, createColumnPolicy, createConfigError, createCyclicRoleInheritanceError, createDuplicateAssignmentError, createDuplicateCatalogEntryError, createDuplicateNameError, createDuplicateRoleParentError, createForbiddenError, createIdentityAwarePool, createInvalidReferenceError, createModuleFieldCatalog, createModuleFieldCatalogEntry, createRowPolicy, createUserRowPolicy, deleteColumnPolicy, deleteModuleFieldCatalogEntry, deleteRowPolicy, deleteUserRowPolicy, enforce, explain, generateModuleFieldCatalogBaseSql, generateRowPolicyBaseSql, generateRowPolicyTableSql, generateUserRowPolicyBaseSql, generateUserRowPolicyTableSql, getColumnPolicy, getModuleFieldCatalogEntry, getRowPolicy, getUserRowPolicy, grantModuleColumnAccess, grantModuleRowConstraint, grantModuleScope, isConfigError, isCyclicRoleInheritanceError, isDuplicateAssignmentError, isDuplicateCatalogEntryError, isDuplicateNameError, isDuplicateRoleParentError, isForbiddenError, isInvalidReferenceError, listColumnPolicies, listModuleFieldCatalogEntries, listRoleAncestors, listRoleParents, listRowPolicies, listUserRowPolicies, loadModuleFieldCatalog, removeGrant, removeRoleParent, revokeRole, scopeWhere, setAssignmentActive, setCallerIdentity, setGrantActive, setGrants, setRowPolicyIdentity, setUserAssignmentsActive, syncUsers, toRowPolicyCoreMapping, updateColumnPolicy, updateDepartment, updateModuleFieldCatalogEntry, updateRole, updateRowPolicy, updateUserRowPolicy, userRowWhere, withCallerIdentity, withCallerTransaction, withRowPolicyIdentity };
