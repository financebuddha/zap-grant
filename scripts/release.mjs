#!/usr/bin/env node
/**
 * Release script for access-control.
 *
 * Default mode is a DRY RUN: it runs every quality gate and `npm pack
 * --dry-run`, then stops — no git commit, no tag, no publish. Pass
 * `--publish` to actually perform the release (version bump, CHANGELOG
 * rollover, git tag, `npm publish`, `git push --follow-tags`). Nothing in
 * this script runs automatically; it only runs when invoked.
 *
 * Usage:
 *   node scripts/release.mjs [patch|minor|major|<version>] [--publish] [--tag <dist-tag>] [--otp <code>]
 *
 * Examples:
 *   node scripts/release.mjs                 # dry run, implicit "patch"
 *   node scripts/release.mjs minor            # dry run, minor bump
 *   node scripts/release.mjs patch --publish  # the real thing (NOT run by this session)
 */
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);

const publish = args.includes('--publish');
const tagIndex = args.indexOf('--tag');
const distTag = tagIndex !== -1 ? args[tagIndex + 1] : undefined;
const otpIndex = args.indexOf('--otp');
const otp = otpIndex !== -1 ? args[otpIndex + 1] : undefined;
const bump = args.find((a) => !a.startsWith('--') && a !== distTag && a !== otp) ?? 'patch';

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

console.log(`release: mode=${publish ? 'PUBLISH' : 'dry-run'}, bump=${bump}`);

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

// 3. Always show what would actually be published, dry run or not.
run('npm pack --dry-run');

if (!publish) {
  console.log(
    '\nrelease: dry run complete. All gates passed. Re-run with --publish to perform a real release.'
  );
  process.exit(0);
}

// --- Everything below only runs with --publish. This session never passes it. ---

// 4. CHANGELOG must have real content under Unreleased before cutting a release.
const changelogPath = join(packageDir, 'CHANGELOG.md');
const changelog = readFileSync(changelogPath, 'utf8');
const unreleasedMatch = /## Unreleased\n([\s\S]*?)\n## /.exec(changelog);
if (!unreleasedMatch || !unreleasedMatch[1].replace(/\s/g, '').length) {
  fail('CHANGELOG.md has no content under "## Unreleased" — nothing to release?');
}

// 5. Bump the version (creates a commit + git tag via npm's built-in git integration).
run(`npm version ${bump} --no-git-tag-version`);
const newVersion = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')).version;

// 6. Roll the Unreleased section into a dated version heading.
const today = process.env.RELEASE_DATE ?? new Date().toISOString().slice(0, 10);
const updatedChangelog = changelog.replace('## Unreleased', `## Unreleased\n\n## ${newVersion} — ${today}`);
writeFileSync(changelogPath, updatedChangelog);

// 7. Commit, tag, publish, push.
run('git add package.json CHANGELOG.md');
run(`git commit -m "release: v${newVersion}"`);
run(`git tag v${newVersion}`);
run(`npm publish --access public${distTag ? ` --tag ${distTag}` : ''}${otp ? ` --otp ${otp}` : ''}`);
run('git push --follow-tags');

console.log(`\nrelease: published v${newVersion}.`);
