import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readZapGrantConfig, writeZapGrantConfig } from '@/cli/config.js';
import { ConfigError } from '@/shared/errors.js';

let cwd: string;

beforeEach(() => {
  cwd = mkdtempSync(path.join(tmpdir(), 'zap-grant-cli-test-'));
  writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ name: 'fixture', version: '0.0.0' }, null, 2)
  );
});

afterEach(() => {
  rmSync(cwd, { recursive: true, force: true });
});

describe('readZapGrantConfig / writeZapGrantConfig', () => {
  it('returns null when no config block exists', () => {
    expect(readZapGrantConfig(cwd)).toBeNull();
  });

  it('writes and reads back the config block', () => {
    writeZapGrantConfig(cwd, { db: 'mongo' });
    expect(readZapGrantConfig(cwd)).toEqual({ db: 'mongo' });
  });

  it('writing the config preserves other package.json fields', () => {
    writeZapGrantConfig(cwd, { db: 'pg' });
    const pkg = JSON.parse(readFileSync(path.join(cwd, 'package.json'), 'utf8')) as Record<string, unknown>;
    expect(pkg.name).toBe('fixture');
    expect(pkg.version).toBe('0.0.0');
    expect(pkg.zapGrant).toEqual({ db: 'pg' });
  });

  it('throws a named ConfigError (not a raw ENOENT) when no package.json exists', () => {
    rmSync(path.join(cwd, 'package.json'));
    expect(() => readZapGrantConfig(cwd)).toThrow(ConfigError);
    expect(() => readZapGrantConfig(cwd)).toThrow(/no package\.json found/);
  });

  it('throws a named ConfigError (not a raw SyntaxError) when package.json is malformed', () => {
    writeFileSync(path.join(cwd, 'package.json'), '{not valid json');
    expect(() => readZapGrantConfig(cwd)).toThrow(ConfigError);
    expect(() => readZapGrantConfig(cwd)).toThrow(/not valid JSON/);
  });
});
