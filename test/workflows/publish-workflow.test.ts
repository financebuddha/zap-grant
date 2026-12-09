import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Structure of .github/workflows/publish.yml (specs/open-source-readiness, R6.1–R6.7).

interface Step {
  id?: string;
  if?: string;
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}

interface Job {
  needs?: string | string[];
  if?: string;
  env?: Record<string, string>;
  outputs?: Record<string, string>;
  environment?: string | { name: string };
  permissions?: Record<string, string>;
  steps: Step[];
}

interface Workflow {
  on: Record<string, { branches?: string[]; tags?: string[] } | null>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const FILE = path.join(here, '..', '..', '.github', 'workflows', 'publish.yml');
const text = readFileSync(FILE, 'utf8');
const workflow = parse(text) as Workflow;

function job(name: string): Job {
  const j = workflow.jobs[name];
  if (!j) throw new Error(`publish.yml has no ${name} job`);
  return j;
}

function environmentOf(j: Job): string | undefined {
  return typeof j.environment === 'string' ? j.environment : j.environment?.name;
}

const allSteps = Object.values(workflow.jobs).flatMap((j) => j.steps);

describe('publish.yml', () => {
  it('starts only on a push to main, never on a tag or a manual run', () => {
    expect(Object.keys(workflow.on)).toEqual(['push']);
    expect(workflow.on.push).toEqual({ branches: ['main'] });
  });

  it('grants no permissions by default', () => {
    expect(workflow.permissions).toEqual({});
  });

  it('has verify, publish and release jobs in that order of dependency', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['verify', 'publish', 'release']);
    expect(job('publish').needs).toBe('verify');
    expect(job('release').needs).toEqual(['verify', 'publish']);
  });

  it('checks the ref is main as the first verify step, before any checkout', () => {
    const [first] = job('verify').steps;
    expect(first?.uses).toBeUndefined();
    expect(first?.run).toContain('refs/heads/main');
    expect(first?.run).toMatch(/exit 1/);
  });

  it('decides with publish-checks before npm ci, and exposes the decision', () => {
    const steps = job('verify').steps;
    const decide = steps.findIndex((st) => st.id === 'decide');
    const ci = steps.findIndex((st) => st.run?.trim() === 'npm ci');
    expect(steps[decide]?.run?.trim()).toBe('node scripts/publish-checks.mjs');
    expect(ci).toBeGreaterThan(decide);
    expect(job('verify').outputs).toEqual({
      release: '${{ steps.decide.outputs.release }}',
      version: '${{ steps.decide.outputs.version }}',
    });
  });

  it('runs every verify step after the decision only when there is something to release', () => {
    const steps = job('verify').steps;
    const after = steps.slice(steps.findIndex((st) => st.id === 'decide') + 1);
    expect(after.length).toBeGreaterThan(5);
    for (const st of after)
      expect(st.if, st.name ?? st.run ?? st.uses).toBe("steps.decide.outputs.release == 'true'");
  });

  it('starts publish and release only when verify decided to release', () => {
    expect(job('publish').if).toBe("needs.verify.outputs.release == 'true'");
    expect(job('release').if).toBe("needs.verify.outputs.release == 'true'");
  });

  it('runs coverage (with its thresholds), the mapped configuration and the tarball scan in verify', () => {
    const runs = job('verify')
      .steps.map((s) => s.run ?? '')
      .join('\n');
    for (const cmd of [
      'npm run test:coverage',
      'npm run test:mapped',
      'npm pack --dry-run',
      'scan-denylist.mjs dir',
    ]) {
      expect(runs).toContain(cmd);
    }
  });

  it('puts only the publish job in the npm-publish environment', () => {
    expect(environmentOf(job('publish'))).toBe('npm-publish');
    expect(environmentOf(job('verify'))).toBeUndefined();
    expect(environmentOf(job('release'))).toBeUndefined();
  });

  it('runs nothing in publish but npm publish of the verified tarball', () => {
    const steps = job('publish').steps;
    expect(steps.some((s) => s.uses?.startsWith('actions/checkout'))).toBe(false);
    const runs = steps.flatMap((s) => (s.run ? [s.run.trim()] : []));
    expect(runs).toEqual(['npm publish tarball/*.tgz --provenance --access public']);
  });

  it('uses the npm credential only in the publish job', () => {
    for (const [name, j] of Object.entries(workflow.jobs)) {
      const usesToken = JSON.stringify(j).includes('secrets.NPM_TOKEN');
      expect(usesToken, name).toBe(name === 'publish');
    }
  });

