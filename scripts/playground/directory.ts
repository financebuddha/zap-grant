import type { Result } from './store.js';

/**
 * Playground-only "label registries" for users/orgs/departments — the real
 * library has no such tables (orgs/departments are referenced as plain id
 * strings on `assignments`/`grants`; `users` is app-owned entirely). These
 * exist purely so the setup flow has something to pick from in each step,
 * in the order a real integrator would actually create them.
 */

export interface DirectoryUser {
  id: string;
  name: string;
}

export interface DirectoryOrg {
  id: string;
  name: string;
}

export interface DirectoryDepartment {
  id: string;
  name: string;
}

export interface Directory {
  users: DirectoryUser[];
  orgs: DirectoryOrg[];
  departments: DirectoryDepartment[];
}

export function createDirectory(): Directory {
  return { users: [], orgs: [], departments: [] };
}

export function addUser(dir: Directory, user: DirectoryUser): Result<void, string> {
  if (dir.users.some((u) => u.id === user.id)) {
    return { ok: false, error: `user already exists: ${user.id}` };
  }
  dir.users.push(user);
  return { ok: true, value: undefined };
}

export function removeUser(dir: Directory, id: string): Result<void, string> {
  if (!dir.users.some((u) => u.id === id)) {
    return { ok: false, error: `unknown user: ${id}` };
  }
  dir.users = dir.users.filter((u) => u.id !== id);
  return { ok: true, value: undefined };
}

export function addOrg(dir: Directory, org: DirectoryOrg): Result<void, string> {
  if (dir.orgs.some((o) => o.id === org.id)) {
    return { ok: false, error: `org already exists: ${org.id}` };
  }
  dir.orgs.push(org);
  return { ok: true, value: undefined };
}

export function removeOrg(dir: Directory, id: string): Result<void, string> {
  if (!dir.orgs.some((o) => o.id === id)) {
    return { ok: false, error: `unknown org: ${id}` };
  }
  dir.orgs = dir.orgs.filter((o) => o.id !== id);
  return { ok: true, value: undefined };
}

export function addDepartment(dir: Directory, department: DirectoryDepartment): Result<void, string> {
  if (dir.departments.some((d) => d.id === department.id)) {
    return { ok: false, error: `department already exists: ${department.id}` };
  }
  dir.departments.push(department);
  return { ok: true, value: undefined };
}

export function removeDepartment(dir: Directory, id: string): Result<void, string> {
  if (!dir.departments.some((d) => d.id === id)) {
    return { ok: false, error: `unknown department: ${id}` };
  }
  dir.departments = dir.departments.filter((d) => d.id !== id);
  return { ok: true, value: undefined };
}
