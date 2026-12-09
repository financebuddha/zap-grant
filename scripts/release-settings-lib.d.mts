/** Types for `release-settings-lib.mjs` (specs/open-source-readiness, Requirement 6.10). */

/** A GitHub API read: the parsed body, or the HTTP status and message of a failed read. */
export type Read<T> = { ok: true; data: T } | { ok: false; status?: number; message?: string };

export interface Ruleset {
  name: string;
  target: 'branch' | 'tag' | 'push';
  enforcement: 'active' | 'evaluate' | 'disabled';
  conditions?: { ref_name?: { include?: string[]; exclude?: string[] } };
  rules?: { type: string; parameters?: Record<string, unknown> }[];
}

export interface Environment {
  /** GitHub's "Allow administrators to bypass"; true unless turned off. */
  can_admins_bypass?: boolean;
  deployment_branch_policy: { protected_branches: boolean; custom_branch_policies: boolean } | null;
  protection_rules?: {
    type: string;
    prevent_self_review?: boolean;
    reviewers?: { type: 'User' | 'Team'; reviewer?: { login?: string; slug?: string } }[];
  }[];
}

export interface SettingsSnapshot {
  /** `GET /repos/{r}`: the default branch and the repository's allowed merge methods. */
  repository: Read<{
    default_branch: string;
    allow_merge_commit?: boolean;
    allow_squash_merge?: boolean;
    allow_rebase_merge?: boolean;
  }>;
  /** Each ruleset in full, as from `GET /repos/{r}/rulesets/{id}`. */
  rulesets: Read<Ruleset[]>;
  workflowPermissions: Read<{ can_approve_pull_request_reviews: boolean }>;
  /** The decoded text of `.github/CODEOWNERS`. */
  codeowners: Read<string>;
  environment: Read<Environment>;
  branchPolicies: Read<{ branch_policies?: { name: string; type?: string }[] }>;
  secrets: Read<{ secrets?: { name: string }[] }>;
}

export interface CheckResult {
  check: string;
  ok: boolean;
  detail: string;
}

export const RELEASE_PATHS: readonly string[];
export const ENVIRONMENT: string;
export const RELEASE_BRANCH: string;
/** Status checks each promotion branch must require. */
export const REQUIRED_CHECKS: Readonly<Record<'staging' | 'main', readonly string[]>>;

/**
 * One result per release-path setting; never throws for a failed read.
 *
 * @example evaluateSettings(snapshot, { maintainers: ['octo-maintainer'] }).every((r) => r.ok)
 */
export function evaluateSettings(
  snapshot: SettingsSnapshot,
  options: { maintainers: readonly string[] }
): CheckResult[];
