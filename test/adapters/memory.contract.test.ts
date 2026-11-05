import { createMemoryAdapter } from '@/adapters/backends/memory.js';
import { runRepositoryContractTests } from './repository.contract.js';
import type { ContractFixture } from './repository.contract.js';

runRepositoryContractTests('createMemoryAdapter', (): Promise<ContractFixture> => {
  const ids = {
    orgApple: 'org-apple',
    orgBanana: 'org-banana',
    deptMarketing: 'dept-marketing',
    deptTech: 'dept-tech',
    moduleDigitalMarketing: 'digital_marketing',
    moduleIdDigitalMarketing: 'digital_marketing', // memory doesn't distinguish id from key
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

  const repository = createMemoryAdapter({
    modules: [ids.moduleDigitalMarketing],
    roles: [
      { id: ids.roleHead, name: 'head', isAdmin: false },
      { id: ids.roleTrainee, name: 'trainee', isAdmin: false },
      { id: ids.roleMember, name: 'member', isAdmin: false },
      { id: ids.roleAdmin, name: 'admin', isAdmin: true },
    ],
    grants: [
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
    ],
    assignments: [
      { userId: ids.userA, roleId: ids.roleHead, orgId: ids.orgApple, departmentId: ids.deptMarketing },
      { userId: ids.userB, roleId: ids.roleHead, orgId: ids.orgBanana, departmentId: ids.deptMarketing },
      { userId: ids.userAA, roleId: ids.roleMember, orgId: ids.orgApple, departmentId: ids.deptTech },
      { userId: ids.userAAA, roleId: ids.roleTrainee, orgId: ids.orgApple, departmentId: ids.deptMarketing },
      { userId: ids.userX, roleId: ids.roleAdmin, orgId: ids.orgApple, departmentId: null },
      { userId: ids.userA7, roleId: ids.roleHead, orgId: ids.orgApple, departmentId: ids.deptMarketing },
      { userId: ids.userA7, roleId: ids.roleTrainee, orgId: ids.orgBanana, departmentId: ids.deptMarketing },
      { userId: ids.userY, roleId: ids.roleAdmin, orgId: ids.orgApple, departmentId: ids.deptMarketing },
    ],
  });

  return Promise.resolve({ repository, ids });
});
