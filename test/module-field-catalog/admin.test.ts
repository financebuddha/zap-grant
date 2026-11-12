/* eslint-disable @typescript-eslint/unbound-method -- asserting on repository-interface mock calls via vi.fn() */
import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createModuleFieldCatalog } from '@/engine/module-field-catalog/catalog.js';
import {
  grantModuleColumnAccess,
  grantModuleRowConstraint,
  grantModuleScope,
} from '@/engine/module-field-catalog/admin.js';
import type { ColumnPolicy, ColumnPolicyRepository } from '@/engine/column-policies/policy-types.js';
import type { RowPolicy, RowPolicyRepository } from '@/engine/row-policies/policy-types.js';
import { isConfigError } from '@/shared/errors.js';

function fakeColumnPolicyRepo(): ColumnPolicyRepository & { createPolicy: ReturnType<typeof vi.fn> } {
  const createPolicy = vi.fn(
    (input) => Promise.resolve({ id: randomUUID(), ...input }) as Promise<ColumnPolicy>
  );
  return {
    createPolicy,
    updatePolicy: vi.fn(),
    deletePolicy: vi.fn(),
    listPolicies: vi.fn(() => Promise.resolve([])),
    getPolicy: vi.fn(() => Promise.resolve(null)),
  };
}

function fakeRowPolicyRepo(): RowPolicyRepository & { createPolicy: ReturnType<typeof vi.fn> } {
  const createPolicy = vi.fn(
    (input) => Promise.resolve({ id: randomUUID(), ...input }) as Promise<RowPolicy>
  );
  return {
    createPolicy,
    updatePolicy: vi.fn(),
    deletePolicy: vi.fn(),
    listPolicies: vi.fn(() => Promise.resolve([])),
    getPolicy: vi.fn(() => Promise.resolve(null)),
  };
}

const ROLE = randomUUID();
const ORG = randomUUID();

describe('grantModuleColumnAccess', () => {
  it('resolves fieldKey and delegates to repo.createPolicy with the real table/column', async () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'email_management', fieldKey: 'age', tableName: 'table_c', columnName: 'age' },
    ]);
    const repo = fakeColumnPolicyRepo();

    await grantModuleColumnAccess(catalog, repo, {
      moduleKey: 'email_management',
      fieldKey: 'age',
      roleId: ROLE,
      orgId: ORG,
      canRead: true,
    });

    expect(repo.createPolicy).toHaveBeenCalledWith({
      tableName: 'table_c',
      columnName: 'age',
      roleId: ROLE,
      orgId: ORG,
      departmentId: undefined,
      canRead: true,
      canWrite: undefined,
    });
  });

  it('rejects an unknown fieldKey before calling the repo', async () => {
    const catalog = createModuleFieldCatalog([]);
    const repo = fakeColumnPolicyRepo();

    await expect(
      grantModuleColumnAccess(catalog, repo, { moduleKey: 'm', fieldKey: 'nope', roleId: ROLE })
    ).rejects.toSatisfy(isConfigError);
    expect(repo.createPolicy).not.toHaveBeenCalled();
  });
});

