#!/usr/bin/env node
/**
 * Release decision for the checked-out `main` commit (specs/open-source-readiness,
 * Requirement 6.4, 6.5, 6.19 and 6.20).
 *
 * Run by the `verify` job of `.github/workflows/publish.yml` on every push to
 * `main`, from the repository root, before `npm ci`: it needs no dependencies.
 * It reads package.json, package-lock.json, CHANGELOG.md, the tag for the
 * package.json version, HEAD and the registry, then hands them to the pure
 * `decideRelease` in `release-lib.mjs`.
 *
 * Usage:
 *   node scripts/publish-checks.mjs
 *
 * When GITHUB_OUTPUT is set it appends `release=true|false`,
 * `version=<X.Y.Z>` and `name=<package name>` to that file for the later
 * workflow steps. Warnings (such as a published version without its tag,
 * Requirement 6.19) are printed, as `::warning::` annotations inside Actions,
 * and do not change the exit code.
 *
 * The registry lookup is `npm view <name> versions --json`; an E404 means the
 * package is not published yet. Tests set ZG_PUBLISHED_VERSIONS to a JSON
 * array of versions instead.
 *
 * Exit codes: 0 release or nothing to release (see `release`), 1 at least one
 * check failed, 2 usage error or a lookup that could not be completed (it
 * fails closed).
 */
import { execFileSync, execSync } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { decideRelease } from './release-lib.mjs';

const USAGE = 'usage: publish-checks.mjs (no arguments; the version comes from package.json)';
const cwd = process.cwd();
const inActions = process.env.GITHUB_ACTIONS === 'true';

function stop(message) {
  console.error(inActions ? `::error::${message}` : `publish-checks: ${message}`);
  process.exit(2);
}

function git(...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gitOrNull(...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}

function readJson(file) {
  const full = path.join(cwd, file);
  if (!existsSync(full)) return undefined;
  try {
    return JSON.parse(readFileSync(full, 'utf8'));
  } catch (err) {
    stop(`${file} is not valid JSON: ${err.message}`);
  }
}

function readText(file) {
  const full = path.join(cwd, file);
  return existsSync(full) ? readFileSync(full, 'utf8') : '';
}

function publishedVersions(name) {
  const override = process.env.ZG_PUBLISHED_VERSIONS;
  if (override !== undefined) {
    let parsed;
    try {
      parsed = JSON.parse(override);
    } catch {
      stop('ZG_PUBLISHED_VERSIONS is not a JSON array');
    }
    if (!Array.isArray(parsed)) stop('ZG_PUBLISHED_VERSIONS is not a JSON array');
    return parsed.map(String);
  }
  // npm package names never contain shell metacharacters; refuse anything else
  // before it reaches the Windows shell below.
  if (!/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(name)) {
    stop(`package.json name "${name}" is not a valid npm package name`);
  }
  const options = { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] };
  let out;
  try {
    // On Windows npm is npm.cmd, which execFileSync cannot start without a shell.
    out =
      process.platform === 'win32'
        ? execSync(`npm view ${name} versions --json`, options)
        : execFileSync('npm', ['view', name, 'versions', '--json'], options);
  } catch (err) {
    const text = `${err.stdout ?? ''}${err.stderr ?? ''}`;
    if (/E404/.test(text)) return [];
    stop(`could not read published versions of ${name} from the registry: ${text.trim() || err.message}`);
  }
  let parsed;
  try {
    parsed = out.trim() ? JSON.parse(out) : [];
  } catch {
    stop(
      `npm view printed output that is not JSON, so the published versions are unknown: ${out.trim().slice(0, 200)}`
    );
  }
  return Array.isArray(parsed) ? parsed.map(String) : [String(parsed)];
}

if (process.argv.length > 2) stop(`unexpected arguments: ${process.argv.slice(2).join(' ')}\n${USAGE}`);

const pkg = readJson('package.json');
if (!pkg?.name) stop('package.json is missing or has no name');
const lock = readJson('package-lock.json');
const headCommit = gitOrNull('rev-parse', 'HEAD');
if (!headCommit) stop('not inside a Git checkout with a commit');

const decision = decideRelease({
  pkgVersion: pkg.version,
  lockVersion: lock?.version,
  lockRootVersion: lock?.packages?.['']?.version,
  changelog: readText('CHANGELOG.md'),
  publishedVersions: publishedVersions(pkg.name),
  tagCommit: gitOrNull('rev-parse', '-q', '--verify', `refs/tags/v${pkg.version}^{commit}`),
  headCommit,
});

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(
    process.env.GITHUB_OUTPUT,
    `release=${decision.release}\nversion=${decision.version}\nname=${pkg.name}\n`
  );
}

for (const w of decision.warnings)
  console.log(inActions ? `::warning::${w}` : `publish-checks: WARNING ${w}`);

if (decision.failures.length > 0) {
  for (const f of decision.failures) console.log(inActions ? `::error::${f}` : `publish-checks: FAIL ${f}`);
  console.log(`publish-checks: ${decision.reason}; refusing to publish ${pkg.name}@${decision.version}`);
  process.exit(1);
}
console.log(
  decision.release
    ? `publish-checks: release ${pkg.name}@${decision.version} (${decision.reason})`
    : `publish-checks: ${pkg.name}@${decision.version} is already published; nothing to release`
);
