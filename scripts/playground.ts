#!/usr/bin/env -S npx tsx
/**
 * Zero-setup interactive playground — no Docker, no Postgres, no build, no
 * seeding. Runs entirely in-memory against the same `FakeAdapter` the test
 * suite uses, seeded with the full blueprint scenario matrix
 * (docs/RBAC Blueprint.md section 6). Just `npm run playground`.
 *
 * For a realistic, Postgres-backed playground (real SQL, a real Express
 * server) see examples/basic-app instead.
 *
 * For a browser-based version of this same playground, see
 * `npm run playground:web`.
 */
import { runCli } from './playground/cli.js';
import { playgroundDataset } from './playground/preset.js';
import { FakeAdapter } from '../test/fixtures/fake-adapter.js';

const data = playgroundDataset();
const adapter = new FakeAdapter(data);

console.log(`
Scenario matrix reference (docs/RBAC Blueprint.md section 6), plus extra
departments/org/module/roles layered on for broader coverage — "View all
data" in the menu lists everything currently seeded.
  USER_A   — head, Apple, marketing          USER_AA  — member, Apple, tech (no grant)
  USER_AAA — trainee, Apple, marketing (read) USER_X   — org admin, Apple (whole-org scope)
  USER_Z   — no assignments anywhere

Custom roles/assignments/grants you add only last for this session (no file writes).
`);

await runCli(adapter, data);
