/**
 * Thrown when a required piece of configuration is missing or invalid, e.g.
 * constructing the Postgres adapter without a pool.
 *
 * Extends only the built-in `Error` — never a framework-specific error base
 * (not `GraphQLError`, not an Express error-handler shape). Translating this
 * into a transport-specific response is the consumer's or an adapter's job.
 *
 * @example
 * throw new ConfigError('pool');
 */
export class ConfigError extends Error {
  constructor(public readonly field: string) {
    super(`Missing or invalid config: ${field}`);
    this.name = 'ConfigError';
  }
}

/**
 * Thrown by {@link enforce} when access is denied or an endpoint is not
 * mapped. Extends only the built-in `Error`.
 *
 * @example
 * throw new ForbiddenError('Mutation.updateCampaign');
 */
export class ForbiddenError extends Error {
  constructor(public readonly endpointKey?: string) {
    super(endpointKey ? `Forbidden: ${endpointKey}` : 'Forbidden');
    this.name = 'ForbiddenError';
  }
}

/** The (user, role, org, department) tuple that already existed, carried on {@link DuplicateAssignmentError}. */
export interface DuplicateAssignment {
  userId: string;
  roleId: string;
  orgId: string;
  departmentId: string | null;
}

/**
 * Thrown by an {@link AccessRepository}'s `assignRole` when the exact
 * (user, role, org, department) assignment already exists. Every shipped
 * adapter normalizes its backend's native uniqueness error to this, so
 * consuming code can catch one error type regardless of backend. Names the
 * specific assignment that collided — same discipline as {@link ConfigError}
 * naming its field — so a caller doesn't have to re-derive it from their own
 * call site to log or report it usefully.
 *
 * @example
 * try {
 *   await assignRole(repository, { userId, roleId, orgId, departmentId });
 * } catch (err) {
 *   if (err instanceof DuplicateAssignmentError) {
 *     console.log(err.assignment.userId, err.assignment.roleId);
 *   }
 * }
 */
export class DuplicateAssignmentError extends Error {
  constructor(
    public readonly assignment: DuplicateAssignment,
    public readonly cause?: unknown
  ) {
    super(
      `Assignment already exists for user ${assignment.userId}, role ${assignment.roleId}, ` +
        `org ${assignment.orgId}, department ${assignment.departmentId ?? '(whole org)'}`
    );
    this.name = 'DuplicateAssignmentError';
  }
}

/**
 * Thrown when a value that must be a primitive string (or, for nullable
 * fields, `null`) is anything else — most importantly an object. TypeScript
 * types like `CheckInput`'s `userId: string` are compile-time only; if a
 * consuming app forwards unvalidated input (e.g. a raw JSON request body)
 * straight into `check()`/`explain()`/the admin functions, an attacker who
 * sends an object instead of a string (e.g. `{ "userId": { "$ne": null } }`)
 * can turn a query-language-based backend's filter into an operator
 * injection, matching far more than intended — a real authorization bypass,
 * not a theoretical one. The Mongo adapter checks every value it would
 * otherwise place into a filter and throws this instead of ever handing an
 * attacker-controlled object to the driver.
 *
 * @example
 * // userId came straight from req.body with no validation:
 * await check(repository, { userId: req.body.userId, orgId, module, action });
 * // throws InvalidInputError('userId', { $ne: null }) instead of matching
 * // every assignment regardless of the real userId.
 */
export class InvalidInputError extends Error {
  constructor(
    public readonly field: string,
    public readonly received: unknown
  ) {
    super(
      `Invalid input for "${field}": expected a string, got ${received === null ? 'null' : typeof received}`
    );
    this.name = 'InvalidInputError';
  }
}

/**
 * Thrown by `assignRole`/`setGrants` when a referenced id doesn't exist —
 * e.g. a `roleId` nobody ever created, or (Postgres only) an `orgId`/
 * `departmentId` with no matching row. Postgres enforces this via foreign
 * keys and this normalizes the raw constraint-violation driver error into
 * one typed error, same discipline as {@link DuplicateAssignmentError}
 * normalizing unique-violation errors. The Mongo and in-memory adapters
 * have no database-level foreign keys, so they run an explicit existence
 * check and throw this directly — but they can only check what they
 * actually track as an entity (roles, modules); they don't model orgs or
 * departments as separate collections at all, so an unknown `orgId`/
 * `departmentId` is accepted on those two adapters (same as any other
 * never-before-seen org/department id would be — this library doesn't
 * require pre-registering orgs/departments, only roles and modules).
 *
 * @example
 * try {
 *   await assignRole(repository, { userId, roleId: 'role-does-not-exist', orgId, departmentId });
 * } catch (err) {
 *   if (err instanceof InvalidReferenceError) {
 *     console.log(err.field, err.value); // 'roleId', 'role-does-not-exist'
 *   }
 * }
 */
export class InvalidReferenceError extends Error {
  constructor(
    public readonly field: string,
    public readonly value: unknown,
    public readonly cause?: unknown
  ) {
    super(`Invalid reference for "${field}": ${String(value)} does not exist`);
    this.name = 'InvalidReferenceError';
  }
}
