import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The package's public entry points (package.json `exports`), mapped to their source files. */
const ENTRY_POINTS: Record<string, string> = {
  'zap-grant': 'src/index.ts',
  'zap-grant/adapters/backends/pg': 'src/adapters/backends/pg.ts',
  'zap-grant/testing': 'src/testing/index.ts',
};

/** Every exported name (values and types) of each entry point, read with the TypeScript checker. */
function exportedNames(): Map<string, Set<string>> {
  const files = Object.values(ENTRY_POINTS).map((f) => path.join(root, f));
  const program = ts.createProgram(files, {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    baseUrl: root,
    paths: { '@/*': ['src/*'] },
    noEmit: true,
    skipLibCheck: true,
  });
  const checker = program.getTypeChecker();
  const result = new Map<string, Set<string>>();
  for (const [spec, file] of Object.entries(ENTRY_POINTS)) {
    const source = program.getSourceFile(path.join(root, file));
    const symbol = source && checker.getSymbolAtLocation(source);
    if (!symbol) throw new Error(`could not read exports of ${file}`);
    result.set(spec, new Set(checker.getExportsOfModule(symbol).map((s) => s.getName())));
  }
  return result;
}

/** Docs and code a consumer reads or copies: README, docs/, CONTRIBUTING, the example, and TSDoc in src/. */
function documentedFiles(): string[] {
  const out = execFileSync('git', ['ls-files', 'README.md', 'CONTRIBUTING.md', 'docs', 'examples', 'src'], {
    cwd: root,
    encoding: 'utf8',
  });
  return out.split('\n').filter((f) => /\.(md|ts|mjs)$/.test(f));
}

const IMPORT = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"](zap-grant[^'"]*)['"]/g;

describe('documented imports', () => {
  it('every `import { … } from "zap-grant…"` in docs, the example and TSDoc names a real export of that entry point', () => {
    const exports = exportedNames();
    const problems: string[] = [];
    let checked = 0;
    for (const file of documentedFiles()) {
      // TSDoc lines start with " * "; strip that so multi-line imports in comments parse too.
      const text = readFileSync(path.join(root, file), 'utf8').replace(/^\s*\*\s?/gm, '');
      for (const m of text.matchAll(IMPORT)) {
        const spec = m[2] ?? '';
        const names = exports.get(spec);
        if (!names) {
          problems.push(`${file}: '${spec}' is not a package entry point`);
          continue;
        }
        for (const raw of (m[1] ?? '').split(',')) {
          const name = raw
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)[0]
            ?.trim();
          if (!name) continue;
          checked++;
          if (!names.has(name)) problems.push(`${file}: '${name}' is not exported from '${spec}'`);
        }
      }
    }
    expect(problems).toEqual([]);
    expect(checked).toBeGreaterThan(50);
  });
});
