import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';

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
    'DROP TABLE IF EXISTS assignments, grants, roles, modules, departments, orgs, users CASCADE'
  );
  // App-owned users table — the library only references users(id).
  await pool.query('CREATE TABLE users (id uuid PRIMARY KEY)');
  for (const fileName of migrationFilesInOrder()) {
    const migrationSql = readFileSync(path.join(migrationsDir, fileName), 'utf8');
    await pool.query(migrationSql);
  }
  return pool;
}
