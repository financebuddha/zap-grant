import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, '..', '..', 'scripts', 'publish-checks.mjs');

interface RunResult {
  status: number | null;
  out: string;
}

// The registry lookup is always stubbed: tests never reach the network.
function run(args: string[], cwd: string, published = '[]'): RunResult {
  const env = { ...process.env, GITHUB_ACTIONS: 'false', ZG_PUBLISHED_VERSIONS: published };
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, encoding: 'utf8', env });
  return { status: r.status, out: r.stdout + r.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

function writeRelease(repo: string, versions: { pkg: string; lock: string; lockRoot: string }): void {
  writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({ name: 'example-accounts-lib', version: versions.pkg }, null, 2)
  );
  writeFileSync(
    path.join(repo, 'package-lock.json'),
    JSON.stringify(
      {
        name: 'example-accounts-lib',
        version: versions.lock,
        lockfileVersion: 3,
        packages: { '': { name: 'example-accounts-lib', version: versions.lockRoot } },
      },
      null,
      2
    )
  );
}

describe('scripts/publish-checks.mjs', () => {
  let repo: string;

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'zg-publish-'));
    git(repo, 'init', '-q', '-b', 'staging');
    git(repo, 'config', 'user.email', 'test@example.com');
    git(repo, 'config', 'user.name', 'Test');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'config', 'tag.gpgsign', 'false');
    writeRelease(repo, { pkg: '0.1.0', lock: '0.1.0', lockRoot: '0.1.0' });
    writeFileSync(
      path.join(repo, 'CHANGELOG.md'),
      '# Changelog\n\n## Unreleased\n\n## 0.1.0 — 2026-10-29\n\n- First\n'
    );
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'release: v0.1.0');
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  it('exits 0 for an annotated tag on HEAD with matching versions', () => {
    git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    const r = run(['--version', '0.1.0'], repo);
    expect(r.out).toContain('example-accounts-lib@0.1.0 is publishable');
    expect(r.status).toBe(0);
  });

  it('accepts a tag on a different commit with the same tree', () => {
    git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'merge into staging');
    expect(run(['--version', '0.1.0'], repo).status).toBe(0);
  });

  it('refuses a lightweight tag', () => {
    git(repo, 'tag', 'v0.1.0');
    const r = run(['--version', '0.1.0'], repo);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/FAIL tag v0\.1\.0 is not an annotated tag/);
  });

  it('refuses a missing tag', () => {
    const r = run(['--version', '0.1.0'], repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('FAIL tag v0.1.0 does not exist');
  });

  it('refuses a tag whose tree differs from HEAD', () => {
    git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    writeFileSync(path.join(repo, 'extra.txt'), 'not reviewed\n');
    git(repo, 'add', 'extra.txt');
    git(repo, 'commit', '-q', '-m', 'unreviewed change');
    const r = run(['--version', '0.1.0'], repo);
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/FAIL tree of v0\.1\.0 \([0-9a-f]{7}\) differs/);
  });

  it('refuses a lockfile that kept the old version', () => {
    writeRelease(repo, { pkg: '0.1.0', lock: '0.0.9', lockRoot: '0.0.9' });
    git(repo, 'commit', '-q', '-am', 'stale lockfile');
    git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    const r = run(['--version', '0.1.0'], repo);
    expect(r.status).toBe(1);
    expect(r.out).toContain('FAIL package-lock.json version is 0.0.9, expected 0.1.0');
    expect(r.out).toContain('FAIL package-lock.json packages[""].version is 0.0.9, expected 0.1.0');
    expect(r.out).toContain('2 check(s) failed');
  });

  it('refuses a version that is already published', () => {
    git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    const r = run(['--version', '0.1.0'], repo, '["0.0.1","0.1.0"]');
    expect(r.status).toBe(1);
    expect(r.out).toContain('FAIL version 0.1.0 is already published');
  });

  it('prints GitHub error annotations inside Actions', () => {
    const r = spawnSync(process.execPath, [SCRIPT, '--version', '0.1.0'], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_ACTIONS: 'true', ZG_PUBLISHED_VERSIONS: '[]' },
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('::error::tag v0.1.0 does not exist');
  });

  it.each<[string, string[], string]>([
    ['no --version', [], 'missing --version'],
    ['--version without a value', ['--version'], 'missing --version'],
    ['a v prefix', ['--version', 'v0.1.0'], 'without the "v" prefix'],
  ])('exits 2 for %s', (_name, args, message) => {
    const r = run(args, repo);
    expect(r.status).toBe(2);
    expect(r.out).toContain(message);
  });

  it('exits 2 when the published-versions override is not a JSON array', () => {
    const r = run(['--version', '0.1.0'], repo, '{"0.1.0":true}');
    expect(r.status).toBe(2);
    expect(r.out).toContain('ZG_PUBLISHED_VERSIONS is not a JSON array');
  });

  describe('with a fake npm on PATH (no ZG_PUBLISHED_VERSIONS)', () => {
    let bin: string;

    // `body` is the fake npm's shell body; it receives `view <name> versions --json`.
    function runWithNpm(body: string): RunResult {
      writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\n${body}\n`);
      chmodSync(path.join(bin, 'npm'), 0o755);
      const env: NodeJS.ProcessEnv = {
        ...process.env,
        GITHUB_ACTIONS: 'false',
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      };
      delete env.ZG_PUBLISHED_VERSIONS;
      const r = spawnSync(process.execPath, [SCRIPT, '--version', '0.1.0'], {
        cwd: repo,
        encoding: 'utf8',
        env,
      });
      return { status: r.status, out: r.stdout + r.stderr };
    }

    beforeEach(() => {
      bin = mkdtempSync(path.join(tmpdir(), 'zg-fake-npm-'));
      git(repo, 'tag', '-a', 'v0.1.0', '-m', 'v0.1.0');
    });

    afterEach(() => {
      rmSync(bin, { recursive: true, force: true });
    });

    it('reads E404 as not published', () => {
      const r = runWithNpm('echo "npm error code E404" >&2; exit 1');
      expect(r.out).toContain('is publishable');
      expect(r.status).toBe(0);
    });

    it('reads a single version string as one published version', () => {
      const r = runWithNpm('echo \'"0.1.0"\'');
      expect(r.status).toBe(1);
      expect(r.out).toContain('FAIL version 0.1.0 is already published');
    });

    it('exits 2 when npm prints output that is not JSON', () => {
      const r = runWithNpm('echo "npm notice: registry proxy says hello"');
      expect(r.status).toBe(2);
      expect(r.out).toContain('npm view printed output that is not JSON');
      expect(r.out).not.toContain('SyntaxError');
    });

    it('exits 2 when the registry cannot be reached', () => {
      const r = runWithNpm('echo "npm error code ECONNREFUSED" >&2; exit 1');
      expect(r.status).toBe(2);
      expect(r.out).toContain('could not read published versions of example-accounts-lib');
    });
  });
});
