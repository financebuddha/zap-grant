import * as p from '@clack/prompts';
import { PEER_DEPENDENCY, writeZapGrantConfig, ZAP_GRANT_DBS } from '@/cli/config.js';
import type { ZapGrantDb } from '@/cli/config.js';
import { parseResourceImport, SCAFFOLD_FRAMEWORKS, writeScaffold } from '@/cli/scaffold.js';
import type { ScaffoldFramework } from '@/cli/scaffold.js';

export interface InitOptions {
  /** Skips the interactive prompt when given. */
  db?: string;
  /** Defaults to `process.cwd()`. */
  cwd?: string;
  /** Also writes a starter adapter-construction + accessMap file. */
  scaffold?: boolean;
  /** Relative to `cwd`. Defaults to `"access-control.ts"`. Only used with `scaffold`. */
  scaffoldPath?: string;
  /** Overwrites an existing scaffold file instead of throwing. Only used with `scaffold`. */
  force?: boolean;
  /**
   * `<path>:<exportName>` of an existing pool/db to wire in directly instead
   * of a `TODO` placeholder. Only used with `scaffold`; not applicable to
   * the `memory` backend.
   */
  poolImport?: string;
  /**
   * Generates actual framework wiring (`apolloAccessPlugin`/`accessMiddleware`)
   * instead of the bare `enforce()` factory. `"apollo"` or `"express"`. Only
   * used with `scaffold`.
   */
  framework?: string;
}

export interface InitResult {
  cancelled: boolean;
  db?: ZapGrantDb;
  /** Absolute path of the scaffold file, if `scaffold` was requested. */
  scaffoldedTo?: string;
}

function isZapGrantDb(value: string): value is ZapGrantDb {
  return (ZAP_GRANT_DBS as readonly string[]).includes(value);
}

function isScaffoldFramework(value: string): value is ScaffoldFramework {
  return (SCAFFOLD_FRAMEWORKS as readonly string[]).includes(value);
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

  if (!opts.scaffold) {
    return { cancelled: false, db };
  }

  const poolImport = opts.poolImport !== undefined ? parseResourceImport(opts.poolImport) : undefined;
  let framework: ScaffoldFramework | undefined;
  if (opts.framework !== undefined) {
    if (!isScaffoldFramework(opts.framework)) {
      throw new Error(
        `Unknown --framework value: "${opts.framework}". Choose one of: ${SCAFFOLD_FRAMEWORKS.join(', ')}`
      );
    }
    framework = opts.framework;
  }
  const scaffoldedTo = writeScaffold(db, {
    cwd,
    path: opts.scaffoldPath,
    force: opts.force,
    poolImport,
    framework,
  });
  console.log(
    `Scaffold written to ${scaffoldedTo} — fill in the TODOs to wire up your pool/db and endpoints.`
  );

  return { cancelled: false, db, scaffoldedTo };
}
