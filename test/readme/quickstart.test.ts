import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

describe('README quickstart', () => {
  // test/readme/quickstart.ts is typechecked by `npm run typecheck`; this test makes sure it still matches the README.
  it('test/readme/quickstart.ts is regenerated from the current README.md', () => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'readme-quickstart.mjs'), '--check'], {
      encoding: 'utf8',
    });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
  });
});
