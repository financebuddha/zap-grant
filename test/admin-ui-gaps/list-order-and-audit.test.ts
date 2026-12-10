import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { AUDIT_COLUMNS } from '@/index.js';
import { createPgAdminRepository } from '@/adapters/backends/pg.js';
import type { AdminRepository } from '@/engine/admin-repository.js';
import { isConfigError } from '@/shared/errors.js';
import { freshTestPool, testSchemaMapping } from '../helpers/test-db.js';

let pool: pg.Pool;
let admin: AdminRepository;

const ORG = randomUUID();
const DEPT = randomUUID();
const MODULE = randomUUID();
const USER_A = randomUUID();
const USER_B = randomUUID();
const ROLE_A = randomUUID();
const ROLE_B = randomUUID();
const ROLE_C = randomUUID();
// Created out of order on purpose: B is the oldest, C the newest.
const T = { A: '2026-02-01T00:00:00Z', B: '2026-01-01T00:00:00Z', C: '2026-03-01T00:00:00Z' };

beforeAll(async () => {
  pool = await freshTestPool();
  admin = createPgAdminRepository(pool, testSchemaMapping());
  await pool.query('INSERT INTO orgs (id, name) VALUES ($1, $2)', [ORG, 'Org']);
  await pool.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [DEPT, 'Dept']);
  await pool.query('INSERT INTO modules (id, key) VALUES ($1, $2)', [MODULE, 'mod']);
  await pool.query('INSERT INTO users (id, email, name) VALUES ($1, $2, $3), ($4, $5, $6)', [
    USER_A,
    'a@x.io',
    'A',
    USER_B,
    'b@x.io',
    'B',
  ]);
  for (const [id, name, at] of [
    [ROLE_A, 'role-a', T.A],
    [ROLE_B, 'role-b', T.B],
    [ROLE_C, 'role-c', T.C],
  ]) {
    await pool.query('INSERT INTO roles (id, name, is_admin, created_at) VALUES ($1, $2, false, $3)', [
      id,
      name,
      at,
    ]);
  }
  // One grant per role (different creation dates), and one assignment per user.
  for (const [role, at] of [
    [ROLE_A, T.A],
    [ROLE_B, T.B],
    [ROLE_C, T.C],
  ] as const) {
    await pool.query(
      'INSERT INTO grants (role_id, department_id, module_id, actions, created_at) VALUES ($1, $2, $3, $4, $5)',
      [role, DEPT, MODULE, ['read'], at]
    );
  }
  await pool.query(
    'INSERT INTO assignments (user_id, role_id, org_id, department_id, created_at) VALUES ($1, $2, $3, $4, $5), ($6, $7, $3, $4, $8)',
    [USER_A, ROLE_B, ORG, DEPT, T.B, USER_B, ROLE_C, T.C]
  );
});

afterAll(async () => {
  await pool.end();
});

const newestFirst = { orderBy: { column: 'created_at', direction: 'desc' as const } };

describe('AUDIT_COLUMNS', () => {
  it('names the four metadata columns', () => {
    expect([...AUDIT_COLUMNS]).toEqual(['created_at', 'updated_at', 'created_by', 'updated_by']);
  });
});

describe('listAssignments / listGrants accept extraColumns', () => {
  it('return the audit columns under extra, without ambiguity across the joined tables', async () => {
    const [grant] = await admin.listGrants({ extraColumns: [...AUDIT_COLUMNS], ...newestFirst });
    expect(Object.keys(grant?.extra ?? {})).toEqual([...AUDIT_COLUMNS]);
    expect(grant?.extra?.created_at).toBeInstanceOf(Date);
    const [assignment] = await admin.listAssignments({ extraColumns: [...AUDIT_COLUMNS], ...newestFirst });
    expect(assignment?.extra?.created_at).toBeInstanceOf(Date);
    expect(assignment?.extra?.created_by).toBeNull();
  });

  it('keep today’s shape when no options are passed', async () => {
    expect((await admin.listGrants())[0]).not.toHaveProperty('extra');
    expect((await admin.listAssignments())[0]).not.toHaveProperty('extra');
  });

  it('reject an extra column that is not a valid identifier', async () => {
    await expect(admin.listGrants({ extraColumns: ['created_at; DROP TABLE roles'] })).rejects.toSatisfy(
      isConfigError
    );
    await expect(admin.listAssignments({ extraColumns: ['a b'] })).rejects.toSatisfy(isConfigError);
  });
});

