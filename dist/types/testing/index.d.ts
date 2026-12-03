import { A as AccessMap, T as TableScopeDeclaration } from '../types-jDJifaaF.js';

/**
 * Asserts that every endpoint in `endpoints` is covered by `accessMap` or
 * `publicFields`. Meant for an app's own test suite, to catch an endpoint
 * added without a corresponding access-map entry.
 *
 * @throws {Error} Listing the uncovered endpoint keys, if any.
 * @example
 * assertAllEndpointsMapped(['Query.health', 'Mutation.updateCampaign'], accessMap, publicFields);
 */
declare function assertAllEndpointsMapped(endpoints: string[], accessMap: AccessMap, publicFields: string[]): void;
/**
 * Asserts that every protected table in `tables` has an entry in
 * `scopedTables`. Meant for an app's own test suite, to catch a protected
 * table that was never declared for row scoping.
 *
 * @throws {Error} Listing the undeclared table names, if any.
 * @example
 * assertAllTablesScoped(['marketing_reports', 'org_settings'], scopedTables);
 */
declare function assertAllTablesScoped(tables: string[], scopedTables: Record<string, TableScopeDeclaration>): void;

export { assertAllEndpointsMapped, assertAllTablesScoped };
