import { describe, expect, it } from 'vitest';
import { generateColumnMaskViewSql, generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { isConfigError, type ConfigError } from '@/shared/errors.js';

describe('generateColumnPolicyBaseSql', () => {
  it('generates base table and evaluation functions with defaults', () => {
    const { sql } = generateColumnPolicyBaseSql();
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "public"."column_policies"');
    expect(sql).toContain('table_name text NOT NULL');
    expect(sql).toContain('column_name text NOT NULL');
    expect(sql).toContain('role_id uuid NOT NULL');
    expect(sql).toContain('can_read boolean NOT NULL DEFAULT true');
    expect(sql).toContain('can_write boolean NOT NULL DEFAULT false');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS can_read boolean NOT NULL DEFAULT true');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS can_write boolean NOT NULL DEFAULT false');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_column_visible"');
    expect(sql).toContain('p.can_read');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_column_writable"');
    expect(sql).toContain('p.can_write');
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
    expect(sql).toContain('BEFORE UPDATE ON "public"."column_policies"');
  });

  it('resolves schema/policyTable from location when schema/policyTable are not set', () => {
    const { sql } = generateColumnPolicyBaseSql({ location: { schema: 'zg_sec', policyTable: 'cp' } });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "zg_sec"."cp"');
  });

  it('lets an explicit schema/policyTable win over location', () => {
    const { sql } = generateColumnPolicyBaseSql({
      schema: 'explicit',
      location: { schema: 'zg_sec', policyTable: 'cp' },
    });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "explicit"."cp"');
  });

  it('respects custom schema and policy table names', () => {
    const { sql } = generateColumnPolicyBaseSql({ schema: 'secure', policyTable: 'col_policies' });
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "secure"."col_policies"');
    expect(sql).toContain('FUNCTION "secure"."zg_column_visible"');
    expect(sql).toContain('FROM "secure"."col_policies" p');
  });

  it('rejects invalid identifiers with ConfigError', () => {
    expect.assertions(2);
    try {
      generateColumnPolicyBaseSql({ schema: 'bad-name' });
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as { field?: string }).field).toContain('columnPolicy.base.schema');
    }
  });

  it('supports configurable core assignments schema and session GUCs', () => {
    const { sql } = generateColumnPolicyBaseSql({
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
      generateColumnPolicyBaseSql({ session: { userIdGuc: 'bad-guc', orgIdGuc: 'zapgrant.org_id' } })
    ).toThrow();
  });
});

describe('generateColumnMaskViewSql', () => {
  it('generates a masked view with default name, masking non-exempt columns', () => {
    const { sql } = generateColumnMaskViewSql({
      table: 'processing_emails',
      columns: ['id', 'org_id', 'lender_code', 'ssn'],
      exemptColumns: ['id', 'org_id'],
    });
    expect(sql).toContain('CREATE OR REPLACE VIEW "public"."processing_emails_secured"');
    expect(sql).toContain('WITH (security_invoker = true) AS');
    expect(sql).toContain('FROM "public"."processing_emails";');
    // exempt columns pass through unmasked
    expect(sql).toMatch(/^\s+"id"/m);
    expect(sql).toMatch(/^\s+"org_id"/m);
    // masked columns reference zg_column_visible
    expect(sql).toContain(
      'CASE WHEN "public"."zg_column_visible"(\'processing_emails\', \'lender_code\') THEN "lender_code" END AS "lender_code"'
    );
    expect(sql).toContain(
      'CASE WHEN "public"."zg_column_visible"(\'processing_emails\', \'ssn\') THEN "ssn" END AS "ssn"'
    );
  });

  it('defaults exemptColumns to none — every column masked', () => {
    const { sql } = generateColumnMaskViewSql({ table: 'orders', columns: ['id', 'total'] });
    expect(sql).toContain('CASE WHEN "public"."zg_column_visible"(\'orders\', \'id\')');
    expect(sql).toContain('CASE WHEN "public"."zg_column_visible"(\'orders\', \'total\')');
  });

  it('respects custom view name, schema, and policy schema', () => {
    const { sql } = generateColumnMaskViewSql({
      schema: 'app',
      table: 'orders',
      columns: ['id', 'total'],
      viewName: 'orders_masked',
      policySchema: 'secure',
    });
    expect(sql).toContain('CREATE OR REPLACE VIEW "app"."orders_masked"');
    expect(sql).toContain('FROM "app"."orders";');
    expect(sql).toContain('"secure"."zg_column_visible"');
  });

  it('defaults viewSchema to schema when omitted (regression)', () => {
    const { sql } = generateColumnMaskViewSql({ schema: 'biz', table: 'orders', columns: ['id'] });
    expect(sql).toContain('CREATE OR REPLACE VIEW "biz"."orders_secured"');
    expect(sql).toContain('FROM "biz"."orders";');
  });

  it('places the view in a separate viewSchema while FROM still targets schema', () => {
    const { sql } = generateColumnMaskViewSql({
      schema: 'biz',
      viewSchema: 'biz_read',
      table: 'orders',
      columns: ['id', 'total'],
    });
    expect(sql).toContain('CREATE OR REPLACE VIEW "biz_read"."orders_secured"');
    expect(sql).toContain('FROM "biz"."orders";');
    expect(sql).toContain('WITH (security_invoker = true) AS');
  });

  it('resolves policySchema/policyTable from location when not set directly', () => {
    const { sql } = generateColumnMaskViewSql({
      table: 'orders',
      columns: ['id'],
      location: { schema: 'zg_sec' },
    });
    expect(sql).toContain('"zg_sec"."zg_column_visible"');
  });

  it('lets an explicit policySchema win over location', () => {
    const { sql } = generateColumnMaskViewSql({
      table: 'orders',
      columns: ['id'],
      policySchema: 'explicit',
      location: { schema: 'zg_sec' },
    });
    expect(sql).toContain('"explicit"."zg_column_visible"');
  });

  it('rejects an invalid viewSchema identifier', () => {
    try {
      generateColumnMaskViewSql({ table: 'orders', columns: ['id'], viewSchema: 'bad schema' });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toContain('viewSchema');
    }
  });

  it('rejects invalid table/column/view identifiers with ConfigError', () => {
    expect.assertions(2);
    try {
      generateColumnMaskViewSql({ table: 'bad-name', columns: ['id'] });
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as { field?: string }).field).toContain('columnPolicy.view.table');
    }
  });

  it('rejects an invalid column identifier in the columns list', () => {
    expect(() => generateColumnMaskViewSql({ table: 'orders', columns: ['id', 'bad-col'] })).toThrow();
  });

  it('rejects an invalid exempt column identifier', () => {
    expect(() =>
      generateColumnMaskViewSql({ table: 'orders', columns: ['id'], exemptColumns: ['bad-col'] })
    ).toThrow();
  });

  it('rejects an invalid view name', () => {
    expect(() =>
      generateColumnMaskViewSql({ table: 'orders', columns: ['id'], viewName: 'nope;' })
    ).toThrow();
  });

  it('requires a non-empty columns list', () => {
    expect(() => generateColumnMaskViewSql({ table: 'orders', columns: [] })).toThrow();
  });

  it('requires table option', () => {
    // @ts-expect-error runtime validation
    expect(() => generateColumnMaskViewSql({ columns: ['id'] })).toThrow();
  });
});
