#!/usr/bin/env node
/**
 * Read-only check of the repository settings the release path relies on
 * (specs/open-source-readiness, Requirement 6.12). It never changes a setting.
 *
 * Usage:
 *   node scripts/check-release-settings.mjs [--repo owner/name] [--ref dev]
 *   node scripts/check-release-settings.mjs --snapshot <file.json>
 *   node scripts/check-release-settings.mjs --write-snapshot <file.json>
 *
 * It reads through `gh api`, so `gh` must be signed in with a token that can
 * read the repository's rulesets, Actions settings, environments and secret
 * names (an admin token). --snapshot evaluates a saved snapshot instead of
 * calling GitHub; --write-snapshot also saves what it read. CODEOWNERS is
 * read from --ref (default dev).
 *
 * Exit codes: 0 every check passes, 1 at least one fails, 2 usage error.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

import { ENVIRONMENT, evaluateSettings } from './release-settings-lib.mjs';

/** GitHub logins that own the release path (maintainer decision, 9 Dec 2026). */
const MAINTAINERS = ['aniket-zap', 'sudhanshu-zap'];
const USAGE =
  'usage: check-release-settings.mjs [--repo owner/name] [--ref <branch>] [--snapshot <file>] [--write-snapshot <file>]';

function option(name, fallback) {
  const i = process.argv.indexOf(name);
  if (i === -1) return fallback;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) {
    console.error(`check-release-settings: ${name} needs a value\n${USAGE}`);
    process.exit(2);
  }
  return value;
}

function api(path, { paginate = false } = {}) {
  const args = [
    'api',
    '-H',
    'Accept: application/vnd.github+json',
    ...(paginate ? ['--paginate', '--slurp'] : []),
    path,
  ];
  try {
    const out = execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return { ok: true, data: JSON.parse(out) };
  } catch (err) {
    const text = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    const status = Number(/HTTP (\d{3})/.exec(text)?.[1]) || undefined;
    const message = /"message":\s*"([^"]+)"/.exec(text)?.[1] ?? text.trim().split('\n').at(-1) ?? err.message;
    return { ok: false, status, message };
  }
}

/** Every page of a list endpoint; `pick` takes the items out of one page. */
function apiList(path, pick) {
  const read = api(path, { paginate: true });
  return read.ok ? { ok: true, data: read.data.flatMap(pick) } : read;
}

function readSnapshot(repo, ref) {
  // includes_parents also returns organisation rulesets, which 404 on the per-id read without it.
  const list = apiList(`repos/${repo}/rulesets?includes_parents=true&per_page=100`, (page) => page);
  let rulesets = list;
  if (list.ok) {
    const full = list.data.map((r) => api(`repos/${repo}/rulesets/${r.id}?includes_parents=true`));
    const failed = full.find((r) => !r.ok);
    rulesets = failed ?? { ok: true, data: full.map((r) => r.data) };
  }
  const file = api(`repos/${repo}/contents/.github/CODEOWNERS?ref=${encodeURIComponent(ref)}`);
  const codeowners = file.ok
    ? { ok: true, data: Buffer.from(file.data.content ?? '', 'base64').toString('utf8') }
    : file;
  const secrets = apiList(`repos/${repo}/actions/secrets?per_page=100`, (page) => page.secrets ?? []);
  return {
    repository: api(`repos/${repo}`),
    rulesets,
    workflowPermissions: api(`repos/${repo}/actions/permissions/workflow`),
    codeowners,
    environment: api(`repos/${repo}/environments/${ENVIRONMENT}`),
    branchPolicies: api(`repos/${repo}/environments/${ENVIRONMENT}/deployment-branch-policies`),
    secrets: secrets.ok ? { ok: true, data: { secrets: secrets.data } } : secrets,
  };
}

const snapshotFile = option('--snapshot');
let snapshot;
if (snapshotFile) {
  console.log(`check-release-settings: evaluating the saved snapshot ${snapshotFile}`);
  snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8'));
} else {
  // Name what is being read (CLAUDE.md: never fall back silently to a default target).
  const repo = option('--repo', 'financebuddha/zap-grant');
  const ref = option('--ref', 'dev');
  const user = api('user');
  const login = user.ok
    ? user.data.login
    : `unknown (${user.status ?? 'error'}: ${user.message ?? 'gh api user failed'})`;
  const defaulted = process.argv.includes('--repo') ? '' : ' (default; pass --repo to change)';
  console.log(
    `check-release-settings: reading ${repo}${defaulted}, CODEOWNERS from ${ref}, as gh user ${login}`
  );
  snapshot = readSnapshot(repo, ref);
}

const writeTo = option('--write-snapshot');
if (writeTo) writeFileSync(writeTo, `${JSON.stringify(snapshot, null, 2)}\n`);

const results = evaluateSettings(snapshot, { maintainers: MAINTAINERS });
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.check} — ${r.detail}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\ncheck-release-settings: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
