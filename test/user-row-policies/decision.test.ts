import { describe, expect, it } from 'vitest';
import { parseUserRowDecision, userRowDecisionWhere } from '@/engine/user-row-policies/decision.js';
import { isConfigError } from '@/shared/errors.js';

function fieldOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (isConfigError(err)) return err.field;
    throw err;
  }
  throw new Error('expected a ConfigError');
}

describe('parseUserRowDecision', () => {
  it('reads the three shapes', () => {
    expect(parseUserRowDecision({ kind: 'deny' })).toEqual({ kind: 'deny' });
    expect(parseUserRowDecision({ kind: 'allow' })).toEqual({ kind: 'allow' });
    expect(
      parseUserRowDecision({ kind: 'filter', checks: [{ column: 'region_code', values: ['A', 'B'] }] })
    ).toEqual({ kind: 'filter', checks: [{ column: 'region_code', values: ['A', 'B'] }] });
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['an unknown kind', { kind: 'maybe' }],
    ['a filter without checks', { kind: 'filter', checks: [] }],
    ['a filter with checks not an array', { kind: 'filter', checks: {} }],
    ['a non-identifier column', { kind: 'filter', checks: [{ column: 'a;b', values: ['x'] }] }],
    ['empty values', { kind: 'filter', checks: [{ column: 'a', values: [] }] }],
    ['non-string values', { kind: 'filter', checks: [{ column: 'a', values: [1] }] }],
    ['a non-object check', { kind: 'filter', checks: ['a'] }],
  ])('rejects %s loudly (never reads it as allow)', (_label, raw) => {
    expect(fieldOf(() => parseUserRowDecision(raw))).toBe('userRowPolicy.decision');
  });
});

describe('userRowDecisionWhere', () => {
  it('deny → FALSE, allow → TRUE, no params', () => {
    expect(userRowDecisionWhere({ kind: 'deny' }, 'r', 1)).toEqual({ sql: 'FALSE', params: [] });
    expect(userRowDecisionWhere({ kind: 'allow' }, 'r', 1)).toEqual({ sql: 'TRUE', params: [] });
  });

  it('one check → one ANY over a text[] parameter at the offset', () => {
    expect(
      userRowDecisionWhere(
        { kind: 'filter', checks: [{ column: 'region_code', values: ['EMEA', 'APAC'] }] },
        'r',
        3
      )
    ).toEqual({ sql: '"r"."region_code"::text = ANY($3::text[])', params: [['EMEA', 'APAC']] });
  });

  it('several checks are ANDed, one parameter each, numbered from the offset', () => {
    const w = userRowDecisionWhere(
      {
        kind: 'filter',
        checks: [
          { column: 'region_code', values: ['A'] },
          { column: 'territory', values: ['north', 'south'] },
        ],
      },
      'e',
      5
    );
    expect(w.sql).toBe(
      '("e"."region_code"::text = ANY($5::text[]) AND "e"."territory"::text = ANY($6::text[]))'
    );
    expect(w.params).toEqual([['A'], ['north', 'south']]);
  });

  it('never puts values into the SQL text', () => {
    const w = userRowDecisionWhere(
      { kind: 'filter', checks: [{ column: 'c', values: ["x'); DROP TABLE t; --"] }] },
      'r',
      1
    );
    expect(w.sql).not.toContain('DROP');
    expect(w.params).toEqual([["x'); DROP TABLE t; --"]]);
  });

  it('returns a copy of the values (the decision is not shared)', () => {
    const values = ['A'];
    const w = userRowDecisionWhere({ kind: 'filter', checks: [{ column: 'c', values }] }, 'r', 1);
    values.push('B');
    expect(w.params).toEqual([['A']]);
  });

  it.each([
    ['userRowPolicy.where.alias', () => userRowDecisionWhere({ kind: 'allow' }, 'r x', 1)],
    ['userRowPolicy.where.paramOffset', () => userRowDecisionWhere({ kind: 'allow' }, 'r', 0)],
    ['userRowPolicy.where.paramOffset', () => userRowDecisionWhere({ kind: 'allow' }, 'r', 1.5)],
    [
      'userRowPolicy.where.column',
      () => userRowDecisionWhere({ kind: 'filter', checks: [{ column: 'a"b', values: ['x'] }] }, 'r', 1),
    ],
  ])('rejects bad input with a ConfigError naming %s', (field, fn) => {
    expect(fieldOf(fn)).toBe(field);
  });
});
