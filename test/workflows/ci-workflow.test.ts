import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// ci.yml runs on main too (R4.3); branch-source.yml enforces dev -> staging -> main (R6.15).

interface Step {
  name?: string;
  uses?: string;
  run?: string;
}

interface Job {
  env?: Record<string, string>;
  steps: Step[];
}

interface Workflow {
  on: Record<string, { branches?: string[]; types?: string[] } | null>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(here, '..', '..', '.github', 'workflows');
const ci = parse(readFileSync(path.join(dir, 'ci.yml'), 'utf8')) as Workflow;
const source = parse(readFileSync(path.join(dir, 'branch-source.yml'), 'utf8')) as Workflow;
const sourceJob = source.jobs['branch-source'];
const script = sourceJob?.steps[0]?.run ?? '';
const REPO = 'example-org/example-repo';

function check(base: string, head: string, headRepo = REPO): { status: number | null; out: string } {
  const r = spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
    env: { ...process.env, BASE: base, HEAD: head, HEAD_REPO: headRepo, REPO },
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

describe('ci.yml', () => {
  it('runs on pushes to dev, staging and main, and on pull requests', () => {
    expect(ci.on.push?.branches).toEqual(['dev', 'staging', 'main']);
    expect(Object.keys(ci.on)).toContain('pull_request');
  });

  it('keeps the four required jobs', () => {
    expect(Object.keys(ci.jobs)).toEqual(['test', 'denylist', 'install-smoke', 'example-smoke']);
  });
});

describe('branch-source.yml', () => {
  it('runs on pull requests, including base changes, with no permissions', () => {
    expect(Object.keys(source.on)).toEqual(['pull_request']);
    expect(source.on.pull_request?.types).toEqual(['opened', 'synchronize', 'reopened', 'edited']);
    expect(source.permissions).toEqual({});
    expect(Object.keys(source.jobs)).toEqual(['branch-source']);
  });

  it('passes values to the script only through env', () => {
    expect(sourceJob?.env).toEqual({
      BASE: '${{ github.base_ref }}',
      HEAD: '${{ github.head_ref }}',
      HEAD_REPO: '${{ github.event.pull_request.head.repo.full_name }}',
      REPO: '${{ github.repository }}',
    });
    expect(script).not.toContain('${{');
  });

  it.each([
    ['staging', 'dev'],
    ['main', 'staging'],
  ])('allows %s from %s of this repository', (base, head) => {
    const r = check(base, head);
    expect(r.status).toBe(0);
    expect(r.out).toContain(`Pull request into ${base} from ${head} of ${REPO}: allowed.`);
  });

  it.each([
    ['staging', 'feat/accounts-export'],
    ['staging', 'main'],
    ['main', 'dev'],
    ['main', 'release/v0.1.1'],
  ])('refuses %s from %s', (base, head) => {
    const r = check(base, head);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`::error::Pull requests into ${base} must come from`);
  });

  it.each([
    ['staging', 'dev'],
    ['main', 'staging'],
  ])('refuses %s from a fork branch named %s', (base, head) => {
    const r = check(base, head, 'someone/example-repo');
    expect(r.status).toBe(1);
    expect(r.out).toContain(`(this one is from ${head} of someone/example-repo)`);
  });

  it.each(['dev', 'feat/region-code'])('has no rule for pull requests into %s', (base) => {
    const r = check(base, 'anything', 'someone/fork');
    expect(r.status).toBe(0);
    expect(r.out).toContain(`Pull request into ${base}: no source rule.`);
  });
});
