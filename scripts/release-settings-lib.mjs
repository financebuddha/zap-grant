/**
 * Pure evaluation of the repository settings the release path relies on
 * (specs/open-source-readiness, Requirement 6.10).
 *
 * `evaluateSettings(snapshot, options)` takes what `check-release-settings.mjs`
 * read from the GitHub API and returns one `{ check, ok, detail }` per check.
 * No I/O. Each snapshot field is a read result:
 *   { ok: true, data } | { ok: false, status, message }
 * A failed read is a failed check whose detail says what could not be read.
 */

export const RELEASE_PATHS = ['/.github/', '/scripts/', '/package.json', '/package-lock.json'];
export const ENVIRONMENT = 'npm-publish';
export const RELEASE_BRANCH = 'staging';
const PROTECTED_BRANCHES = ['dev', 'staging'];

function unreadable(what, read) {
  return `could not read ${what} (${read.status ?? 'error'}: ${read.message ?? 'unknown'})`;
}

function sameSet(a, b) {
  const x = [...new Set(a)].sort();
  const y = [...new Set(b)].sort();
  return x.length === y.length && x.every((v, i) => v === y[i]);
}

function includes(ruleset, ref) {
  const include = ruleset.conditions?.ref_name?.include ?? [];
  const exclude = ruleset.conditions?.ref_name?.exclude ?? [];
  return (include.includes(ref) || include.includes('~ALL')) && !exclude.includes(ref);
}

function ruleTypes(ruleset) {
  return (ruleset.rules ?? []).map((r) => r.type);
}

function checkTagRuleset(read) {
  const check = 'tag ruleset on refs/tags/v* blocks update and deletion and restricts creation';
  if (!read.ok) return { check, ok: false, detail: unreadable('rulesets', read) };
  const found = read.data.find(
    (r) =>
      r.target === 'tag' &&
      r.enforcement === 'active' &&
      includes(r, 'refs/tags/v*') &&
      ['update', 'deletion', 'creation'].every((t) => ruleTypes(r).includes(t))
  );
  return found
    ? { check, ok: true, detail: `ruleset "${found.name}"` }
    : {
        check,
        ok: false,
        detail: 'no active tag ruleset on refs/tags/v* with creation, update and deletion rules',
      };
}

function checkActionsApproval(read) {
  const check = 'GitHub Actions cannot approve pull requests';
  if (!read.ok) return { check, ok: false, detail: unreadable('Actions workflow permissions', read) };
  const ok = read.data.can_approve_pull_request_reviews === false;
  return {
    check,
    ok,
    detail: `can_approve_pull_request_reviews is ${read.data.can_approve_pull_request_reviews}`,
  };
}

function checkBranchRulesets(read) {
  const check = 'dev and staging require last-push approval, thread resolution and code-owner review';
  if (!read.ok) return { check, ok: false, detail: unreadable('rulesets', read) };
  const missing = PROTECTED_BRANCHES.filter((branch) => {
    const ref = `refs/heads/${branch}`;
    return !read.data.some((r) => {
      if (r.target !== 'branch' || r.enforcement !== 'active' || !includes(r, ref)) return false;
      const p = (r.rules ?? []).find((rule) => rule.type === 'pull_request')?.parameters ?? {};
      return (
        p.require_last_push_approval === true &&
        p.required_review_thread_resolution === true &&
        p.require_code_owner_review === true
      );
    });
  });
  return missing.length === 0
    ? { check, ok: true, detail: 'both branches covered' }
    : { check, ok: false, detail: `not covered: ${missing.join(', ')}` };
}

/** True when a CODEOWNERS pattern covers the given release path. */
function covers(pattern, path) {
  if (pattern === path || pattern === '*' || pattern === '**' || pattern === '/**') return true;
  return pattern.endsWith('/') && path.startsWith(pattern);
}

