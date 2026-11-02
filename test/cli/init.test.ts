import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

const { readZapGrantConfig } = await import('#cli/config.js');
const { runInit } = await import('#cli/init.js');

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
});
