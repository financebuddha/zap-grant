#!/usr/bin/env node
// Installs githooks/pre-commit into the git repo's .git/hooks/pre-commit —
// but ONLY when this package's own root IS the git repo root, i.e. we're
// running inside zap-grant's own clone, not installed as someone else's
// dependency. `npm` lifecycle scripts like "prepare" are documented to run
// only for local `npm install` and git-URL dependency installs (never for a
// plain registry/tarball dependency install) — but a git-URL install DOES
// get the full repo tree, including this script, so it's not purely
// theoretical. Without this guard, running inside a consumer's
// node_modules/zap-grant would find the CONSUMER's own repo root via `git
// rev-parse` (git walks up past node_modules) and install a hook that runs
// zap-grant's own `npm run lint`/`test` commands in the consumer's unrelated
// project — never do that. Zero-dependency on purpose — a generic git-hooks
// package would add a dependency without buying anything over this.
import { execSync } from 'node:child_process';
import { copyFileSync, chmodSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const packageDir = dirname(dirname(fileURLToPath(import.meta.url)));

let repoRoot;
try {
  repoRoot = execSync('git rev-parse --show-toplevel', { cwd: packageDir, encoding: 'utf8' }).trim();
} catch {
  console.warn('install-git-hooks: not inside a git repo, skipping hook install.');
  process.exit(0);
}

if (realpathSync(repoRoot) !== realpathSync(packageDir)) {
  console.warn(
    `install-git-hooks: repo root (${repoRoot}) is not this package's own root (${packageDir}) — ` +
      "this looks like an installed dependency, not zap-grant's own clone. Skipping hook install."
  );
  process.exit(0);
}

const hooksDir = join(repoRoot, '.git', 'hooks');
if (!existsSync(hooksDir)) {
  console.warn(`install-git-hooks: ${hooksDir} not found, skipping hook install.`);
  process.exit(0);
}

const source = join(packageDir, 'githooks', 'pre-commit');
const dest = join(hooksDir, 'pre-commit');

if (existsSync(dest)) {
  console.warn(
    `install-git-hooks: ${dest} already exists — leaving it in place.\n` +
      `  If you want zapgrant's pre-commit check, review and merge it manually from ${source}.`
  );
  process.exit(0);
}

copyFileSync(source, dest);
chmodSync(dest, 0o755);
console.log(`install-git-hooks: installed pre-commit hook at ${dest}.`);
