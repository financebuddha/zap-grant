import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgRowPolicyRepository } from '@/adapters/backends/pg-row-policies.js';
import { createRowPolicy } from '@/engine/row-policies/admin.js';
import { toRowPolicyCoreMapping } from '@/engine/row-policies/schema-mapping-bridge.js';
import { withRowPolicyIdentity } from '@/engine/row-policies/session.js';
import { generateRowPolicyBaseSql, generateRowPolicyTableSql } from '@/engine/row-policies/sql.js';
import { ADMIN_UI_SCHEMA_MAPPING, resolveSchemaMapping } from '@/engine/schema-mapping.js';
import { isConfigError, type ConfigError } from '@/shared/errors.js';
import { freshTestPool } from '../helpers/test-db.js';

describe('generateRowPolicyBaseSql with assignments.active', () => {
  it('emits no active predicate when the mapping does not carry the column', () => {
    const { sql } = generateRowPolicyBaseSql();
    expect(sql).not.toMatch(/"active"/);
    const unmapped = generateRowPolicyBaseSql({ core: toRowPolicyCoreMapping(resolveSchemaMapping()) });
    expect(unmapped.sql).toBe(sql);
  });

  it('adds `AND a."active"` to the assignment lookup when mapped', () => {
    const core = toRowPolicyCoreMapping(resolveSchemaMapping(ADMIN_UI_SCHEMA_MAPPING));
    const { sql } = generateRowPolicyBaseSql({ core });
    expect(sql).toMatch(/AND a\."active"/);
    expect(sql.match(/a\."active"/g)).toHaveLength(1);
  });

  it('rejects an invalid active identifier, naming the field', () => {
    const core = toRowPolicyCoreMapping(resolveSchemaMapping());
    try {
      generateRowPolicyBaseSql({
        core: { ...core, assignments: { ...core.assignments, active: 'bad name' } },
      });
      expect.unreachable();
    } catch (err) {
      expect(isConfigError(err)).toBe(true);
      expect((err as ConfigError).field).toBe('rowPolicy.core.assignments.active');
    }
  });
});

describe('row-level enforcement ignores inactive assignments', () => {
  let pool: pg.Pool;
  const USER = randomUUID();
  const ORG = randomUUID();
  const ROLE = randomUUID();
  const APP_ROLE = 'zg_rls_active_test_app';

  beforeAll(async () => {
    pool = await freshTestPool();
    await pool.query('DROP TABLE IF EXISTS row_policies CASCADE');
    await pool.query('DROP FUNCTION IF EXISTS public.zg_row_visible(text, jsonb) CASCADE');
    const core = toRowPolicyCoreMapping(resolveSchemaMapping(ADMIN_UI_SCHEMA_MAPPING));
    await pool.query(generateRowPolicyBaseSql({ core }).sql);
    await pool.query('DROP TABLE IF EXISTS active_reports CASCADE');
    await pool.query(
      'CREATE TABLE active_reports (id uuid PRIMARY KEY, org_id uuid NOT NULL, lender_code text)'
    );
    await pool.query(generateRowPolicyTableSql({ table: 'active_reports' }).sql);
    await pool.query('INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false)', [ROLE, 'allowed']);
    await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Org']);
    await pool.query('INSERT INTO users (id) VALUES ($1)', [USER]);
    await pool.query('INSERT INTO assignments (user_id, role_id, org_id) VALUES ($1,$2,$3)', [
      USER,
      ROLE,
      ORG,
    ]);
    await pool.query('INSERT INTO active_reports (id, org_id, lender_code) VALUES ($1,$2,$3)', [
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
      `GRANT SELECT ON row_policies, assignments, roles, orgs, users, departments, modules, grants, active_reports TO ${APP_ROLE}`
    );
    await createRowPolicy(createPgRowPolicyRepository(pool), {
      tableName: 'active_reports',
      roleId: ROLE,
      orgId: ORG,
      constraints: { lender_code: ['X'] },
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  const visibleRows = () =>
    withRowPolicyIdentity(pool, { userId: USER, orgId: ORG }, async (client) => {
      await client.query(`SET LOCAL ROLE ${APP_ROLE}`);
      const { rows } = await client.query<{ id: string }>('SELECT id FROM active_reports');
      return rows;
    });

  it('an inactive assignment loses visibility, and re-activating restores it', async () => {
    expect(await visibleRows()).toHaveLength(1);
    await pool.query('UPDATE assignments SET active = false WHERE user_id = $1', [USER]);
    expect(await visibleRows()).toEqual([]);
    await pool.query('UPDATE assignments SET active = true WHERE user_id = $1', [USER]);
    expect(await visibleRows()).toHaveLength(1);
  });
});
