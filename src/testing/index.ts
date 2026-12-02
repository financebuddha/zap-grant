import type { AccessMap } from '@/enforce/types.js';
import type { TableScopeDeclaration } from '@/engine/types.js';

/**
 * Asserts that every endpoint in `endpoints` is covered by `accessMap` or
 * `publicFields`. Meant for an app's own test suite, to catch an endpoint
 * added without a corresponding access-map entry.
 *
 * @throws {Error} Listing the uncovered endpoint keys, if any.
 * @example
 * assertAllEndpointsMapped(['Query.health', 'Mutation.updateCampaign'], accessMap, publicFields);
 */
export function assertAllEndpointsMapped(
  endpoints: string[],
  accessMap: AccessMap,
  publicFields: string[]
): void {
  const covered = new Set([...Object.keys(accessMap), ...publicFields]);
  const missing = endpoints.filter((e) => !covered.has(e));
  if (missing.length > 0) {
    throw new Error(`Endpoints missing from accessMap/publicFields: ${missing.join(', ')}`);
  }
}

/**
 * Asserts that every protected table in `tables` has an entry in
 * `scopedTables`. Meant for an app's own test suite, to catch a protected
 * table that was never declared for row scoping.
 *
 * @throws {Error} Listing the undeclared table names, if any.
 * @example
 * assertAllTablesScoped(['marketing_reports', 'org_settings'], scopedTables);
 */
export function assertAllTablesScoped(
  tables: string[],
  scopedTables: Record<string, TableScopeDeclaration>
): void {
  const missing = tables.filter((t) => !(t in scopedTables));
  if (missing.length > 0) {
    throw new Error(`Tables missing from scoped-tables declaration: ${missing.join(', ')}`);
  }
}
