import { describe, expect, it } from 'vitest';
import { resolveSchemaMapping } from '@/engine/schema-mapping.js';
import { toRowPolicyCoreMapping } from '@/engine/row-policies/schema-mapping-bridge.js';
import { generateRowPolicyBaseSql } from '@/engine/row-policies/sql.js';
import { generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';

describe('toRowPolicyCoreMapping', () => {
  it('derives assignments/roles mapping from the default schemaMapping', () => {
    const schemaMapping = resolveSchemaMapping();
    const core = toRowPolicyCoreMapping(schemaMapping);
    // schemaMapping.schema defaults to 'public' now (schema-qualified-mapping
    // feature); 'public' and undefined are equivalent through quoteQualified.
    expect(core.assignments).toEqual({
      schema: 'public',
      table: 'assignments',
      userId: 'user_id',
      roleId: 'role_id',
      orgId: 'org_id',
      departmentId: 'department_id',
    });
    expect(core.roles).toEqual({ schema: 'public', table: 'roles', id: 'id' });
  });

  it('derives from a custom schemaMapping — configured once, not twice', () => {
    const schemaMapping = resolveSchemaMapping({
      assignments: { table: 'role_assignments', userId: 'uid', orgId: 'oid', departmentId: 'did' },
      roles: { table: 'custom_roles' },
    });
    const core = toRowPolicyCoreMapping(schemaMapping);
    expect(core.assignments.table).toBe('role_assignments');
    expect(core.assignments.userId).toBe('uid');
    expect(core.assignments.orgId).toBe('oid');
    expect(core.assignments.departmentId).toBe('did');
    expect(core.roles.table).toBe('custom_roles');

    // Round-trips straight into the base SQL generators, no further config needed.
    const { sql: rowSql } = generateRowPolicyBaseSql({ core });
    expect(rowSql).toContain('FROM "public"."role_assignments" a');
    expect(rowSql).toContain('a."uid"');

    const { sql: colSql } = generateColumnPolicyBaseSql({ core });
    expect(colSql).toContain('FROM "public"."role_assignments" a');
    expect(colSql).toContain('a."uid"');
  });

  it('applies an explicit schema to both assignments and roles', () => {
    const schemaMapping = resolveSchemaMapping();
    const core = toRowPolicyCoreMapping(schemaMapping, { schema: 'authz' });
    expect(core.assignments.schema).toBe('authz');
    expect(core.roles.schema).toBe('authz');

    const { sql } = generateRowPolicyBaseSql({ core });
    expect(sql).toContain('FROM "authz"."assignments" a');
  });

  it('inherits schema from schemaMapping.schema when opts.schema is not given', () => {
    const schemaMapping = resolveSchemaMapping({ schema: 'zg_core' });
    const core = toRowPolicyCoreMapping(schemaMapping);
    expect(core.assignments.schema).toBe('zg_core');
    expect(core.roles.schema).toBe('zg_core');
  });

  it('lets an explicit opts.schema override schemaMapping.schema', () => {
    const schemaMapping = resolveSchemaMapping({ schema: 'zg_core' });
    const core = toRowPolicyCoreMapping(schemaMapping, { schema: 'authz' });
    expect(core.assignments.schema).toBe('authz');
    expect(core.roles.schema).toBe('authz');
  });
});

describe('toRowPolicyCoreMapping with assignments.active', () => {
  it('omits `active` entirely when the column is not mapped', () => {
    const core = toRowPolicyCoreMapping(resolveSchemaMapping());
    expect(core.assignments).not.toHaveProperty('active');
  });

  it('forwards the mapped `active` column', () => {
    const core = toRowPolicyCoreMapping(resolveSchemaMapping({ assignments: { active: 'is_enabled' } }));
    expect(core.assignments.active).toBe('is_enabled');
  });
});
