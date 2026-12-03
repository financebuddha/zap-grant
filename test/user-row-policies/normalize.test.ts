import { describe, expect, it } from 'vitest';
import { mergeUpdate, normalizeCreateInput } from '@/engine/user-row-policies/normalize.js';
import { isConfigError } from '@/shared/errors.js';

const ROLE = '11111111-1111-4111-8111-111111111111';

const stored = () =>
  normalizeCreateInput({
    table: { name: 'reports' },
    targetColumn: 'lender_code',
    support: { table: 'assignments_map', userColumn: 'user_id', valueColumn: 'lender_code' },
  });

describe('normalizeCreateInput defaults', () => {
  it('fills every default', () => {
    expect(stored()).toEqual({
      table: { schema: 'public', name: 'reports' },
      targetColumn: 'lender_code',
      support: {
        schema: 'public',
        table: 'assignments_map',
        userColumn: 'user_id',
        userKind: 'scalar',
        valueColumn: 'lender_code',
        valueKind: 'scalar',
        keyColumn: null,
        scope: null,
      },
      junction: null,
      whenNoRecord: 'deny',
      whenNoIdentity: 'deny',
      bypassRoleIds: [],
      active: true,
    });
  });

  it('keeps explicit values and de-duplicates bypass roles', () => {
    const p = normalizeCreateInput({
      table: { schema: 'mis', name: 'reports' },
      targetColumn: 'lender_code',
      support: {
        schema: 'mis',
        table: 'users',
        userColumn: 'id',
        valueColumn: 'lender_codes',
        valueKind: 'array',
        scope: { column: 'kind', value: 'reports' },
      },
      whenNoRecord: 'allow',
      whenNoIdentity: 'allow',
      bypassRoleIds: [ROLE, ROLE],
      active: false,
    });
    expect(p).toMatchObject({
      support: { valueKind: 'array', scope: { column: 'kind', value: 'reports' } },
      whenNoRecord: 'allow',
      whenNoIdentity: 'allow',
      bypassRoleIds: [ROLE],
      active: false,
    });
  });
});

describe('mergeUpdate', () => {
  it('keeps every omitted field', () => {
    expect(mergeUpdate(stored(), { id: 'x' })).toEqual(stored());
    expect(mergeUpdate(stored(), { id: 'x', whenNoRecord: undefined })).toEqual(stored());
  });

  it('changes only the given scalar fields', () => {
    expect(mergeUpdate(stored(), { id: 'x', whenNoRecord: 'allow', active: false })).toEqual({
      ...stored(),
      whenNoRecord: 'allow',
      active: false,
    });
  });

  it('replaces a nested object whole, applying its defaults', () => {
    const merged = mergeUpdate(stored(), {
      id: 'x',
      support: { table: 'users', userColumn: 'id', valueColumn: 'lender_codes', valueKind: 'array' },
    });
    expect(merged.support).toEqual({
      schema: 'public',
      table: 'users',
      userColumn: 'id',
      userKind: 'scalar',
      valueColumn: 'lender_codes',
      valueKind: 'array',
      keyColumn: null,
      scope: null,
    });
  });

  it('adds and removes a junction (null removes it)', () => {
    const withJunction = mergeUpdate(stored(), {
      id: 'x',
      support: {
        table: 'team_lenders',
        userColumn: 'team_id',
        valueColumn: 'lender_code',
        keyColumn: 'team_id',
      },
      junction: { table: 'user_teams', userColumn: 'user_id', keyColumn: 'team_id' },
    });
    expect(withJunction.junction).toEqual({
      schema: 'public',
      table: 'user_teams',
      userColumn: 'user_id',
      keyColumn: 'team_id',
    });
    // Removing the junction while the support still has a key column is invalid: both must go together.
    expect(() => mergeUpdate(withJunction, { id: 'x', junction: null })).toThrow();
    const removed = mergeUpdate(withJunction, {
      id: 'x',
      junction: null,
      support: { table: 'assignments_map', userColumn: 'user_id', valueColumn: 'lender_code' },
    });
    expect(removed.junction).toBeNull();
  });

  it('validates the merged policy in full', () => {
    try {
      mergeUpdate(stored(), { id: 'x', targetColumn: 'bad column' });
      throw new Error('expected a ConfigError');
    } catch (err) {
      expect(isConfigError(err) && err.field).toBe('userRowPolicy.targetColumn');
    }
  });
});
