import { describe, expect, it } from 'vitest';
import { generateUserRowPolicyTableSql } from '@/engine/user-row-policies/sql-table.js';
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

const VISIBLE =
  `"mis"."zg_user_row_check"((SELECT "mis"."zg_user_row_filter"('mis', 'processing_email')), ` +
  `to_jsonb("processing_email".*))`;

describe('generateUserRowPolicyTableSql', () => {
  const opts = { schema: 'mis', table: 'processing_email', policySchema: 'mis' };

  it('enables (never forces) row-level security', () => {
    const { sql } = generateUserRowPolicyTableSql(opts);
    expect(sql).toContain('ALTER TABLE "mis"."processing_email" ENABLE ROW LEVEL SECURITY;');
    expect(sql).not.toContain('FORCE ROW LEVEL SECURITY');
  });

  it('defaults: standalone base policy + restrictive policy filtering reads AND writes, once per statement', () => {
    const { sql } = generateUserRowPolicyTableSql(opts);
    expect(sql).toContain(
      'CREATE POLICY "zg_user_row_base" ON "mis"."processing_email" AS PERMISSIVE\n  FOR ALL\n  USING (true)\n  WITH CHECK (true);'
    );
    expect(sql).toContain(
      `CREATE POLICY "zg_user_row_access" ON "mis"."processing_email" AS RESTRICTIVE\n  FOR ALL\n  USING (${VISIBLE})\n  WITH CHECK (${VISIBLE});`
    );
    expect(sql).not.toContain('FOR SELECT');
    expect(generateUserRowPolicyTableSql({ ...opts, includeWrites: true }).sql).toBe(sql);
  });

  it('includeWrites: false makes a SELECT-only policy', () => {
    const { sql } = generateUserRowPolicyTableSql({ ...opts, includeWrites: false });
    expect(sql).toContain(
      `CREATE POLICY "zg_user_row_access" ON "mis"."processing_email" AS RESTRICTIVE\n  FOR SELECT\n  USING (${VISIBLE});`
    );
    expect(sql).not.toContain('WITH CHECK ("mis"."zg_user_row_check"');
  });

  it('without standalone, adds no permissive policy and drops an earlier base policy', () => {
    const { sql } = generateUserRowPolicyTableSql({ ...opts, standalone: false });
    expect(sql).not.toContain('AS PERMISSIVE');
    expect(sql).toContain('DROP POLICY IF EXISTS "zg_user_row_base" ON "mis"."processing_email";');
    expect(sql).toContain('AS RESTRICTIVE');
  });

  it('drops each policy before creating it (re-runnable)', () => {
    const { sql } = generateUserRowPolicyTableSql(opts);
    for (const name of ['zg_user_row_base', 'zg_user_row_access']) {
      const drop = sql.indexOf(`DROP POLICY IF EXISTS "${name}"`);
      const create = sql.indexOf(`CREATE POLICY "${name}"`);
      expect(drop).toBeGreaterThanOrEqual(0);
      expect(drop).toBeLessThan(create);
    }
  });

  it('uses public defaults and a custom policy name', () => {
    const { sql } = generateUserRowPolicyTableSql({ table: 'reports', policyName: 'reports_by_user' });
    expect(sql).toContain('ALTER TABLE "public"."reports"');
    expect(sql).toContain(`"public"."zg_user_row_filter"('public', 'reports')`);
    expect(sql).toContain('CREATE POLICY "reports_by_user" ON "public"."reports" AS RESTRICTIVE');
  });

  it.each([
    ['userRowPolicy.table.table', null],
    ['userRowPolicy.table.table', { table: 'bad name' }],
    ['userRowPolicy.table.schema', { table: 't', schema: 'x;y' }],
    ['userRowPolicy.table.policySchema', { table: 't', policySchema: '' }],
    ['userRowPolicy.table.policyName', { table: 't', policyName: 'a-b' }],
    ['userRowPolicy.table.policyName', { table: 't', policyName: 'zg_user_row_base' }],
    ['userRowPolicy.table.includeWrites', { table: 't', includeWrites: 'yes' }],
    ['userRowPolicy.table.standalone', { table: 't', standalone: 1 }],
  ])('rejects invalid options with a ConfigError naming %s', (field, bad) => {
    expect(fieldOf(() => generateUserRowPolicyTableSql(bad as never))).toBe(field);
  });
});
