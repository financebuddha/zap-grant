import type { FakeAssignment, FakeDataset, FakeGrant, FakeRole } from '../../test/fixtures/fake-adapter.js';

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

/** One assignment row, annotated with the role's name for display. */
export interface UserSummary {
  userId: string;
  roleId: string;
  roleName: string;
  orgId: string;
  departmentId: string | null;
}

/** One summary row per assignment — a user with more than one assignment appears more than once. */
export function describeUsers(data: FakeDataset): UserSummary[] {
  return data.assignments.map((a) => {
    const role = data.roles.find((r) => r.id === a.roleId);
    return {
      userId: a.userId,
      roleId: a.roleId,
      roleName: role?.name ?? a.roleId,
      orgId: a.orgId,
      departmentId: a.departmentId,
    };
  });
}

export function addRole(data: FakeDataset, role: FakeRole): Result<void, string> {
  if (data.roles.some((r) => r.id === role.id)) {
    return { ok: false, error: `role already exists: ${role.id}` };
  }
  data.roles.push(role);
  return { ok: true, value: undefined };
}

export function addAssignment(data: FakeDataset, assignment: FakeAssignment): Result<void, string> {
  if (!data.roles.some((r) => r.id === assignment.roleId)) {
    return { ok: false, error: `unknown role: ${assignment.roleId}` };
  }
  const duplicate = data.assignments.some(
    (a) =>
      a.userId === assignment.userId &&
      a.roleId === assignment.roleId &&
      a.orgId === assignment.orgId &&
      a.departmentId === assignment.departmentId
  );
  if (duplicate) {
    return { ok: false, error: `assignment already exists for user ${assignment.userId}` };
  }
  data.assignments.push(assignment);
  return { ok: true, value: undefined };
}

export function uniqueOrgs(data: FakeDataset): string[] {
  return Array.from(new Set(data.assignments.map((a) => a.orgId)));
}

export function uniqueActions(data: FakeDataset): string[] {
  return Array.from(new Set(data.grants.flatMap((g) => g.actions)));
}

export function addGrant(data: FakeDataset, grant: FakeGrant): Result<void, string> {
  if (!data.roles.some((r) => r.id === grant.roleId)) {
    return { ok: false, error: `unknown role: ${grant.roleId}` };
  }
  if (!data.modules.includes(grant.moduleKey)) {
    return { ok: false, error: `unknown module: ${grant.moduleKey}` };
  }
  const existing = data.grants.find(
    (g) =>
      g.roleId === grant.roleId && g.departmentId === grant.departmentId && g.moduleKey === grant.moduleKey
  );
  if (existing) {
    return {
      ok: false,
      error: `grant already exists for role ${grant.roleId} in department ${grant.departmentId}`,
    };
  }
  data.grants.push(grant);
  return { ok: true, value: undefined };
}

export function addModule(data: FakeDataset, moduleKey: string): Result<void, string> {
  if (data.modules.includes(moduleKey)) {
    return { ok: false, error: `module already exists: ${moduleKey}` };
  }
  data.modules.push(moduleKey);
  return { ok: true, value: undefined };
}

export function removeModule(data: FakeDataset, moduleKey: string): Result<void, string> {
  if (!data.modules.includes(moduleKey)) {
    return { ok: false, error: `unknown module: ${moduleKey}` };
  }
  if (data.grants.some((g) => g.moduleKey === moduleKey)) {
    return { ok: false, error: `module still has grants: ${moduleKey}` };
  }
  data.modules = data.modules.filter((m) => m !== moduleKey);
  return { ok: true, value: undefined };
}

export function updateRole(data: FakeDataset, role: FakeRole): Result<void, string> {
  const existing = data.roles.find((r) => r.id === role.id);
  if (!existing) {
    return { ok: false, error: `unknown role: ${role.id}` };
  }
  existing.name = role.name;
  existing.isAdmin = role.isAdmin;
  return { ok: true, value: undefined };
}

export function removeRole(data: FakeDataset, roleId: string): Result<void, string> {
  if (!data.roles.some((r) => r.id === roleId)) {
    return { ok: false, error: `unknown role: ${roleId}` };
  }
  if (data.assignments.some((a) => a.roleId === roleId)) {
    return { ok: false, error: `role still has assignments: ${roleId}` };
  }
  if (data.grants.some((g) => g.roleId === roleId)) {
    return { ok: false, error: `role still has grants: ${roleId}` };
  }
  data.roles = data.roles.filter((r) => r.id !== roleId);
  return { ok: true, value: undefined };
}

export function removeAssignment(data: FakeDataset, assignment: FakeAssignment): Result<void, string> {
  const exists = data.assignments.some(
    (a) =>
      a.userId === assignment.userId &&
      a.roleId === assignment.roleId &&
      a.orgId === assignment.orgId &&
      a.departmentId === assignment.departmentId
  );
  if (!exists) {
    return { ok: false, error: `no such assignment for user ${assignment.userId}` };
  }
  data.assignments = data.assignments.filter(
    (a) =>
      !(
        a.userId === assignment.userId &&
        a.roleId === assignment.roleId &&
        a.orgId === assignment.orgId &&
        a.departmentId === assignment.departmentId
      )
  );
  return { ok: true, value: undefined };
}

export function updateGrant(data: FakeDataset, grant: FakeGrant): Result<void, string> {
  const existing = data.grants.find(
    (g) =>
      g.roleId === grant.roleId && g.departmentId === grant.departmentId && g.moduleKey === grant.moduleKey
  );
  if (!existing) {
    return { ok: false, error: `no such grant for role ${grant.roleId} in department ${grant.departmentId}` };
  }
  existing.actions = grant.actions;
  return { ok: true, value: undefined };
}

export function removeGrant(
  data: FakeDataset,
  key: { roleId: string; departmentId: string; moduleKey: string }
): Result<void, string> {
  const existing = data.grants.find(
    (g) => g.roleId === key.roleId && g.departmentId === key.departmentId && g.moduleKey === key.moduleKey
  );
  if (!existing) {
    return { ok: false, error: `no such grant for role ${key.roleId} in department ${key.departmentId}` };
  }
  data.grants = data.grants.filter(
    (g) => !(g.roleId === key.roleId && g.departmentId === key.departmentId && g.moduleKey === key.moduleKey)
  );
  return { ok: true, value: undefined };
}
