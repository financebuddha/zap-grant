import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { createPgAdminRepository } from '@/adapters/backends/pg.js';
import { assignRole, setGrants, updateDepartment, updateRole } from '@/admin/admin.js';
import { check } from '@/engine/check.js';
import { isConfigError, isDuplicateNameError, type DuplicateNameError } from '@/shared/errors.js';
import { testDatabaseUrl } from '../helpers/test-db.js';
import { createWorld, type World } from '../helpers/admin-ui-world.js';

let w: World;

beforeAll(async () => {
  w = await createWorld();
});
afterAll(async () => {
  await w.close();
});

describe('updateRole', () => {
  it('renames a role and returns the updated row', async () => {
    const id = await w.role('before');
    expect(await updateRole(w.admin, { id, name: 'after' })).toEqual({ id, name: 'after', isAdmin: false });
    expect((await w.admin.listRoles()).find((r) => r.id === id)?.name).toBe('after');
  });

  it('changes isAdmin alone, leaving the name', async () => {
    const id = await w.role('promotable');
    expect(await updateRole(w.admin, { id, isAdmin: true })).toEqual({
      id,
      name: 'promotable',
      isAdmin: true,
    });
    expect(await updateRole(w.admin, { id, isAdmin: false })).toEqual({
      id,
      name: 'promotable',
      isAdmin: false,
    });
  });

  it('returns null when the id does not exist, for a change and for a no-op', async () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(await updateRole(w.admin, { id: missing, name: 'x' })).toBeNull();
    expect(await updateRole(w.admin, { id: missing })).toBeNull();
  });

  it('a no-op update returns the current row', async () => {
    const id = await w.role('steady');
    expect(await updateRole(w.admin, { id })).toEqual({ id, name: 'steady', isAdmin: false });
  });

  it('a name collision throws DuplicateNameError carrying entity, name and the driver cause', async () => {
    await w.role('taken');
    const id = await w.role('mine');
    const err = await updateRole(w.admin, { id, name: 'taken' }).catch((e: unknown) => e);
    expect(isDuplicateNameError(err)).toBe(true);
    expect((err as DuplicateNameError).entity).toBe('role');
    expect((err as DuplicateNameError).duplicateName).toBe('taken');
    expect((err as DuplicateNameError).cause).toBeDefined();
    // the row is unchanged
    expect((await w.admin.listRoles()).find((r) => r.id === id)?.name).toBe('mine');
  });

  it('renaming a role to its own current name is not a collision', async () => {
    const id = await w.role('same');
    expect(await updateRole(w.admin, { id, name: 'same' })).toEqual({ id, name: 'same', isAdmin: false });
  });

  it('rejects promoting a role that has parents to admin with ConfigError, and changes nothing', async () => {
    const parent = await w.role();
    const child = await w.role('child-role');
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: parent });
    const err = await updateRole(w.admin, { id: child, isAdmin: true, name: 'renamed' }).catch(
      (e: unknown) => e
    );
    expect(isConfigError(err)).toBe(true);
    expect((await w.admin.listRoles()).find((r) => r.id === child)).toEqual({
      id: child,
      name: 'child-role',
      isAdmin: false,
    });
  });

  it('allows promoting a role that is only a parent, and a role without parents', async () => {
    const parent = await w.role();
    const child = await w.role();
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: parent });
    expect((await updateRole(w.admin, { id: parent, isAdmin: true }))?.isAdmin).toBe(true);
  });

  it('assignments, grants and inheritance keep working after a rename', async () => {
    const [orgId, departmentId, mod, userId] = [await w.org(), await w.dept(), await w.mod(), await w.user()];
    const parent = await w.role();
    const roleId = await w.role('old-name');
    await w.admin.addRoleParent({ childRoleId: roleId, parentRoleId: parent });
    await setGrants(w.repository, { roleId: parent, departmentId, moduleId: mod.id, actions: ['read'] });
    await assignRole(w.repository, { userId, roleId, orgId, departmentId });
    const input = { userId, orgId, module: mod.key, action: 'read' };
    expect((await check(w.repository, input)).allowed).toBe(true);

    await updateRole(w.admin, { id: roleId, name: 'new-name' });

    expect((await check(w.repository, input)).allowed).toBe(true);
    const row = (await w.admin.listAssignments()).find((a) => a.userId === userId);
    expect(row).toMatchObject({ roleId, roleName: 'new-name' });
    expect((await w.admin.listRoleParents(roleId)).map((r) => r.id)).toEqual([parent]);
  });

  it('serialises with addRoleParent: promoting and adding a parent concurrently never end both', async () => {
    const parent = await w.role();
    const child = await w.role();
    const results = await Promise.allSettled([
      updateRole(w.admin, { id: child, isAdmin: true }),
      w.admin.addRoleParent({ childRoleId: child, parentRoleId: parent }),
    ]);
    const role = (await w.admin.listRoles()).find((r) => r.id === child);
    const parents = await w.admin.listRoleParents(child);
    expect(role?.isAdmin === true && parents.length > 0).toBe(false);
    expect(results.some((r) => r.status === 'rejected')).toBe(true);
  });

  it('rejects an invalid extra-column name with ConfigError', async () => {
    const id = await w.role();
    const err = await updateRole(w.admin, { id, extraColumns: { 'bad name': 1 } }).catch((e: unknown) => e);
    expect(isConfigError(err)).toBe(true);
    expect((err as { field: string }).field).toContain('updateRole.extraColumns');
  });
});

