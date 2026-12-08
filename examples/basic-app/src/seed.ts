import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import pg from 'pg';
import { assignRole, setGrants } from 'zap-grant';
import { createPgAdapter } from 'zap-grant/adapters/backends/pg';
import {
  ALICE,
  BOB,
  CARL,
  DATABASE_URL,
  DEPT_MARKETING,
  DEPT_TECH,
  DIANA,
  EVE,
  FRANK,
  MODULE_SALES,
  ORG_APPLE,
  ORG_BANANA,
  ROLE_ADMIN,
  ROLE_HEAD,
  ROLE_MEMBER,
  ROLE_TRAINEE,
  toUuid,
} from './config.js';

// Apply the migrations shipped inside the installed zap-grant package, so the
// schema always matches the library version in node_modules. The package's
// CommonJS entry is <package>/dist/cjs/index.cjs.
const packageRoot = path.resolve(
  path.dirname(createRequire(import.meta.url).resolve('zap-grant')),
  '..',
  '..'
);
const migrationsDir = path.join(packageRoot, 'migrations');

async function applyMigrations(pool: pg.Pool): Promise<void> {
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  for (const file of files) {
    await pool.query(readFileSync(path.join(migrationsDir, file), 'utf8'));
  }
}

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const adapter = createPgAdapter(pool);

  console.log(`Resetting ${DATABASE_URL} ...`);
  await pool.query(
    'DROP TABLE IF EXISTS accounts, assignments, grants, role_parents, module_field_catalog, roles, modules, departments, orgs, users CASCADE'
  );

  // App-owned table — the library only ever references users(id).
  await pool.query('CREATE TABLE users (id uuid PRIMARY KEY, name text NOT NULL)');

  await applyMigrations(pool);

  // App-owned protected table, demonstrating scopeWhere (README, Quickstart step 4).
  await pool.query(`
    CREATE TABLE accounts (
      id uuid PRIMARY KEY,
      org_id uuid NOT NULL,
      department_id uuid,
      name text NOT NULL
    )
  `);

  const orgApple = toUuid(ORG_APPLE);
  const orgBanana = toUuid(ORG_BANANA);
  const deptMarketing = toUuid(DEPT_MARKETING);
  const deptTech = toUuid(DEPT_TECH);
  const roleHead = toUuid(ROLE_HEAD);
  const roleTrainee = toUuid(ROLE_TRAINEE);
  const roleMember = toUuid(ROLE_MEMBER);
  const roleAdmin = toUuid(ROLE_ADMIN);
  const moduleId = toUuid(MODULE_SALES); // modules.id — distinct from modules.key below

  console.log('Seeding orgs, departments, modules, roles...');
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2), ($3, $4)', [
    orgApple,
    'Apple',
    orgBanana,
    'Banana',
  ]);
  await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2), ($3, $4)', [
    deptMarketing,
    'marketing',
    deptTech,
    'tech',
  ]);
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [moduleId, MODULE_SALES]);
  await pool.query(
    'INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false), ($3, $4, false), ($5, $6, false), ($7, $8, true)',
    [roleHead, 'head', roleTrainee, 'trainee', roleMember, 'member', roleAdmin, 'admin']
  );

  console.log('Seeding users...');
  for (const [name, id] of [
    ['Alice', toUuid(ALICE)],
    ['Bob', toUuid(BOB)],
    ['Carl', toUuid(CARL)],
    ['Diana', toUuid(DIANA)],
    ['Eve', toUuid(EVE)],
    ['Frank', toUuid(FRANK)],
  ]) {
    await pool.query('INSERT INTO users (id, name) VALUES ($1, $2)', [id, name]);
  }

  console.log('Granting sales permissions to head and trainee in marketing...');
  await setGrants(adapter, {
    roleId: roleHead,
    departmentId: deptMarketing,
    moduleId,
    actions: ['read', 'create', 'update', 'delete'],
  });
  await setGrants(adapter, {
    roleId: roleTrainee,
    departmentId: deptMarketing,
    moduleId,
    actions: ['read'],
  });
  // member/tech gets no grant at all — Carl will be denied for sales.

  console.log('Assigning roles (matches docs/RBAC Blueprint.md section 6 scenario matrix)...');
  await assignRole(adapter, {
    userId: toUuid(ALICE),
    roleId: roleHead,
    orgId: orgApple,
    departmentId: deptMarketing,
  });
  await assignRole(adapter, {
    userId: toUuid(BOB),
    roleId: roleHead,
    orgId: orgBanana,
    departmentId: deptMarketing,
  });
  await assignRole(adapter, {
    userId: toUuid(CARL),
    roleId: roleMember,
    orgId: orgApple,
    departmentId: deptTech,
  });
  await assignRole(adapter, {
    userId: toUuid(DIANA),
    roleId: roleTrainee,
    orgId: orgApple,
    departmentId: deptMarketing,
  });
  await assignRole(adapter, { userId: toUuid(EVE), roleId: roleAdmin, orgId: orgApple, departmentId: null });
  // Frank gets no assignment at all — always denied.

  console.log('Seeding accounts rows (for scopeWhere row-filtering demo)...');
  await pool.query(
    `INSERT INTO accounts (id, org_id, department_id, name) VALUES
      ($1, $2, $3, 'Globex (Apple, marketing)'),
      ($4, $2, $5, 'Initech (Apple, tech)'),
      ($6, $7, $3, 'Umbrella (Banana, marketing)'),
      ($8, $2, NULL, 'Acme (Apple, org-wide)')`,
    [randomUUID(), orgApple, deptMarketing, randomUUID(), deptTech, randomUUID(), orgBanana, randomUUID()]
  );

  await pool.end();
  console.log('Done. Run `npm run dev` or `npm run playground` next.');
}

await main();
