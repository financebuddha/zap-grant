import { describe, expect, it } from 'vitest';
import { createPgAdapter } from '@/adapters/backends/pg.js';
import { isConfigError } from '@/shared/errors.js';

describe('createPgAdapter', () => {
  it('throws ConfigError when no pool is given', () => {
    // @ts-expect-error intentionally omitting the required argument
    expect(() => createPgAdapter(undefined)).toThrow(/Missing or invalid config/);

    let caught: unknown;
    try {
      // @ts-expect-error intentionally omitting the required argument
      createPgAdapter(undefined);
    } catch (err) {
      caught = err;
    }
    expect(isConfigError(caught)).toBe(true);
  });
});
