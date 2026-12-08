import { createConfigError } from '@/shared/errors.js';
import type { UserRowColumnKind, UserRowNoMatch } from '@/engine/user-row-policies/policy-types.js';

const IDENTIFIER_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Prefix of every `ConfigError` field raised for a user row policy. */
export const FIELD = 'userRowPolicy';

/**
 * A user row policy with every default applied and every name validated. This is the shape the repository stores and
 * the shape an update is merged onto.
 */
export interface NormalizedUserRowPolicy {
  table: { schema: string; name: string };
  targetColumn: string;
  support: {
    schema: string;
    table: string;
    userColumn: string;
    userKind: UserRowColumnKind;
    valueColumn: string;
    valueKind: UserRowColumnKind;
    keyColumn: string | null;
    scope: { column: string; value: string } | null;
  };
  junction: { schema: string; table: string; userColumn: string; keyColumn: string } | null;
  whenNoRecord: UserRowNoMatch;
  whenNoIdentity: UserRowNoMatch;
  bypassRoleIds: string[];
  active: boolean;
}

/** A plain Postgres identifier, or `ConfigError` naming `field`. */
export function assertIdentifier(value: unknown, field: string): string {
  if (typeof value !== 'string' || !IDENTIFIER_PATTERN.test(value)) throw createConfigError(field);
  return value;
}

/** `'deny'` / `'allow'`, or `ConfigError` naming `field`. */
export function assertNoMatch(value: unknown, field: string): UserRowNoMatch {
  if (value !== 'deny' && value !== 'allow') throw createConfigError(field);
  return value;
}

/** `'scalar'` / `'array'`, or `ConfigError` naming `field`. */
export function assertKind(value: unknown, field: string): UserRowColumnKind {
  if (value !== 'scalar' && value !== 'array') throw createConfigError(field);
  return value;
}

function assertBoolean(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw createConfigError(field);
  return value;
}

function assertRoleIds(value: unknown, field: string): string[] {
  if (!Array.isArray(value)) throw createConfigError(field);
  value.forEach((id, i) => {
    if (typeof id !== 'string' || !UUID_PATTERN.test(id)) throw createConfigError(`${field}[${i}]`);
  });
  return [...new Set(value as string[])];
}

/**
 * Checks every rule of a normalized policy that needs no database: identifiers, enums, role ids, and the pairing rules
 * (`junction` ⇔ `support.keyColumn`; no array user column with a junction; `scope` needs a column and a string value).
 * Returns the policy with `bypassRoleIds` de-duplicated.
 *
 * @throws {ConfigError} naming the first offending field (e.g. `userRowPolicy.support.valueColumn`).
 */
export function validateNormalizedPolicy(p: NormalizedUserRowPolicy): NormalizedUserRowPolicy {
  assertIdentifier(p.table.schema, `${FIELD}.table.schema`);
  assertIdentifier(p.table.name, `${FIELD}.table.name`);
  assertIdentifier(p.targetColumn, `${FIELD}.targetColumn`);

  const s = p.support;
  assertIdentifier(s.schema, `${FIELD}.support.schema`);
  assertIdentifier(s.table, `${FIELD}.support.table`);
  assertIdentifier(s.userColumn, `${FIELD}.support.userColumn`);
  assertKind(s.userKind, `${FIELD}.support.userKind`);
  assertIdentifier(s.valueColumn, `${FIELD}.support.valueColumn`);
  assertKind(s.valueKind, `${FIELD}.support.valueKind`);
  if (s.keyColumn !== null) assertIdentifier(s.keyColumn, `${FIELD}.support.keyColumn`);
  if (s.scope !== null) {
    assertIdentifier(s.scope.column, `${FIELD}.support.scope.column`);
    if (typeof s.scope.value !== 'string') throw createConfigError(`${FIELD}.support.scope.value`);
  }

  const j = p.junction;
  if (j !== null) {
    assertIdentifier(j.schema, `${FIELD}.junction.schema`);
    assertIdentifier(j.table, `${FIELD}.junction.table`);
    assertIdentifier(j.userColumn, `${FIELD}.junction.userColumn`);
    assertIdentifier(j.keyColumn, `${FIELD}.junction.keyColumn`);
    if (s.keyColumn === null) throw createConfigError(`${FIELD}.support.keyColumn`);
    if (s.userKind !== 'scalar') throw createConfigError(`${FIELD}.support.userKind`);
  } else if (s.keyColumn !== null) {
    throw createConfigError(`${FIELD}.junction`);
  }

  assertNoMatch(p.whenNoRecord, `${FIELD}.whenNoRecord`);
  assertNoMatch(p.whenNoIdentity, `${FIELD}.whenNoIdentity`);
  const bypassRoleIds = assertRoleIds(p.bypassRoleIds, `${FIELD}.bypassRoleIds`);
  assertBoolean(p.active, `${FIELD}.active`);
  // Duplicate role ids carry no meaning; store each once.
  return { ...p, bypassRoleIds };
}