  it('tags the published commit itself, keeping a tag already there and refusing one elsewhere', () => {
    const tagStep = job('release').steps.find((st) => st.name === 'Tag the published commit');
    const script = tagStep?.run ?? '';
    expect(script).toContain('git tag -a "v$VERSION" -m "v$VERSION" "$GITHUB_SHA"');
    expect(script).toContain('git push origin "refs/tags/v$VERSION"');
    expect(script).toContain('if [ "$existing" != "$GITHUB_SHA" ]; then');
    expect(job('release').env).toEqual({ VERSION: '${{ needs.verify.outputs.version }}' });
  });

  it('creates the GitHub Release from the tag, marked Latest, once', () => {
    const script = job('release').steps.find((st) => st.name === 'Create the GitHub Release')?.run ?? '';
    expect(script).toContain('gh release view "v$VERSION"');
    expect(script).toContain('gh release create "v$VERSION" --verify-tag --latest');
  });

  it('gives each job only the permissions it needs', () => {
    expect(job('verify').permissions).toEqual({ contents: 'read' });
    expect(job('publish').permissions).toEqual({ 'id-token': 'write' });
    expect(job('release').permissions).toEqual({ contents: 'write' });
  });

  it('pins every action to a full commit SHA', () => {
    const uses = allSteps.flatMap((s) => (s.uses ? [s.uses] : []));
    expect(uses.length).toBeGreaterThan(0);
    for (const u of uses) expect(u).toMatch(/^[\w-]+\/[\w-]+@[0-9a-f]{40}$/);
  });

  it('never expands an expression inside a run script', () => {
    for (const s of allSteps) expect(s.run ?? '').not.toContain('${{');
  });
});

describe('publish.yml release job, tag script run with bash', () => {
  const script = job('release').steps.find((st) => st.name === 'Tag the published commit')?.run ?? '';
  let work: string;
  let repo: string;
  let origin: string;

  function sh(cwd: string, cmd: string, ...args: string[]): string {
    const r = spawnSync(cmd, args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  }

  function runTag(sha: string): { status: number | null; out: string } {
    const r = spawnSync('bash', ['-e', '-c', script], {
      cwd: repo,
      encoding: 'utf8',
      env: { ...process.env, VERSION: '0.1.1', GITHUB_SHA: sha },
    });
    return { status: r.status, out: r.stdout + r.stderr };
  }

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'zg-tag-'));
    origin = path.join(work, 'origin.git');
    repo = path.join(work, 'repo');
    sh(work, 'git', 'init', '-q', '--bare', '-b', 'main', origin);
    sh(work, 'git', 'init', '-q', '-b', 'main', repo);
    sh(repo, 'git', 'config', 'commit.gpgsign', 'false');
    sh(repo, 'git', 'config', 'tag.gpgsign', 'false');
    sh(
      repo,
      'git',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'release: v0.1.1'
    );
    sh(repo, 'git', 'remote', 'add', 'origin', origin);
    sh(repo, 'git', 'push', '-q', 'origin', 'main');
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('creates and pushes an annotated tag on the published commit', () => {
    const head = sh(repo, 'git', 'rev-parse', 'HEAD');
    const r = runTag(head);
    expect(r.status).toBe(0);
    expect(sh(origin, 'git', 'cat-file', '-t', 'refs/tags/v0.1.1')).toBe('tag');
    expect(sh(origin, 'git', 'rev-parse', 'refs/tags/v0.1.1^{commit}')).toBe(head);
    expect(sh(origin, 'git', 'for-each-ref', '--format=%(taggername)', 'refs/tags/v0.1.1')).toBe(
      'github-actions[bot]'
    );
  });

  it('keeps a tag that already points to the published commit', () => {
    const head = sh(repo, 'git', 'rev-parse', 'HEAD');
    expect(runTag(head).status).toBe(0);
    const r = runTag(head);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`Tag v0.1.1 already points to ${head}.`);
  });

  it('refuses when the tag points to another commit', () => {
    const first = sh(repo, 'git', 'rev-parse', 'HEAD');
    expect(runTag(first).status).toBe(0);
    sh(
      repo,
      'git',
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-q',
      '--allow-empty',
      '-m',
      'later'
    );
    const r = runTag(sh(repo, 'git', 'rev-parse', 'HEAD'));
    expect(r.status).toBe(1);
    expect(r.out).toContain(`::error::Tag v0.1.1 points to ${first}`);
  });
});
