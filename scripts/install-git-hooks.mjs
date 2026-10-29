#!/usr/bin/env node
// Installs zapgrant/githooks/pre-commit into the shared repo root's
// .git/hooks/pre-commit. Zero-dependency on purpose — the guard logic is
// bespoke (only runs zapgrant's checks for zapgrant's own commits), so a
// generic git-hooks package would add a dependency without buying anything
// over a ~15-line script.
import { execSync } from 'node:child_process';
import { copyFileSync, chmodSync, existsSync } from 'node:fs';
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
      `  If you want zapgrant's guarded pre-commit check, review and merge it manually from ${source}.`
  );
  process.exit(0);
}

copyFileSync(source, dest);
chmodSync(dest, 0o755);
console.log(`install-git-hooks: installed pre-commit hook at ${dest} (guarded to zapgrant/ commits only).`);
