// Postgres driver-error helpers shared by the pg adapters (moved out of pg.ts / pg-admin.ts, unchanged).

const PG_UNIQUE_VIOLATION = '23505';
const PG_FOREIGN_KEY_VIOLATION = '23503';

export function pgErrorCode(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return undefined;
}

export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_UNIQUE_VIOLATION;
}

export function isForeignKeyViolation(err: unknown): boolean {
  return pgErrorCode(err) === PG_FOREIGN_KEY_VIOLATION;
}

/**
 * Postgres's `detail` message for a FK violation looks like
 * `Key (role_id)=(...) is not present in table "roles".` — parse the column
 * name and offending value out of it so {@link InvalidReferenceError} can
 * name the field, same discipline as the unique-violation case. Falls back
 * to an unparsed field name if the driver ever changes this format; the
 * original error is always attached as `cause` either way.
 */
export function parseForeignKeyDetail(err: unknown): { field: string; value: string } | null {
  if (typeof err !== 'object' || err === null || !('detail' in err) || typeof err.detail !== 'string') {
    return null;
  }
  const match = /Key \(([^)]+)\)=\(([^)]+)\)/.exec(err.detail);
  if (!match?.[1] || !match[2]) return null;
  return { field: match[1], value: match[2] };
}
