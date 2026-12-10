#!/usr/bin/env node
/**
 * Extracts the README's Quickstart code (sections 1–6) into
 * test/readme/quickstart.ts, so `npm run typecheck` proves the documented
 * quickstart compiles against the current source (specs/open-source-readiness
 * task 6.2). The generated file is typechecked, never executed.
 *
 *   node scripts/readme-quickstart.mjs           regenerate the file
 *   node scripts/readme-quickstart.mjs --check   exit 1 if the file is out of date
 *
 * Every ```ts block between "## Quickstart" and "### 7." goes, in order, into
 * one async function body so later blocks can use names earlier ones declare
 * (as a reader following the steps would). Imports are hoisted and merged.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const README = path.join(root, 'README.md');
const OUT = path.join(root, 'test', 'readme', 'quickstart.ts');

// Names the README's snippets use without defining: the reader's own values.
const PRELUDE = `declare const userId: string;
declare const orgId: string;
declare const roleId: string;
declare const departmentId: string;
declare const moduleId: string;
declare const db: { query(sql: string, params?: unknown[]): Promise<unknown> };
declare const guard: unknown;
declare const app: {
  post(
    path: string,
    guard: unknown,
    handler: (
      req: { body: Parameters<typeof assignRole>[1] },
      res: { status(code: number): { json(body: unknown): void } }
    ) => Promise<void>
  ): void;
};
declare function fetchFromYourIdentityProvider(orgId: string): Promise<{ id: string; email: string; name: string }[]>;
declare const allEndpointKeys: string[];
declare const allProtectedTableNames: string[];`;

export function buildQuickstartModule(readme) {
  const start = readme.indexOf('\n## Quickstart');
  const end = readme.indexOf('\n### 7.', start);
  if (start < 0 || end < 0) throw new Error('README.md: could not find "## Quickstart" through "### 7."');
  const section = readme.slice(start, end);
  const blocks = [...section.matchAll(/```ts\n([\s\S]*?)```/g)].map((m) => m[1]);
  if (blocks.length === 0) throw new Error('README.md: no ```ts blocks in the Quickstart');

  /** module specifier -> Set of imported names (named imports only, which is all the README uses). */
  const imports = new Map();
  const bodies = blocks.map((block, i) => {
    const kept = [];
    for (const line of block.split('\n')) {
      const m = /^import \{([^}]*)\} from '([^']+)';$/.exec(line.trim());
      if (m) {
        const names = imports.get(m[2]) ?? new Set();
        for (const n of m[1].split(',')) if (n.trim()) names.add(n.trim());
        imports.set(m[2], names);
      } else kept.push(line);
    }
    const body = kept
      .join('\n')
      .trim()
      .split('\n')
      .map((l) => (l ? `  ${l}` : l))
      .join('\n');
    return `  // --- README Quickstart block ${i + 1}\n${body}`;
  });

  const importLines = [...imports]
    .map(([from, names]) => `import { ${[...names].join(', ')} } from '${from}';`)
    .join('\n');

  return `/* eslint-disable */
// GENERATED from README.md (Quickstart, sections 1–6) by scripts/readme-quickstart.mjs. Do not edit by hand:
// change the README, then run \`node scripts/readme-quickstart.mjs\`. Typechecked by \`npm run typecheck\`; never run.
${importLines}

${PRELUDE}

export async function quickstart(): Promise<void> {
${bodies.join('\n\n')}
}
`;
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  const generated = buildQuickstartModule(readFileSync(README, 'utf8'));
  if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = readFileSync(OUT, 'utf8');
    } catch {
      // missing counts as out of date
    }
    if (current !== generated) {
      process.stderr.write(
        'test/readme/quickstart.ts is out of date with README.md; run `node scripts/readme-quickstart.mjs`\n'
      );
      process.exitCode = 1;
    }
  } else {
    writeFileSync(OUT, generated);
    process.stdout.write(`wrote ${path.relative(root, OUT)}\n`);
  }
}
