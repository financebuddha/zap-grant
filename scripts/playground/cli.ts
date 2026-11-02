import * as p from '@clack/prompts';
import type { FakeAdapter, FakeDataset } from '../../test/fixtures/fake-adapter.js';
import { runScenario } from './scenario.js';
import { inspectScope } from './scope.js';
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
} from './store.js';

function cancel(value: unknown): value is symbol {
  if (p.isCancel(value)) {
    p.cancel('cancelled');
    return true;
  }
  return false;
}

async function runScenarioFlow(adapter: FakeAdapter, data: FakeDataset): Promise<void> {
  const users = describeUsers(data);
  const userChoice = await p.select({
    message: 'Pick a user',
    options: [
      ...users.map((u) => ({
        value: u.userId,
        label: `${u.userId} — ${u.roleName}, ${u.orgId}, ${u.departmentId ?? 'whole org'}`,
      })),
      { value: '__other__', label: 'Other (type a user id with no assignments)' },
    ],
  });
  if (cancel(userChoice)) return;

  let userId: string;
  if (userChoice === '__other__') {
    const typed = await p.text({ message: 'User id' });
    if (cancel(typed)) return;
    userId = typed;
  } else {
    userId = userChoice;
  }

  const orgId = await p.select({
    message: 'Pick an org',
    options: uniqueOrgs(data).map((o) => ({ value: o })),
  });
  if (cancel(orgId)) return;

  const moduleKey = await p.select({
    message: 'Pick a module',
    options: data.modules.map((m) => ({ value: m })),
  });
  if (cancel(moduleKey)) return;

  const action = await p.select({
    message: 'Pick an action',
    options: uniqueActions(data).map((a) => ({ value: a })),
  });
  if (cancel(action)) return;

  const result = await runScenario(adapter, {
    userId,
    orgId: orgId,
    moduleKey: moduleKey,
    action: action,
  });
  p.note(JSON.stringify(result, null, 2), result.reason);
}

async function inspectScopeFlow(data: FakeDataset): Promise<void> {
  const users = describeUsers(data);
  if (users.length === 0) {
    p.note('No assignments to inspect yet.');
    return;
  }
  const chosen = await p.select({
    message: 'Pick an assignment to build a scope from',
    options: users.map((u) => ({
      value: u,
      label: `${u.userId} — ${u.roleName}, ${u.orgId}, ${u.departmentId ?? 'whole org'}`,
    })),
  });
  if (cancel(chosen)) return;
  const picked = chosen;

  const orgColumn = await p.text({ message: 'Org column name', initialValue: 'org_id' });
  if (cancel(orgColumn)) return;
  const departmentColumn = await p.text({ message: 'Department column name', initialValue: 'department_id' });
  if (cancel(departmentColumn)) return;
  const alias = await p.text({ message: 'Table alias', initialValue: 'r' });
  if (cancel(alias)) return;

  const result = inspectScope({
    scope: {
      orgId: picked.orgId,
      wholeOrg: picked.departmentId === null,
      departmentIds: picked.departmentId === null ? [] : [picked.departmentId],
    },
    decl: { org: orgColumn, department: departmentColumn },
    alias: alias,
    paramOffset: 1,
  });
  p.note(`${result.sql}\nparams: ${JSON.stringify(result.params)}`, 'scopeWhere result');
}

async function addRoleFlow(data: FakeDataset): Promise<void> {
  const id = await p.text({ message: 'Role id' });
  if (cancel(id)) return;
  const name = await p.text({ message: 'Role name' });
  if (cancel(name)) return;
  const isAdmin = await p.confirm({ message: 'Is this an admin role (whole-org scope)?' });
  if (cancel(isAdmin)) return;

  const result = addRole(data, { id: id, name: name, isAdmin: isAdmin });
  p.note(result.ok ? 'role added' : result.error, result.ok ? 'OK' : 'Error');
}

