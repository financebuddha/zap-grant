import { describe, expect, it } from 'vitest';
import { assertAllEndpointsMapped, assertAllTablesScoped } from '@/testing/index.js';
import type { AccessMap } from '@/enforce/types.js';
import type { TableScopeDeclaration } from '@/engine/types.js';

describe('assertAllEndpointsMapped', () => {
  const accessMap: AccessMap = { 'Query.reports': ['reports', 'read'] };
  const publicFields = ['Query.health'];

  it('passes when every endpoint is covered', () => {
    expect(() => {
      assertAllEndpointsMapped(['Query.reports', 'Query.health'], accessMap, publicFields);
    }).not.toThrow();
  });

  it('fails and names the missing endpoints', () => {
    expect(() => {
      assertAllEndpointsMapped(['Query.reports', 'Mutation.deleteReport'], accessMap, publicFields);
    }).toThrowError(/Mutation\.deleteReport/);
  });
});

describe('assertAllTablesScoped', () => {
  const scopedTables: Record<string, TableScopeDeclaration> = {
    marketing_reports: { org: 'org_id', department: 'department_id' },
    country_codes: {},
  };

  it('passes when every table is declared', () => {
    expect(() => {
      assertAllTablesScoped(['marketing_reports', 'country_codes'], scopedTables);
    }).not.toThrow();
  });

  it('fails and names the missing tables', () => {
    expect(() => {
      assertAllTablesScoped(['marketing_reports', 'org_settings'], scopedTables);
    }).toThrowError(/org_settings/);
  });
});
