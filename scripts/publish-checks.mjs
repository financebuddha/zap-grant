#!/usr/bin/env node
/**
 * Publish checks (specs/open-source-readiness, Requirement 6.4).
 *
 * Run by the `verify` job of `.github/workflows/publish.yml`, from the
 * repository root, before `npm ci`: it needs no dependencies. It reads Git,
 * package.json, package-lock.json, CHANGELOG.md and the registry, then hands
 * them to the pure `checkPublishable` in `release-lib.mjs`.
 *
 * Usage:
 *   node scripts/publish-checks.mjs --version <X.Y.Z>
 *
 * The registry lookup is `npm view <name> versions --json`; an E404 means the
 * package is not published yet. Tests set ZG_PUBLISHED_VERSIONS to a JSON
 * array of versions instead.
 *
 * Exit codes: 0 publishable, 1 at least one check failed, 2 usage error or a
 * lookup that could not be completed (it fails closed).
 */
import { execFileSync, execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { checkPublishable } from './release-lib.mjs';

const USAGE = 'usage: publish-checks.mjs --version <X.Y.Z>';
const cwd = process.cwd();
const inActions = process.env.GITHUB_ACTIONS === 'true';

function stop(message) {
  console.error(inActions ? `::error::${message}` : `publish-checks: ${message}`);
  process.exit(2);
}

function parseVersion(argv) {
  const i = argv.indexOf('--version');
  const value = i === -1 ? undefined : argv[i + 1];
  if (!value || value.startsWith('-')) stop(`missing --version\n${USAGE}`);
  if (value.startsWith('v')) stop(`give the version without the "v" prefix (got ${value})`);
  return value;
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

const version = parseVersion(process.argv.slice(2));
const tagRef = `refs/tags/v${version}`;
const pkg = readJson('package.json');
if (!pkg?.name) stop('package.json is missing or has no name');
const lock = readJson('package-lock.json');

const headTree = gitOrNull('rev-parse', 'HEAD^{tree}');
if (!headTree) stop('not inside a Git checkout with a commit');

const failures = checkPublishable({
  version,
  tag: {
    type: gitOrNull('cat-file', '-t', tagRef),
    tree: gitOrNull('rev-parse', `${tagRef}^{tree}`),
  },
  headTree,
  pkgVersion: pkg.version,
  lockVersion: lock?.version,
  lockRootVersion: lock?.packages?.['']?.version,
  changelog: readText('CHANGELOG.md'),
  publishedVersions: publishedVersions(pkg.name),
});

if (failures.length > 0) {
  for (const f of failures) console.log(inActions ? `::error::${f}` : `publish-checks: FAIL ${f}`);
  console.log(
    `publish-checks: ${failures.length} check(s) failed; refusing to publish ${pkg.name}@${version}`
  );
  process.exit(1);
}
console.log(`publish-checks: ${pkg.name}@${version} is publishable (tag v${version} matches HEAD)`);
