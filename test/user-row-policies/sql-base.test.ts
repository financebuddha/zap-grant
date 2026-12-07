import { describe, expect, it } from 'vitest';
import { generateUserRowPolicyBaseSql } from '@/engine/user-row-policies/sql-base.js';
import { isConfigError } from '@/shared/errors.js';

function fieldOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    if (isConfigError(err)) return err.field;
    throw err;
  }
  throw new Error('expected a ConfigError');
}

describe('generateUserRowPolicyBaseSql', () => {
  const { sql } = generateUserRowPolicyBaseSql();

  it('creates the policy table with every column and default', () => {
    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "public"."user_row_policies"');
    for (const col of [
      'table_schema text NOT NULL',
      'target_column text NOT NULL',
      'support_user_kind text NOT NULL',
      'support_value_kind text NOT NULL',
      'support_key_column text NULL',
      'scope_value text NULL',
      'junction_key_column text NULL',
      "when_no_record text NOT NULL DEFAULT 'deny'",
      "when_no_identity text NOT NULL DEFAULT 'deny'",
      "bypass_role_ids uuid[] NOT NULL DEFAULT '{}'",
      'active boolean NOT NULL DEFAULT true',
    ]) {
      expect(sql).toContain(col);
    }
  });

  it('constrains stored names, modes, kinds, junction pairing and scope pairing', () => {
    expect(sql).toContain(`table_name ~ '^[a-zA-Z_][a-zA-Z0-9_]*$'`);
    expect(sql).toContain(`(junction_table IS NULL OR junction_table ~ '^[a-zA-Z_][a-zA-Z0-9_]*$')`);
    expect(sql).toContain("when_no_record IN ('deny', 'allow') AND when_no_identity IN ('deny', 'allow')");
    expect(sql).toContain("support_user_kind IN ('scalar', 'pg_array', 'jsonb_array')");
    expect(sql).toContain('(junction_table IS NULL) = (support_key_column IS NULL)');
    expect(sql).toContain("(junction_table IS NULL OR support_user_kind = 'scalar')");
    expect(sql).toContain('(scope_column IS NULL) = (scope_value IS NULL)');
  });

  it('adds the active-policy index, audit columns and trigger', () => {
    expect(sql).toContain('CREATE INDEX IF NOT EXISTS "user_row_policies_table_idx"');
    expect(sql).toContain('WHERE active');
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_current_caller_id"');
    expect(sql).toContain('ALTER TABLE "public"."user_row_policies" ADD COLUMN IF NOT EXISTS "created_by"');
    expect(sql).toContain('DROP TRIGGER IF EXISTS "zg_audit_columns" ON "public"."user_row_policies"');
  });

  it('defines the per-row check: deny/unknown false, allow true, NULL never matches', () => {
    expect(sql).toContain('CREATE OR REPLACE FUNCTION "public"."zg_user_row_check"(d jsonb, r jsonb)');
    expect(sql).toMatch(/IMMUTABLE\s+PARALLEL SAFE/);
    expect(sql).toContain("WHEN 'allow' THEN true");
    expect(sql).toContain('ELSE false');
    expect(sql).toContain('COALESCE(');
  });

  it('defines the per-statement filter reading the user id GUC, never interpolating values', () => {
    expect(sql).toContain(
      'CREATE OR REPLACE FUNCTION "public"."zg_user_row_filter"(p_schema text, p_table text)'
    );
    expect(sql).toMatch(/LANGUAGE plpgsql\s+STABLE\s+SET search_path = pg_catalog/);
    expect(sql).toContain("current_setting('zapgrant.user_id', true)");
    expect(sql).toContain('FROM "public"."user_row_policies"');
    // Identifiers only through %I; the user id and scope value only as parameters.
    expect(sql).toContain('USING v_uid::text, p.scope_value');
    expect(sql).not.toMatch(/format\([^)]*%s[^)]*p\.scope_value/);
    expect(sql).toContain("format('lower(s.%I::text) = $1', p.support_user_column)");
    expect(sql).toContain("format(' AND s.%I::text = $2', p.scope_column)");
  });

  it('handles every support shape and both no-match modes', () => {
    for (const fragment of [
      "p.support_user_kind = 'pg_array'",
      "p.support_user_kind = 'jsonb_array'",
      "p.support_value_kind = 'pg_array'",
      "p.support_value_kind = 'jsonb_array'",
      'p.junction_table IS NOT NULL',
      "IF p.when_no_identity = 'deny' THEN",
      "IF p.when_no_record = 'deny' THEN",
      'cardinality(p.bypass_role_ids) > 0',
      `'{"kind":"allow"}'::jsonb`,
    ]) {
      expect(sql).toContain(fragment);
    }
  });

  it('reads bypass roles from the core assignments mapping, including an active column', () => {
    expect(sql).toContain('FROM "public"."assignments" a');
    expect(sql).not.toContain('AND a."active"');
    const mapped = generateUserRowPolicyBaseSql({
      core: {
        assignments: {
          schema: 'acl',
          table: 'role_assignments',
          userId: 'member_id',
          roleId: 'role_ref',
          orgId: 'org_ref',
          departmentId: 'dept_ref',
          active: 'is_active',
        },
        roles: { schema: 'acl', table: 'roles', id: 'id' },
      },
    }).sql;
    expect(mapped).toContain('FROM "acl"."role_assignments" a');
    expect(mapped).toContain('a."member_id" = v_uid');
    expect(mapped).toContain('a."role_ref" = ANY (p.bypass_role_ids)');
    expect(mapped).toContain('AND a."is_active"');
  });

  it('uses custom schema, table and GUC names', () => {
    const custom = generateUserRowPolicyBaseSql({
      schema: 'mis_ingestion',
      policyTable: 'urp',
      session: { userIdGuc: 'app.uid' },
    }).sql;
    expect(custom).toContain('CREATE TABLE IF NOT EXISTS "mis_ingestion"."urp"');
    expect(custom).toContain('"mis_ingestion"."zg_user_row_filter"');
    expect(custom).toContain('FROM "mis_ingestion"."urp"');
    expect(custom).toContain('"urp_table_idx"');
    expect(custom).toContain("current_setting('app.uid', true)");
  });

  it('is re-runnable: every object is created idempotently', () => {
    const creates = sql.match(/CREATE (OR REPLACE )?(TABLE|FUNCTION|INDEX|TRIGGER)( IF NOT EXISTS)?/g) ?? [];
    for (const c of creates) {
      if (c.startsWith('CREATE TRIGGER')) continue; // preceded by DROP TRIGGER IF EXISTS
      expect(c).toMatch(/OR REPLACE|IF NOT EXISTS/);
    }
    expect(sql).toContain('DROP TRIGGER IF EXISTS');
  });

  it.each([
    ['userRowPolicy.base.schema', { schema: 'bad name' }],
    ['userRowPolicy.base.policyTable', { policyTable: 'x;y' }],
    ['userRowPolicy.session.userIdGuc', { session: { userIdGuc: 'bad guc' } }],
    [
      'userRowPolicy.core.assignments.active',
      {
        core: {
          assignments: {
            table: 'a',
            userId: 'u',
            roleId: 'r',
            orgId: 'o',
            departmentId: 'd',
            active: 'is active',
          },
          roles: { table: 'roles', id: 'id' },
        },
      },
    ],
  ])('rejects invalid options with a ConfigError naming %s', (field, opts) => {
    expect(fieldOf(() => generateUserRowPolicyBaseSql(opts))).toBe(field);
  });
});
