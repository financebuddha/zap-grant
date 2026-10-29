/**
 * A standalone script — no HTTP server, no curl needed — for exploring the
 * library's behavior directly. Edit the constants below (which user, which
 * org, which action) and re-run `npm run playground` to see how the
 * decision changes. Covers the "high priority" cases: allow, deny with a
 * reason, whole-org admin scope, and row-level filtering with scopeWhere.
 */
import pg from 'pg';
import { check, explain, scopeWhere } from 'access-control';
import { createPgAdapter } from 'access-control/adapters/pg';
import {
  ALICE,
  CARL,
  DATABASE_URL,
  DIANA,
  EVE,
  FRANK,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  ORG_BANANA,
  toUuid,
} from './config.js';

const pool = new pg.Pool({ connectionString: DATABASE_URL });
const adapter = createPgAdapter(pool);

function section(title: string): void {
  console.log(`\n--- ${title} ---`);
}

async function showCheck(label: string, userId: string, orgId: string, action: string): Promise<void> {
  const result = await check(adapter, { userId, orgId, module: MODULE_DIGITAL_MARKETING, action });
  console.log(`${label}:`, result);
}

async function showExplain(label: string, userId: string, orgId: string, action: string): Promise<void> {
  const result = await explain(adapter, { userId, orgId, module: MODULE_DIGITAL_MARKETING, action });
  console.log(`${label}:`, result);
}

async function main(): Promise<void> {
  const orgApple = toUuid(ORG_APPLE);
  const orgBanana = toUuid(ORG_BANANA);

  section('Allowed: Alice (head, Apple marketing) reads in Apple');
  await showCheck('Alice read in Apple', toUuid(ALICE), orgApple, 'read');

  section('Denied: Diana (trainee, Apple marketing) tries to update — explain() says why');
  await showExplain('Diana update in Apple', toUuid(DIANA), orgApple, 'update');

  section('Denied: Carl (member, Apple TECH) has no grant for digital_marketing there');
  await showExplain('Carl read in Apple', toUuid(CARL), orgApple, 'read');

  section("Denied: Alice asks for Banana — she's not assigned there");
  await showExplain('Alice read in Banana', toUuid(ALICE), orgBanana, 'read');

  section('Allowed, whole-org scope: Eve is an org admin in Apple (no department)');
  await showCheck('Eve delete in Apple', toUuid(EVE), orgApple, 'delete');

  section('Denied: Frank has no assignment anywhere');
  await showExplain('Frank read in Apple', toUuid(FRANK), orgApple, 'read');

  section('Row-level filtering: what does Diana actually SEE in marketing_reports?');
  const dianaCheck = await check(adapter, {
    userId: toUuid(DIANA),
    orgId: orgApple,
    module: MODULE_DIGITAL_MARKETING,
    action: 'read',
  });
  if (dianaCheck.allowed) {
    const w = scopeWhere(
      dianaCheck.scope,
      { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
      'r',
      1
    );
    const { rows } = await pool.query(`SELECT title FROM marketing_reports r WHERE ${w.sql}`, w.params);
    console.log(
      'Diana (department-scoped) sees:',
      rows.map((r: { title: string }) => r.title)
    );
  }

  section('Row-level filtering: what does Eve (whole-org admin) see?');
  const eveCheck = await check(adapter, {
    userId: toUuid(EVE),
    orgId: orgApple,
    module: MODULE_DIGITAL_MARKETING,
    action: 'read',
  });
  if (eveCheck.allowed) {
    const w = scopeWhere(
      eveCheck.scope,
      { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
      'r',
      1
    );
    const { rows } = await pool.query(`SELECT title FROM marketing_reports r WHERE ${w.sql}`, w.params);
    console.log(
      'Eve (whole-org) sees:',
      rows.map((r: { title: string }) => r.title)
    );
  }

  await pool.end();
}

await main();
