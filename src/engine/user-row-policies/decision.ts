import { createConfigError } from '@/shared/errors.js';
import { quoteIdent } from '@/engine/schema-mapping.js';
import type { ScopeWhereResult } from '@/engine/types.js';
import type { UserRowDecision } from '@/engine/user-row-policies/policy-types.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const DECISION_FIELD = 'userRowPolicy.decision';

function isObject(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Turns the `jsonb` returned by `zg_user_row_filter` into a {@link UserRowDecision}. Anything that is not exactly one
 * of the three shapes is rejected rather than guessed at: a malformed decision must never be read as "allow".
 *
 * @throws {ConfigError} (field `userRowPolicy.decision`) for an unknown kind, a filter without checks, a check whose
 *   column is not a plain identifier, or values that are not a non-empty array of strings.
 */
export function parseUserRowDecision(raw: unknown): UserRowDecision {
  if (!isObject(raw)) throw createConfigError(DECISION_FIELD);
  if (raw.kind === 'deny') return { kind: 'deny' };
  if (raw.kind === 'allow') return { kind: 'allow' };
  if (raw.kind !== 'filter' || !Array.isArray(raw.checks) || raw.checks.length === 0) {
    throw createConfigError(DECISION_FIELD);
  }
  const checks = raw.checks.map((check: unknown) => {
    if (
      !isObject(check) ||
      typeof check.column !== 'string' ||
      !IDENTIFIER_PATTERN.test(check.column) ||
      !Array.isArray(check.values) ||
      check.values.length === 0 ||
      !check.values.every((v: unknown) => typeof v === 'string')
    ) {
      throw createConfigError(DECISION_FIELD);
    }
    return { column: check.column, values: check.values };
  });
  return { kind: 'filter', checks };
}

/**
 * Builds a WHERE fragment that selects exactly the rows a decision allows: `FALSE` for deny, `TRUE` for allow, and
 * otherwise one `"alias"."column"::text = ANY($n::text[])` per check, joined with `AND` (every check must pass; a NULL
 * column never matches). Each check's values are one bind parameter; nothing from the decision is spliced into the
 * SQL except validated, quoted column names.
 *
 * @param decision the user's decision for the table.
 * @param alias the table alias used in the caller's query (a plain identifier).
 * @param paramOffset the `$n` number of the first parameter (an integer ≥ 1), as in `scopeWhere`.
 * @returns `{ sql, params }` with `params` to append at `paramOffset`.
 * @throws {ConfigError} if `alias` or a column is not a plain identifier, or `paramOffset` is not an integer ≥ 1.
 * @example
 * const w = userRowDecisionWhere({ kind: 'filter', checks: [{ column: 'lender_code', values: ['UNITY'] }] }, 'r', 2);
 * // w.sql === '"r"."lender_code"::text = ANY($2::text[])', w.params === [['UNITY']]
 */
export function userRowDecisionWhere(
  decision: UserRowDecision,
  alias: string,
  paramOffset: number
): ScopeWhereResult {
  if (typeof alias !== 'string' || !IDENTIFIER_PATTERN.test(alias)) {
    throw createConfigError('userRowPolicy.where.alias');
  }
  if (!Number.isInteger(paramOffset) || paramOffset < 1) {
    throw createConfigError('userRowPolicy.where.paramOffset');
  }
  if (decision.kind === 'deny') return { sql: 'FALSE', params: [] };
  if (decision.kind === 'allow') return { sql: 'TRUE', params: [] };

  const parts: string[] = [];
  const params: unknown[] = [];
  decision.checks.forEach((check, i) => {
    if (!IDENTIFIER_PATTERN.test(check.column)) throw createConfigError('userRowPolicy.where.column');
    parts.push(`${quoteIdent(alias)}.${quoteIdent(check.column)}::text = ANY($${paramOffset + i}::text[])`);
    params.push([...check.values]);
  });
  return { sql: parts.length === 1 ? parts.join('') : `(${parts.join(' AND ')})`, params };
}
