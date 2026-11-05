import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMongoAdapter } from '@/adapters/backends/mongo.js';
import { assignRole, setGrants } from '@/admin/admin.js';
import { InvalidInputError } from '@/shared/errors.js';

/**
 * Regression test for a real NoSQL operator-injection bypass: TypeScript's
 * `CheckInput.userId: string` is compile-time only, so an app that forwards
 * unvalidated input (e.g. raw `req.body`) can hand the Mongo adapter an
 * object like `{ $ne: null }` instead of a string, which Mongo interprets
 * as a query operator — turning an equality filter into "match everything"
 * and bypassing authorization entirely. This was reproduced for real
 * against a live mongod before the fix (confirmed a seeded admin's
 * assignment matched for an attacker-supplied non-string "userId"/"orgId").
 * Every method that places an external value into a Mongo filter must
 * reject non-string (non-null, for nullable fields) input with
 * {@link InvalidInputError} instead of ever handing it to the driver.
 */
describe('createMongoAdapter — rejects non-string filter values (NoSQL injection guard)', () => {
  let mongod: MongoMemoryServer;
  let client: MongoClient;
  let repository: ReturnType<typeof createMongoAdapter>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    const db = client.db('injection_test');
    repository = createMongoAdapter(db);

    await db.collection<{ _id: string }>('modules').insertOne({ _id: 'digital_marketing' });
    await db
      .collection<{ _id: string; name: string; isAdmin: boolean }>('roles')
      .insertOne({ _id: 'role-admin', name: 'admin', isAdmin: true });
    await db.collection('assignments').insertOne({
      userId: 'real-admin-user',
      roleId: 'role-admin',
      orgId: 'org-apple',
      departmentId: null,
    });
  });

  afterAll(async () => {
    await client.close();
    await mongod.stop();
  });

  it('findCheckRows rejects an object userId instead of matching every assignment', async () => {
    await expect(
      repository.findCheckRows({ $ne: null } as unknown as string, 'org-apple', 'digital_marketing', 'read')
    ).rejects.toThrow(InvalidInputError);
  });

  it('findCheckRows rejects an object orgId instead of matching every assignment', async () => {
    await expect(
      repository.findCheckRows(
        'real-admin-user',
        { $ne: null } as unknown as string,
        'digital_marketing',
        'read'
      )
    ).rejects.toThrow(InvalidInputError);
  });

  it('findCheckRows rejects an object moduleKey', async () => {
    await expect(
      repository.findCheckRows('real-admin-user', 'org-apple', { $ne: null } as unknown as string, 'read')
    ).rejects.toThrow(InvalidInputError);
  });

  it('findExplainRows rejects non-string userId/orgId/moduleKey', async () => {
    await expect(
      repository.findExplainRows({ $gt: 0 } as unknown as string, 'org-apple', 'digital_marketing')
    ).rejects.toThrow(InvalidInputError);
  });

  it('moduleExists rejects a non-string moduleKey', async () => {
    await expect(repository.moduleExists({ $ne: null } as unknown as string)).rejects.toThrow(
      InvalidInputError
    );
  });

  it('assignRole rejects non-string userId/roleId/orgId/departmentId', async () => {
    await expect(
      assignRole(repository, {
        userId: { $ne: null } as unknown as string,
        roleId: 'role-admin',
        orgId: 'org-apple',
        departmentId: null,
      })
    ).rejects.toThrow(InvalidInputError);
  });

  it('setGrants rejects a non-string moduleId and a malformed actions array', async () => {
    await expect(
      setGrants(repository, {
        roleId: 'role-admin',
        departmentId: 'dept-marketing',
        moduleId: { $ne: null } as unknown as string,
        actions: ['read'],
      })
    ).rejects.toThrow(InvalidInputError);

    await expect(
      setGrants(repository, {
        roleId: 'role-admin',
        departmentId: 'dept-marketing',
        moduleId: 'digital_marketing',
        actions: [{ $ne: null }] as unknown as string[],
      })
    ).rejects.toThrow(InvalidInputError);
  });

  it('legitimate string input still works after the guard is added', async () => {
    const result = await repository.findCheckRows(
      'real-admin-user',
      'org-apple',
      'digital_marketing',
      'read'
    );
    expect(result).toEqual([{ departmentId: null, isAdmin: true }]);
  });
});
