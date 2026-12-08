#!/usr/bin/env node
/**
 * Smoke test for the example (specs/open-source-readiness, Requirement 5.2).
 *
 * Expects a seeded database (`npx tsx src/seed.ts`) and zap-grant installed in
 * node_modules (CI installs the `npm pack` tarball). Starts the server, waits
 * up to 30 s for /health, then checks that:
 *   - a permitted user gets 200 with only rows in their scope;
 *   - a user with no assignment gets 403;
 *   - a user asking for an org they are not assigned to gets 403.
 * On any failure (wrong status, startup error such as
 * ERR_PACKAGE_PATH_NOT_EXPORTED, timeout) it prints the server log and exits 1.
 *
 *   node scripts/smoke.mjs            uses PORT (default 3301) and DATABASE_URL
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const exampleDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = Number(process.env.PORT ?? 3301);
const base = `http://127.0.0.1:${port}`;
const STARTUP_TIMEOUT_MS = 30_000;

/** Same derivation as src/config.ts's toUuid. */
function toUuid(seed) {
  const bytes = createHash('sha256').update(seed).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

let log = '';
const tsx = path.join(exampleDir, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const server = spawn(tsx, ['src/server.ts'], {
  cwd: exampleDir,
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stdout.on('data', (d) => (log += d));
server.stderr.on('data', (d) => (log += d));
let exited = null;
server.on('exit', (code, signal) => (exited = { code, signal }));

function fail(message) {
  process.stderr.write(`smoke: FAIL: ${message}\n--- server log ---\n${log}--- end server log ---\n`);
  server.kill();
  process.exit(1);
}

async function waitForHealth() {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (exited) fail(`server exited during startup (code ${exited.code}, signal ${exited.signal})`);
    try {
      const res = await fetch(`${base}/health`);
      if (res.status === 200) return;
      fail(`/health returned ${res.status}`);
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  fail(`/health did not answer within ${STARTUP_TIMEOUT_MS / 1000} s`);
}

async function get(pathname, user, org) {
  const res = await fetch(`${base}${pathname}`, { headers: { 'x-user-id': user, 'x-org-id': org } });
  const body = await res.text();
  return { status: res.status, body };
}

await waitForHealth();

const orgApple = toUuid('org-apple');
const deptMarketing = toUuid('dept-marketing');

// Alice: head in Apple / marketing. Sees Apple marketing rows and the org-wide (null department) row only.
const alice = await get('/accounts', 'user-alice', 'org-apple');
if (alice.status !== 200) fail(`GET /accounts as Alice: expected 200, got ${alice.status}: ${alice.body}`);
const rows = JSON.parse(alice.body);
if (!Array.isArray(rows) || rows.length === 0)
  fail(`GET /accounts as Alice: expected rows, got ${alice.body}`);
for (const row of rows) {
  const inScope =
    row.org_id === orgApple && (row.department_id === deptMarketing || row.department_id === null);
  if (!inScope) fail(`GET /accounts as Alice returned an out-of-scope row: ${JSON.stringify(row)}`);
}

// Frank: no assignment anywhere.
const frank = await get('/accounts', 'user-frank', 'org-apple');
if (frank.status !== 403) fail(`GET /accounts as Frank: expected 403, got ${frank.status}: ${frank.body}`);

// Alice in an org she is not assigned to.
const aliceBanana = await get('/accounts', 'user-alice', 'org-banana');
if (aliceBanana.status !== 403) {
  fail(`GET /accounts as Alice in Banana: expected 403, got ${aliceBanana.status}: ${aliceBanana.body}`);
}

server.kill();
process.stdout.write(
  `smoke: OK (Alice saw ${rows.length} in-scope rows; Frank and Alice-in-Banana got 403)\n`
);