describe('grantModuleRowConstraint', () => {
  it('resolves a single field and builds a constraint keyed by the real column name', async () => {
    const catalog = createModuleFieldCatalog([
      {
        moduleKey: 'processing',
        fieldKey: 'lenderCode',
        tableName: 'processing_emails',
        columnName: 'lender_code',
      },
    ]);
    const repo = fakeRowPolicyRepo();

    await grantModuleRowConstraint(catalog, repo, {
      moduleKey: 'processing',
      fields: [{ fieldKey: 'lenderCode', allowedValues: ['X'] }],
      roleId: ROLE,
      orgId: ORG,
    });

    expect(repo.createPolicy).toHaveBeenCalledWith({
      tableName: 'processing_emails',
      roleId: ROLE,
      orgId: ORG,
      departmentId: undefined,
      constraints: { lender_code: ['X'] },
    });
  });

  it('merges multiple same-table fields into one policy', async () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm', fieldKey: 'a', tableName: 't', columnName: 'col_a' },
      { moduleKey: 'm', fieldKey: 'b', tableName: 't', columnName: 'col_b' },
    ]);
    const repo = fakeRowPolicyRepo();

    await grantModuleRowConstraint(catalog, repo, {
      moduleKey: 'm',
      fields: [
        { fieldKey: 'a', allowedValues: ['1'] },
        { fieldKey: 'b', allowedValues: ['2'] },
      ],
      roleId: ROLE,
    });

    expect(repo.createPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 't', constraints: { col_a: ['1'], col_b: ['2'] } })
    );
  });

  it('rejects fields that resolve to different tables, before calling the repo', async () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm', fieldKey: 'a', tableName: 't1', columnName: 'col_a' },
      { moduleKey: 'm', fieldKey: 'b', tableName: 't2', columnName: 'col_b' },
    ]);
    const repo = fakeRowPolicyRepo();

    await expect(
      grantModuleRowConstraint(catalog, repo, {
        moduleKey: 'm',
        fields: [
          { fieldKey: 'a', allowedValues: ['1'] },
          { fieldKey: 'b', allowedValues: ['2'] },
        ],
        roleId: ROLE,
      })
    ).rejects.toSatisfy(isConfigError);
    expect(repo.createPolicy).not.toHaveBeenCalled();
  });

  it('rejects an unknown fieldKey before calling the repo', async () => {
    const catalog = createModuleFieldCatalog([]);
    const repo = fakeRowPolicyRepo();

    await expect(
      grantModuleRowConstraint(catalog, repo, {
        moduleKey: 'm',
        fields: [{ fieldKey: 'nope', allowedValues: ['1'] }],
        roleId: ROLE,
      })
    ).rejects.toSatisfy(isConfigError);
    expect(repo.createPolicy).not.toHaveBeenCalled();
  });

  it('rejects an empty fields array', async () => {
    const catalog = createModuleFieldCatalog([]);
    const repo = fakeRowPolicyRepo();
    await expect(
      grantModuleRowConstraint(catalog, repo, { moduleKey: 'm', fields: [], roleId: ROLE })
    ).rejects.toSatisfy(isConfigError);
  });
});

describe('grantModuleScope', () => {
  it('creates one dimension-only row policy per distinct table in a single-table module', async () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'm', fieldKey: 'a', tableName: 't', columnName: 'col_a' },
      { moduleKey: 'm', fieldKey: 'b', tableName: 't', columnName: 'col_b' },
    ]);
    const repo = fakeRowPolicyRepo();

    const result = await grantModuleScope(catalog, repo, { moduleKey: 'm', roleId: ROLE, orgId: ORG });

    expect(repo.createPolicy).toHaveBeenCalledTimes(1);
    expect(repo.createPolicy).toHaveBeenCalledWith({
      tableName: 't',
      roleId: ROLE,
      orgId: ORG,
      departmentId: undefined,
      constraints: {},
    });
    expect(result).toHaveLength(1);
  });

  it('creates one row policy per distinct table for a module spanning multiple tables', async () => {
    const catalog = createModuleFieldCatalog([
      { moduleKey: 'email_management', fieldKey: 'name', tableName: 'table_b', columnName: 'name' },
      { moduleKey: 'email_management', fieldKey: 'surname', tableName: 'table_b', columnName: 'surname' },
      { moduleKey: 'email_management', fieldKey: 'age', tableName: 'table_c', columnName: 'age' },
      {
        moduleKey: 'email_management',
        fieldKey: 'profession',
        tableName: 'table_c',
        columnName: 'profession',
      },
    ]);
    const repo = fakeRowPolicyRepo();

    const result = await grantModuleScope(catalog, repo, {
      moduleKey: 'email_management',
      roleId: ROLE,
      orgId: ORG,
      departmentId: 'dept-1',
    });

    expect(repo.createPolicy).toHaveBeenCalledTimes(2);
    expect(repo.createPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'table_b', departmentId: 'dept-1' })
    );
    expect(repo.createPolicy).toHaveBeenCalledWith(
      expect.objectContaining({ tableName: 'table_c', departmentId: 'dept-1' })
    );
    expect(result).toHaveLength(2);
  });

  it('creates zero policies for a module with no registered fields', async () => {
    const catalog = createModuleFieldCatalog([]);
    const repo = fakeRowPolicyRepo();
    const result = await grantModuleScope(catalog, repo, { moduleKey: 'unregistered', roleId: ROLE });
    expect(repo.createPolicy).not.toHaveBeenCalled();
    expect(result).toEqual([]);
  });
});
