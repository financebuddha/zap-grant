#!/usr/bin/env node
/**
 * Read-only check of the repository settings the release path relies on
 * (specs/open-source-readiness, Requirement 6.10). It never changes a setting.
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

function api(path) {
  try {
    const out = execFileSync('gh', ['api', '-H', 'Accept: application/vnd.github+json', path], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { ok: true, data: JSON.parse(out) };
  } catch (err) {
    const text = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    const status = Number(/HTTP (\d{3})/.exec(text)?.[1]) || undefined;
    const message = /"message":\s*"([^"]+)"/.exec(text)?.[1] ?? text.trim().split('\n').at(-1) ?? err.message;
    return { ok: false, status, message };
  }
}

function readSnapshot(repo, ref) {
  const list = api(`repos/${repo}/rulesets?includes_parents=true`);
  let rulesets = list;
  if (list.ok) {
    const full = list.data.map((r) => api(`repos/${repo}/rulesets/${r.id}`));
    const failed = full.find((r) => !r.ok);
    rulesets = failed ?? { ok: true, data: full.map((r) => r.data) };
  }
  const file = api(`repos/${repo}/contents/.github/CODEOWNERS?ref=${encodeURIComponent(ref)}`);
  const codeowners = file.ok
    ? { ok: true, data: Buffer.from(file.data.content ?? '', 'base64').toString('utf8') }
    : file;
  return {
    rulesets,
    workflowPermissions: api(`repos/${repo}/actions/permissions/workflow`),
    codeowners,
    environment: api(`repos/${repo}/environments/${ENVIRONMENT}`),
    branchPolicies: api(`repos/${repo}/environments/${ENVIRONMENT}/deployment-branch-policies`),
    secrets: api(`repos/${repo}/actions/secrets`),
  };
}

const snapshotFile = option('--snapshot');
const snapshot = snapshotFile
  ? JSON.parse(readFileSync(snapshotFile, 'utf8'))
  : readSnapshot(option('--repo', 'financebuddha/zap-grant'), option('--ref', 'dev'));

const writeTo = option('--write-snapshot');
if (writeTo) writeFileSync(writeTo, `${JSON.stringify(snapshot, null, 2)}\n`);

const results = evaluateSettings(snapshot, { maintainers: MAINTAINERS });
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.check} — ${r.detail}`);
const failed = results.filter((r) => !r.ok).length;
console.log(`\ncheck-release-settings: ${results.length - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
