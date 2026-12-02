import { afterEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_UI_SCHEMA_MAPPING } from '@/engine/schema-mapping.js';
import { testPolicyCore, testSchemaMapping } from './test-db.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('ZG_TEST_SCHEMA_MAPPING regression switch', () => {
  it('is off unless the env var is exactly "admin-ui"', () => {
    vi.stubEnv('ZG_TEST_SCHEMA_MAPPING', '');
    expect(testSchemaMapping()).toBeUndefined();
    expect(testPolicyCore()).toBeUndefined();
    vi.stubEnv('ZG_TEST_SCHEMA_MAPPING', 'nonsense');
    expect(testSchemaMapping()).toBeUndefined();
  });

  it('selects ADMIN_UI_SCHEMA_MAPPING and the matching policy core when on', () => {
    vi.stubEnv('ZG_TEST_SCHEMA_MAPPING', 'admin-ui');
    expect(testSchemaMapping()).toBe(ADMIN_UI_SCHEMA_MAPPING);
    expect(testPolicyCore()?.assignments.active).toBe('active');
  });
});
