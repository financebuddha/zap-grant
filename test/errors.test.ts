import { describe, expect, it } from 'vitest';
import { createConfigError, createForbiddenError, isConfigError, isForbiddenError } from '@/shared/errors.js';
import { noopLogger } from '@/shared/types.js';

describe('createConfigError', () => {
  it('extends Error only, carries the field name, and names it in the message', () => {
    const err = createConfigError('pool');
    expect(err).toBeInstanceOf(Error);
    expect(isConfigError(err)).toBe(true);
    expect(err.field).toBe('pool');
    expect(err.message).toContain('pool');
  });
});

describe('createForbiddenError', () => {
  it('extends Error only and carries the endpoint key when given', () => {
    const err = createForbiddenError('Mutation.updateCampaign');
    expect(err).toBeInstanceOf(Error);
    expect(isForbiddenError(err)).toBe(true);
    expect(err.endpointKey).toBe('Mutation.updateCampaign');
  });

  it('works without an endpoint key', () => {
    const err = createForbiddenError();
    expect(err.endpointKey).toBeUndefined();
    expect(err.message).toBe('Forbidden');
  });
});

describe('noopLogger', () => {
  it('does nothing for all three levels, without throwing', () => {
    expect(() => {
      noopLogger.debug('x');
      noopLogger.warn('y', { a: 1 });
      noopLogger.error('z');
    }).not.toThrow();
  });
});
