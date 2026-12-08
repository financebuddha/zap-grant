/* eslint-disable */
// GENERATED from README.md (Quickstart, sections 1–6) by scripts/readme-quickstart.mjs. Do not edit by hand:
// change the README, then run `node scripts/readme-quickstart.mjs`. Typechecked by `npm run typecheck`; never run.
import { Pool } from 'pg';
import { createPgAdapter, createPgAdminRepository } from 'zap-grant/adapters/backends/pg';
import { check, enforce, type AccessMap, scopeWhere, assignRole, revokeRole, copyAssignments, setGrants, syncUsers } from 'zap-grant';
import { assertAllEndpointsMapped, assertAllTablesScoped } from 'zap-grant/testing';

declare const userId: string;
declare const orgId: string;
declare const roleId: string;
declare const departmentId: string;
declare const moduleId: string;
declare const db: { query(sql: string, params?: unknown[]): Promise<unknown> };
declare const guard: unknown;
declare const app: {
  post(
    path: string,
    guard: unknown,
    handler: (
      req: { body: Parameters<typeof assignRole>[1] },
      res: { status(code: number): { json(body: unknown): void } }
    ) => Promise<void>
  ): void;
};
declare function fetchFromYourIdentityProvider(orgId: string): Promise<{ id: string; email: string; name: string }[]>;
declare const allEndpointKeys: string[];
declare const allProtectedTableNames: string[];

export async function quickstart(): Promise<void> {
  // --- README Quickstart block 1
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const repository = createPgAdapter(pool);

  // --- README Quickstart block 2
  const result = await check(repository, {
    userId,
    orgId,
    module: 'sales',
    action: 'read',
  });

  if (result.allowed) {
    // result.scope: { orgId, wholeOrg, departmentIds }
  }

  // --- README Quickstart block 3
  const accessMap: AccessMap = {
    'Query.salesReports': ['sales', 'read'],
    'Mutation.updateAccount': ['sales', 'update'],
  };
  const publicFields = ['Query.health'];

  const enforceAccess = enforce(accessMap, publicFields, repository);

  // anywhere, for any endpoint key:
  const scope = await enforceAccess('Query.salesReports', { userId, orgId });
  // throws ForbiddenError on deny; returns a Scope on allow, or null for a publicFields entry

  // --- README Quickstart block 4
  const scopedTables = {
    sales_reports: { org: 'org_id', department: 'department_id' },
    org_settings: { org: 'org_id' },
    country_codes: {}, // shared reference data, no filter
    announcements: { org: 'org_id', department: 'department_id', nullDepartmentIsShared: true },
  };

  if (scope) {
    const w = scopeWhere(scope, scopedTables.sales_reports, 'r', 1);
    await db.query(`SELECT * FROM sales_reports r WHERE ${w.sql}`, w.params);
  }

  // --- README Quickstart block 5
  await assignRole(repository, { userId, roleId, orgId, departmentId });
  await setGrants(repository, { roleId, departmentId, moduleId, actions: ['read', 'update'] });

  // --- README Quickstart block 6
  app.post('/admin/assignments', guard, async (req, res) => {
    await assignRole(repository, req.body);
    res.status(201).json({ assigned: true });
  });

  // --- README Quickstart block 7
  const admin = createPgAdminRepository(pool);
  const roles = await admin.listRoles();

  const providerUsers = await fetchFromYourIdentityProvider(orgId); // your own code
  await syncUsers(admin, providerUsers.map((u) => ({ id: u.id, email: u.email, name: u.name })));

  // --- README Quickstart block 8
  assertAllEndpointsMapped(allEndpointKeys, accessMap, publicFields);
  assertAllTablesScoped(allProtectedTableNames, scopedTables);
}
