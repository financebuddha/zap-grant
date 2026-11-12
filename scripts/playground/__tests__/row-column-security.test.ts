import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { scenarioDataset } from '../../../test/fixtures/fake-adapter.js';
import { addAssignment, addGrant, addModule, addRole } from '../store.js';
import {
  TABLE_ONE,
  TABLE_TWO,
  addCatalogEntry,
  createCatalog,
  createSecurityDataset,
  grantModuleColumnAccess,
  grantModuleRowConstraint,
  grantModuleScope,
  runModuleAccess,
  seedGenericRows,
} from '../row-column-security.js';

const ORG = 'org-1';
const DEPT = 'dept-1';
const ROLE = 'role-agent';
const USER = 'user-1';
const MODULE = 'module-a';

function setupBase() {
  const data = scenarioDataset();
  const security = createSecurityDataset();
  const catalog = createCatalog();

  addRole(data, { id: ROLE, name: 'agent', isAdmin: false });
  addModule(data, MODULE);
  addAssignment(data, { userId: USER, roleId: ROLE, orgId: ORG, departmentId: DEPT });

  seedGenericRows(security, [
    { tableName: TABLE_ONE, row: { id: 'r1', org_id: ORG, department_id: DEPT, field_a: 'X', field_b: 'Y' } },
    { tableName: TABLE_ONE, row: { id: 'r2', org_id: ORG, department_id: DEPT, field_a: 'Z', field_b: 'W' } },
    { tableName: TABLE_TWO, row: { id: 'r3', org_id: ORG, department_id: DEPT, field_x: 1 } },
  ]);

  return { data, security, catalog };
}

describe('module access simulation — catalog + grants + row/column policies', () => {
  it('denies when no assignment exists for the user/org', () => {
    const { data, security, catalog } = setupBase();
    const result = runModuleAccess(data, security, catalog, {
      userId: 'nobody',
      orgId: ORG,
      moduleKey: MODULE,
    });
    expect(result.denied).toBe(true);
    expect(result.steps[0]?.label).toBe('Resolve identity');
    expect(result.steps[0]?.ok).toBe(false);
  });

  it('denies when no grant exists for the module', () => {
    const { data, security, catalog } = setupBase();
    const result = runModuleAccess(data, security, catalog, { userId: USER, orgId: ORG, moduleKey: MODULE });
    expect(result.denied).toBe(true);
    expect(result.steps.at(-1)?.label).toBe('Grant check');
    expect(result.steps.at(-1)?.ok).toBe(false);
  });

  it('allows through the grant but shows nothing registered in the catalog', () => {
    const { data, security, catalog } = setupBase();
    addGrant(data, { roleId: ROLE, departmentId: DEPT, moduleKey: MODULE, actions: ['read'] });

    const result = runModuleAccess(data, security, catalog, { userId: USER, orgId: ORG, moduleKey: MODULE });
    expect(result.denied).toBe(false);
    expect(result.tables).toEqual([]);
    expect(result.steps.at(-1)?.label).toBe('Module field catalog');
    expect(result.steps.at(-1)?.ok).toBe(false);
  });

  it('end-to-end: grant + catalog + row scope + column access produces the final module-shaped output', () => {
    const { data, security, catalog } = setupBase();
    addGrant(data, { roleId: ROLE, departmentId: DEPT, moduleKey: MODULE, actions: ['read'] });
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'a',
      tableName: TABLE_ONE,
      columnName: 'field_a',
    });
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'b',
      tableName: TABLE_ONE,
      columnName: 'field_b',
    });
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'x',
      tableName: TABLE_TWO,
      columnName: 'field_x',
    });

    grantModuleScope(catalog, security, { moduleKey: MODULE, roleId: ROLE, orgId: ORG, departmentId: DEPT });
    grantModuleColumnAccess(catalog, security, {
      moduleKey: MODULE,
      fieldKey: 'a',
      roleId: ROLE,
      orgId: ORG,
      departmentId: DEPT,
      canRead: true,
    });
    // field 'b' gets no column policy — stays masked

    const result = runModuleAccess(data, security, catalog, { userId: USER, orgId: ORG, moduleKey: MODULE });
    expect(result.denied).toBe(false);

    const tableOne = result.tables.find((t) => t.tableName === TABLE_ONE);
    expect(tableOne?.records).toEqual([
      { a: 'X', b: null },
      { a: 'Z', b: null },
    ]);

    const tableTwo = result.tables.find((t) => t.tableName === TABLE_TWO);
    expect(tableTwo?.records).toEqual([{ x: null }]); // visible row, but no column policy grants 'x'
  });

  it('grantModuleRowConstraint rejects fields resolving to different tables', () => {
    const { catalog, security } = setupBase();
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'a',
      tableName: TABLE_ONE,
      columnName: 'field_a',
    });
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'x',
      tableName: TABLE_TWO,
      columnName: 'field_x',
    });

    const result = grantModuleRowConstraint(catalog, security, {
      moduleKey: MODULE,
      fields: [
        { fieldKey: 'a', allowedValues: ['X'] },
        { fieldKey: 'x', allowedValues: [1] },
      ],
      roleId: ROLE,
    });
    expect(result.ok).toBe(false);
  });

  it('addCatalogEntry rejects a duplicate (moduleKey, fieldKey) pair', () => {
    const catalog = createCatalog();
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'a',
      tableName: TABLE_ONE,
      columnName: 'field_a',
    });
    const second = addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'a',
      tableName: TABLE_TWO,
      columnName: 'field_x',
    });
    expect(second.ok).toBe(false);
  });

  it('whole-org admin bypasses the grant check entirely', () => {
    const { data, security, catalog } = setupBase();
    const adminRole = 'role-admin';
    const adminUser = 'user-admin';
    addRole(data, { id: adminRole, name: 'admin', isAdmin: true });
    addAssignment(data, { userId: adminUser, roleId: adminRole, orgId: ORG, departmentId: null });
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'a',
      tableName: TABLE_ONE,
      columnName: 'field_a',
    });
    grantModuleScope(catalog, security, {
      moduleKey: MODULE,
      roleId: adminRole,
      orgId: ORG,
      departmentId: null,
    });
    grantModuleColumnAccess(catalog, security, {
      moduleKey: MODULE,
      fieldKey: 'a',
      roleId: adminRole,
      orgId: ORG,
    });

    const result = runModuleAccess(data, security, catalog, {
      userId: adminUser,
      orgId: ORG,
      moduleKey: MODULE,
    });
    expect(result.denied).toBe(false);
    expect(result.steps[1]?.detail).toContain('whole-org admin');
  });

  it('a unique policy id is assigned even without one supplied', () => {
    const catalog = createCatalog();
    const security = createSecurityDataset();
    addCatalogEntry(catalog, {
      moduleKey: MODULE,
      fieldKey: 'a',
      tableName: TABLE_ONE,
      columnName: 'field_a',
    });
    const result = grantModuleColumnAccess(catalog, security, {
      moduleKey: MODULE,
      fieldKey: 'a',
      roleId: randomUUID(),
    });
    expect(result.ok && result.value.id).toBeTruthy();
  });
});
