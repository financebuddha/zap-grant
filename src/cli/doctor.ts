import { existsSync } from 'node:fs';
import path from 'node:path';
import { PEER_DEPENDENCY, readZapGrantConfig } from '@/cli/config.js';

export interface DoctorResult {
  ok: boolean;
  message: string;
}

/**
 * Reads the `"zapGrant"` config and reports whether the matching peer
 * dependency is present in `node_modules` — never installs or modifies
 * anything.
 */
export function runDoctor(cwd: string = process.cwd()): DoctorResult {
  const config = readZapGrantConfig(cwd);
  if (!config) {
    return {
      ok: false,
      message: 'No zapGrant config found in package.json. Run `npx zap-grant init` first.',
    };
  }

  const peerDep = PEER_DEPENDENCY[config.db];
  if (!peerDep) {
    return { ok: true, message: `db: ${config.db} — no dependency required (in-memory adapter).` };
  }

  const installed = existsSync(path.join(cwd, 'node_modules', peerDep));
  if (installed) {
    return { ok: true, message: `db: ${config.db} — "${peerDep}" is installed.` };
  }

  return {
    ok: false,
    message: `db: ${config.db} — "${peerDep}" is NOT installed. Run \`npm install ${peerDep}\`.`,
  };
}
