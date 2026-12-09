import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Runs check-release-settings.mjs against a fake `gh` on PATH, so the real
// GitHub reads (pagination, parent rulesets, the printed target) are covered
// without the network. The fake answers from a JSON map of API path → reply.

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, '..', '..', 'scripts', 'check-release-settings.mjs');
const REPO = 'example-org/example-repo';
const OWNERS = '@aniket-zap @sudhanshu-zap';

type Reply = { body: unknown } | { pages: unknown[] } | { status: number; message: string };

const FAKE_GH = `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.FAKE_GH_LOG, JSON.stringify(args) + '\\n');
const replies = JSON.parse(fs.readFileSync(process.env.FAKE_GH_REPLIES, 'utf8'));
const reply = replies[args[args.length - 1]] ?? { status: 404, message: 'Not Found' };
if (reply.status) {
  process.stderr.write(JSON.stringify({ message: reply.message }) + '\\ngh: ' + reply.message + ' (HTTP ' + reply.status + ')\\n');
  process.exit(1);
}
const slurp = args.includes('--slurp');
process.stdout.write(JSON.stringify(slurp ? reply.pages : reply.body));
`;

function replies(overrides: Record<string, Reply> = {}): Record<string, Reply> {
  const pr = {
    type: 'pull_request',
    parameters: {
      require_last_push_approval: true,
      required_review_thread_resolution: true,
      require_code_owner_review: true,
      allowed_merge_methods: ['merge'],
    },
  };
  const checks = (extra: string[]) => ({
    type: 'required_status_checks',
    parameters: {
      required_status_checks: ['test', 'denylist', 'install-smoke', 'example-smoke', ...extra].map(
        (context) => ({
          context,
        })
      ),
    },
  });
  const codeowners = ['/.github/', '/scripts/', '/package.json', '/package-lock.json']
    .map((p) => `${p} ${OWNERS}`)
    .join('\n');
  return {
    user: { body: { login: 'octo-maintainer' } },
    [`repos/${REPO}`]: {
      body: {
        default_branch: 'main',
        allow_merge_commit: true,
        allow_squash_merge: true,
        allow_rebase_merge: true,
      },
    },
    // Three rulesets over two pages; id 3 is an organisation ruleset on the default branch.
    [`repos/${REPO}/rulesets?includes_parents=true&per_page=100`]: {
      pages: [[{ id: 1 }], [{ id: 2 }, { id: 3 }]],
    },
    [`repos/${REPO}/rulesets/1?includes_parents=true`]: {
      body: {
        name: 'release-tags',
        target: 'tag',
        enforcement: 'active',
        conditions: { ref_name: { include: ['refs/tags/v*'] } },
        rules: [{ type: 'update' }, { type: 'deletion' }],
      },
    },
    [`repos/${REPO}/rulesets/2?includes_parents=true`]: {
      body: {
        name: 'dev-staging-protection',
        target: 'branch',
        enforcement: 'active',
        conditions: { ref_name: { include: ['refs/heads/dev', 'refs/heads/staging'] } },
        rules: [pr, checks(['branch-source'])],
      },
    },
    [`repos/${REPO}/rulesets/3?includes_parents=true`]: {
      body: {
        name: 'org-default-branch',
        target: 'branch',
        enforcement: 'active',
        conditions: { ref_name: { include: ['~DEFAULT_BRANCH'] } },
        rules: [pr, checks(['branch-source'])],
      },
    },
    [`repos/${REPO}/actions/permissions/workflow`]: { body: { can_approve_pull_request_reviews: false } },
    [`repos/${REPO}/contents/.github/CODEOWNERS?ref=dev`]: {
      body: { content: Buffer.from(codeowners).toString('base64') },
    },
    [`repos/${REPO}/environments/npm-publish`]: {
      body: {
        can_admins_bypass: false,
        deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
        protection_rules: [
          {
            type: 'required_reviewers',
            prevent_self_review: true,
            reviewers: [
              { type: 'User', reviewer: { login: 'aniket-zap' } },
              { type: 'User', reviewer: { login: 'sudhanshu-zap' } },
            ],
          },
        ],
      },
    },
    [`repos/${REPO}/environments/npm-publish/deployment-branch-policies`]: {
      body: { branch_policies: [{ name: 'main', type: 'branch' }] },
    },
    [`repos/${REPO}/actions/secrets?per_page=100`]: {
      pages: [
        { total_count: 1, secrets: [{ name: 'ZG_DENYLIST' }] },
        { total_count: 1, secrets: [] },
      ],
    },
    ...overrides,
  };
}

describe('scripts/check-release-settings.mjs against a fake gh', () => {
  let work: string;
  let log: string;

  function run(map: Record<string, Reply>, ...args: string[]): { status: number | null; out: string } {
    const file = path.join(work, 'replies.json');
    writeFileSync(file, JSON.stringify(map));
    const r = spawnSync(process.execPath, [SCRIPT, ...args], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${work}${path.delimiter}${process.env.PATH ?? ''}`,
        FAKE_GH_REPLIES: file,
        FAKE_GH_LOG: log,
      },
    });
    return { status: r.status, out: r.stdout + r.stderr };
  }

  function calls(): string[][] {
    return readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
  }

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'zg-fake-gh-'));
    log = path.join(work, 'calls.log');
    writeFileSync(log, '');
    writeFileSync(path.join(work, 'gh'), FAKE_GH);
    chmodSync(path.join(work, 'gh'), 0o755);
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('passes every check, reading every page and parent rulesets, and names what it read', () => {
    const r = run(replies(), '--repo', REPO);
    expect(r.out).toContain(`reading ${REPO}, CODEOWNERS from dev, as gh user octo-maintainer`);
    expect(r.out).toContain('8 passed, 0 failed');
    expect(r.status).toBe(0);
    const paginated = calls().filter((c) => c.includes('--paginate'));
    expect(paginated.map((c) => c.at(-1))).toEqual([
      `repos/${REPO}/rulesets?includes_parents=true&per_page=100`,
      `repos/${REPO}/actions/secrets?per_page=100`,
    ]);
    for (const c of paginated) expect(c).toContain('--slurp');
  });

  it('finds an npm secret on the second page', () => {
    const r = run(
      replies({
        [`repos/${REPO}/actions/secrets?per_page=100`]: {
          pages: [
            { total_count: 2, secrets: [{ name: 'ZG_DENYLIST' }] },
            { total_count: 2, secrets: [{ name: 'NPM_TOKEN' }] },
          ],
        },
      }),
      '--repo',
      REPO
    );
    expect(r.status).toBe(1);
    expect(r.out).toMatch(
      /^FAIL {2}no repository secret holds an npm credential — repository secrets NPM_TOKEN/m
    );
    expect(r.out).toContain('7 passed, 1 failed');
  });

  it('says when the repository is the default', () => {
    const r = run({}, '--ref', 'dev');
    expect(r.out).toContain(
      'reading financebuddha/zap-grant (default; pass --repo to change), CODEOWNERS from dev'
    );
    expect(r.out).toContain('as gh user unknown (404: Not Found)');
    expect(r.status).toBe(1);
  });
});
