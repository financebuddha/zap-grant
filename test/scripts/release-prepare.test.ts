import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPTS = path.join(here, '..', '..', 'scripts');
const NAME = 'example-accounts-lib';
const CHANGELOG =
  '# Changelog\n\n## Unreleased\n\n- Add region_code filter\n\n## 0.1.0 — 2026-10-29\n\n- First\n';

interface RunResult {
  status: number | null;
  out: string;
}

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function configure(repo: string): void {
  git(repo, 'config', 'user.email', 'test@example.com');
  git(repo, 'config', 'user.name', 'Test');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'config', 'core.hooksPath', '/dev/null');
}

function writeVersion(repo: string, version: string): void {
  writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: NAME, version }, null, 2) + '\n');
  writeFileSync(
    path.join(repo, 'package-lock.json'),
    JSON.stringify(
      { name: NAME, version, lockfileVersion: 3, requires: true, packages: { '': { name: NAME, version } } },
      null,
      2
    ) + '\n'
  );
}

describe('scripts/release.mjs prepare', () => {
  let work: string;
  let origin: string;
  let repo: string;

  function run(...args: string[]): RunResult {
    const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'release.mjs'), ...args], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, RELEASE_DATE: '2026-12-09' },
    });
    return { status: r.status, out: r.stdout + r.stderr };
  }

  function snapshot(): string {
    return [
      git(repo, 'for-each-ref', '--format=%(refname) %(objectname)'),
      git(origin, 'for-each-ref', '--format=%(refname) %(objectname)'),
      git(repo, 'status', '--porcelain'),
      git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'),
    ].join('\n');
  }

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'zg-release-'));
    origin = path.join(work, 'origin.git');
    repo = path.join(work, 'repo');
    git(work, 'init', '-q', '--bare', '-b', 'dev', origin);
    mkdirSync(path.join(repo, 'scripts'), { recursive: true });
    git(repo, 'init', '-q', '-b', 'dev');
    configure(repo);
    // The script resolves its package as the parent of its own folder, so it runs on this repo.
    for (const f of ['release.mjs', 'release-lib.mjs']) {
      copyFileSync(path.join(SCRIPTS, f), path.join(repo, 'scripts', f));
    }
    writeVersion(repo, '0.1.0');
    writeFileSync(path.join(repo, 'CHANGELOG.md'), CHANGELOG);
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'initial');
    git(repo, 'remote', 'add', 'origin', origin);
    git(repo, 'push', '-q', '-u', 'origin', 'dev');
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('pushes release/vX.Y.Z with exactly the three release files, signed off, and a clean tree', () => {
    const devBefore = git(origin, 'rev-parse', 'dev');
    const r = run('prepare', 'patch');
    expect(r.out).toContain('pushed release/v0.1.1');
    // Points to the merge-into-main flow, not the old manual run on staging (review of PR #18, P3).
    expect(r.out).toContain('from dev into staging and from staging into main');
    expect(r.out).toContain('the workflow tags the release');
    expect(r.out).not.toMatch(/tag the staging|on staging/);
    expect(r.status).toBe(0);

    expect(git(origin, 'rev-parse', 'release/v0.1.1')).toBe(git(repo, 'rev-parse', 'HEAD'));
    expect(git(origin, 'rev-parse', 'dev')).toBe(devBefore);
    expect(git(repo, 'tag')).toBe('');
    expect(git(origin, 'tag')).toBe('');
    expect(git(repo, 'status', '--porcelain')).toBe('');

    const files = git(repo, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort();
    expect(files).toEqual(['CHANGELOG.md', 'package-lock.json', 'package.json']);
    expect(git(repo, 'log', '-1', '--format=%B')).toMatch(
      /^release: v0\.1\.1\n\nSigned-off-by: Test <test@example\.com>/
    );

    const lock = JSON.parse(readFileSync(path.join(repo, 'package-lock.json'), 'utf8')) as {
      version: string;
      packages: Record<string, { version: string }>;
    };
    expect(lock.version).toBe('0.1.1');
    expect(lock.packages['']?.version).toBe('0.1.1');
    expect(readFileSync(path.join(repo, 'CHANGELOG.md'), 'utf8')).toContain(
      '## Unreleased\n\n## 0.1.1 — 2026-12-09\n\n- Add region_code filter'
    );
  });

  it('uses an explicit version', () => {
    expect(run('prepare', '0.3.0').status).toBe(0);
    expect(git(origin, 'ls-remote', '--heads', origin, 'release/v0.3.0')).not.toBe('');
  });

  it('refuses a dirty working tree and changes nothing', () => {
    writeFileSync(path.join(repo, 'notes.txt'), 'scratch\n');
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain('working tree is not clean');
    expect(snapshot()).toBe(before);
  });

  it('refuses a local dev that differs from origin/dev', () => {
    git(repo, 'commit', '-q', '--allow-empty', '-m', 'local only');
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain('local dev differs from origin/dev');
    expect(snapshot()).toBe(before);
  });

  it('refuses an empty Unreleased section on origin/dev', () => {
    writeFileSync(path.join(repo, 'CHANGELOG.md'), '# Changelog\n\n## Unreleased\n\n## 0.1.0 — 2026-10-29\n');
    git(repo, 'commit', '-q', '-am', 'empty unreleased');
    git(repo, 'push', '-q', 'origin', 'dev');
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain('no content under "## Unreleased"');
    expect(snapshot()).toBe(before);
  });

  it('refuses when the release branch exists locally', () => {
    git(repo, 'branch', 'release/v0.1.1');
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain('release/v0.1.1 already exists locally');
    expect(snapshot()).toBe(before);
  });

  it('refuses when the release branch exists on origin', () => {
    git(repo, 'push', '-q', 'origin', 'dev:refs/heads/release/v0.1.1');
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain('release/v0.1.1 already exists on origin');
    expect(snapshot()).toBe(before);
  });

  it('undoes back to a detached HEAD when the push fails', () => {
    const sha = git(repo, 'rev-parse', 'HEAD');
    git(repo, 'switch', '-q', '--detach', sha);
    git(repo, 'remote', 'set-url', '--push', 'origin', path.join(work, 'missing.git'));
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain(`push failed; restored ${sha} and removed release/v0.1.1`);
    expect(snapshot()).toBe(before);
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('HEAD');
    expect(git(repo, 'rev-parse', 'HEAD')).toBe(sha);
  });

  it('undoes the local branch and files when the push fails', () => {
    git(repo, 'remote', 'set-url', '--push', 'origin', path.join(work, 'missing.git'));
    const before = snapshot();
    const r = run('prepare', 'patch');
    expect(r.status).toBe(1);
    expect(r.out).toContain('push failed; restored dev and removed release/v0.1.1');
    expect(snapshot()).toBe(before);
    expect(readFileSync(path.join(repo, 'package.json'), 'utf8')).toContain('"version": "0.1.0"');
  });

  it.each<[string, string[], string]>([
    ['--publish', ['patch', '--publish'], '--publish was removed'],
    ['prepare without a bump', ['prepare'], 'prepare needs a bump'],
    ['an unknown bump', ['prepare', 'tiny'], 'not patch, minor, major or an X.Y.Z'],
    ['a version that is not greater', ['prepare', '0.1.0'], 'not greater than the current version'],
  ])('exits 2 for %s without changing anything', (_name, args, message) => {
    const before = snapshot();
    const r = run(...args);
    expect(r.status).toBe(2);
    expect(r.out).toContain(message);
    expect(snapshot()).toBe(before);
    expect(existsSync(path.join(repo, '.local-releases'))).toBe(false);
  });

  it('points --publish to the merge-into-main flow', () => {
    const r = run('--publish');
    expect(r.status).toBe(2);
    expect(r.out).toContain('dev into staging, and staging');
    expect(r.out).toContain('The merge into main starts Publish');
    expect(r.out).not.toMatch(/tag the staging|on staging/);
  });
});
