import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ConfigError } from '@/shared/errors.js';
import type { ZapGrantDb } from '@/cli/config.js';

const ADAPTER_IMPORT: Record<ZapGrantDb, string> = {
  pg: "import { createPgAdapter } from 'zap-grant/adapters/backends/pg';",
  mongo: "import { createMongoAdapter } from 'zap-grant/adapters/backends/mongo';",
  memory: "import { createMemoryAdapter } from 'zap-grant/adapters/backends/memory';",
};

const ADAPTER_CONSTRUCTION: Record<ZapGrantDb, string> = {
  pg: `// TODO: pass your existing pg.Pool (or PoolClient) — zap-grant runs
// parameterized SQL against it directly, no separate connection needed.
export const accessRepository = createPgAdapter(/* your pg.Pool */);`,
  mongo: `// TODO: pass your existing MongoDB \`Db\` instance.
export const accessRepository = createMongoAdapter(/* your mongodb Db */);`,
  memory: `// TODO: replace this empty seed with real roles/grants/assignments,
// or call assignRole/setGrants once you have real data.
export const accessRepository = createMemoryAdapter({
  modules: [],
  roles: [],
  grants: [],
  assignments: [],
});`,
};

const ADAPTER_FACTORY: Record<ZapGrantDb, string> = {
  pg: 'createPgAdapter',
  mongo: 'createMongoAdapter',
  memory: 'createMemoryAdapter',
};

/** A `path:exportName` reference to an existing pool/db export, e.g. `./src/db.js:pool`. */
export interface ResourceImport {
  modulePath: string;
  exportName: string;
}

const RESOURCE_IMPORT_PATTERN = /^(.+):([A-Za-z_$][\w$]*)$/;

/**
 * Parses a `--pool-import=<path>:<exportName>` flag value. Never resolves,
 * imports, or executes the path — just splits the string the consumer
 * supplied, so the scaffold can write a real `import` instead of guessing.
 *
 * @throws {ConfigError} If the value isn't `<path>:<validIdentifier>`.
 */
export function parseResourceImport(value: string): ResourceImport {
  const match = RESOURCE_IMPORT_PATTERN.exec(value);
  const modulePath = match?.[1];
  const exportName = match?.[2];
  if (!modulePath || !exportName) {
    throw new ConfigError(
      `--pool-import="${value}" (expected "<path>:<exportName>", e.g. "./src/db.js:pool")`
    );
  }
  return { modulePath, exportName };
}

/**
 * The boilerplate file content for `init --scaffold`. Pure function of the
 * chosen backend (and, optionally, a resource import the consumer supplied
 * explicitly) — nothing read from disk or the environment, nothing guessed.
 *
 * @throws {ConfigError} If `poolImport` is given for the `memory` backend,
 * which takes an inline seed object, not an existing pool/db to import.
 */
export function scaffoldContent(db: ZapGrantDb, poolImport?: ResourceImport): string {
  if (poolImport && db === 'memory') {
    throw new ConfigError(
      '--pool-import is not applicable to the memory backend — createMemoryAdapter takes an inline seed object, not an existing pool/db'
    );
  }

  const construction = poolImport
    ? `export const accessRepository = ${ADAPTER_FACTORY[db]}(${poolImport.exportName});`
    : ADAPTER_CONSTRUCTION[db];
  const poolImportLine = poolImport
    ? `\nimport { ${poolImport.exportName} } from '${poolImport.modulePath}';`
    : '';

  return `${ADAPTER_IMPORT[db]}${poolImportLine}
import { enforce } from 'zap-grant';
import type { AccessMap } from 'zap-grant';

${construction}

/**
 * Maps each endpoint key your app uses (e.g. a GraphQL \`Type.field\` or an
 * HTTP \`METHOD /path\`) to the \`[module, action]\` it requires.
 * TODO: replace with your real endpoints.
 */
export const accessMap: AccessMap = {
  // 'Query.marketingReports': ['digital_marketing', 'read'],
};

/** Endpoint keys that skip the access check entirely (e.g. health checks). */
export const publicFields: string[] = [];

/**
 * Call this from your transport layer (Apollo plugin, Express/Fastify
 * middleware, etc.) with the endpoint key and the caller's { userId, orgId }.
 * Throws ForbiddenError on deny; returns a Scope (or null for a public
 * endpoint) on allow — pass the Scope to scopeWhere() for row filtering.
 */
export const enforceAccess = enforce(accessMap, publicFields, accessRepository);
`;
}

export interface ScaffoldOptions {
  /** Defaults to `process.cwd()`. */
  cwd?: string;
  /** Relative to `cwd`. Defaults to `"access-control.ts"`. */
  path?: string;
  /** Overwrite an existing file instead of throwing. Defaults to `false`. */
  force?: boolean;
  /**
   * An existing pool/db export to wire in directly instead of a `TODO`
   * placeholder, e.g. `{ modulePath: './src/db.js', exportName: 'pool' }`.
   * Not applicable to the `memory` backend.
   */
  poolImport?: ResourceImport;
}

/**
 * Writes a starter adapter-construction + accessMap file for the consumer's
 * chosen backend. Never overwrites an existing file unless `force` is set —
 * fails loudly instead of silently clobbering code the consumer may have
 * already edited. Never resolves or executes `poolImport`'s module path —
 * only writes it into an `import` statement verbatim.
 *
 * @throws {ConfigError} If the target file already exists and `force` isn't set,
 * or if `poolImport` is given for the `memory` backend.
 * @returns The absolute path written.
 */
export function writeScaffold(db: ZapGrantDb, opts: ScaffoldOptions = {}): string {
  const cwd = opts.cwd ?? process.cwd();
  const relPath = opts.path ?? 'access-control.ts';
  const fullPath = path.join(cwd, relPath);

  if (existsSync(fullPath) && !opts.force) {
    throw new ConfigError(
      `${fullPath} already exists — pass --force to overwrite, or --scaffold-path=<file> to pick a different path`
    );
  }

  mkdirSync(path.dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, scaffoldContent(db, opts.poolImport));
  return fullPath;
}
