import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgColumnPolicyRepository } from '@/adapters/backends/pg-column-policies.js';
import { createColumnPolicy } from '@/engine/column-policies/admin.js';
import { generateColumnMaskViewSql, generateColumnPolicyBaseSql } from '@/engine/column-policies/sql.js';
import { toRowPolicyCoreMapping } from '@/engine/row-policies/schema-mapping-bridge.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { ADMIN_UI_SCHEMA_MAPPING, resolveSchemaMapping } from '@/engine/schema-mapping.js';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

describe('generateColumnPolicyBaseSql with assignments.active', () => {
  it('emits no active predicate when the mapping does not carry the column', () => {
    const { sql } = generateColumnPolicyBaseSql();
    expect(sql).not.toMatch(/"active"/);
    const unmapped = generateColumnPolicyBaseSql({ core: toRowPolicyCoreMapping(resolveSchemaMapping()) });
    expect(unmapped.sql).toBe(sql);
  });

  it('adds `AND a."active"` to both the read and the write lookup when mapped', () => {
    const core = toRowPolicyCoreMapping(resolveSchemaMapping(ADMIN_UI_SCHEMA_MAPPING));
    const { sql } = generateColumnPolicyBaseSql({ core });
    expect(sql.match(/AND a\."active"/g)).toHaveLength(2);
  });

  it('rejects an invalid active identifier, naming the field', () => {
    const core = toRowPolicyCoreMapping(resolveSchemaMapping());
    try {
      generateColumnPolicyBaseSql({
        core: { ...core, assignments: { ...core.assignments, active: '1bad' } },
      });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toBe('columnPolicy.core.assignments.active');
    }
  });
});

describe('column masking ignores inactive assignments', () => {
  let pool: pg.Pool;
  const USER = randomUUID();
  const ORG = randomUUID();
  const ROLE = randomUUID();
  const APP_ROLE = 'zg_column_active_test_app';

  beforeAll(async () => {
    pool = await freshTestPool();
    await pool.query('DROP TABLE IF EXISTS column_policies CASCADE');
    await pool.query('DROP FUNCTION IF EXISTS public.zg_column_visible(text, text) CASCADE');
    const core = toRowPolicyCoreMapping(resolveSchemaMapping(ADMIN_UI_SCHEMA_MAPPING));
    await pool.query(generateColumnPolicyBaseSql({ core }).sql);
    await pool.query('DROP VIEW IF EXISTS active_emails_secured CASCADE');
    await pool.query('DROP TABLE IF EXISTS active_emails CASCADE');
    await pool.query(
      'CREATE TABLE active_emails (id uuid PRIMARY KEY, org_id uuid NOT NULL, region_code text)'
    );
    await pool.query(
      generateColumnMaskViewSql({
        table: 'active_emails',
        columns: ['id', 'org_id', 'region_code'],
        exemptColumns: ['id', 'org_id'],
      }).sql
    );
    await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [ROLE, 'allowed']);
    await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Org']);
    await pool.query('INSERT INTO users (id) VALUES ($1)', [USER]);
    await pool.query('INSERT INTO assignments (user_id, role_id, org_id) VALUES ($1,$2,$3)', [
      USER,
      ROLE,
      ORG,
    ]);
    await pool.query('INSERT INTO active_emails (id, org_id, region_code) VALUES ($1,$2,$3)', [
      randomUUID(),
      ORG,
      'X',
    ]);
    await pool.query(`DO $$ BEGIN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${APP_ROLE}') THEN
        EXECUTE 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM ${APP_ROLE}';
        EXECUTE 'REVOKE USAGE ON SCHEMA public FROM ${APP_ROLE}';
        EXECUTE 'DROP ROLE ${APP_ROLE}';
      END IF;
    END $$;`);
    await pool.query(`CREATE ROLE ${APP_ROLE} NOLOGIN NOBYPASSRLS`);
    await pool.query(`GRANT USAGE ON SCHEMA public TO ${APP_ROLE}`);
    await pool.query(
      `GRANT SELECT ON active_emails, active_emails_secured, column_policies, assignments, roles, orgs, users, departments, modules, grants TO ${APP_ROLE}`
    );
    await createColumnPolicy(createPgColumnPolicyRepository(pool), {
      tableName: 'active_emails',
      columnName: 'region_code',
      roleId: ROLE,
      orgId: ORG,
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  const regionCode = () =>
    withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, async (client) => {
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      const { rows } = await client.query<{ region_code: string | null }>(
        'SELECT region_code FROM active_emails_secured'
      );
      return rows[0]?.region_code;
    });

  it('an inactive assignment loses column visibility, and re-activating restores it', async () => {
    expect(await regionCode()).toBe('X');
    await pool.query('UPDATE assignments SET active = false WHERE user_id = $1', [USER]);
    expect(await regionCode()).toBeNull();
    await pool.query('UPDATE assignments SET active = true WHERE user_id = $1', [USER]);
    expect(await regionCode()).toBe('X');
  });
});