describe('updateDepartment', () => {
  it('renames a department and returns the updated row', async () => {
    const id = await w.dept('before');
    expect(await updateDepartment(w.admin, { id, name: 'after' })).toEqual({ id, name: 'after' });
  });

  it('returns null for a missing id, and the current row for a no-op', async () => {
    expect(
      await updateDepartment(w.admin, { id: '00000000-0000-4000-8000-000000000000', name: 'x' })
    ).toBeNull();
    const id = await w.dept('keep');
    expect(await updateDepartment(w.admin, { id })).toEqual({ id, name: 'keep' });
  });

  it('a name collision throws DuplicateNameError', async () => {
    await w.dept('dup');
    const id = await w.dept('orig');
    const err = await updateDepartment(w.admin, { id, name: 'dup' }).catch((e: unknown) => e);
    expect(isDuplicateNameError(err)).toBe(true);
    expect((err as DuplicateNameError).entity).toBe('department');
  });

  it('assignments and grants keep working after a rename', async () => {
    const [orgId, departmentId, mod, userId, roleId] = [
      await w.org(),
      await w.dept('d-old'),
      await w.mod(),
      await w.user(),
      await w.role(),
    ];
    await setGrants(w.repository, { roleId, departmentId, moduleId: mod.id, actions: ['read'] });
    await assignRole(w.repository, { userId, roleId, orgId, departmentId });
    await updateDepartment(w.admin, { id: departmentId, name: 'd-new' });
    expect((await check(w.repository, { userId, orgId, module: mod.key, action: 'read' })).allowed).toBe(
      true
    );
    expect((await w.admin.listGrants()).find((g) => g.roleId === roleId)?.departmentName).toBe('d-new');
  });
});

describe('update with extraColumns and custom unique constraints', () => {
  let pool: pg.Pool;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: testDatabaseUrl() });
    await pool.query('DROP TABLE IF EXISTS departments3 CASCADE');
    await pool.query(
      'CREATE TABLE departments3 (id uuid PRIMARY KEY, name text NOT NULL, dept_code text NOT NULL UNIQUE)'
    );
    await pool.query(
      "INSERT INTO departments3 VALUES ('00000000-0000-4000-8000-0000000000a1','one','A'), ('00000000-0000-4000-8000-0000000000a2','two','B')"
    );
  });
  afterAll(async () => {
    await pool.query('DROP TABLE IF EXISTS departments3 CASCADE');
    await pool.end();
  });

  it('writes extra columns, and does not relabel a unique violation on an extra column as a name clash', async () => {
    const admin = createPgAdminRepository(pool, { departments: { table: 'departments3' } });
    const id = '00000000-0000-4000-8000-0000000000a1';
    expect(await admin.updateDepartment({ id, extraColumns: { dept_code: 'Z' } })).toEqual({
      id,
      name: 'one',
    });
    const err = await admin
      .updateDepartment({ id, extraColumns: { dept_code: 'B' } })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(isDuplicateNameError(err)).toBe(false);
  });
});

