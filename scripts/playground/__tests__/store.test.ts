import { describe, expect, it } from 'vitest';
import {
  DEPT_MARKETING,
  DEPT_TECH,
  MODULE_DIGITAL_MARKETING,
  ORG_APPLE,
  ORG_BANANA,
  ROLE_HEAD,
  ROLE_MEMBER,
  USER_A,
  scenarioDataset,
} from '../../../test/fixtures/fake-adapter.js';
import {
  addAssignment,
  addGrant,
  addModule,
  addRole,
  describeUsers,
  removeAssignment,
  removeGrant,
  removeModule,
  removeRole,
  uniqueActions,
  uniqueOrgs,
  updateGrant,
  updateRole,
} from '../store.js';

describe('uniqueOrgs', () => {
  it('lists each org once', () => {
    const orgs = uniqueOrgs(scenarioDataset());
    expect(orgs).toContain(ORG_APPLE);
    expect(orgs).toContain(ORG_BANANA);
    expect(orgs.filter((o) => o === ORG_APPLE)).toHaveLength(1);
  });
});

describe('uniqueActions', () => {
  it('lists each granted action once', () => {
    const actions = uniqueActions(scenarioDataset());
    expect(actions).toEqual(expect.arrayContaining(['read', 'create', 'update', 'delete']));
    expect(actions.filter((a) => a === 'read')).toHaveLength(1);
  });
});

describe('addRole', () => {
  it('adds a new role', () => {
    const data = scenarioDataset();
    const result = addRole(data, { id: 'role-lead', name: 'lead', isAdmin: false });
    expect(result.ok).toBe(true);
    expect(data.roles.some((r) => r.id === 'role-lead')).toBe(true);
  });

  it('rejects a duplicate role id by name', () => {
    const data = scenarioDataset();
    const result = addRole(data, { id: ROLE_HEAD, name: 'head', isAdmin: false });
    expect(result).toEqual({ ok: false, error: `role already exists: ${ROLE_HEAD}` });
  });
});

describe('addAssignment', () => {
  it('adds a new assignment for a known role', () => {
    const data = scenarioDataset();
    const result = addAssignment(data, {
      userId: 'user-new',
      roleId: ROLE_MEMBER,
      orgId: ORG_APPLE,
      departmentId: DEPT_TECH,
    });
    expect(result.ok).toBe(true);
    expect(data.assignments).toContainEqual({
      userId: 'user-new',
      roleId: ROLE_MEMBER,
      orgId: ORG_APPLE,
      departmentId: DEPT_TECH,
    });
  });

  it('rejects an assignment referencing an unknown role, by name', () => {
    const data = scenarioDataset();
    const result = addAssignment(data, {
      userId: 'user-new',
      roleId: 'role-ghost',
      orgId: ORG_APPLE,
      departmentId: DEPT_TECH,
    });
    expect(result).toEqual({ ok: false, error: 'unknown role: role-ghost' });
  });

  it('rejects a duplicate assignment', () => {
    const data = scenarioDataset();
    const result = addAssignment(data, {
      userId: USER_A,
      roleId: ROLE_HEAD,
      orgId: ORG_APPLE,
      departmentId: DEPT_MARKETING,
    });
    expect(result.ok).toBe(false);
  });
});

