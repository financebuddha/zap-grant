import * as p from '@clack/prompts';
import { PEER_DEPENDENCY, writeZapGrantConfig, ZAP_GRANT_DBS } from './config.js';
import type { ZapGrantDb } from './config.js';

export interface InitOptions {
  /** Skips the interactive prompt when given. */
  db?: string;
  /** Defaults to `process.cwd()`. */
  cwd?: string;
}

export interface InitResult {
  cancelled: boolean;
  db?: ZapGrantDb;
}

function isZapGrantDb(value: string): value is ZapGrantDb {
  return (ZAP_GRANT_DBS as readonly string[]).includes(value);
}

/**
 * Writes the `"zapGrant"` config block for the consumer's chosen backend.
 * Never installs, modifies, or removes any dependency or lockfile — it only
 * prints the peer dependency the consumer needs to install themselves.
 */
export async function runInit(opts: InitOptions = {}): Promise<InitResult> {
  const cwd = opts.cwd ?? process.cwd();

  let db: ZapGrantDb;
  if (opts.db !== undefined) {
    if (!isZapGrantDb(opts.db)) {
      throw new Error(`Unknown --db value: "${opts.db}". Choose one of: ${ZAP_GRANT_DBS.join(', ')}`);
    }
    db = opts.db;
  } else {
    p.intro('zap-grant init');
    const choice = await p.select({
      message: 'Which backend will you use?',
      options: ZAP_GRANT_DBS.map((value) => ({ value, label: value })),
    });
    if (p.isCancel(choice)) {
      p.cancel('cancelled');
      return { cancelled: true };
    }
    db = choice;
  }

  writeZapGrantConfig(cwd, { db });

  const peerDep = PEER_DEPENDENCY[db];
  if (peerDep) {
    console.log(
      `zapGrant config written (db: ${db}). Install the matching driver yourself:\n  npm install ${peerDep}`
    );
  } else {
    console.log(`zapGrant config written (db: ${db}). No dependency to install for the in-memory adapter.`);
  }

  return { cancelled: false, db };
}
