import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// ci.yml runs on main too (R4.3); branch-source.yml enforces dev -> staging -> main (R6.15) and keeps skip
// markers out of pull requests into main (R6.21).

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

function check(
  base: string,
  head: string,
  headRepo = REPO,
  text: { title?: string; body?: string } = {}
): { status: number | null; out: string } {
  const r = spawnSync('bash', ['-e', '-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      BASE: base,
      HEAD: head,
      HEAD_REPO: headRepo,
      REPO,
      TITLE: text.title ?? 'Promote staging to main',
      BODY: text.body ?? '',
    },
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
      TITLE: '${{ github.event.pull_request.title }}',
      BODY: '${{ github.event.pull_request.body }}',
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

  const MARKERS = [
    '[skip ci]',
    '[ci skip]',
    '[no ci]',
    '[skip actions]',
    '[actions skip]',
    'skip-checks: true',
  ];
  const cases = MARKERS.flatMap((marker) =>
    (['title', 'body'] as const).flatMap((field) =>
      [marker.toLowerCase(), marker.toUpperCase()].map((m) => [m, field] as const)
    )
  );

  it.each(cases)('refuses a pull request into main with "%s" in its %s', (marker, field) => {
    const text = field === 'title' ? { title: `Release 0.1.1 ${marker}` } : { body: `Notes\n\n${marker}\n` };
    const r = check('main', 'staging', REPO, text);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`::error::The pull request ${field} contains "${marker}".`);
    expect(r.out).not.toContain('allowed');
  });

  it('refuses skip-checks:true without a space too', () => {
    expect(check('main', 'staging', REPO, { body: 'skip-checks:true' }).status).toBe(1);
  });

  it('names both problems for a pull request into main from the wrong branch with a marker', () => {
    const r = check('main', 'dev', REPO, { title: 'Ship it [skip ci]' });
    expect(r.status).toBe(1);
    expect(r.out).toContain('::error::Pull requests into main must come from staging');
    expect(r.out).toContain('::error::The pull request title contains "[skip ci]".');
  });

  it('allows text that only mentions skipping, without a marker', () => {
    const r = check('main', 'staging', REPO, {
      title: 'Skip CI for docs',
      body: 'skip ci; skip-checks false',
    });
    expect(r.status).toBe(0);
  });

  it('has no marker rule for pull requests into staging', () => {
    const r = check('staging', 'dev', REPO, { title: 'Promote [skip ci]', body: 'skip-checks: true' });
    expect(r.status).toBe(0);
    expect(r.out).toContain(`Pull request into staging from dev of ${REPO}: allowed.`);
  });
});
