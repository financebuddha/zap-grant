import { describe, expect, it } from 'vitest';
import { ConfigError, ForbiddenError } from '@/shared/errors.js';
import { noopLogger } from '@/shared/types.js';

describe('ConfigError', () => {
  it('extends Error only, carries the field name, and names it in the message', () => {
    const err = new ConfigError('pool');
    expect(err).toBeInstanceOf(Error);
    expect(err.constructor).toBe(ConfigError);
    expect(err.field).toBe('pool');
    expect(err.message).toContain('pool');
  });
});

describe('ForbiddenError', () => {
  it('extends Error only and carries the endpoint key when given', () => {
    const err = new ForbiddenError('Mutation.updateCampaign');
    expect(err).toBeInstanceOf(Error);
    expect(err.constructor).toBe(ForbiddenError);
    expect(err.endpointKey).toBe('Mutation.updateCampaign');
  });

  it('works without an endpoint key', () => {
    const err = new ForbiddenError();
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
