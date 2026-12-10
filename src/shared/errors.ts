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
export interface ConfigError extends Error {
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
export function createConfigError(field: string): ConfigError {
  const err = new Error(`Missing or invalid config: ${field}`) as ConfigError;
  err.name = 'ConfigError';
  err.field = field;
  return err;
}

export function isConfigError(err: unknown): err is ConfigError {
  return err instanceof Error && err.name === 'ConfigError';
}

/** Thrown by {@link enforce} when access is denied or an endpoint is not mapped. */
export interface ForbiddenError extends Error {
  name: 'ForbiddenError';
  endpointKey?: string;
}

/**
 * Creates a {@link ForbiddenError}.
 * @example
 * throw createForbiddenError('Mutation.updateCampaign');
 */
export function createForbiddenError(endpointKey?: string): ForbiddenError {
  const err = new Error(endpointKey ? `Forbidden: ${endpointKey}` : 'Forbidden') as ForbiddenError;
  err.name = 'ForbiddenError';
  err.endpointKey = endpointKey;
  return err;
}

export function isForbiddenError(err: unknown): err is ForbiddenError {
  return err instanceof Error && err.name === 'ForbiddenError';
}

/** The (user, role, org, department) tuple that already existed, carried on {@link DuplicateAssignmentError}. */
export interface DuplicateAssignment {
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
export interface DuplicateAssignmentError extends Error {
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
export function createDuplicateAssignmentError(
  assignment: DuplicateAssignment,
  cause?: unknown
): DuplicateAssignmentError {
  const err = new Error(
    `Assignment already exists for user ${assignment.userId}, role ${assignment.roleId}, ` +
      `org ${assignment.orgId}, department ${assignment.departmentId ?? '(whole org)'}`,
    cause !== undefined ? { cause } : undefined
  ) as DuplicateAssignmentError;
  err.name = 'DuplicateAssignmentError';
  err.assignment = assignment;
  err.cause = cause;
  return err;
}

export function isDuplicateAssignmentError(err: unknown): err is DuplicateAssignmentError {
  return err instanceof Error && err.name === 'DuplicateAssignmentError';
}

/**
 * Thrown by `assignRole`/`setGrants` when a referenced id doesn't exist —
 * e.g. a `roleId` nobody ever created, or an `orgId`/`departmentId` with no
 * matching row. Postgres enforces this via foreign keys; this normalizes
 * the raw constraint-violation driver error into one typed error, same
 * discipline as {@link DuplicateAssignmentError} normalizing unique-violation
 * errors.
 */
export interface InvalidReferenceError extends Error {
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
export function createInvalidReferenceError(
  field: string,
  value: unknown,
  cause?: unknown
): InvalidReferenceError {
  const err = new Error(
    `Invalid reference for "${field}": ${String(value)} does not exist`,
    cause !== undefined ? { cause } : undefined
  ) as InvalidReferenceError;
  err.name = 'InvalidReferenceError';
  err.field = field;
  err.value = value;
  err.cause = cause;
  return err;
}

export function isInvalidReferenceError(err: unknown): err is InvalidReferenceError {
  return err instanceof Error && err.name === 'InvalidReferenceError';
}

/**
 * Thrown by `addRoleParent` when adding a `(childRoleId, parentRoleId)`
 * edge would create a cycle in the role-inheritance graph — either a
 * direct self-reference (`childRoleId === parentRoleId`) or a transitive
 * one (`childRoleId` is already reachable as an ancestor of
 * `parentRoleId`).
 */
export interface CyclicRoleInheritanceError extends Error {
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
export function createCyclicRoleInheritanceError(
  childRoleId: string,
  parentRoleId: string
): CyclicRoleInheritanceError {
  const err = new Error(
    `Adding role "${parentRoleId}" as a parent of role "${childRoleId}" would create a cycle`
  ) as CyclicRoleInheritanceError;
  err.name = 'CyclicRoleInheritanceError';
  err.childRoleId = childRoleId;
  err.parentRoleId = parentRoleId;
  return err;
}

export function isCyclicRoleInheritanceError(err: unknown): err is CyclicRoleInheritanceError {
  return err instanceof Error && err.name === 'CyclicRoleInheritanceError';
}

/**
 * Thrown by `addRoleParent` when the exact `(childRoleId, parentRoleId)`
 * edge already exists — distinct from {@link CyclicRoleInheritanceError}
 * since a duplicate edge is valid and non-cyclic, just already present.
 */
export interface DuplicateRoleParentError extends Error {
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
export function createDuplicateRoleParentError(
  childRoleId: string,
  parentRoleId: string,
  cause?: unknown
): DuplicateRoleParentError {
  const err = new Error(
    `Role "${childRoleId}" already has role "${parentRoleId}" as a parent`,
    cause !== undefined ? { cause } : undefined
  ) as DuplicateRoleParentError;
  err.name = 'DuplicateRoleParentError';
  err.childRoleId = childRoleId;
  err.parentRoleId = parentRoleId;
  err.cause = cause;
  return err;
}

export function isDuplicateRoleParentError(err: unknown): err is DuplicateRoleParentError {
  return err instanceof Error && err.name === 'DuplicateRoleParentError';
}

/**
 * Thrown by a `ModuleFieldCatalogRepository`'s `createEntry` when the exact
 * `(moduleKey, fieldKey)` pair already has a stored catalog entry. Every
 * shipped adapter normalizes its backend's native uniqueness error to this,
 * same discipline as {@link DuplicateAssignmentError}.
 */
export interface DuplicateCatalogEntryError extends Error {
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
export function createDuplicateCatalogEntryError(
  moduleKey: string,
  fieldKey: string,
  cause?: unknown
): DuplicateCatalogEntryError {
  const err = new Error(
    `Catalog entry already exists for module "${moduleKey}", field "${fieldKey}"`,
    cause !== undefined ? { cause } : undefined
  ) as DuplicateCatalogEntryError;
  err.name = 'DuplicateCatalogEntryError';
  err.moduleKey = moduleKey;
  err.fieldKey = fieldKey;
  err.cause = cause;
  return err;
}

export function isDuplicateCatalogEntryError(err: unknown): err is DuplicateCatalogEntryError {
  return err instanceof Error && err.name === 'DuplicateCatalogEntryError';
}

/**
 * Thrown by `updateRole` / `updateDepartment` when the new name collides with
 * another row's unique name. Every shipped adapter normalizes its backend's
 * native uniqueness error to this, same discipline as {@link DuplicateAssignmentError}.
 */
export interface DuplicateNameError extends Error {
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
export function createDuplicateNameError(
  entity: string,
  duplicateName: string,
  cause?: unknown
): DuplicateNameError {
  const err = new Error(
    `A ${entity} named "${duplicateName}" already exists`,
    cause !== undefined ? { cause } : undefined
  ) as DuplicateNameError;
  err.name = 'DuplicateNameError';
  err.entity = entity;
  err.duplicateName = duplicateName;
  err.cause = cause;
  return err;
}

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
export function isDuplicateNameError(err: unknown): err is DuplicateNameError {
  return err instanceof Error && err.name === 'DuplicateNameError';
}