function checkCodeowners(read, maintainers) {
  const check = `CODEOWNERS assigns the release paths to ${maintainers.map((m) => `@${m}`).join(' ')}`;
  if (!read.ok) return { check, ok: false, detail: unreadable('.github/CODEOWNERS', read) };
  const entries = read.data
    .split('\n')
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter(Boolean)
    .map((line) => {
      const [pattern = '', ...owners] = line.split(/\s+/);
      return { pattern, owners };
    });
  const want = maintainers.map((m) => `@${m}`);
  const wrong = RELEASE_PATHS.filter((path) => {
    // The last matching line wins, as on GitHub.
    const last = entries.filter((e) => covers(e.pattern, path)).at(-1);
    return !last || !sameSet(last.owners, want);
  });
  return wrong.length === 0
    ? { check, ok: true, detail: RELEASE_PATHS.join(' ') }
    : { check, ok: false, detail: `wrong or missing owners for: ${wrong.join(' ')}` };
}

function checkEnvironment(envRead, policiesRead, maintainers) {
  const check = `${ENVIRONMENT} environment allows only ${RELEASE_BRANCH}, needs a maintainer's approval, prevents self-review and admin bypass`;
  if (!envRead.ok) {
    const detail =
      envRead.status === 404
        ? `environment ${ENVIRONMENT} does not exist`
        : unreadable(`environment ${ENVIRONMENT}`, envRead);
    return { check, ok: false, detail };
  }
  const problems = [];
  const policy = envRead.data.deployment_branch_policy;
  if (!policy || policy.custom_branch_policies !== true || policy.protected_branches !== false) {
    problems.push('deployment branches are not limited to a custom list');
  } else if (!policiesRead.ok) {
    problems.push(unreadable('deployment branch policies', policiesRead));
  } else {
    const names = (policiesRead.data.branch_policies ?? []).map((p) => `${p.type ?? 'branch'}:${p.name}`);
    if (!sameSet(names, [`branch:${RELEASE_BRANCH}`])) {
      problems.push(`deployment policies are [${names.join(', ')}], expected [branch:${RELEASE_BRANCH}]`);
    }
  }
  if (envRead.data.can_admins_bypass !== false) {
    problems.push(
      `administrators can bypass the approval (can_admins_bypass is ${envRead.data.can_admins_bypass})`
    );
  }
  const reviewers = (envRead.data.protection_rules ?? []).find((r) => r.type === 'required_reviewers');
  if (!reviewers) {
    problems.push('no required reviewers');
  } else {
    if (reviewers.prevent_self_review !== true) problems.push('self-review is not prevented');
    const logins = (reviewers.reviewers ?? []).map((r) =>
      r.type === 'User' ? r.reviewer?.login : `team:${r.reviewer?.slug}`
    );
    if (!sameSet(logins, maintainers))
      problems.push(`reviewers are [${logins.join(', ')}], expected [${maintainers.join(', ')}]`);
  }
  return problems.length === 0
    ? { check, ok: true, detail: 'as designed' }
    : { check, ok: false, detail: problems.join('; ') };
}

function checkSecrets(read) {
  const check = 'no repository secret holds an npm credential';
  if (!read.ok) return { check, ok: false, detail: unreadable('repository secret names', read) };
  const npm = (read.data.secrets ?? []).map((s) => s.name).filter((n) => /npm/i.test(n));
  return npm.length === 0
    ? { check, ok: true, detail: 'none' }
    : {
        check,
        ok: false,
        detail: `repository secrets ${npm.join(', ')}; keep the npm credential in ${ENVIRONMENT}`,
      };
}

/**
 * One result per release-path setting.
 *
 * @param snapshot `{ rulesets, workflowPermissions, codeowners, environment, branchPolicies, secrets }`
 * @param options `{ maintainers: string[] }` GitHub logins that own the release path
 */
export function evaluateSettings(snapshot, options) {
  const { maintainers } = options;
  return [
    checkTagRuleset(snapshot.rulesets),
    checkActionsApproval(snapshot.workflowPermissions),
    checkBranchRulesets(snapshot.rulesets),
    checkCodeowners(snapshot.codeowners, maintainers),
    checkEnvironment(snapshot.environment, snapshot.branchPolicies, maintainers),
    checkSecrets(snapshot.secrets),
  ];
}
