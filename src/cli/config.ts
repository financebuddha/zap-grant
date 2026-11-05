import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ConfigError } from '@/shared/errors.js';

export type ZapGrantDb = 'pg' | 'mongo' | 'memory';

export interface ZapGrantConfig {
  db: ZapGrantDb;
}

interface PackageJsonWithConfig {
  zapGrant?: ZapGrantConfig;
  [key: string]: unknown;
}

function readPackageJson(cwd: string): PackageJsonWithConfig {
  const pkgPath = path.join(cwd, 'package.json');

  let raw: string;
  try {
    raw = readFileSync(pkgPath, 'utf8');
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'ENOENT') {
      throw new ConfigError(`${pkgPath} (no package.json found — run this command from your project root)`);
    }
    throw err;
  }

  try {
    return JSON.parse(raw) as PackageJsonWithConfig;
  } catch {
    throw new ConfigError(`${pkgPath} (not valid JSON)`);
  }
}

/**
 * Reads the `"zapGrant"` block from the consumer's `package.json`, if any.
 * Never called by `check()`/`explain()`/any adapter constructor — this
 * config is documentation for `init`/`doctor` to read, not something the
 * library itself consults at runtime.
 */
export function readZapGrantConfig(cwd: string): ZapGrantConfig | null {
  return readPackageJson(cwd).zapGrant ?? null;
}

/** Writes (or overwrites) the `"zapGrant"` block in the consumer's `package.json`. Never touches any other field. */
export function writeZapGrantConfig(cwd: string, config: ZapGrantConfig): void {
  const pkgPath = path.join(cwd, 'package.json');
  const pkg = readPackageJson(cwd);
  pkg.zapGrant = config;
  writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
}

/** The peer dependency each backend needs installed, or null if none (the in-memory adapter). */
export const PEER_DEPENDENCY: Record<ZapGrantDb, string | null> = {
  pg: 'pg',
  mongo: 'mongodb',
  memory: null,
};

export const ZAP_GRANT_DBS: readonly ZapGrantDb[] = ['pg', 'mongo', 'memory'];
