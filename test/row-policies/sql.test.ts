import { describe, expect, it } from 'vitest';
import { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
import { isConfigError } from '@/shared/errors.js';

describe('generateRowPolicyBaseSql', () => {
  it('generates base table and evaluation function with defaults', () => {
    const { sql } = generateRowPolicyBaseSql();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "public"."row_policies"');
    expect(sql).toContain('table_name text NOT NULL');
    expect(sql).toContain('constraints jsonb NOT NULL');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_row_visible"');
    expect(sql).toContain("current_setting('zapgrant.user_id', true)");
    expect(sql).toContain("current_setting('zapgrant.org_id', true)");
    expect(sql).toContain('FROM "public"."assignments" a');
    // Created/updated metadata (specs/audit-metadata/)
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_current_caller_id"');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_set_audit_columns"');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "created_at" timestamptz NOT NULL DEFAULT now()');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS "updated_at" timestamptz NOT NULL DEFAULT now()');
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "created_by" uuid DEFAULT "public"."zg_current_caller_id"()'
    );
    expect(sql).toContain(
      'ADD COLUMN IF NOT EXISTS "updated_by" uuid DEFAULT "public"."zg_current_caller_id"()'
    );
    expect(sql).toContain('CREATE TRIGGER "zg_audit_columns"');
    expect(sql).toContain('BEFORE UPDATE ON "public"."row_policies"');
  });

  it('respects custom schema and policy table names', () => {
    const { sql } = generateRowPolicyBaseSql({ schema: 'secure', policyTable: 'row_policies' });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "secure"."row_policies"');
    expect(sql).toContain('FUNCTION "secure"."zg_row_visible"');
    expect(sql).toContain('FROM "secure"."row_policies" p');
  });

  it('rejects invalid identifiers with ConfigError', () => {
    expect.assertions(2);
    try {
      generateRowPolicyBaseSql({ schema: 'bad-name' });
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as { field?: string }).field).toContain('rowPolicy.base.schema');
    }
  });

  it('rejects invalid core mapping identifiers', () => {
    expect(() =>
      generateRowPolicyBaseSql({
        core: {
          assignments: {
            table: 'assignments;drop',
            userId: 'user_id',
            roleId: 'role_id',
            orgId: 'org_id',
            departmentId: 'department_id',
          },
          roles: { table: 'roles', id: 'id' },
        },
      })
    ).toThrow();
  });

  it('supports configurable core assignments schema and session GUCs', () => {
    const { sql } = generateRowPolicyBaseSql({
      core: {
        assignments: {
          schema: 'authz',
          table: 'role_assignments',
          userId: 'uid',
          roleId: 'rid',
          orgId: 'oid',
          departmentId: 'did',
        },
        roles: { schema: 'authz', table: 'roles', id: 'id' },
      },
      session: { userIdGuc: 'myapp.user_id', orgIdGuc: 'myapp.org_id' },
    });
    expect(sql).toContain('FROM "authz"."role_assignments" a');
    expect(sql).toContain('a."uid"');
    expect(sql).toContain("current_setting('myapp.user_id', true)");
    expect(sql).toContain("current_setting('myapp.org_id', true)");
  });

  it('rejects invalid session GUC names', () => {
    expect(() =>
      generateRowPolicyBaseSql({ session: { userIdGuc: 'bad-guc', orgIdGuc: 'zapgrant.org_id' } })
    ).toThrow();
  });
});

describe('generateRowPolicyTableSql', () => {
  it('generates enable RLS (never force) and a FOR ALL policy covering reads and writes', () => {
    const { sql } = generateRowPolicyTableSql({ table: 'marketing_reports' });
    expect(sql).toContain('ALTER TABLE "public"."marketing_reports" ENABLE ROW LEVEL SECURITY;');
    expect(sql).not.toContain('FORCE ROW LEVEL SECURITY');
    expect(sql).toContain('DROP POLICY IF EXISTS "zg_row_access" ON "public"."marketing_reports";');
    expect(sql).toContain('CREATE POLICY "zg_row_access" ON "public"."marketing_reports"');
    expect(sql).toContain('FOR ALL');
    expect(sql).toContain(
      'USING ("public"."zg_row_visible"(\'marketing_reports\', to_jsonb("marketing_reports".*)))'
    );
    expect(sql).toContain(
      'WITH CHECK ("public"."zg_row_visible"(\'marketing_reports\', to_jsonb("marketing_reports".*)))'
    );
  });

  it('respects schema and custom names', () => {
    const { sql } = generateRowPolicyTableSql({
      schema: 'app',
      table: 'orders',
      policySchema: 'secure',
      policyName: 'orders_rls',
    });
    expect(sql).toContain('ON "app"."orders"');
    expect(sql).toContain('POLICY "orders_rls" ON "app"."orders"');
    expect(sql).toContain('USING ("secure"."zg_row_visible"(\'orders\', to_jsonb("orders".*)))');
    expect(sql).toContain('WITH CHECK ("secure"."zg_row_visible"(\'orders\', to_jsonb("orders".*)))');
  });

  it('rejects invalid table identifiers with ConfigError', () => {
    expect.assertions(2);
    try {
      generateRowPolicyTableSql({ table: 'bad-name' });
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as { field?: string }).field).toContain('rowPolicy.table.table');
    }
  });

  it('rejects invalid policy name identifiers', () => {
    expect(() => generateRowPolicyTableSql({ table: 'orders', policyName: 'nope;' })).toThrow();
  });

  it('requires table option', () => {
    // @ts-expect-error runtime validation
    expect(() => generateRowPolicyTableSql({})).toThrow();
  });
});
