import {
  DEPT_MARKETING,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  ROLE_HEAD,
  ROLE_MEMBER,
  scenarioDataset,
  type FakeDataset,
} from '../../test/fixtures/fake-adapter.js';
import { addAssignment, addGrant, addModule, addRole } from './store.js';

/**
 * Builds a broader in-memory dataset for the playground: the library's own
 * blueprint scenario matrix (`scenarioDataset()`), plus extra departments,
 * an extra org, an extra module, and roles/grants/assignments spanning them
 * — so a developer has more scenario shapes to pick from without first
 * having to author their own custom data. Layered on top via the same
 * `store.ts` CRUD functions the playground itself exposes, not a separate
 * hand-rolled dataset.
 */
export function playgroundDataset(): FakeDataset {
  const data = scenarioDataset();

  // Extra departments under the existing org, covering more of the
  // department-scope shape than the library's minimal two-department matrix.
  const DEPT_SALES = 'dept-sales';
  const DEPT_SUPPORT = 'dept-support';
  const DEPT_FINANCE = 'dept-finance';

  // A second module, so module-scoping (not just department-scoping) has
  // more than one case to exercise.
  const MODULE_SUPPORT_TICKETS = 'support_tickets';
  addModule(data, MODULE_SUPPORT_TICKETS);

  addRole(data, { id: 'role-sales-lead', name: 'sales lead', isAdmin: false });
  addRole(data, { id: 'role-support-agent', name: 'support agent', isAdmin: false });
  addRole(data, { id: 'role-finance-lead', name: 'finance lead', isAdmin: false });

  addGrant(data, {
    roleId: 'role-sales-lead',
    departmentId: DEPT_SALES,
    moduleKey: MODULE_DIGITAL_MARKETING,
    actions: ['read', 'create'],
  });
  addGrant(data, {
    roleId: 'role-support-agent',
    departmentId: DEPT_SUPPORT,
    moduleKey: MODULE_SUPPORT_TICKETS,
    actions: ['read', 'update'],
  });
  addGrant(data, {
    roleId: 'role-finance-lead',
    departmentId: DEPT_FINANCE,
    moduleKey: MODULE_SUPPORT_TICKETS,
    actions: ['read'],
  });
  // A role granted in one department but not another, to exercise
  // no_grant_for_role_department without needing custom data.
  addGrant(data, {
    roleId: ROLE_HEAD,
    departmentId: DEPT_SALES,
    moduleKey: MODULE_SUPPORT_TICKETS,
    actions: ['read'],
  });

  addAssignment(data, {
    userId: 'user-sales',
    roleId: 'role-sales-lead',
    orgId: ORG_APPLE,
    departmentId: DEPT_SALES,
  });
  addAssignment(data, {
    userId: 'user-support',
    roleId: 'role-support-agent',
    orgId: ORG_APPLE,
    departmentId: DEPT_SUPPORT,
  });
  addAssignment(data, {
    userId: 'user-finance',
    roleId: 'role-finance-lead',
    orgId: ORG_APPLE,
    departmentId: DEPT_FINANCE,
  });
  // Same user, two departments — exercises multi-department scope on check().
  addAssignment(data, {
    userId: 'user-multi-dept',
    roleId: ROLE_MEMBER,
    orgId: ORG_APPLE,
    departmentId: DEPT_SALES,
  });
  addAssignment(data, {
    userId: 'user-multi-dept',
    roleId: 'role-sales-lead',
    orgId: ORG_APPLE,
    departmentId: DEPT_MARKETING,
  });

  return data;
}