async function addAssignmentFlow(data: FakeDataset): Promise<void> {
  const userId = await p.text({ message: 'User id' });
  if (cancel(userId)) return;
  const roleId = await p.select({
    message: 'Role',
    options: data.roles.map((r) => ({ value: r.id, label: r.name })),
  });
  if (cancel(roleId)) return;
  const orgId = await p.text({ message: 'Org id' });
  if (cancel(orgId)) return;
  const wholeOrg = await p.confirm({ message: 'Whole-org assignment (no department)?' });
  if (cancel(wholeOrg)) return;
  let departmentId: string | null = null;
  if (!wholeOrg) {
    const dept = await p.text({ message: 'Department id' });
    if (cancel(dept)) return;
    departmentId = dept;
  }

  const result = addAssignment(data, {
    userId: userId,
    roleId: roleId,
    orgId: orgId,
    departmentId,
  });
  p.note(result.ok ? 'assignment added' : result.error, result.ok ? 'OK' : 'Error');
}

async function addGrantFlow(data: FakeDataset): Promise<void> {
  const roleId = await p.select({
    message: 'Role',
    options: data.roles.map((r) => ({ value: r.id, label: r.name })),
  });
  if (cancel(roleId)) return;
  const departmentId = await p.text({ message: 'Department id' });
  if (cancel(departmentId)) return;
  const moduleKey = await p.select({ message: 'Module', options: data.modules.map((m) => ({ value: m })) });
  if (cancel(moduleKey)) return;
  const actionsInput = await p.text({ message: 'Actions (comma-separated)', initialValue: 'read' });
  if (cancel(actionsInput)) return;

  const result = addGrant(data, {
    roleId: roleId,
    departmentId: departmentId,
    moduleKey: moduleKey,
    actions: actionsInput
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean),
  });
  p.note(result.ok ? 'grant added' : result.error, result.ok ? 'OK' : 'Error');
}

function viewDataFlow(data: FakeDataset): void {
  const lines: string[] = [];
  lines.push(`Modules: ${data.modules.join(', ') || '(none)'}`);
  lines.push('');
  lines.push('Roles:');
  for (const r of data.roles) lines.push(`  ${r.id} — ${r.name}${r.isAdmin ? ' (admin)' : ''}`);
  lines.push('');
  lines.push('Assignments:');
  for (const a of data.assignments) {
    lines.push(`  ${a.userId} — ${a.roleId}, ${a.orgId}, ${a.departmentId ?? 'whole org'}`);
  }
  lines.push('');
  lines.push('Grants:');
  for (const g of data.grants) {
    lines.push(`  ${g.roleId} / ${g.departmentId} / ${g.moduleKey} — [${g.actions.join(', ')}]`);
  }
  p.note(lines.join('\n'), 'Current data');
}

async function addModuleFlow(data: FakeDataset): Promise<void> {
  const moduleKey = await p.text({ message: 'Module key' });
  if (cancel(moduleKey)) return;
  const result = addModule(data, moduleKey);
  p.note(result.ok ? 'module added' : result.error, result.ok ? 'OK' : 'Error');
}

async function removeModuleFlow(data: FakeDataset): Promise<void> {
  if (data.modules.length === 0) {
    p.note('No modules to remove.');
    return;
  }
  const moduleKey = await p.select({
    message: 'Module to remove',
    options: data.modules.map((m) => ({ value: m })),
  });
  if (cancel(moduleKey)) return;
  const result = removeModule(data, moduleKey);
  p.note(result.ok ? 'module removed' : result.error, result.ok ? 'OK' : 'Error');
}

async function editRoleFlow(data: FakeDataset): Promise<void> {
  if (data.roles.length === 0) {
    p.note('No roles to edit.');
    return;
  }
  const roleId = await p.select({
    message: 'Role to edit',
    options: data.roles.map((r) => ({ value: r.id, label: r.name })),
  });
  if (cancel(roleId)) return;
  const current = data.roles.find((r) => r.id === roleId);
  const name = await p.text({ message: 'Name', initialValue: current?.name });
  if (cancel(name)) return;
  const isAdmin = await p.confirm({ message: 'Whole-org admin?', initialValue: current?.isAdmin });
  if (cancel(isAdmin)) return;
  const result = updateRole(data, { id: roleId, name: name, isAdmin: isAdmin });
  p.note(result.ok ? 'role updated' : result.error, result.ok ? 'OK' : 'Error');
}

async function removeRoleFlow(data: FakeDataset): Promise<void> {
  if (data.roles.length === 0) {
    p.note('No roles to remove.');
    return;
  }
  const roleId = await p.select({
    message: 'Role to remove',
    options: data.roles.map((r) => ({ value: r.id, label: r.name })),
  });
  if (cancel(roleId)) return;
  const result = removeRole(data, roleId);
  p.note(result.ok ? 'role removed' : result.error, result.ok ? 'OK' : 'Error');
}

