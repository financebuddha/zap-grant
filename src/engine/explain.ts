import type { DbAdapter } from '#shared/types.js';
import { buildExplainRowsQuery, buildModuleExistsQuery } from './queries.js';
import { resolveSchemaMapping } from './schema-mapping.js';
import type { PartialSchemaMapping } from './schema-mapping.js';
import type { CheckInput, ExplainResult, Scope } from './types.js';

interface ExplainRow {
  department_id: string | null;
  is_admin: boolean;
  actions: string[] | null;
}

/**
 * Same inputs as {@link check}, but on deny reports which rule failed:
 * no assignment in the org, no grant for the role and department, or
 * action not granted.
 *
 * @param adapter Database access, injected by the app.
 * @param input The user, org, module, and action to check.
 * @param schemaMapping Optional table/column name overrides for pre-existing tables (Requirement 10). Omit to use the default names.
 * @returns The matching {@link Scope} on allow, or a reasoned deny.
 * @example
 * const result = await explain(adapter, { userId, orgId, module: 'digital_marketing', action: 'update' });
 * if (!result.allowed) console.log(result.reason);
 */
export async function explain(
  adapter: DbAdapter,
  input: CheckInput,
  schemaMapping?: PartialSchemaMapping
): Promise<ExplainResult> {
  const mapping = resolveSchemaMapping(schemaMapping);

  const moduleRows = await adapter.query<{ id: string }>(buildModuleExistsQuery(mapping), [input.module]);
  if (moduleRows.length === 0) {
    return { allowed: false, reason: 'unknown_module' };
  }

  const rows = await adapter.query<ExplainRow>(buildExplainRowsQuery(mapping), [
    input.userId,
    input.orgId,
    input.module,
  ]);

  if (rows.length === 0) {
    return { allowed: false, reason: 'no_assignment_in_org' };
  }

  const matching = rows.filter(
    (row) => (row.is_admin && row.department_id === null) || (row.actions?.includes(input.action) ?? false)
  );

  if (matching.length > 0) {
    const wholeOrg = matching.some((row) => row.department_id === null && row.is_admin);
    const departmentIds = Array.from(
      new Set(
        matching
          .filter((row): row is ExplainRow & { department_id: string } => row.department_id !== null)
          .map((row) => row.department_id)
      )
    );
    const scope: Scope = { orgId: input.orgId, wholeOrg, departmentIds };
    return { allowed: true, scope };
  }

  const hasGrant = rows.some((row) => row.actions !== null);
  return { allowed: false, reason: hasGrant ? 'action_not_granted' : 'no_grant_for_role_department' };
}
