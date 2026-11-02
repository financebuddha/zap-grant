#!/usr/bin/env node
import { runDoctor } from './doctor.js';
import { runInit } from './init.js';

function parseFlag(argv: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const found = argv.find((arg) => arg.startsWith(prefix));
  return found ? found.slice(prefix.length) : undefined;
}

async function main(): Promise<void> {
  const [, , command, ...rest] = process.argv;

  if (command === 'init') {
    const db = parseFlag(rest, 'db');
    await runInit({ db });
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
