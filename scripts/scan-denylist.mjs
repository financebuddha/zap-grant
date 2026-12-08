#!/usr/bin/env node
/**
 * Denylist scanner (specs/open-source-readiness, Requirements 1 and 2).
 *
 * Looks for terms that must never appear in the public repository: names from
 * the systems that consume this library. The list of terms (the denylist) is
 * never committed. It is supplied at run time, first found wins:
 *
 *   --denylist <path>      a file
 *   $ZG_DENYLIST_FILE      a file
 *   $ZG_DENYLIST           the file's contents (how CI passes the secret)
 *
 * Denylist format: one pattern per line, matched case-insensitively. Blank
 * lines and lines starting with `#` are ignored. A plain line matches as a
 * literal substring. A line starting with `re:` is a regular expression, for
 * terms that need word boundaries (e.g. `re:\bterm\b`).
 *
 * Usage:
 *   node scripts/scan-denylist.mjs tree             every file in `git ls-files`
 *   node scripts/scan-denylist.mjs dir <path>       every file under <path> (.map/.d.ts included)
 *   node scripts/scan-denylist.mjs history          every commit message and diff on every ref, plus ref names
 *   node scripts/scan-denylist.mjs github [--repo owner/name]
 *                                                   PR/issue titles, bodies, comments and reviews via `gh api`
 *
 * A hit is printed as `<location>  pattern #N`, where N is the line number in
 * the denylist. The matched text is never printed: CI logs on a public repo
 * are public, so echoing a hit would leak it. Run locally to see the term.
 *
 * Exit codes: 0 clean, 1 at least one hit, 2 usage error (including no denylist).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, lstatSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const NO_DENYLIST = 'no denylist supplied (use --denylist, ZG_DENYLIST_FILE or ZG_DENYLIST)';
const USAGE =
  'usage: scan-denylist.mjs <tree | dir <path> | history | github [--repo owner/name]> [--denylist <path>]';
const COMMIT_MARKER = '\u0000zgscan-commit ';
const COMMIT_FORMAT = '--format=%x00zgscan-commit %H%n%B';

class UsageError extends Error {}

/** Parses denylist text into `{ index, test }` entries; `index` is the 1-based line number. */
export function parseDenylist(text) {
  const patterns = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    if (line.startsWith('re:')) {
      let regex;
      try {
        regex = new RegExp(line.slice(3), 'i');
      } catch {
        // The pattern itself is not printed; it may be a denylisted term.
        throw new UsageError(`denylist line ${i + 1} is not a valid regular expression`);
      }
      patterns.push({ index: i + 1, test: (s) => regex.test(s) });
    } else {
      const needle = line.toLowerCase();
      patterns.push({ index: i + 1, test: (s) => s.toLowerCase().includes(needle) });
    }
  });
  return patterns;
}

function loadDenylist(flagPath, env) {
  let text;
  if (flagPath) text = readFileSync(flagPath, 'utf8');
  else if (env.ZG_DENYLIST_FILE) text = readFileSync(env.ZG_DENYLIST_FILE, 'utf8');
  else if (env.ZG_DENYLIST) text = env.ZG_DENYLIST;
  else throw new UsageError(NO_DENYLIST);
  const patterns = parseDenylist(text);
  // An empty list would make every scan pass, e.g. when a CI secret is unset.
  if (patterns.length === 0) throw new UsageError(`${NO_DENYLIST}: the denylist has no patterns`);
  return patterns;
}

/**
 * Returns `label` unchanged, or a redacted stand-in when the label itself (a
 * file path or ref name) contains a denylisted term, so locations never leak.
 * The short hash lets a maintainer tell redacted locations apart.
 */
function safeLabel(label, patterns) {
  if (!patterns.some((p) => p.test(label))) return label;
  return `[redacted ${createHash('sha256').update(label).digest('hex').slice(0, 8)}]`;
}

/** Scans `text` line by line; calls `report(line, patternIndex)` once per matching pattern per line. */
function scanText(text, patterns, report) {
  const lines = text.split('\n');
  lines.forEach((line, i) => {
    for (const p of patterns) if (p.test(line)) report(i + 1, p.index);
  });
}

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function scanFiles(files, displayRoot, patterns, hits) {
  for (const file of files) {
    let stat;
    try {
      stat = lstatSync(file);
    } catch {
      continue; // tracked but deleted in the working tree
    }
    if (!stat.isFile()) continue;
    const rawRel = path.relative(displayRoot, file) || file;
    const rel = safeLabel(rawRel, patterns);
    // Path names can leak too.
    for (const p of patterns) if (p.test(rawRel)) hits.push(`${rel}  pattern #${p.index} (path)`);
    scanText(readFileSync(file, 'latin1'), patterns, (line, idx) =>
      hits.push(`${rel}:${line}  pattern #${idx}`)
    );
  }
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1024 * 1024 * 1024 });
  if (r.status !== 0) throw new UsageError(`git ${args[0]} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

function scanTree(cwd, patterns, hits) {
  const root = git(['rev-parse', '--show-toplevel'], cwd).trim();
  const files = git(['ls-files', '-z'], root).split('\0').filter(Boolean);
  scanFiles(
    files.map((f) => path.join(root, f)),
    root,
    patterns,
    hits
  );
}

async function scanHistory(cwd, patterns, hits) {
  for (const ref of git(['for-each-ref', '--format=%(refname)'], cwd).split('\n').filter(Boolean)) {
    for (const p of patterns)
      if (p.test(ref)) hits.push(`ref ${safeLabel(ref, patterns)}  pattern #${p.index}`);
  }
  // Annotated tag messages are not part of `git log`.
  const tagText = git(['for-each-ref', '--format=%(refname)%00%(contents)%00', 'refs/tags'], cwd);
  const tagParts = tagText.split('\0');
  for (let i = 0; i + 1 < tagParts.length; i += 2) {
    const ref = safeLabel(tagParts[i].trim(), patterns);
    for (const p of patterns) if (p.test(tagParts[i + 1])) hits.push(`tag ${ref}  pattern #${p.index}`);
  }

  const seen = new Set();
  const child = spawn('git', ['log', '--all', '-p', '--no-color', '--no-ext-diff', COMMIT_FORMAT], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d));
  let commit = '';
  let where = 'message';
  const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
  for await (const line of rl) {
    if (line.startsWith(COMMIT_MARKER)) {
      commit = line.slice(COMMIT_MARKER.length, COMMIT_MARKER.length + 12);
      where = 'message';
      continue;
    }
    const diffHeader = /^diff --git a\/(.*) b\/(.*)$/.exec(line);
    if (diffHeader) where = safeLabel(diffHeader[2], patterns);
    for (const p of patterns) {
      if (!p.test(line)) continue;
      const key = `${commit}:${where}  pattern #${p.index}`;
      if (!seen.has(key)) {
        seen.add(key);
        hits.push(key);
      }
    }
  }
  const code = await new Promise((resolve) => child.on('close', resolve));
  if (code !== 0) throw new UsageError(`git log failed: ${stderr.trim()}`);
}

