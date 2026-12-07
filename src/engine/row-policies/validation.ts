import { createConfigError } from '@/shared/errors.js';
import type { RowPolicyConstraints } from '@/engine/row-policies/policy-types.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

export function assertPolicyIdentifier(value: string, label: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) {
    throw createConfigError(label);
  }
  return value;
}

export function assertUuidLike(value: string, label: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw createConfigError(label);
  }
  return value;
}

function isConstraintValue(value: unknown): value is RowPolicyConstraints[string][number] {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  return typeof value === 'number' && Number.isFinite(value);
}

export function validateAndNormalizeConstraints(
  constraints: RowPolicyConstraints,
  labelPrefix = 'rowPolicy.constraints'
): RowPolicyConstraints {
  const raw = constraints as unknown;
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createConfigError(labelPrefix);
  }
  // Zero constraints is intentionally allowed: a policy with no column
  // constraints is satisfied vacuously by every row, meaning "this
  // role/org/department sees every row in the table, no further value
  // filter" — a legitimate dimension-only policy, not a mistake to guard
  // against (e.g. specs/module-field-catalog's grantModuleScope).
  const entries = Object.entries(raw as Record<string, unknown>);
  const out: RowPolicyConstraints = {};
  for (const [column, values] of entries) {
    assertPolicyIdentifier(column, `${labelPrefix}.${column}`);
    if (!Array.isArray(values) || values.length === 0) {
      throw createConfigError(`${labelPrefix}.${column} (allowed values must be a non-empty array)`);
    }
    // Only values JSON stores as themselves: undefined, NaN and Infinity would be stored as null (admitting every
    // row whose column is NULL), and objects or nested arrays can never equal a column value.
    if (!values.every(isConstraintValue)) {
      throw createConfigError(`${labelPrefix}.${column}`);
    }
    out[column] = values;
  }
  return out;
}
