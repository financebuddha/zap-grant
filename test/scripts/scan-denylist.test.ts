import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(here, '..', '..', 'scripts', 'scan-denylist.mjs');

// Synthetic terms only: the real denylist never enters the repository.
const TERM = 'quokkaplex';
const OTHER_TERM = 'wombatix';

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function run(args: string[], cwd: string, env: Record<string, string> = {}): RunResult {
  const baseEnv = { ...process.env };
  delete baseEnv.ZG_DENYLIST;
  delete baseEnv.ZG_DENYLIST_FILE;
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...baseEnv, ...env },
  });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

describe('scripts/scan-denylist.mjs', () => {
  let work: string;
  let repo: string;
  let denylist: string;

  beforeEach(() => {
    work = mkdtempSync(path.join(tmpdir(), 'zg-scan-'));
    repo = path.join(work, 'repo');
    mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, 'config', 'user.email', 'test@example.com');
    git(repo, 'config', 'user.name', 'Test');
    git(repo, 'config', 'commit.gpgsign', 'false');
    writeFileSync(path.join(repo, 'README.md'), '# Example\n\nNothing to see here.\n');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'initial');
    denylist = path.join(work, 'denylist.txt');
    writeFileSync(denylist, `# comment line, ignored\n${TERM}\n\n${OTHER_TERM}\n`);
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  it('exits 0 on a clean tree', () => {
    const r = run(['tree', '--denylist', denylist], repo);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('clean (2 patterns)');
  });

  it('exits 1 on a hit and reports path, line and pattern number without printing the term', () => {
    writeFileSync(path.join(repo, 'notes.md'), `line one\nmentions ${TERM} here\n`);
    git(repo, 'add', 'notes.md');
    const r = run(['tree', '--denylist', denylist], repo);
    expect(r.status).toBe(1);
    // The term sits on denylist line 2 (line 1 is a comment).
    expect(r.stdout).toContain('notes.md:2  pattern #2');
    expect(r.stdout + r.stderr).not.toContain(TERM);
  });

  it('only scans tracked files in tree mode', () => {
    writeFileSync(path.join(repo, 'untracked.md'), TERM);
    expect(run(['tree', '--denylist', denylist], repo).status).toBe(0);
  });

  it('reports a hit in a file path', () => {
    writeFileSync(path.join(repo, `${OTHER_TERM}.txt`), 'plain\n');
    git(repo, 'add', '.');
    const r = run(['tree', '--denylist', denylist], repo);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/^\[redacted [0-9a-f]{8}\] {2}pattern #4 \(path\)$/m);
    expect(r.stdout).not.toContain(OTHER_TERM);
  });

  it('exits 2 with the message when no denylist is supplied', () => {
    const r = run(['tree'], repo);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('no denylist supplied (use --denylist, ZG_DENYLIST_FILE or ZG_DENYLIST)');
  });

  it('exits 2 when the supplied denylist has no patterns (e.g. an unset CI secret)', () => {
    const r = run(['tree'], repo, { ZG_DENYLIST: '# only a comment\n\n' });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('no denylist supplied');
  });

  it('exits 2 on an unknown mode', () => {
    expect(run(['everything', '--denylist', denylist], repo).status).toBe(2);
  });

  it('matches case-insensitively', () => {
    writeFileSync(path.join(repo, 'shout.md'), TERM.toUpperCase());
    git(repo, 'add', '.');
    expect(run(['tree', '--denylist', denylist], repo).status).toBe(1);
  });

  it('ignores # comment lines in the denylist', () => {
    writeFileSync(path.join(repo, 'c.md'), 'a comment line, ignored\n');
    git(repo, 'add', '.');
    expect(run(['tree', '--denylist', denylist], repo).status).toBe(0);
  });

  it('supports re: lines for word-boundary patterns', () => {
    const reList = path.join(work, 're.txt');
    writeFileSync(reList, 're:\\bkoala\\b\n');
    writeFileSync(path.join(repo, 'a.md'), 'koalaesque is fine\n');
    git(repo, 'add', '.');
    expect(run(['tree', '--denylist', reList], repo).status).toBe(0);
    writeFileSync(path.join(repo, 'a.md'), 'a Koala is not\n');
    expect(run(['tree', '--denylist', reList], repo).status).toBe(1);
  });

  it('reads ZG_DENYLIST_FILE, then ZG_DENYLIST, with --denylist taking precedence', () => {
    writeFileSync(path.join(repo, 'x.md'), `${TERM}\n`);
    git(repo, 'add', '.');
    const cleanList = path.join(work, 'clean.txt');
    writeFileSync(cleanList, 'nothingmatchesthis\n');
    expect(run(['tree'], repo, { ZG_DENYLIST_FILE: denylist }).status).toBe(1);
    expect(run(['tree'], repo, { ZG_DENYLIST: TERM }).status).toBe(1);
    expect(run(['tree'], repo, { ZG_DENYLIST_FILE: cleanList, ZG_DENYLIST: TERM }).status).toBe(0);
    expect(run(['tree', '--denylist', cleanList], repo, { ZG_DENYLIST_FILE: denylist }).status).toBe(0);
  });

  it('scans .map and .d.ts files in dir mode', () => {
    const pkg = path.join(work, 'package', 'dist');
    mkdirSync(pkg, { recursive: true });
    writeFileSync(path.join(pkg, 'index.js'), 'export {};\n');
    writeFileSync(path.join(pkg, 'index.d.ts'), 'export {};\n');
    expect(run(['dir', path.join(work, 'package'), '--denylist', denylist], repo).status).toBe(0);

    writeFileSync(path.join(pkg, 'index.js.map'), `{"sourcesContent":["// ${TERM}"]}`);
    const r = run(['dir', path.join(work, 'package'), '--denylist', denylist], repo);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(`dist${path.sep}index.js.map:1  pattern #2`);
    expect(r.stdout).not.toContain(TERM);

    rmSync(path.join(pkg, 'index.js.map'));
    writeFileSync(path.join(pkg, 'index.d.ts'), `/** @example ${OTHER_TERM} */\n`);
    expect(run(['dir', path.join(work, 'package'), '--denylist', denylist], repo).status).toBe(1);
  });

  it('finds terms in earlier commits, commit messages and ref names in history mode', () => {
    expect(run(['history', '--denylist', denylist], repo).status).toBe(0);

    writeFileSync(path.join(repo, 'old.md'), `${TERM}\n`);
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'add file');
    git(repo, 'rm', '-q', 'old.md');
    git(repo, 'commit', '-q', '-m', 'remove file');
    // Clean tree, dirty history.
    expect(run(['tree', '--denylist', denylist], repo).status).toBe(0);
    const r = run(['history', '--denylist', denylist], repo);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/[0-9a-f]{12}:old\.md {2}pattern #2/);
    expect(r.stdout).not.toContain(TERM);

    const fresh = path.join(work, 'fresh');
    mkdirSync(fresh);
    git(fresh, 'init', '-q', '-b', 'main');
    git(fresh, 'config', 'user.email', 'test@example.com');
    git(fresh, 'config', 'user.name', 'Test');
    git(fresh, 'config', 'commit.gpgsign', 'false');
    git(fresh, 'commit', '-q', '--allow-empty', '-m', `mention ${OTHER_TERM}`);
    git(fresh, 'branch', `backup-${TERM}`);
    const h = run(['history', '--denylist', denylist], fresh);
    expect(h.status).toBe(1);
    expect(h.stdout).toMatch(/[0-9a-f]{12}:message {2}pattern #4/);
    expect(h.stdout).toMatch(/^ref \[redacted [0-9a-f]{8}\] {2}pattern #2$/m);
    expect(h.stdout + h.stderr).not.toContain(TERM);
    expect(h.stdout + h.stderr).not.toContain(OTHER_TERM);
  });

  it('scans PR and issue text through gh in github mode', () => {
    const fakeGh = path.join(work, 'fake-gh.mjs');
    const pages: Record<string, unknown> = {
      'issues?state=all&per_page=100': [
        [
          { number: 1, title: 'Clean title', body: 'clean', pull_request: {} },
          { number: 2, title: 'Issue', body: `body with\n${TERM}` },
        ],
      ],
      'pulls/1/reviews?per_page=100': [[{ id: 11, body: '' }]],
      'issues/comments?per_page=100': [[{ id: 21, issue_url: 'https://x/issues/1', body: OTHER_TERM }]],
      'pulls/comments?per_page=100': [[]],
      'releases?per_page=100': [[]],
    };
    writeFileSync(
      fakeGh,
      `#!/usr/bin/env node
const pages = ${JSON.stringify(pages)};
const endpoint = process.argv[process.argv.length - 1].replace(/^repos\\/[^/]+\\/[^/]+\\//, '');
if (!(endpoint in pages)) { process.stderr.write('unexpected ' + endpoint); process.exit(1); }
process.stdout.write(JSON.stringify(pages[endpoint]));
`
    );
    chmodSync(fakeGh, 0o755);
    const r = run(['github', '--repo', 'acme/widgets', '--denylist', denylist], repo, { ZG_GH_BIN: fakeGh });
    expect(r.stderr).not.toContain('unexpected');
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('issue#2 body:2  pattern #2');
    expect(r.stdout).toContain('#1 comment 21:1  pattern #4');
    expect(r.stdout).not.toContain('pr#1');
    expect(r.stdout + r.stderr).not.toContain(TERM);
    expect(r.stdout + r.stderr).not.toContain(OTHER_TERM);
  });
});
