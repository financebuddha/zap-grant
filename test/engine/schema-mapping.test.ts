import { describe, expect, it } from 'vitest';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import {
  ADMIN_UI_SCHEMA_MAPPING,
  DEFAULT_SCHEMA_MAPPING,
  quoteIdent,
  quoteQualified,
  resolveSchemaMapping,
} from '@/engine/schema-mapping.js';

describe('resolveSchemaMapping', () => {
  it('returns the defaults when no partial is given', () => {
    expect(resolveSchemaMapping()).toEqual(DEFAULT_SCHEMA_MAPPING);
    expect(resolveSchemaMapping(undefined)).toEqual(DEFAULT_SCHEMA_MAPPING);
  });

  it('deep-merges a partial override, leaving unspecified tables/columns at their default', () => {
    const resolved = resolveSchemaMapping({
      orgs: { table: 'companies', name: 'company_name' },
    });

    expect(resolved.orgs).toEqual({ table: 'companies', id: 'id', name: 'company_name' });
    expect(resolved.departments).toEqual(DEFAULT_SCHEMA_MAPPING.departments);
    expect(resolved.assignments).toEqual(DEFAULT_SCHEMA_MAPPING.assignments);
  });

  it('merges overrides across multiple tables independently', () => {
    const resolved = resolveSchemaMapping({
      orgs: { table: 'companies' },
      assignments: { table: 'role_assignments', userId: 'account_id' },
    });

    expect(resolved.orgs.table).toBe('companies');
    expect(resolved.assignments.table).toBe('role_assignments');
    expect(resolved.assignments.userId).toBe('account_id');
    expect(resolved.assignments.roleId).toBe('role_id'); // untouched, still default
  });

  it('rejects an identifier with special characters, naming the offending field', () => {
    expect(() => resolveSchemaMapping({ orgs: { table: 'companies; DROP TABLE orgs;--' } })).toThrow(
      /Missing or invalid config/
    );
    try {
      resolveSchemaMapping({ orgs: { table: 'bad name' } });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('orgs.table');
    }
  });

  it('rejects an identifier starting with a digit', () => {
    expect(() => resolveSchemaMapping({ modules: { table: '1modules' } })).toThrow(
      /Missing or invalid config/
    );
  });

  it('rejects a column name that is not a string (e.g. a boolean from JSON config)', () => {
    for (const value of [true, false, null, 1]) {
      try {
        resolveSchemaMapping({ assignments: { active: value as unknown as string } });
        expect.unreachable();
      } catch (err) {
        expect(isConfigError(err)).toBe(true);
        expect((err as ConfigError).field).toContain('assignments.active');
      }
    }
  });

  it('accepts identifiers with letters, digits, and underscores', () => {
    expect(() => resolveSchemaMapping({ orgs: { table: 'org_v2', id: 'org_id_2' } })).not.toThrow();
  });

  it('resolves roleParents to its defaults and deep-merges an override', () => {
    expect(resolveSchemaMapping().roleParents).toEqual({
      table: 'role_parents',
      childRoleId: 'child_role_id',
      parentRoleId: 'parent_role_id',
    });

    const resolved = resolveSchemaMapping({ roleParents: { table: 'role_parents' } });
    expect(resolved.roleParents).toEqual({
      table: 'role_parents',
      childRoleId: 'child_role_id',
      parentRoleId: 'parent_role_id',
    });
  });

  it('rejects an invalid identifier in roleParents', () => {
    expect(() => resolveSchemaMapping({ roleParents: { table: 'bad-name' } })).toThrow(
      /Missing or invalid config/
    );
    try {
      resolveSchemaMapping({ roleParents: { childRoleId: 'bad col' } });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('roleParents.childRoleId');
    }
  });
});

describe('quoteIdent', () => {
  it('wraps an identifier in double quotes', () => {
    expect(quoteIdent('orgs')).toBe('"orgs"');
  });

  it('escapes an embedded double quote', () => {
    expect(quoteIdent('weird"name')).toBe('"weird""name"');
  });
});

describe('schema field', () => {
  it('defaults to public', () => {
    expect(resolveSchemaMapping().schema).toBe('public');
    expect(resolveSchemaMapping({}).schema).toBe('public');
  });

  it('accepts a custom schema', () => {
    expect(resolveSchemaMapping({ schema: 'zg_core' }).schema).toBe('zg_core');
  });

  it('rejects an invalid schema identifier, naming the field', () => {
    try {
      resolveSchemaMapping({ schema: 'zg core; DROP TABLE orgs;--' });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('schema');
    }
  });
});

describe('quoteQualified', () => {
  it('returns an unqualified identifier for public/undefined schema', () => {
    expect(quoteQualified('public', 'orgs')).toBe('"orgs"');
    expect(quoteQualified(undefined, 'orgs')).toBe('"orgs"');
  });

  it('qualifies with a non-public schema', () => {
    expect(quoteQualified('zg_core', 'orgs')).toBe('"zg_core"."orgs"');
  });
});

describe('optional admin-UI mapping fields', () => {
  it('leaves the three optional columns unset in the defaults', () => {
    expect(DEFAULT_SCHEMA_MAPPING.assignments).not.toHaveProperty('active');
    expect(DEFAULT_SCHEMA_MAPPING.grants).not.toHaveProperty('active');
    expect(DEFAULT_SCHEMA_MAPPING.grants).not.toHaveProperty('orgId');
    const resolved = resolveSchemaMapping();
    expect(resolved.assignments.active).toBeUndefined();
    expect(resolved.grants.active).toBeUndefined();
    expect(resolved.grants.orgId).toBeUndefined();
  });

  it('ADMIN_UI_SCHEMA_MAPPING turns all three on with the default column names', () => {
    const resolved = resolveSchemaMapping(ADMIN_UI_SCHEMA_MAPPING);
    expect(resolved.assignments.active).toBe('active');
    expect(resolved.grants.active).toBe('active');
    expect(resolved.grants.orgId).toBe('org_id');
    // everything else is still the default
    expect(resolved.grants.roleId).toBe('role_id');
    expect(resolved.assignments.table).toBe('assignments');
  });

  it.each([
    ['assignments.active', { assignments: { active: 'bad name' } }],
    ['grants.active', { grants: { active: '1active' } }],
    ['grants.orgId', { grants: { orgId: 'org_id; DROP TABLE x' } }],
  ])('rejects an invalid %s, naming the field', (field, partial) => {
    try {
      resolveSchemaMapping(partial);
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain(field);
    }
  });

  it('accepts custom valid names for the optional fields', () => {
    const resolved = resolveSchemaMapping({
      assignments: { active: 'is_enabled' },
      grants: { active: 'enabled', orgId: 'company_id' },
    });
    expect(resolved.assignments.active).toBe('is_enabled');
    expect(resolved.grants.orgId).toBe('company_id');
  });
});
