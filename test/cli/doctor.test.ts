import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeZapGrantConfig } from '@/cli/config.js';
import { runDoctor } from '@/cli/doctor.js';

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

describe('runDoctor', () => {
  it('reports failure when no config exists', () => {
    const result = runDoctor(cwd);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('zap-grant init');
  });

  it('reports success for memory (no dependency required)', () => {
    writeZapGrantConfig(cwd, { db: 'memory' });
    const result = runDoctor(cwd);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('no dependency required');
  });

  it('reports failure when the matching peer dependency is not installed', () => {
    writeZapGrantConfig(cwd, { db: 'pg' });
    const result = runDoctor(cwd);
    expect(result.ok).toBe(false);
    expect(result.message).toContain('NOT installed');
  });

  it('reports success when the matching peer dependency is present', () => {
    writeZapGrantConfig(cwd, { db: 'pg' });
    mkdirSync(path.join(cwd, 'node_modules', 'pg'), { recursive: true });
    const result = runDoctor(cwd);
    expect(result.ok).toBe(true);
    expect(result.message).toContain('is installed');
  });
});
