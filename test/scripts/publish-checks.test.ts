import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, '..', '..', 'scripts', 'publish-checks.mjs');
const NAME = 'example-accounts-lib';

interface RunResult {
  status: number | null;
  out: string;
}

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function writeRelease(repo: string, versions: { pkg: string; lock: string; lockRoot: string }): void {
  writeFileSync(
    path.join(repo, 'package.json'),
    JSON.stringify({ name: NAME, version: versions.pkg }, null, 2)
  );
  writeFileSync(
    path.join(repo, 'package-lock.json'),
    JSON.stringify(
      {
        name: NAME,
        version: versions.lock,
        lockfileVersion: 3,
        packages: { '': { name: NAME, version: versions.lockRoot } },
      },
      null,
      2
    )
  );
}

describe('scripts/publish-checks.mjs', () => {
  let work: string;
  let repo: string;
  let output: string;

  // The registry lookup is stubbed with ZG_PUBLISHED_VERSIONS: no network.
  function run(published = '["0.1.0"]', args: string[] = [], extraEnv: NodeJS.ProcessEnv = {}): RunResult {
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      GITHUB_ACTIONS: 'false',
      GITHUB_OUTPUT: output,
      ZG_PUBLISHED_VERSIONS: published,
      ...extraEnv,
    };
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: repo, encoding: 'utf8', env });
    return { status: r.status, out: r.stdout + r.stderr };
  }

  function outputs(): string {
    return readFileSync(output, 'utf8');
  }

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'zg-publish-'));
    repo = path.join(work, 'repo');
    output = path.join(work, 'github-output');
    writeFileSync(output, '');
    git(work, 'init', '-q', '-b', 'main', repo);
    git(repo, 'config', 'user.email', 'test@example.com');
    git(repo, 'config', 'user.name', 'Test');
    git(repo, 'config', 'commit.gpgsign', 'false');
    git(repo, 'config', 'tag.gpgsign', 'false');
    writeRelease(repo, { pkg: '0.1.1', lock: '0.1.1', lockRoot: '0.1.1' });
    writeFileSync(
      path.join(repo, 'CHANGELOG.md'),
      '# Changelog\n\n## Unreleased\n\n## 0.1.1 — 2026-12-09\n\n- Add region_code filter\n\n## 0.1.0 — 2026-10-29\n'
    );
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'release: v0.1.1');
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('decides to release an unpublished version and writes the outputs', () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.out).toContain(`release ${NAME}@0.1.1 (0.1.1 is not published yet)`);
    expect(outputs()).toBe(`release=true\nversion=0.1.1\nname=${NAME}\n`);
  });

  it('reports nothing to release when the version is already published', () => {
    const r = run('["0.1.0","0.1.1"]');
    expect(r.status).toBe(0);
    expect(r.out).toContain(`${NAME}@0.1.1 is already published; nothing to release`);
    expect(outputs()).toBe(`release=false\nversion=0.1.1\nname=${NAME}\n`);
  });

  it('warns, naming the missing tag, when the version is published but not tagged', () => {
    const r = run('["0.1.0","0.1.1"]');
    expect(r.status).toBe(0);
    expect(r.out).toMatch(/WARNING 0\.1\.1 is published but has no tag v0\.1\.1; re-run the failed jobs/);
    expect(outputs()).toBe(`release=false\nversion=0.1.1\nname=${NAME}\n`);
  });

  it('prints the warning as a GitHub warning annotation inside Actions', () => {
    const r = run('["0.1.1"]', [], { GITHUB_ACTIONS: 'true' });
    expect(r.status).toBe(0);
    expect(r.out).toContain('::warning::0.1.1 is published but has no tag v0.1.1');
  });

  it('gives no warning when the published version is tagged', () => {
    git(repo, 'tag', '-a', 'v0.1.1', '-m', 'v0.1.1');
    const r = run('["0.1.1"]');
    expect(r.status).toBe(0);
    expect(r.out).not.toContain('WARNING');
  });

  it('refuses a version below the highest published, naming it', () => {
    const r = run('["0.1.0","0.2.0","0.3.0-rc.1"]');
    expect(r.status).toBe(1);
    expect(r.out).toContain('FAIL version 0.1.1 is not greater than the highest published version 0.2.0');
    expect(outputs()).toBe(`release=false\nversion=0.1.1\nname=${NAME}\n`);
  });

  it('accepts a tag that already points to HEAD', () => {
    git(repo, 'tag', '-a', 'v0.1.1', '-m', 'v0.1.1');
    expect(run().status).toBe(0);
    expect(outputs()).toContain('release=true');
  });

  it('refuses when the tag points to another commit', () => {
    git(repo, 'tag', '-a', 'v0.1.1', '-m', 'v0.1.1');
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'later change');
    const r = run();
    expect(r.status).toBe(1);
    expect(r.out).toMatch(/FAIL tag v0\.1\.1 already points to [0-9a-f]{7}, not to this commit/);
    expect(outputs()).toBe(`release=false\nversion=0.1.1\nname=${NAME}\n`);
  });

  it('refuses a lockfile that kept the old version, naming both fields', () => {
    writeRelease(repo, { pkg: '0.1.1', lock: '0.1.0', lockRoot: '0.1.0' });
    git(repo, 'commit', '-q', '-am', 'stale lockfile');
    const r = run();
    expect(r.status).toBe(1);
    expect(r.out).toContain('FAIL package-lock.json version is 0.1.0, expected 0.1.1');
    expect(r.out).toContain('FAIL package-lock.json packages[""].version is 0.1.0, expected 0.1.1');
    expect(r.out).toContain('2 check(s) failed; refusing to publish');
  });

  it('prints GitHub error annotations inside Actions', () => {
    writeFileSync(path.join(repo, 'CHANGELOG.md'), '## Unreleased\n');
    git(repo, 'commit', '-q', '-am', 'no heading');
    const r = run('["0.1.0"]', [], { GITHUB_ACTIONS: 'true' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('::error::CHANGELOG.md has no "## 0.1.1" heading');
  });

  it('exits 2 for arguments, which are no longer accepted', () => {
    const r = run('[]', ['--version', '0.1.1']);
    expect(r.status).toBe(2);
    expect(r.out).toContain('unexpected arguments: --version 0.1.1');
    expect(outputs()).toBe('');
  });

  it('exits 2 when the published-versions override is not a JSON array', () => {
    const r = run('{"0.1.1":true}');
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
        GITHUB_OUTPUT: output,
        PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`,
      };
      delete env.ZG_PUBLISHED_VERSIONS;
      const r = spawnSync(process.execPath, [SCRIPT], { cwd: repo, encoding: 'utf8', env });
      return { status: r.status, out: r.stdout + r.stderr };
    }

    beforeEach(() => {
      bin = mkdtempSync(path.join(tmpdir(), 'zg-fake-npm-'));
    });

    afterEach(() => {
      rmSync(bin, { recursive: true, force: true });
    });

    it('reads E404 as not published', () => {
      const r = runWithNpm('echo "npm error code E404" >&2; exit 1');
      expect(r.status).toBe(0);
      expect(outputs()).toContain('release=true');
    });

    it('reads a single version string as one published version', () => {
      const r = runWithNpm('echo \'"0.1.1"\'');
      expect(r.status).toBe(0);
      expect(r.out).toContain('already published; nothing to release');
    });

    it('exits 2 when npm prints output that is not JSON', () => {
      const r = runWithNpm('echo "npm notice: registry proxy says hello"');
      expect(r.status).toBe(2);
      expect(r.out).toContain('npm view printed output that is not JSON');
      expect(r.out).not.toContain('SyntaxError');
      expect(outputs()).toBe('');
    });

    it('exits 2 when the registry cannot be reached', () => {
      const r = runWithNpm('echo "npm error code ECONNREFUSED" >&2; exit 1');
      expect(r.status).toBe(2);
      expect(r.out).toContain(`could not read published versions of ${NAME}`);
    });
  });
});
