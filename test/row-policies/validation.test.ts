import { describe, expect, it } from 'vitest';
import { validateAndNormalizeConstraints } from '@/engine/row-policies/validation.js';
import { isConfigError } from '@/shared/errors.js';
import type { RowPolicyConstraints } from '@/engine/row-policies/policy-types.js';

function fieldOf(constraints: unknown): string | undefined {
  try {
    validateAndNormalizeConstraints(constraints as RowPolicyConstraints);
  } catch (err) {
    if (isConfigError(err)) return err.field;
    throw err;
  }
  return undefined;
}

describe('validateAndNormalizeConstraints — allowed values', () => {
  // A value JSON cannot hold (undefined, NaN, Infinity) used to be stored as null, which then admitted every row
  // whose column is NULL; objects and nested arrays can never equal a column value.
  it.each([
    ['undefined', undefined],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['an object', { a: 1 }],
    ['a nested array', ['APAC']],
    ['a bigint', BigInt(1)],
  ])('rejects %s', (_label, value) => {
    expect(fieldOf({ region: ['APAC', value] })).toBe('rowPolicy.constraints.region');
  });

  it('accepts strings, finite numbers, booleans and an explicit null', () => {
    expect(validateAndNormalizeConstraints({ region: ['APAC', 1, 2.5, true, false, null] })).toEqual({
      region: ['APAC', 1, 2.5, true, false, null],
    });
  });
});
