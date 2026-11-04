#!/usr/bin/env node
// Polls DATABASE_URL until Postgres accepts connections, or gives up after a
// timeout. Used as a `predev`/`preplayground`/`preseed` step so `npm run dev`
// etc. don't race a container that's still starting.
import pg from 'pg';

const databaseUrl =
  process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55433/access_control_example';
const timeoutMs = 30_000;
const intervalMs = 500;

const deadline = Date.now() + timeoutMs;

async function attempt() {
  const client = new pg.Client({ connectionString: databaseUrl });
  try {
    await client.connect();
    await client.query('SELECT 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => {});
  }
}

console.log(`wait-for-db: waiting for ${databaseUrl} ...`);
for (;;) {
  if (await attempt()) {
    console.log('wait-for-db: ready.');
    process.exit(0);
  }
  if (Date.now() > deadline) {
    console.error(`wait-for-db: gave up after ${timeoutMs}ms. Is \`npm run db:up\` running?`);
    process.exit(1);
  }
  await new Promise((resolve) => setTimeout(resolve, intervalMs));
}
