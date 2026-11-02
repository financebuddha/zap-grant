import { explain } from '@/engine/explain.js';
import type { AccessRepository } from '@/engine/repository.js';
import type { ExplainReason, Scope } from '@/engine/types.js';

export interface ScenarioInput {
  userId: string;
  orgId: string;
  moduleKey: string;
  action: string;
}

export interface ScenarioResult {
  allowed: boolean;
  /** Always present, plain-language, for direct display. */
  reason: string;
  /** The matched scope on allow, null on deny. */
  scope: Scope | null;
  /** The raw explain() code backing `reason`, null on allow. */
  explainReason: ExplainReason | null;
}

const DENY_REASONS: Record<ExplainReason, string> = {
  unknown_module: 'denied — module is not registered',
  no_assignment_in_org: 'denied — no assignment in this org',
  no_grant_for_role_department: 'denied — role has no grant for this module in this department',
  action_not_granted: "denied — role's grant for this module does not include this action",
};

function describeAllow(scope: Scope): string {
  return scope.wholeOrg
    ? 'allowed — whole-org admin'
    : `allowed — department grant (${scope.departmentIds.join(', ')})`;
}

/**
 * Runs a scenario through the same `check`/`explain` path the library exposes,
 * and renders a plain-language reason alongside the raw result.
 */
export async function runScenario(
  repository: AccessRepository,
  input: ScenarioInput
): Promise<ScenarioResult> {
  const result = await explain(repository, {
    userId: input.userId,
    orgId: input.orgId,
    module: input.moduleKey,
    action: input.action,
  });

  if (result.allowed) {
    return { allowed: true, reason: describeAllow(result.scope), scope: result.scope, explainReason: null };
  }

  return {
    allowed: false,
    reason: DENY_REASONS[result.reason],
    scope: null,
    explainReason: result.reason,
  };
}
