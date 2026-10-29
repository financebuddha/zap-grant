import type { DbAdapter } from '#shared/types.js';
import { buildCheckQuery } from './queries.js';
import { resolveSchemaMapping } from './schema-mapping.js';
import type { PartialSchemaMapping } from './schema-mapping.js';
import type { CheckInput, CheckResult, Scope } from './types.js';

interface CheckRow {
  department_id: string | null;
  is_admin: boolean;
}

/**
 * Checks whether a user may perform an action on a module in an org, and
 * with what scope.
 *
 * @param adapter Database access, injected by the app.
 * @param input The user, org, module, and action to check.
 * @param schemaMapping Optional table/column name overrides for pre-existing tables (Requirement 10). Omit to use the default names.
 * @returns A deny result, or an allow result carrying the matched {@link Scope}.
 * @example
 * const result = await check(adapter, { userId, orgId, module: 'digital_marketing', action: 'read' });
 */
export async function check(
  adapter: DbAdapter,
  input: CheckInput,
  schemaMapping?: PartialSchemaMapping
): Promise<CheckResult> {
  const mapping = resolveSchemaMapping(schemaMapping);
  const rows = await adapter.query<CheckRow>(buildCheckQuery(mapping), [
    input.userId,
    input.orgId,
    input.module,
    input.action,
  ]);

  if (rows.length === 0) {
    return { allowed: false };
  }

  const wholeOrg = rows.some((row) => row.department_id === null && row.is_admin);
  const departmentIds = Array.from(
    new Set(
      rows
        .filter((row): row is CheckRow & { department_id: string } => row.department_id !== null)
        .map((row) => row.department_id)
    )
  );

  const scope: Scope = { orgId: input.orgId, wholeOrg, departmentIds };
  return { allowed: true, scope };
}
