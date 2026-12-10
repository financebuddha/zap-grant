#!/usr/bin/env node
/**
 * Release script for zap-grant (specs/open-source-readiness, Requirement 6).
 *
 * This script never tags, never pushes `dev`, `staging` or `main`, and never
 * publishes. A release starts when `staging` is merged into `main`: that push
 * runs `.github/workflows/publish.yml`, which waits for a second maintainer's
 * approval, publishes `main`'s code and tags it; see the "Releasing" section of
 * README.md.
 *
 * Usage:
 *   node scripts/release.mjs                  # dry run: every gate + `npm pack --dry-run`
 *   node scripts/release.mjs --local          # gates + a real tarball in .local-releases/
 *   node scripts/release.mjs prepare <bump>   # open release/vX.Y.Z from origin/dev
 *
 * <bump> is patch, minor, major or an explicit X.Y.Z.
 *
 * prepare checks everything before it changes anything: a clean working tree,
 * a local `dev` (if any) equal to `origin/dev`, content under the CHANGELOG's
 * "## Unreleased", and no existing `release/vX.Y.Z` locally or on origin. It
 * then creates `release/vX.Y.Z` from `origin/dev`, bumps package.json and both
 * versions in package-lock.json, rolls the CHANGELOG, commits those three
 * files with a DCO sign-off, pushes that branch only, and prints the command
 * to open the pull request into `dev`. If a step fails before the push, it
 * restores the files, switches back and deletes the new local branch.
 * RELEASE_DATE (YYYY-MM-DD) overrides today's date in the CHANGELOG heading.
 *
 * --local runs every quality gate, then a REAL `npm pack` into
 * .local-releases/, so the tarball holds only what "files" allows. Install it
 * elsewhere with `npm install /absolute/path/to/zap-grant-<version>.tgz`; a
 * `file:` dependency on this repo symlinks it and ignores "files".
 *
 * Exit codes: 0 done, 1 a check or step failed, 2 usage error.
 */
import { execFileSync, execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { nextVersion, rollChangelog } from './release-lib.mjs';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const RELEASE_FILES = ['package.json', 'package-lock.json', 'CHANGELOG.md'];

function usage(message) {
  console.error(`release: ${message}`);
  console.error('usage: release.mjs [--local] | release.mjs prepare <patch|minor|major|X.Y.Z>');
  process.exit(2);
}

function fail(message) {
  console.error(`\nrelease: ${message}`);
  process.exit(1);
}

function run(cmd) {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: packageDir, stdio: 'inherit' });
}

/**
 * Runs npm with validated arguments. On Windows npm is `npm.cmd`, which
 * execFileSync cannot start without a shell, so the command goes through one
 * there; every argument passed here is a version or a fixed flag.
 */
function npm(npmArgs) {
  const options = { cwd: packageDir, stdio: ['ignore', 'pipe', 'pipe'] };
  if (process.platform === 'win32') return execSync(['npm', ...npmArgs].join(' '), options);
  return execFileSync('npm', npmArgs, options);
}

