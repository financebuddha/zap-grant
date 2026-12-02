import { describe, expect, it } from 'vitest';
import {
  createConfigError,
  createCyclicRoleInheritanceError,
  createDuplicateCatalogEntryError,
  createDuplicateNameError,
  createDuplicateRoleParentError,
  createForbiddenError,
  isConfigError,
  isCyclicRoleInheritanceError,
  isDuplicateCatalogEntryError,
  isDuplicateNameError,
  isDuplicateRoleParentError,
  isForbiddenError,
} from '@/shared/errors.js';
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

describe('createCyclicRoleInheritanceError', () => {
  it('extends Error only, carries childRoleId/parentRoleId, and names them in the message', () => {
    const err = createCyclicRoleInheritanceError('child', 'parent');
    expect(err).toBeInstanceOf(Error);
    expect(isCyclicRoleInheritanceError(err)).toBe(true);
    expect(err.childRoleId).toBe('child');
    expect(err.parentRoleId).toBe('parent');
    expect(err.message).toContain('child');
    expect(err.message).toContain('parent');
  });
});

describe('createDuplicateRoleParentError', () => {
  it('extends Error only, carries childRoleId/parentRoleId/cause, and names them in the message', () => {
    const cause = new Error('unique violation');
    const err = createDuplicateRoleParentError('child', 'parent', cause);
    expect(err).toBeInstanceOf(Error);
    expect(isDuplicateRoleParentError(err)).toBe(true);
    expect(err.childRoleId).toBe('child');
    expect(err.parentRoleId).toBe('parent');
    expect(err.cause).toBe(cause);
    expect(err.message).toContain('child');
    expect(err.message).toContain('parent');
  });

  it('works without a cause', () => {
    const err = createDuplicateRoleParentError('child', 'parent');
    expect(err.cause).toBeUndefined();
  });
});

describe('createDuplicateCatalogEntryError', () => {
  it('extends Error only, carries moduleKey/fieldKey/cause, and names them in the message', () => {
    const cause = new Error('unique violation');
    const err = createDuplicateCatalogEntryError('m', 'f', cause);
    expect(err).toBeInstanceOf(Error);
    expect(isDuplicateCatalogEntryError(err)).toBe(true);
    expect(err.moduleKey).toBe('m');
    expect(err.fieldKey).toBe('f');
    expect(err.cause).toBe(cause);
    expect(err.message).toContain('m');
    expect(err.message).toContain('f');
  });

  it('works without a cause', () => {
    const err = createDuplicateCatalogEntryError('m', 'f');
    expect(err.cause).toBeUndefined();
  });
});

describe('createDuplicateNameError', () => {
  it('carries entity, name and cause, and is identified by its guard', () => {
    const cause = new Error('driver');
    const err = createDuplicateNameError('role', 'head', cause);
    expect(err).toBeInstanceOf(Error);
    expect(isDuplicateNameError(err)).toBe(true);
    expect(err.entity).toBe('role');
    expect(err.duplicateName).toBe('head');
    expect(err.cause).toBe(cause);
    expect(err.message).toContain('"head"');
  });

  it('omits cause when none is given, and the guard rejects other errors', () => {
    const err = createDuplicateNameError('department', 'Ops');
    expect(err.cause).toBeUndefined();
    expect(isDuplicateNameError(new Error('x'))).toBe(false);
    expect(isDuplicateNameError(undefined)).toBe(false);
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
