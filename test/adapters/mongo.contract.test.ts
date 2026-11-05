import { MongoClient } from 'mongodb';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { createMongoAdapter } from '@/adapters/backends/mongo.js';
import { runRepositoryContractTests } from './repository.contract.js';
import type { ContractFixture } from './repository.contract.js';

let mongod: MongoMemoryServer;
let client: MongoClient;

const ids = {
  orgApple: 'org-apple',
  orgBanana: 'org-banana',
  deptMarketing: 'dept-marketing',
  deptTech: 'dept-tech',
  moduleDigitalMarketing: 'digital_marketing',
  moduleIdDigitalMarketing: 'digital_marketing', // Mongo doesn't distinguish id from key
  moduleUnknown: 'unregistered_module',
  moduleIdUnknown: 'unregistered_module',
  roleUnknown: 'role-unregistered',
  roleHead: 'role-head',
  roleTrainee: 'role-trainee',
  roleMember: 'role-member',
  roleAdmin: 'role-admin',
  userA: 'user-a',
  userB: 'user-b',
  userA7: 'user-a7',
  userAA: 'user-aa',
  userAAA: 'user-aaa',
  userX: 'user-x',
  userY: 'user-y',
  userZ: 'user-z',
  userNew: 'user-new',
};

runRepositoryContractTests(
  'createMongoAdapter',
  async (): Promise<ContractFixture> => {
    mongod = await MongoMemoryServer.create();
    client = new MongoClient(mongod.getUri());
    await client.connect();
    const db = client.db('zap_grant_contract_test');

    const repository = createMongoAdapter(db);

    await db.collection<{ _id: string }>('modules').insertOne({ _id: ids.moduleDigitalMarketing });
    await db.collection<{ _id: string; name: string; isAdmin: boolean }>('roles').insertMany([
      { _id: ids.roleHead, name: 'head', isAdmin: false },
      { _id: ids.roleTrainee, name: 'trainee', isAdmin: false },
      { _id: ids.roleMember, name: 'member', isAdmin: false },
      { _id: ids.roleAdmin, name: 'admin', isAdmin: true },
    ]);
    await db.collection('grants').insertMany([
      {
        roleId: ids.roleHead,
        departmentId: ids.deptMarketing,
        moduleKey: ids.moduleDigitalMarketing,
        actions: ['read', 'create', 'update', 'delete'],
      },
      {
        roleId: ids.roleTrainee,
        departmentId: ids.deptMarketing,
        moduleKey: ids.moduleDigitalMarketing,
        actions: ['read'],
      },
    ]);
    await db.collection('assignments').insertMany([
      { userId: ids.userA, roleId: ids.roleHead, orgId: ids.orgApple, departmentId: ids.deptMarketing },
      { userId: ids.userB, roleId: ids.roleHead, orgId: ids.orgBanana, departmentId: ids.deptMarketing },
      { userId: ids.userAA, roleId: ids.roleMember, orgId: ids.orgApple, departmentId: ids.deptTech },
      { userId: ids.userAAA, roleId: ids.roleTrainee, orgId: ids.orgApple, departmentId: ids.deptMarketing },
      { userId: ids.userX, roleId: ids.roleAdmin, orgId: ids.orgApple, departmentId: null },
      { userId: ids.userA7, roleId: ids.roleHead, orgId: ids.orgApple, departmentId: ids.deptMarketing },
      { userId: ids.userA7, roleId: ids.roleTrainee, orgId: ids.orgBanana, departmentId: ids.deptMarketing },
      { userId: ids.userY, roleId: ids.roleAdmin, orgId: ids.orgApple, departmentId: ids.deptMarketing },
    ]);

    return { repository, ids };
  },
  async () => {
    await client.close();
    await mongod.stop();
  }
);
