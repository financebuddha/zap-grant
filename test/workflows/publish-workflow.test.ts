import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

// Structure of .github/workflows/publish.yml (specs/open-source-readiness, R6.1–R6.3).

interface Step {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
}

interface Job {
  needs?: string | string[];
  environment?: string | { name: string };
  permissions?: Record<string, string>;
  steps: Step[];
}

interface Workflow {
  on: Record<string, { inputs?: Record<string, { required?: boolean }> } | null>;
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
  it('starts only by a manual run with a required version', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch']);
    expect(workflow.on.workflow_dispatch?.inputs?.version?.required).toBe(true);
  });

  it('grants no permissions by default', () => {
    expect(workflow.permissions).toEqual({});
  });

  it('has verify, publish and release jobs in that order of dependency', () => {
    expect(Object.keys(workflow.jobs)).toEqual(['verify', 'publish', 'release']);
    expect(job('publish').needs).toBe('verify');
    expect(job('release').needs).toBe('publish');
  });

  it('checks the ref is staging as the first verify step, before any checkout', () => {
    const [first] = job('verify').steps;
    expect(first?.uses).toBeUndefined();
    expect(first?.run).toContain('refs/heads/staging');
    expect(first?.run).toMatch(/exit 1/);
  });

  it('runs publish-checks before npm ci in verify', () => {
    const runs = job('verify').steps.map((s) => s.run ?? '');
    const checks = runs.findIndex((r) => r.includes('scripts/publish-checks.mjs'));
    const ci = runs.findIndex((r) => r.trim() === 'npm ci');
    expect(checks).toBeGreaterThan(-1);
    expect(ci).toBeGreaterThan(checks);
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