describe('review fixes: managed extra columns, duplicate-name accuracy, transactions', () => {
  it('updateRole rejects extraColumns that name a managed column, so is_admin cannot bypass the parents check', async () => {
    const parent = await w.role();
    const child = await w.role('guarded');
    await w.admin.addRoleParent({ childRoleId: child, parentRoleId: parent });

    for (const key of ['is_admin', 'name', 'id']) {
      const err = await updateRole(w.admin, { id: child, extraColumns: { [key]: true } }).catch(
        (e: unknown) => e
      );
      expect(isConfigError(err), key).toBe(true);
      expect((err as { field: string }).field).toContain(`updateRole.extraColumns.${key}`);
    }
    // nothing changed: still not admin, still has its parent
    expect((await w.admin.listRoles()).find((r) => r.id === child)).toEqual({
      id: child,
      name: 'guarded',
      isAdmin: false,
    });
    expect(await w.admin.listRoleParents(child)).toHaveLength(1);
  });

  it('updateDepartment rejects extraColumns that name its id or name column', async () => {
    const id = await w.dept('managed');
    for (const key of ['id', 'name']) {
      const err = await updateDepartment(w.admin, { id, name: 'x', extraColumns: { [key]: 'y' } }).catch(
        (e: unknown) => e
      );
      expect(isConfigError(err), key).toBe(true);
    }
    expect((await w.admin.listDepartments()).find((d) => d.id === id)?.name).toBe('managed');
  });

  describe('duplicate-name accuracy', () => {
    let pool: pg.Pool;
    const A = '00000000-0000-4000-8000-0000000000b1';
    const B = '00000000-0000-4000-8000-0000000000b2';

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: testDatabaseUrl() });
      await pool.query('DROP TABLE IF EXISTS departments5 CASCADE');
      await pool.query(
        'CREATE TABLE departments5 (id uuid PRIMARY KEY, name text NOT NULL UNIQUE, code text NOT NULL UNIQUE)'
      );
      await pool.query(`INSERT INTO departments5 VALUES ('${A}','Alpha','A'), ('${B}','Beta','B')`);
    });
    afterAll(async () => {
      await pool.query('DROP TABLE IF EXISTS departments5 CASCADE');
      await pool.end();
    });

    it('a clash on an extra column is not reported as a taken name, even when a free name is passed', async () => {
      const admin = createPgAdminRepository(pool, { departments: { table: 'departments5' } });
      const err = await admin
        .updateDepartment({ id: A, name: 'Sales', extraColumns: { code: 'B' } })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(Error);
      expect(isDuplicateNameError(err)).toBe(false);
    });

    it('a real name clash is still DuplicateNameError, with or without extras', async () => {
      const admin = createPgAdminRepository(pool, { departments: { table: 'departments5' } });
      const plain = await admin.updateDepartment({ id: A, name: 'Beta' }).catch((e: unknown) => e);
      expect(isDuplicateNameError(plain)).toBe(true);
      const withExtras = await admin
        .updateDepartment({ id: A, name: 'Beta', extraColumns: { code: 'Z' } })
        .catch((e: unknown) => e);
      expect(isDuplicateNameError(withExtras)).toBe(true);
      expect((withExtras as DuplicateNameError).duplicateName).toBe('Beta');
    });
  });

  describe("a caller's own transaction", () => {
    it('a rename on a client inside BEGIN is not committed early: ROLLBACK undoes it with the rest', async () => {
      const id = await w.role('tx-before');
      const client = await w.pool.connect();
      try {
        const admin = createPgAdminRepository(client);
        await client.query('BEGIN');
        const inTx = '00000000-0000-4000-8000-0000000000c1';
        await client.query('INSERT INTO departments (id, name) VALUES ($1, $2)', [inTx, 'tx-dept']);
        await updateRole(admin, { id, name: 'tx-after' });
        await client.query('ROLLBACK');
        // an early COMMIT inside updateRole would have made both of these permanent
        expect((await w.admin.listRoles()).find((r) => r.id === id)?.name).toBe('tx-before');
        expect((await w.admin.listDepartments()).some((d) => d.id === inTx)).toBe(false);
      } finally {
        client.release();
      }
    });
  });
});
