import { describe, expect, it } from 'vitest';
import { createPgAdapter } from '@/adapters/backends/pg.js';
import { ConfigError } from '@/shared/errors.js';

describe('createPgAdapter', () => {
  it('throws ConfigError when no pool is given', () => {
    // @ts-expect-error intentionally omitting the required argument
    expect(() => createPgAdapter(undefined)).toThrow(ConfigError);
  });
});
