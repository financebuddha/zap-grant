import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { check } from '#engine/check.js';
import { createPgAdapter } from '#adapters/pg.js';
import { freshTestPool } from '../helpers/test-db.js';

let pool: pg.Pool;
let adapter: ReturnType<typeof createPgAdapter>;

const orgApple = randomUUID();
const orgBanana = randomUUID();
const deptMarketing = randomUUID();
const deptTech = randomUUID();
const moduleDigitalMarketing = randomUUID();
const roleHead = randomUUID();
const roleTrainee = randomUUID();
const roleMember = randomUUID();
const roleAdmin = randomUUID();
const userA = randomUUID();
const userB = randomUUID();
const userA7 = randomUUID();
const userAA = randomUUID();
const userAAA = randomUUID();
const userX = randomUUID();
const userY = randomUUID();
const userZ = randomUUID();

beforeAll(async () => {
  pool = await freshTestPool();
  adapter = createPgAdapter(pool);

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
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [
    moduleDigitalMarketing,
    'digital_marketing',
  ]);
  await pool.query(
    'INSERT INTO roles (id, name, is_admin) VALUES ($1, $2, false), ($3, $4, false), ($5, $6, false), ($7, $8, true)',
    [roleHead, 'head', roleTrainee, 'trainee', roleMember, 'member', roleAdmin, 'admin']
  );
  await pool.query(
    'INSERT INTO grants (role_id, department_id, module_id, actions) VALUES ($1, $2, $3, $4), ($5, $6, $7, $8)',
    [
      roleHead,
      deptMarketing,
      moduleDigitalMarketing,
      ['read', 'create', 'update', 'delete'],
      roleTrainee,
      deptMarketing,
      moduleDigitalMarketing,
      ['read'],
    ]
  );
  for (const userId of [userA, userB, userA7, userAA, userAAA, userX, userY, userZ]) {
    await pool.query('INSERT INTO users (id) VALUES ($1)', [userId]);
  }
  const assignments: [string, string, string, string | null][] = [
    [userA, roleHead, orgApple, deptMarketing],
    [userB, roleHead, orgBanana, deptMarketing],
    [userA7, roleHead, orgApple, deptMarketing],
    [userA7, roleTrainee, orgBanana, deptMarketing],
    [userAA, roleMember, orgApple, deptTech],
    [userAAA, roleTrainee, orgApple, deptMarketing],
    [userX, roleAdmin, orgApple, null],
    [userY, roleAdmin, orgApple, deptMarketing],
  ];
  for (const [uid, rid, oid, did] of assignments) {
    await pool.query(
      'INSERT INTO assignments (user_id, role_id, org_id, department_id) VALUES ($1, $2, $3, $4)',
      [uid, rid, oid, did]
    );
  }
});

afterAll(async () => {
  await pool.end();
});

describe('createPgAdapter — reruns the blueprint scenario matrix (#1-10) against real Postgres', () => {
  it('#1 head in own org: read allowed, scope marketing', async () => {
    const result = await check(adapter, {
      userId: userA,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(result).toEqual({
      allowed: true,
      scope: { orgId: orgApple, wholeOrg: false, departmentIds: [deptMarketing] },
    });
  });

  it('#2 same role, other org: update allowed', async () => {
    const result = await check(adapter, {
      userId: userB,
      orgId: orgBanana,
      module: 'digital_marketing',
      action: 'update',
    });
    expect(result.allowed).toBe(true);
  });

  it('#3 head asks for another org: denied, no assignment in Banana', async () => {
    const result = await check(adapter, {
      userId: userA,
      orgId: orgBanana,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#4 other department: denied, no grant for member in tech', async () => {
    const result = await check(adapter, {
      userId: userAA,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#5 trainee, view only: read allowed, update denied', async () => {
    const read = await check(adapter, {
      userId: userAAA,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(read.allowed).toBe(true);
    const update = await check(adapter, {
      userId: userAAA,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'update',
    });
    expect(update).toEqual({ allowed: false });
  });

  it('#6 org admin: whole-org scope in own org, denied in another org', async () => {
    const inApple = await check(adapter, {
      userId: userX,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'delete',
    });
    expect(inApple).toEqual({ allowed: true, scope: { orgId: orgApple, wholeOrg: true, departmentIds: [] } });
    const inBanana = await check(adapter, {
      userId: userX,
      orgId: orgBanana,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(inBanana).toEqual({ allowed: false });
  });

  it('#7 multiple roles in multiple orgs: update in Apple allowed, update in Banana denied, read in Banana allowed', async () => {
    const updateApple = await check(adapter, {
      userId: userA7,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'update',
    });
    expect(updateApple.allowed).toBe(true);
    const updateBanana = await check(adapter, {
      userId: userA7,
      orgId: orgBanana,
      module: 'digital_marketing',
      action: 'update',
    });
    expect(updateBanana).toEqual({ allowed: false });
    const readBanana = await check(adapter, {
      userId: userA7,
      orgId: orgBanana,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(readBanana.allowed).toBe(true);
  });

  it('#8 admin role scoped to one department: denied, admin only applies org-wide', async () => {
    const result = await check(adapter, {
      userId: userY,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'update',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#9 no assignments: denied', async () => {
    const result = await check(adapter, {
      userId: userZ,
      orgId: orgApple,
      module: 'digital_marketing',
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });

  it('#10 unknown module: denied', async () => {
    const result = await check(adapter, {
      userId: userA,
      orgId: orgApple,
      module: 'unregistered_module',
      action: 'read',
    });
    expect(result).toEqual({ allowed: false });
  });
});
