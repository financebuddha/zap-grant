#!/usr/bin/env node
/**
 * Install smoke check (specs/open-source-readiness, Requirement 4.3).
 *
 * Run from the root of an empty project that has just installed zap-grant
 * (from the `npm pack` tarball or from Git). Writes an ESM and a CommonJS
 * file into that project and runs each with Node, so both resolve
 * `zap-grant` and `zap-grant/adapters/backends/pg` through the package's
 * `exports` exactly as a consumer would. Exits non-zero on any failure.
 *
 *   cd /tmp/empty-project && npm install <tarball> pg && node <repo>/scripts/install-smoke.mjs
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const EXPECTED = {
  'zap-grant': ['check', 'explain', 'enforce', 'scopeWhere', 'assignRole', 'isForbiddenError'],
  'zap-grant/adapters/backends/pg': ['createPgAdapter', 'createPgAdminRepository'],
};

const assertions = (load) =>
  Object.entries(EXPECTED)
    .map(
      ([spec, names]) => `{
  const mod = ${load(spec)};
  for (const name of ${JSON.stringify(names)}) {
    if (typeof mod[name] !== 'function') {
      console.error(${JSON.stringify(spec)} + ': expected export ' + name + ' to be a function, got ' + typeof mod[name]);
      process.exit(1);
    }
  }
}`
    )
    .join('\n');

const cwd = process.cwd();
const files = {
  'zg-install-smoke.mjs': `${assertions((spec) => `await import(${JSON.stringify(spec)})`)}\nconsole.log('ESM import: ok');\n`,
  'zg-install-smoke.cjs': `${assertions((spec) => `require(${JSON.stringify(spec)})`)}\nconsole.log('CJS require: ok');\n`,
};

let failed = false;
for (const [name, source] of Object.entries(files)) {
  const file = path.join(cwd, name);
  writeFileSync(file, source);
  const r = spawnSync(process.execPath, [file], { cwd, encoding: 'utf8' });
  process.stdout.write(r.stdout);
  process.stderr.write(r.stderr);
  if (r.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