async function removeAssignmentFlow(data: FakeDataset): Promise<void> {
  if (data.assignments.length === 0) {
    p.note('No assignments to remove.');
    return;
  }
  const chosen = await p.select({
    message: 'Assignment to remove',
    options: data.assignments.map((a) => ({
      value: a,
      label: `${a.userId} — ${a.roleId}, ${a.orgId}, ${a.departmentId ?? 'whole org'}`,
    })),
  });
  if (cancel(chosen)) return;
  const result = removeAssignment(data, chosen);
  p.note(result.ok ? 'assignment removed' : result.error, result.ok ? 'OK' : 'Error');
}

async function editGrantFlow(data: FakeDataset): Promise<void> {
  if (data.grants.length === 0) {
    p.note('No grants to edit.');
    return;
  }
  const chosen = await p.select({
    message: 'Grant to edit',
    options: data.grants.map((g) => ({
      value: g,
      label: `${g.roleId} / ${g.departmentId} / ${g.moduleKey} — [${g.actions.join(', ')}]`,
    })),
  });
  if (cancel(chosen)) return;
  const picked = chosen;
  const actionsInput = await p.text({
    message: 'Actions (comma-separated)',
    initialValue: picked.actions.join(', '),
  });
  if (cancel(actionsInput)) return;
  const result = updateGrant(data, {
    ...picked,
    actions: actionsInput
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean),
  });
  p.note(result.ok ? 'grant updated' : result.error, result.ok ? 'OK' : 'Error');
}

async function removeGrantFlow(data: FakeDataset): Promise<void> {
  if (data.grants.length === 0) {
    p.note('No grants to remove.');
    return;
  }
  const chosen = await p.select({
    message: 'Grant to remove',
    options: data.grants.map((g) => ({
      value: g,
      label: `${g.roleId} / ${g.departmentId} / ${g.moduleKey} — [${g.actions.join(', ')}]`,
    })),
  });
  if (cancel(chosen)) return;
  const picked = chosen;
  const result = removeGrant(data, picked);
  p.note(result.ok ? 'grant removed' : result.error, result.ok ? 'OK' : 'Error');
}

export async function runCli(adapter: FakeAdapter, data: FakeDataset): Promise<void> {
  p.intro('zap-grant playground');

  for (;;) {
    const action = await p.select({
      message: 'What do you want to do?',
      options: [
        { value: 'run', label: 'Run a scenario (check + explain)' },
        { value: 'scope', label: 'Inspect a scopeWhere() condition' },
        { value: 'view-data', label: 'View all data' },
        { value: 'add-module', label: 'Add a module' },
        { value: 'remove-module', label: 'Remove a module' },
        { value: 'add-role', label: 'Add a custom role' },
        { value: 'edit-role', label: 'Edit a role' },
        { value: 'remove-role', label: 'Remove a role' },
        { value: 'add-assignment', label: 'Add a custom assignment' },
        { value: 'remove-assignment', label: 'Remove an assignment' },
        { value: 'add-grant', label: 'Add a custom grant' },
        { value: 'edit-grant', label: 'Edit a grant' },
        { value: 'remove-grant', label: 'Remove a grant' },
        { value: 'quit', label: 'Quit' },
      ],
    });
    if (cancel(action) || action === 'quit') break;

    switch (action) {
      case 'run':
        await runScenarioFlow(adapter, data);
        break;
      case 'scope':
        await inspectScopeFlow(data);
        break;
      case 'view-data':
        viewDataFlow(data);
        break;
      case 'add-module':
        await addModuleFlow(data);
        break;
      case 'remove-module':
        await removeModuleFlow(data);
        break;
      case 'add-role':
        await addRoleFlow(data);
        break;
      case 'edit-role':
        await editRoleFlow(data);
        break;
      case 'remove-role':
        await removeRoleFlow(data);
        break;
      case 'add-assignment':
        await addAssignmentFlow(data);
        break;
      case 'remove-assignment':
        await removeAssignmentFlow(data);
        break;
      case 'add-grant':
        await addGrantFlow(data);
        break;
      case 'edit-grant':
        await editGrantFlow(data);
        break;
      case 'remove-grant':
        await removeGrantFlow(data);
        break;
      default:
        break;
    }
  }

  p.outro('bye');
}