function ghJson(args, env) {
  const bin = env.ZG_GH_BIN || 'gh';
  const r = spawnSync(bin, args, { encoding: 'utf8', env, maxBuffer: 1024 * 1024 * 1024 });
  if (r.error) throw new UsageError(`${bin} could not be run: ${r.error.message}`);
  if (r.status !== 0) throw new UsageError(`${bin} ${args.slice(0, 2).join(' ')} failed: ${r.stderr.trim()}`);
  // `gh api --paginate --slurp` returns an array of pages.
  const parsed = JSON.parse(r.stdout || '[]');
  return Array.isArray(parsed) ? parsed.flat() : [parsed];
}

function scanGithub(repoFlag, env, patterns, hits) {
  const repo =
    repoFlag || ghJson(['repo', 'view', '--json', 'nameWithOwner'], env).map((r) => r.nameWithOwner)[0] || '';
  if (!repo) throw new UsageError('could not resolve the GitHub repository; pass --repo owner/name');
  const api = (endpoint) => ghJson(['api', '--paginate', '--slurp', `repos/${repo}/${endpoint}`], env);
  const check = (label, text) => {
    if (typeof text !== 'string' || text === '') return;
    scanText(text, patterns, (line, idx) => hits.push(`${label}:${line}  pattern #${idx}`));
  };

  // The issues endpoint lists PRs too.
  const issues = api('issues?state=all&per_page=100');
  for (const it of issues) {
    const kind = it.pull_request ? 'pr' : 'issue';
    check(`${kind}#${it.number} title`, it.title);
    check(`${kind}#${it.number} body`, it.body);
    if (it.pull_request) {
      for (const review of api(`pulls/${it.number}/reviews?per_page=100`)) {
        check(`pr#${it.number} review ${review.id}`, review.body);
      }
    }
  }
  for (const c of api('issues/comments?per_page=100')) {
    const n = String(c.issue_url ?? '')
      .split('/')
      .pop();
    check(`#${n} comment ${c.id}`, c.body);
  }
  for (const c of api('pulls/comments?per_page=100')) {
    const n = String(c.pull_request_url ?? '')
      .split('/')
      .pop();
    check(`pr#${n} review-comment ${c.id}`, c.body);
  }
  for (const rel of api('releases?per_page=100')) {
    check(`release ${rel.id} name`, rel.name);
    check(`release ${rel.id} body`, rel.body);
  }
}

function parseArgs(argv) {
  const opts = { mode: undefined, target: undefined, denylist: undefined, repo: undefined };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--denylist' || a === '--repo') {
      const v = argv[++i];
      if (!v) throw new UsageError(`${a} needs a value\n${USAGE}`);
      opts[a.slice(2)] = v;
    } else rest.push(a);
  }
  [opts.mode, opts.target] = rest;
  if (!['tree', 'dir', 'history', 'github'].includes(opts.mode)) throw new UsageError(USAGE);
  if (opts.mode === 'dir' && !opts.target) throw new UsageError(`dir mode needs a path\n${USAGE}`);
  return opts;
}

/** Runs the scanner; returns the exit code and writes to the given streams. */
export async function main(argv, { env = process.env, cwd = process.cwd(), stdout, stderr } = {}) {
  const out = stdout ?? process.stdout;
  const err = stderr ?? process.stderr;
  try {
    const opts = parseArgs(argv);
    const patterns = loadDenylist(opts.denylist, env);
    const hits = [];
    if (opts.mode === 'tree') scanTree(cwd, patterns, hits);
    else if (opts.mode === 'dir') {
      const dir = path.resolve(cwd, opts.target);
      scanFiles(walk(dir), dir, patterns, hits);
    } else if (opts.mode === 'history') await scanHistory(cwd, patterns, hits);
    else scanGithub(opts.repo, env, patterns, hits);

    for (const h of hits) out.write(`${h}\n`);
    if (hits.length > 0) {
      err.write(`denylist scan (${opts.mode}): ${hits.length} hit(s)\n`);
      return 1;
    }
    out.write(`denylist scan (${opts.mode}): clean (${patterns.length} patterns)\n`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) {
      err.write(`${e.message}\n`);
      return 2;
    }
    if (e && e.code === 'ENOENT') {
      err.write(`file not found: ${e.path}\n`);
      return 2;
    }
    throw e;
  }
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exitCode = await main(process.argv.slice(2));
}
