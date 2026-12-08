#!/usr/bin/env node
/**
 * Release script for zap-grant.
 *
 * Default mode is a DRY RUN: it runs every quality gate and `npm pack
 * --dry-run`, then stops — no git commit, no tag, no push. Pass `--publish`
 * to actually cut a release (version bump, CHANGELOG rollover, commit, git
 * tag, `git push --follow-tags`). Nothing in this script runs automatically;
 * it only runs when invoked.
 *
 * This script does NOT run `npm publish` itself — pushing the tag it
 * creates (`vX.Y.Z`) is what triggers `.github/workflows/publish.yml`,
 * which does the actual publish in CI using a token from GitHub Secrets.
 * That split means no npm token ever needs to live on a contributor's
 * machine: this script only needs git push access, CI holds the publish
 * credential. See CONTRIBUTING.md's "Releasing" section for the full flow.
 *
 * Usage:
 *   node scripts/release.mjs [patch|minor|major|<version>] [--publish|--local]
 *
 * Examples:
 *   node scripts/release.mjs                 # dry run, implicit "patch"
 *   node scripts/release.mjs minor            # dry run, minor bump
 *   node scripts/release.mjs patch --publish  # bumps, tags, pushes — CI publishes
 *   node scripts/release.mjs --local          # builds a real tarball for local testing
 *
 * --local runs every quality gate, then a REAL `npm pack` (not --dry-run)
 * into .local-releases/, so the tarball only contains what the "files" field
 * allows — the same thing a real `npm install zap-grant` would fetch from
 * the registry. Install it in another project with:
 *   npm install /absolute/path/to/.local-releases/zap-grant-<version>.tgz
 * Do NOT use `npm install <path-to-this-repo>` (a `file:` dependency) to
 * test installs — npm symlinks the whole directory for `file:` specifiers,
 * ignoring "files" and running lifecycle scripts differently than a real
 * install does, so it doesn't represent what a consumer actually gets.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);

const publish = args.includes('--publish');
const local = args.includes('--local');
const bump = args.find((a) => !a.startsWith('--')) ?? 'patch';

if (publish && local) {
  console.error('release: --publish and --local are mutually exclusive.');
  process.exit(1);
}

function run(cmd, opts = {}) {
  console.log(`\n$ ${cmd}`);
  execSync(cmd, { cwd: packageDir, stdio: 'inherit', ...opts });
}

function runCapture(cmd) {
  return execSync(cmd, { cwd: packageDir, encoding: 'utf8' }).trim();
}

function fail(message) {
  console.error(`\nrelease: ${message}`);
  process.exit(1);
}

console.log(`release: mode=${publish ? 'PUBLISH' : local ? 'LOCAL' : 'dry-run'}, bump=${bump}`);

// 1. Working tree must be clean before anything version/publish-related touches
// it — only enforced for a real release, so the dry run stays usable mid-work
// (checking lint/test/build/pack without needing a clean tree first).
if (publish) {
  const status = runCapture('git status --porcelain -- .');
  if (status) {
    fail(
      'working tree has uncommitted changes under this package.\n' +
        status
          .split('\n')
          .map((l) => `  ${l}`)
          .join('\n') +
        '\nCommit or stash first.'
    );
  }
}

// 2. Quality gates — every one must pass. No skipping any of these for a release.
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

// 3. --local: pack a real tarball for testing in another project, no
// version bump, no git commit/tag/push. This is the actual "files"-filtered
// package a real `npm install zap-grant` would produce — unlike a `file:`
// dependency, which symlinks the whole repo and ignores "files" entirely.
if (local) {
  const outDir = join(packageDir, '.local-releases');
  mkdirSync(outDir, { recursive: true });
  run(`npm pack --pack-destination "${outDir}"`);
  const version = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).version;
  const tarball = join(outDir, `zap-grant-${version}.tgz`);
  console.log(
    `\nrelease: local tarball ready at ${tarball}\n` +
      `Install it in another project with:\n  npm install ${tarball}`
  );
  process.exit(0);
}

// 4. Always show what would actually be published, dry run or not.
run('npm pack --dry-run');

if (!publish) {
  console.log(
    '\nrelease: dry run complete. All gates passed. Re-run with --publish to perform a real release.'
  );
  process.exit(0);
}

// --- Everything below only runs with --publish. This session never passes it. ---

// 5. CHANGELOG must have real content under Unreleased before cutting a release.
const changelogPath = join(packageDir, 'CHANGELOG.md');
const changelog = readFileSync(changelogPath, 'utf8');
const unreleasedMatch = /## Unreleased\n([\s\S]*?)\n## /.exec(changelog);
if (!unreleasedMatch || !unreleasedMatch[1].replace(/\s/g, '').length) {
  fail('CHANGELOG.md has no content under "## Unreleased" — nothing to release?');
}

// 6. Bump the version (creates a commit + git tag via npm's built-in git integration).
run(`npm version ${bump} --no-git-tag-version`);
const newVersion = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).version;

// 7. Roll the Unreleased section into a dated version heading.
const today = process.env.RELEASE_DATE ?? new Date().toISOString().slice(0, 10);
const updatedChangelog = changelog.replace('## Unreleased', `## Unreleased\n\n## ${newVersion} — ${today}`);
writeFileSync(changelogPath, updatedChangelog);

// 8. Commit, tag, push. Pushing the tag is what triggers
// .github/workflows/publish.yml — that workflow runs `npm publish` in CI,
// not this script. If that workflow isn't set up yet, or its guard fails
// (`"private": true` or a license that isn't a valid SPDX expression), the
// tag push succeeds but nothing publishes — safe by design, not a bug.
run('git add package.json CHANGELOG.md');
run(`git commit -m "release: v${newVersion}"`);
run(`git tag v${newVersion}`);
run('git push --follow-tags');

console.log(
  `\nrelease: tagged and pushed v${newVersion}. CI will publish it — check the "Publish" workflow run.`
);
