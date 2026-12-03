import { describe, expect, it } from 'vitest';
import { normalizeCreateInput } from '@/engine/user-row-policies/normalize.js';
import type { CreateUserRowPolicyInput } from '@/engine/user-row-policies/policy-types.js';
import { isConfigError } from '@/shared/errors.js';

const ROLE = '11111111-1111-4111-8111-111111111111';

const base = (): CreateUserRowPolicyInput => ({
  table: { schema: 'mis_ingestion', name: 'processing_email' },
  targetColumn: 'lender_code',
  support: {
    schema: 'mis_ingestion',
    table: 'mis_lender_assignments',
    userColumn: 'user_id',
    valueColumn: 'lender_code',
  },
});

/** Runs `fn` and returns the ConfigError field it threw (fails the test when nothing or something else is thrown). */
function fieldOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (isConfigError(err)) return err.field;
    throw err;
  }
  throw new Error('expected a ConfigError');
}

describe('user row policy validation', () => {
  it('accepts a minimal pair-rows policy', () => {
    expect(() => normalizeCreateInput(base())).not.toThrow();
  });

  it.each([
    ['table.schema', (i: CreateUserRowPolicyInput) => ({ ...i, table: { schema: 'bad-name', name: 'x' } })],
    ['table.name', (i: CreateUserRowPolicyInput) => ({ ...i, table: { name: 'x; drop' } })],
    ['targetColumn', (i: CreateUserRowPolicyInput) => ({ ...i, targetColumn: '1col' })],
    ['support.schema', (i: CreateUserRowPolicyInput) => ({ ...i, support: { ...i.support, schema: '' } })],
    ['support.table', (i: CreateUserRowPolicyInput) => ({ ...i, support: { ...i.support, table: 'a.b' } })],
    [
      'support.userColumn',
      (i: CreateUserRowPolicyInput) => ({ ...i, support: { ...i.support, userColumn: 'u"' } }),
    ],
    [
      'support.valueColumn',
      (i: CreateUserRowPolicyInput) => ({ ...i, support: { ...i.support, valueColumn: ' v' } }),
    ],
    [
      'support.userKind',
      (i: CreateUserRowPolicyInput) => ({ ...i, support: { ...i.support, userKind: 'list' as never } }),
    ],
    [
      'support.valueKind',
      (i: CreateUserRowPolicyInput) => ({ ...i, support: { ...i.support, valueKind: 'jsonb' as never } }),
    ],
    [
      'support.scope.column',
      (i: CreateUserRowPolicyInput) => ({
        ...i,
        support: { ...i.support, scope: { column: '-', value: 'x' } },
      }),
    ],
    [
      'support.scope.value',
      (i: CreateUserRowPolicyInput) => ({
        ...i,
        support: { ...i.support, scope: { column: 'kind', value: 3 as never } },
      }),
    ],
    ['whenNoRecord', (i: CreateUserRowPolicyInput) => ({ ...i, whenNoRecord: 'hide' as never })],
    ['whenNoIdentity', (i: CreateUserRowPolicyInput) => ({ ...i, whenNoIdentity: true as never })],
    ['bypassRoleIds', (i: CreateUserRowPolicyInput) => ({ ...i, bypassRoleIds: 'r' as never })],
    ['bypassRoleIds[1]', (i: CreateUserRowPolicyInput) => ({ ...i, bypassRoleIds: [ROLE, 'not-a-uuid'] })],
    ['active', (i: CreateUserRowPolicyInput) => ({ ...i, active: 'yes' as never })],
  ])('rejects an invalid %s with a ConfigError naming it', (field, change) => {
    expect(fieldOf(() => normalizeCreateInput(change(base())))).toBe(`userRowPolicy.${field}`);
  });

  it('rejects a missing table, support or input object', () => {
    expect(fieldOf(() => normalizeCreateInput(null as never))).toBe('userRowPolicy');
    expect(fieldOf(() => normalizeCreateInput({ ...base(), table: undefined as never }))).toBe(
      'userRowPolicy.table'
    );
    expect(fieldOf(() => normalizeCreateInput({ ...base(), support: undefined as never }))).toBe(
      'userRowPolicy.support'
    );
  });

  describe('junction pairing', () => {
    const junction = { table: 'user_teams', userColumn: 'user_id', keyColumn: 'team_id' };

    it('accepts a junction with support.keyColumn', () => {
      const p = normalizeCreateInput({
        ...base(),
        junction,
        support: { ...base().support, keyColumn: 'team_id' },
      });
      expect(p.junction).toEqual({ schema: 'public', ...junction });
    });

    it('requires support.keyColumn with a junction', () => {
      expect(fieldOf(() => normalizeCreateInput({ ...base(), junction }))).toBe(
        'userRowPolicy.support.keyColumn'
      );
    });

    it('rejects support.keyColumn without a junction', () => {
      expect(
        fieldOf(() =>
          normalizeCreateInput({ ...base(), support: { ...base().support, keyColumn: 'team_id' } })
        )
      ).toBe('userRowPolicy.junction');
    });

    it('rejects an array user column with a junction (the junction holds the user)', () => {
      expect(
        fieldOf(() =>
          normalizeCreateInput({
            ...base(),
            junction,
            support: { ...base().support, keyColumn: 'team_id', userKind: 'array' },
          })
        )
      ).toBe('userRowPolicy.support.userKind');
    });

    it.each(['schema', 'table', 'userColumn', 'keyColumn'] as const)('validates junction.%s', (key) => {
      expect(
        fieldOf(() =>
          normalizeCreateInput({
            ...base(),
            junction: { ...junction, [key]: 'bad name' },
            support: { ...base().support, keyColumn: 'team_id' },
          })
        )
      ).toBe(`userRowPolicy.junction.${key}`);
    });
  });
});
