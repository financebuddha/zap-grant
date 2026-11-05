#!/usr/bin/env node
import { runDoctor } from '@/cli/doctor.js';
import { runInit } from '@/cli/init.js';

function parseFlag(argv: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

function hasFlag(argv: string[], name: string): boolean {
  return argv.includes(`--${name}`);
}

async function main(): Promise<void> {
  const [, , command, ...rest] = process.argv;

  if (command === 'init') {
    const db = parseFlag(rest, 'db');
    const scaffold = hasFlag(rest, 'scaffold');
    const scaffoldPath = parseFlag(rest, 'scaffold-path');
    const force = hasFlag(rest, 'force');
    const poolImport = parseFlag(rest, 'pool-import');
    const framework = parseFlag(rest, 'framework');
    await runInit({ db, scaffold, scaffoldPath, force, poolImport, framework });
    return;
  }

  if (command === 'doctor') {
    const result = runDoctor();
    console.log(result.message);
    if (!result.ok) {
      process.exitCode = 1;
    }
    return;
  }

  console.error(`Unknown command: ${command ?? '(none)'}. Usage: zap-grant <init|doctor>`);
  process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
