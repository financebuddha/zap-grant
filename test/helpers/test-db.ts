import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { ADMIN_UI_SCHEMA_MAPPING, resolveSchemaMapping } from '@/engine/schema-mapping.js';
import type { PartialSchemaMapping } from '@/engine/schema-mapping.js';
import { toRowPolicyCoreMapping } from '@/engine/row-policies/schema-mapping-bridge.js';
import type { RowPolicyCoreMapping } from '@/engine/row-policies/types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(here, '..', '..', 'migrations');

function migrationFilesInOrder(): string[] {
  return readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
}

export function testDatabaseUrl(): string {
  return process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55432/access_control_test';
}

export async function freshTestPool(): Promise<pg.Pool> {
  const pool = new pg.Pool({ connectionString: testDatabaseUrl() });
  await pool.query(
    'DROP TABLE IF EXISTS assignments, grants, role_parents, module_field_catalog, roles, modules, departments, orgs, users CASCADE'
  );
  // App-owned users table — the library's AccessRepository only references
  // users(id); email/name are nullable and only used by AdminRepository tests.
  await pool.query('CREATE TABLE users (id uuid PRIMARY KEY, email text, name text)');
  for (const fileName of migrationFilesInOrder()) {
    const migrationSql = readFileSync(path.join(migrationsDir, fileName), 'utf8');
    await pool.query(migrationSql);
  }
  return pool;
}

/**
 * Regression switch (specs/admin-ui-gaps Task 13): with
 * `ZG_TEST_SCHEMA_MAPPING=admin-ui` (npm run test:mapped) the suites that run
 * against the library's own default tables build their adapters with
 * `ADMIN_UI_SCHEMA_MAPPING`; otherwise they run unmapped. The same assertions
 * must hold either way, which is what proves the opt-in mapping changes nothing
 * for callers who never use the new features.
 */
export function testSchemaMapping(): PartialSchemaMapping | undefined {
  return process.env.ZG_TEST_SCHEMA_MAPPING === 'admin-ui' ? ADMIN_UI_SCHEMA_MAPPING : undefined;
}

/** The row/column-policy `core` option matching {@link testSchemaMapping}; undefined (the library default) when unmapped. */
export function testPolicyCore(): RowPolicyCoreMapping | undefined {
  const mapping = testSchemaMapping();
  return mapping ? toRowPolicyCoreMapping(resolveSchemaMapping(mapping)) : undefined;
}
