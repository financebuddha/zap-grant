import { describe, expect, it } from 'vitest';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import { DEFAULT_SCHEMA_MAPPING, quoteIdent, resolveSchemaMapping } from '@/engine/schema-mapping.js';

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

  it('accepts identifiers with letters, digits, and underscores', () => {
    expect(() => resolveSchemaMapping({ orgs: { table: 'org_v2', id: 'org_id_2' } })).not.toThrow();
  });

  it('resolves roleParents to its defaults and deep-merges an override', () => {
    expect(resolveSchemaMapping().roleParents).toEqual({
      table: 'zg_role_parents',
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
