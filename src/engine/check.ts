import type { AccessRepository } from '@/engine/repository.js';
import type { CheckInput, CheckResult, Scope } from '@/engine/types.js';

/**
 * Checks whether a user may perform an action on a module in an org, and
 * with what scope.
 *
 * @param repository Backend access, injected by the app (e.g. `createPgAdapter(pool)`).
 * @param input The user, org, module, and action to check.
 * @returns A deny result, or an allow result carrying the matched {@link Scope}.
 * @example
 * const result = await check(repository, { userId, orgId, module: 'digital_marketing', action: 'read' });
 */
export async function check(repository: AccessRepository, input: CheckInput): Promise<CheckResult> {
  const rows = await repository.findCheckRows(input.userId, input.orgId, input.module, input.action);

  if (rows.length === 0) {
    return { allowed: false };
  }

  const wholeOrg = rows.some((row) => row.departmentId === null && row.isAdmin);
  const departmentIds = Array.from(
    new Set(
      rows
        .filter((row): row is typeof row & { departmentId: string } => row.departmentId !== null)
        .map((row) => row.departmentId)
    )
  );

  const scope: Scope = { orgId: input.orgId, wholeOrg, departmentIds };
  return { allowed: true, scope };
}
