import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Requirement 3.3: init must never install/modify/remove any dependency —
// structurally enforced by mocking every child_process entry point that
// could invoke a package manager, and asserting zero calls. Mocked at
// module level (not vi.spyOn on the namespace) since Node's built-in
// modules can't have their exports redefined directly in ESM.
const execMock = vi.fn(() => {
  throw new Error('child_process.exec should never be called by runInit');
});
const execSyncMock = vi.fn(() => {
  throw new Error('child_process.execSync should never be called by runInit');
});
const spawnMock = vi.fn(() => {
  throw new Error('child_process.spawn should never be called by runInit');
});

vi.mock('node:child_process', () => ({
  exec: execMock,
  execSync: execSyncMock,
  spawn: spawnMock,
}));

const { readZapGrantConfig } = await import('@/cli/config.js');
const { runInit } = await import('@/cli/init.js');

let cwd: string;
let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), 'zap-grant-cli-test-'));
  writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ name: 'fixture', version: '0.0.0' }, null, 2)
  );
  // eslint-disable-next-line @typescript-eslint/no-empty-function -- silencing console output during tests
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('runInit', () => {
  it('writes the config from a --db flag, skipping the prompt', async () => {
    const result = await runInit({ db: 'pg', cwd });
    expect(result).toEqual({ cancelled: false, db: 'pg' });
    expect(readZapGrantConfig(cwd)).toEqual({ db: 'pg' });
  });

  it('accepts mongo and memory as valid db values', async () => {
    await runInit({ db: 'mongo', cwd });
    expect(readZapGrantConfig(cwd)).toEqual({ db: 'mongo' });

    await runInit({ db: 'memory', cwd });
    expect(readZapGrantConfig(cwd)).toEqual({ db: 'memory' });
  });

  it('rejects an unknown --db value with a named error, without writing anything', async () => {
    await expect(runInit({ db: 'sqlite', cwd })).rejects.toThrow(/Unknown --db value: "sqlite"/);
    expect(readZapGrantConfig(cwd)).toBeNull();
  });

  it('never calls any child_process entry point', async () => {
    await runInit({ db: 'pg', cwd });
    expect(execMock).not.toHaveBeenCalled();
    expect(execSyncMock).not.toHaveBeenCalled();
    expect(spawnMock).not.toHaveBeenCalled();
  });

  it('prints the peer dependency install command, never installs it', async () => {
    await runInit({ db: 'mongo', cwd });
    const printed = logSpy.mock.calls.flat().join('\n');
    expect(printed).toContain('npm install mongodb');
  });

  describe('--scaffold', () => {
    it('does not write a scaffold file by default', async () => {
      const result = await runInit({ db: 'pg', cwd });
      expect(result.scaffoldedTo).toBeUndefined();
      expect(existsSync(path.join(cwd, 'access-control.ts'))).toBe(false);
    });

    it('writes a starter file matching the chosen backend', async () => {
      const result = await runInit({ db: 'pg', cwd, scaffold: true });
      expect(result.scaffoldedTo).toBe(path.join(cwd, 'access-control.ts'));
      const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
      expect(content).toContain('createPgAdapter');
      expect(content).toContain('accessMap');
      expect(content).toContain('publicFields');
    });

    it('writes to a custom path when scaffoldPath is given', async () => {
      const result = await runInit({ db: 'memory', cwd, scaffold: true, scaffoldPath: 'src/access.ts' });
      expect(result.scaffoldedTo).toBe(path.join(cwd, 'src/access.ts'));
      expect(existsSync(path.join(cwd, 'src/access.ts'))).toBe(true);
    });

    it('refuses to overwrite an existing scaffold file without force', async () => {
      await runInit({ db: 'pg', cwd, scaffold: true });
      await expect(runInit({ db: 'mongo', cwd, scaffold: true })).rejects.toThrow(/already exists/);
      const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
      expect(content).toContain('createPgAdapter'); // untouched — still the first write
    });

    it('overwrites an existing scaffold file when force is set', async () => {
      await runInit({ db: 'pg', cwd, scaffold: true });
      await runInit({ db: 'mongo', cwd, scaffold: true, force: true });
      const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
      expect(content).toContain('createMongoAdapter');
    });

    it('never calls any child_process entry point', async () => {
      await runInit({ db: 'pg', cwd, scaffold: true });
      expect(execMock).not.toHaveBeenCalled();
      expect(execSyncMock).not.toHaveBeenCalled();
      expect(spawnMock).not.toHaveBeenCalled();
    });

    describe('--pool-import', () => {
      it('wires the given export in directly instead of a TODO placeholder', async () => {
        await runInit({ db: 'pg', cwd, scaffold: true, poolImport: './src/db.js:pool' });
        const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
        expect(content).toContain("import { pool } from './src/db.js';");
        expect(content).toContain('createPgAdapter(pool)');
        expect(content).not.toContain('your pg.Pool');
      });

      it('rejects a malformed value without writing anything', async () => {
        await expect(runInit({ db: 'pg', cwd, scaffold: true, poolImport: 'no-colon-here' })).rejects.toThrow(
          /expected "<path>:<exportName>"/
        );
        expect(existsSync(path.join(cwd, 'access-control.ts'))).toBe(false);
      });

      it('rejects poolImport for the memory backend', async () => {
        await expect(
          runInit({ db: 'memory', cwd, scaffold: true, poolImport: './src/db.js:pool' })
        ).rejects.toThrow(/not applicable to the memory backend/);
        expect(existsSync(path.join(cwd, 'access-control.ts'))).toBe(false);
      });
    });

    describe('--framework', () => {
      it('generates apolloAccessPlugin wiring instead of the bare enforce() factory', async () => {
        await runInit({ db: 'pg', cwd, scaffold: true, framework: 'apollo' });
        const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
        expect(content).toContain(
          "import { apolloAccessPlugin } from 'zap-grant/adapters/frameworks/apollo';"
        );
        expect(content).toContain('apolloAccessPlugin(schema, accessMap, publicFields, accessRepository)');
        expect(content).not.toContain("import { enforce } from 'zap-grant';");
      });

      it('generates accessMiddleware wiring instead of the bare enforce() factory', async () => {
        await runInit({ db: 'pg', cwd, scaffold: true, framework: 'express' });
        const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
        expect(content).toContain(
          "import { accessMiddleware } from 'zap-grant/adapters/frameworks/express';"
        );
        expect(content).toContain('accessMiddleware(accessMap, publicFields, accessRepository');
        expect(content).toContain("'GET /marketing-reports'"); // HTTP-shaped example, not GraphQL
      });

      it('falls back to the bare enforce() factory when omitted', async () => {
        await runInit({ db: 'pg', cwd, scaffold: true });
        const content = readFileSync(path.join(cwd, 'access-control.ts'), 'utf8');
        expect(content).toContain("import { enforce } from 'zap-grant';");
        expect(content).toContain('enforce(accessMap, publicFields, accessRepository)');
      });

      it('rejects an unknown framework without writing anything', async () => {
        await expect(runInit({ db: 'pg', cwd, scaffold: true, framework: 'fastify' })).rejects.toThrow(
          /Unknown --framework value: "fastify"/
        );
        expect(existsSync(path.join(cwd, 'access-control.ts'))).toBe(false);
      });
    });
  });
});
