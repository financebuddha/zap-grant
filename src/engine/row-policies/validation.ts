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

export function validateAndNormalizeConstraints(
  constraints: RowPolicyConstraints,
  labelPrefix = 'rowPolicy.constraints'
): RowPolicyConstraints {
  const raw = constraints as unknown;
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw createConfigError(labelPrefix);
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) {
    throw createConfigError(`${labelPrefix} (at least one column constraint required)`);
  }
  const out: RowPolicyConstraints = {};
  for (const [column, values] of entries) {
    assertPolicyIdentifier(column, `${labelPrefix}.${column}`);
    if (!Array.isArray(values) || values.length === 0) {
      throw createConfigError(`${labelPrefix}.${column} (allowed values must be a non-empty array)`);
    }
    out[column] = values.map((v) => v as RowPolicyConstraints[string][number]);
  }
  return out;
}