describe('addGrant', () => {
  it('adds a new grant for a known role and module', () => {
    const data = scenarioDataset();
    const result = addGrant(data, {
      roleId: ROLE_MEMBER,
      departmentId: DEPT_TECH,
      moduleKey: MODULE_DIGITAL_MARKETING,
      actions: ['read'],
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a grant referencing an unknown module, by name', () => {
    const data = scenarioDataset();
    const result = addGrant(data, {
      roleId: ROLE_MEMBER,
      departmentId: DEPT_TECH,
      moduleKey: 'ghost_module',
      actions: ['read'],
    });
    expect(result).toEqual({ ok: false, error: 'unknown module: ghost_module' });
  });

  it('rejects a grant referencing an unknown role, by name', () => {
    const data = scenarioDataset();
    const result = addGrant(data, {
      roleId: 'role-ghost',
      departmentId: DEPT_TECH,
      moduleKey: MODULE_DIGITAL_MARKETING,
      actions: ['read'],
    });
    expect(result).toEqual({ ok: false, error: 'unknown role: role-ghost' });
  });
});

describe('addModule / removeModule', () => {
  it('adds a new module', () => {
    const data = scenarioDataset();
    expect(addModule(data, 'payroll').ok).toBe(true);
    expect(data.modules).toContain('payroll');
  });

  it('rejects a duplicate module by name', () => {
    const data = scenarioDataset();
    expect(addModule(data, MODULE_DIGITAL_MARKETING)).toEqual({
      ok: false,
      error: `module already exists: ${MODULE_DIGITAL_MARKETING}`,
    });
  });

  it('removes an unused module', () => {
    const data = scenarioDataset();
    addModule(data, 'payroll');
    expect(removeModule(data, 'payroll').ok).toBe(true);
    expect(data.modules).not.toContain('payroll');
  });

  it('rejects removing an unknown module by name', () => {
    const data = scenarioDataset();
    expect(removeModule(data, 'ghost')).toEqual({ ok: false, error: 'unknown module: ghost' });
  });

  it('rejects removing a module still referenced by a grant', () => {
    const data = scenarioDataset();
    expect(removeModule(data, MODULE_DIGITAL_MARKETING)).toEqual({
      ok: false,
      error: `module still has grants: ${MODULE_DIGITAL_MARKETING}`,
    });
  });
});

describe('updateRole / removeRole', () => {
  it('updates an existing role', () => {
    const data = scenarioDataset();
    expect(updateRole(data, { id: ROLE_HEAD, name: 'lead', isAdmin: true }).ok).toBe(true);
    expect(data.roles.find((r) => r.id === ROLE_HEAD)).toEqual({
      id: ROLE_HEAD,
      name: 'lead',
      isAdmin: true,
    });
  });

  it('rejects updating an unknown role by name', () => {
    const data = scenarioDataset();
    expect(updateRole(data, { id: 'role-ghost', name: 'x', isAdmin: false })).toEqual({
      ok: false,
      error: 'unknown role: role-ghost',
    });
  });

  it('removes a role with no assignments or grants', () => {
    const data = scenarioDataset();
    addRole(data, { id: 'role-unused', name: 'unused', isAdmin: false });
    expect(removeRole(data, 'role-unused').ok).toBe(true);
    expect(data.roles.some((r) => r.id === 'role-unused')).toBe(false);
  });

  it('rejects removing a role still referenced by an assignment', () => {
    const data = scenarioDataset();
    expect(removeRole(data, ROLE_HEAD)).toEqual({
      ok: false,
      error: `role still has assignments: ${ROLE_HEAD}`,
    });
  });
});

describe('removeAssignment', () => {
  it('removes an existing assignment', () => {
    const data = scenarioDataset();
    const assignment = { userId: USER_A, roleId: ROLE_HEAD, orgId: ORG_APPLE, departmentId: DEPT_MARKETING };
    expect(removeAssignment(data, assignment).ok).toBe(true);
    expect(data.assignments).not.toContainEqual(assignment);
  });

  it('rejects removing a non-existent assignment by name', () => {
    const data = scenarioDataset();
    const result = removeAssignment(data, {
      userId: 'user-ghost',
      roleId: ROLE_HEAD,
      orgId: ORG_APPLE,
      departmentId: DEPT_MARKETING,
    });
    expect(result).toEqual({ ok: false, error: 'no such assignment for user user-ghost' });
  });
});

describe('updateGrant / removeGrant', () => {
  it('updates actions on an existing grant', () => {
    const data = scenarioDataset();
    const result = updateGrant(data, {
      roleId: ROLE_HEAD,
      departmentId: DEPT_MARKETING,
      moduleKey: MODULE_DIGITAL_MARKETING,
      actions: ['read'],
    });
    expect(result.ok).toBe(true);
    expect(
      data.grants.find((g) => g.roleId === ROLE_HEAD && g.departmentId === DEPT_MARKETING)?.actions
    ).toEqual(['read']);
  });

  it('rejects updating a non-existent grant by name', () => {
    const data = scenarioDataset();
    const result = updateGrant(data, {
      roleId: ROLE_MEMBER,
      departmentId: DEPT_TECH,
      moduleKey: MODULE_DIGITAL_MARKETING,
      actions: ['read'],
    });
    expect(result).toEqual({
      ok: false,
      error: `no such grant for role ${ROLE_MEMBER} in department ${DEPT_TECH}`,
    });
  });

  it('removes an existing grant', () => {
    const data = scenarioDataset();
    const key = { roleId: ROLE_HEAD, departmentId: DEPT_MARKETING, moduleKey: MODULE_DIGITAL_MARKETING };
    expect(removeGrant(data, key).ok).toBe(true);
    expect(data.grants.some((g) => g.roleId === ROLE_HEAD && g.departmentId === DEPT_MARKETING)).toBe(false);
  });

  it('rejects removing a non-existent grant by name', () => {
    const data = scenarioDataset();
    const result = removeGrant(data, {
      roleId: ROLE_MEMBER,
      departmentId: DEPT_TECH,
      moduleKey: MODULE_DIGITAL_MARKETING,
    });
    expect(result).toEqual({
      ok: false,
      error: `no such grant for role ${ROLE_MEMBER} in department ${DEPT_TECH}`,
    });
  });
});

describe('describeUsers', () => {
  it('reflects seeded users', () => {
    const data = scenarioDataset();
    const summaries = describeUsers(data);
    expect(summaries).toContainEqual({
      userId: USER_A,
      roleId: ROLE_HEAD,
      roleName: 'head',
      orgId: ORG_APPLE,
      departmentId: DEPT_MARKETING,
    });
  });

  it('reflects users added at runtime', () => {
    const data = scenarioDataset();
    addAssignment(data, {
      userId: 'user-new',
      roleId: ROLE_MEMBER,
      orgId: ORG_APPLE,
      departmentId: DEPT_TECH,
    });
    const summaries = describeUsers(data);
    expect(summaries).toContainEqual({
      userId: 'user-new',
      roleId: ROLE_MEMBER,
      roleName: 'member',
      orgId: ORG_APPLE,
      departmentId: DEPT_TECH,
    });
  });
});