describe('orderBy', () => {
  it('lists roles newest first, and oldest first with asc', async () => {
    expect((await admin.listRoles(newestFirst)).map((r) => r.name)).toEqual(['role-c', 'role-a', 'role-b']);
    const asc = await admin.listRoles({ orderBy: { column: 'created_at', direction: 'asc' } });
    expect(asc.map((r) => r.name)).toEqual(['role-b', 'role-a', 'role-c']);
    // direction defaults to asc
    expect((await admin.listRoles({ orderBy: { column: 'created_at' } })).map((r) => r.name)).toEqual([
      'role-b',
      'role-a',
      'role-c',
    ]);
  });

  it('keeps the default order when no orderBy is given (roles by name)', async () => {
    expect((await admin.listRoles()).map((r) => r.name)).toEqual(['role-a', 'role-b', 'role-c']);
  });

  it('sorts grants and assignments newest first (joined lists)', async () => {
    expect((await admin.listGrants(newestFirst)).map((g) => g.roleName)).toEqual([
      'role-c',
      'role-a',
      'role-b',
    ]);
    expect((await admin.listAssignments(newestFirst)).map((a) => a.userEmail)).toEqual(['b@x.io', 'a@x.io']);
  });

  it('sorts the other lists too (orgs, departments, modules, users)', async () => {
    await expect(admin.listOrgs(newestFirst)).resolves.toHaveLength(1);
    await expect(admin.listDepartments(newestFirst)).resolves.toHaveLength(1);
    await expect(admin.listModules(newestFirst)).resolves.toHaveLength(1);
    // `users` is app-owned: here it has no created_at, so sort it by a column it does have.
    const users = await admin.listUsers({ orderBy: { column: 'email', direction: 'desc' } });
    expect(users.map((u) => u.email)).toEqual(['b@x.io', 'a@x.io']);
  });

  it('breaks ties with the list default order, so the result is deterministic', async () => {
    const a = randomUUID();
    const b = randomUUID();
    await pool.query(
      'INSERT INTO roles (id, name, is_admin, created_at) VALUES ($1, $2, false, $4), ($3, $5, false, $4)',
      [a, 'tie-z', b, '2026-06-01T00:00:00Z', 'tie-a']
    );
    const names = (await admin.listRoles(newestFirst)).map((r) => r.name);
    expect(names.slice(0, 2)).toEqual(['tie-a', 'tie-z']); // same created_at: by name
    await pool.query('DELETE FROM roles WHERE id = ANY($1::uuid[])', [[a, b]]);
  });

  it('puts rows with a null sort value last in both directions', async () => {
    await pool.query('UPDATE roles SET created_by = $1 WHERE id = $2', [USER_A, ROLE_A]);
    const asc = await admin.listRoles({ orderBy: { column: 'created_by', direction: 'asc' } });
    const desc = await admin.listRoles({ orderBy: { column: 'created_by', direction: 'desc' } });
    expect(asc[0]?.name).toBe('role-a');
    expect(desc[0]?.name).toBe('role-a');
    expect(asc.slice(1).map((r) => r.name)).toEqual(['role-b', 'role-c']); // nulls last, then default order
    await pool.query('UPDATE roles SET created_by = NULL WHERE id = $1', [ROLE_A]);
  });

  it('rejects a column that is not a valid identifier and a bad direction (as a ConfigError)', async () => {
    await expect(admin.listRoles({ orderBy: { column: 'name; DROP TABLE roles' } })).rejects.toSatisfy(
      isConfigError
    );
    await expect(admin.listGrants({ orderBy: { column: 'a b' } })).rejects.toSatisfy(isConfigError);
    await expect(
      admin.listRoles({ orderBy: { column: 'created_at', direction: 'sideways' as never } })
    ).rejects.toSatisfy(isConfigError);
  });
});
