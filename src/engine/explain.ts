import type { AccessRepository } from '@/engine/repository.js';
import type { CheckInput, ExplainResult, Scope } from '@/engine/types.js';

/**
 * Same inputs as {@link check}, but on deny reports which rule failed:
 * no assignment in the org, no grant for the role and department, or
 * action not granted.
 *
 * @param repository Backend access, injected by the app (e.g. `createPgAdapter(pool)`).
 * @param input The user, org, module, and action to check.
 * @returns The matching {@link Scope} on allow, or a reasoned deny.
 * @example
 * const result = await explain(repository, { userId, orgId, module: 'digital_marketing', action: 'update' });
 * if (!result.allowed) console.log(result.reason);
 */
export async function explain(repository: AccessRepository, input: CheckInput): Promise<ExplainResult> {
  const moduleExists = await repository.moduleExists(input.module);
  if (!moduleExists) {
    return { allowed: false, reason: 'unknown_module' };
  }

  const rows = await repository.findExplainRows(input.userId, input.orgId, input.module);

  if (rows.length === 0) {
    return { allowed: false, reason: 'no_assignment_in_org' };
  }

  const matching = rows.filter(
    (row) => (row.isAdmin && row.departmentId === null) || (row.actions?.includes(input.action) ?? false)
  );

  if (matching.length > 0) {
    const wholeOrg = matching.some((row) => row.departmentId === null && row.isAdmin);
    const departmentIds = Array.from(
      new Set(
        matching
          .filter((row): row is typeof row & { departmentId: string } => row.departmentId !== null)
          .map((row) => row.departmentId)
      )
    );
    const scope: Scope = { orgId: input.orgId, wholeOrg, departmentIds };
    return { allowed: true, scope };
  }

  const hasGrant = rows.some((row) => row.actions !== null);
  return { allowed: false, reason: hasGrant ? 'action_not_granted' : 'no_grant_for_role_department' };
}