function git(...gitArgs) {
  return execFileSync('git', gitArgs, {
    cwd: packageDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function gitOk(...gitArgs) {
  try {
    git(...gitArgs);
    return true;
  } catch {
    return false;
  }
}

function readJson(file) {
  return JSON.parse(readFileSync(join(packageDir, file), 'utf8'));
}

if (args.includes('--publish')) {
  usage(
    '--publish was removed: this script no longer tags or publishes.\n' +
      'Run "release.mjs prepare <bump>", then merge the release PR into dev, dev into staging, and staging\n' +
      "into main. The merge into main starts Publish, which waits for the other maintainer's approval and\n" +
      'tags the release itself (see README.md, "Releasing").'
  );
}

if (args[0] === 'prepare') {
  prepare(args[1]);
} else {
  checkAndPack(args.includes('--local'));
}

// --- dry run and --local: unchanged from before Requirement 6 ---------------

function checkAndPack(local) {
  console.log(`release: mode=${local ? 'LOCAL' : 'dry-run'}`);
  for (const cmd of [
    'npm run lint',
    'npm run format:check',
    'npm run typecheck',
    'npm test',
    'npm run test:coverage',
    'npm run build',
  ]) {
    run(cmd);
  }
  if (local) {
    const outDir = join(packageDir, '.local-releases');
    mkdirSync(outDir, { recursive: true });
    run(`npm pack --pack-destination "${outDir}"`);
    const tarball = join(outDir, `zap-grant-${readJson('package.json').version}.tgz`);
    console.log(`\nrelease: local tarball ready at ${tarball}\nInstall it with:\n  npm install ${tarball}`);
    return;
  }
  run('npm pack --dry-run');
  console.log('\nrelease: dry run complete. All gates passed. Nothing was committed, tagged or pushed.');
}

// --- prepare ----------------------------------------------------------------

function prepare(bump) {
  if (!bump) usage('prepare needs a bump: patch, minor, major or X.Y.Z');

  // 1. Every check before any change (R6.7).
  const status = git('status', '--porcelain');
  if (status) fail(`working tree is not clean; commit or stash first:\n${status}`);

  if (!gitOk('fetch', '-q', 'origin', 'dev')) fail('could not fetch dev from origin');
  const originDev = git('rev-parse', 'refs/remotes/origin/dev');
  if (
    gitOk('rev-parse', '--verify', '-q', 'refs/heads/dev') &&
    git('rev-parse', 'refs/heads/dev') !== originDev
  ) {
    fail('local dev differs from origin/dev; pull or reset it first');
  }

  const current = JSON.parse(git('show', `${originDev}:package.json`)).version;
  let version;
  try {
    version = nextVersion(current, bump);
  } catch (err) {
    usage(err.message);
  }
  const date = process.env.RELEASE_DATE ?? new Date().toISOString().slice(0, 10);
  let changelog;
  try {
    changelog = rollChangelog(git('show', `${originDev}:CHANGELOG.md`), version, date);
  } catch (err) {
    fail(err.message);
  }

  const branch = `release/v${version}`;
  if (gitOk('rev-parse', '--verify', '-q', `refs/heads/${branch}`))
    fail(`branch ${branch} already exists locally`);
  if (git('ls-remote', '--heads', 'origin', branch)) fail(`branch ${branch} already exists on origin`);

  // 2–3. Branch, bump, roll, commit, push. Undo locally if any step fails.
  const detached = !gitOk('symbolic-ref', '-q', 'HEAD');
  const original = detached ? git('rev-parse', 'HEAD') : git('symbolic-ref', '--short', 'HEAD');
  let step = `create ${branch}`;
  try {
    git('switch', '-q', '--no-track', '-c', branch, originDev);
    step = 'npm version';
    npm(['version', version, '--no-git-tag-version', '--ignore-scripts']);
    step = 'roll CHANGELOG.md';
    writeFileSync(join(packageDir, 'CHANGELOG.md'), changelog);
    step = 'verify versions';
    const lock = readJson('package-lock.json');
    const found = [readJson('package.json').version, lock.version, lock.packages?.['']?.version];
    if (found.some((v) => v !== version)) {
      throw new Error(
        `package.json / package-lock.json versions are ${found.join(' / ')}, expected ${version}`
      );
    }
    step = 'commit';
    git('add', '--', ...RELEASE_FILES);
    git('commit', '-q', '-s', '-m', `release: v${version}`);
    step = 'push';
    git('push', '-q', '-u', 'origin', branch);
  } catch (err) {
    const cause = err.stderr ?? err.message;
    gitOk('reset', '-q', '--hard');
    const back = detached ? gitOk('switch', '-q', '--detach', original) : gitOk('switch', '-q', original);
    const removed = back && gitOk('branch', '-D', branch);
    if (back && removed) fail(`${step} failed; restored ${original} and removed ${branch}.\n${cause}`);
    fail(
      `${step} failed, and the undo did not finish: ` +
        (back
          ? `switched back to ${original} but could not delete ${branch}`
          : `could not switch back to ${original}`) +
        `; HEAD is ${git('rev-parse', '--abbrev-ref', 'HEAD')}. Fix it by hand.\n${cause}`
    );
  }

  console.log(
    `release: pushed ${branch} with package.json, package-lock.json and CHANGELOG.md at ${version}.\n` +
      `Open the pull request into dev:\n` +
      `  gh pr create --base dev --head ${branch} --title "release: v${version}"\n` +
      'After it merges, open pull requests from dev into staging and from staging into main. The merge into\n' +
      "main starts Publish; the other maintainer approves it, and the workflow tags the release. Don't tag by hand."
  );
}
