import { createConfigError } from '@/shared/errors.js';
import type {
  CreateUserRowPolicyInput,
  UpdateUserRowPolicyInput,
  UserRowJunction,
  UserRowSupport,
  UserRowTableRef,
} from '@/engine/user-row-policies/policy-types.js';
import {
  FIELD,
  type NormalizedUserRowPolicy,
  validateNormalizedPolicy,
} from '@/engine/user-row-policies/validation.js';

const DEFAULT_SCHEMA = 'public';

function isObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

function normalizeTable(table: UserRowTableRef | undefined): NormalizedUserRowPolicy['table'] {
  if (!isObject(table)) throw createConfigError(`${FIELD}.table`);
  return { schema: table.schema ?? DEFAULT_SCHEMA, name: table.name };
}

function normalizeSupport(support: UserRowSupport | undefined): NormalizedUserRowPolicy['support'] {
  if (!isObject(support)) throw createConfigError(`${FIELD}.support`);
  if (support.scope !== undefined && !isObject(support.scope)) {
    throw createConfigError(`${FIELD}.support.scope`);
  }
  return {
    schema: support.schema ?? DEFAULT_SCHEMA,
    table: support.table,
    userColumn: support.userColumn,
    userKind: support.userKind ?? 'scalar',
    valueColumn: support.valueColumn,
    valueKind: support.valueKind ?? 'scalar',
    keyColumn: support.keyColumn ?? null,
    scope: support.scope ? { column: support.scope.column, value: support.scope.value } : null,
  };
}

function normalizeJunction(
  junction: UserRowJunction | null | undefined
): NormalizedUserRowPolicy['junction'] {
  if (junction == null) return null;
  if (!isObject(junction)) throw createConfigError(`${FIELD}.junction`);
  return {
    schema: junction.schema ?? DEFAULT_SCHEMA,
    table: junction.table,
    userColumn: junction.userColumn,
    keyColumn: junction.keyColumn,
  };
}

/**
 * Applies every default (`public` schemas, `'deny'` / `'deny'`, no bypass roles, active, scalar kinds) and validates
 * the result.
 *
 * @throws {ConfigError} naming the first invalid field.
 */
export function normalizeCreateInput(input: CreateUserRowPolicyInput): NormalizedUserRowPolicy {
  if (!isObject(input)) throw createConfigError(FIELD);
  return validateNormalizedPolicy({
    table: normalizeTable(input.table),
    targetColumn: input.targetColumn,
    support: normalizeSupport(input.support),
    junction: normalizeJunction(input.junction),
    whenNoRecord: input.whenNoRecord ?? 'deny',
    whenNoIdentity: input.whenNoIdentity ?? 'deny',
    bypassRoleIds: input.bypassRoleIds ?? [],
    active: input.active ?? true,
  });
}

/**
 * Merges an update onto a stored policy: omitted fields keep their value, given nested objects replace the stored
 * ones whole (their own defaults apply), `junction: null` removes the junction. The result is validated in full.
 *
 * @throws {ConfigError} naming the first invalid field of the merged policy.
 */
export function mergeUpdate(
  stored: NormalizedUserRowPolicy,
  patch: UpdateUserRowPolicyInput
): NormalizedUserRowPolicy {
  if (!isObject(patch)) throw createConfigError(FIELD);
  // Omitted means "keep"; any given value is taken and validated below. `junction: null` is a real value (remove).
  return validateNormalizedPolicy({
    table: patch.table !== undefined ? normalizeTable(patch.table) : stored.table,
    targetColumn: patch.targetColumn ?? stored.targetColumn,
    support: patch.support !== undefined ? normalizeSupport(patch.support) : stored.support,
    junction: patch.junction !== undefined ? normalizeJunction(patch.junction) : stored.junction,
    whenNoRecord: patch.whenNoRecord ?? stored.whenNoRecord,
    whenNoIdentity: patch.whenNoIdentity ?? stored.whenNoIdentity,
    bypassRoleIds: patch.bypassRoleIds ?? stored.bypassRoleIds,
    active: patch.active ?? stored.active,
  });
}
