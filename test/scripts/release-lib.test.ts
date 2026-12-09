import { describe, expect, it } from 'vitest';

import {
  changelogHasVersion,
  checkPublishable,
  nextVersion,
  rollChangelog,
  type PublishableInput,
} from '../../scripts/release-lib.mjs';

describe('nextVersion', () => {
  it.each([
    ['0.1.0', 'patch', '0.1.1'],
    ['0.1.9', 'minor', '0.2.0'],
    ['0.9.3', 'major', '1.0.0'],
    ['1.2.3', '1.10.0', '1.10.0'],
  ])('%s + %s = %s', (current, bump, expected) => {
    expect(nextVersion(current, bump)).toBe(expected);
  });

  it.each(['1.2', '01.2.3', '1.2.3-rc.1', 'v1.2.3'])('rejects the current version %s', (current) => {
    expect(() => nextVersion(current, 'patch')).toThrow(/current version .* is not a stable X\.Y\.Z/);
  });

  it('rejects an unknown bump', () => {
    expect(() => nextVersion('0.1.0', 'tiny')).toThrow(/not patch, minor, major or an X\.Y\.Z/);
  });

  it('rejects a prerelease bump', () => {
    expect(() => nextVersion('0.1.0', '0.2.0-rc.1')).toThrow(/prerelease/);
  });

  it.each(['0.1.0', '0.0.9'])('rejects an explicit version %s that is not greater', (bump) => {
    expect(() => nextVersion('0.1.0', bump)).toThrow(/not greater than the current version 0\.1\.0/);
  });
});

describe('changelogHasVersion', () => {
  it.each([
    ['## 0.1.0', true],
    ['## 0.1.0 — 2026-10-29', true],
    ['## 0.1.0  ', true],
    ['## 0.1.01', false],
    ['### 0.1.0', false],
    ['Text mentioning 0.1.0', false],
  ])('%j → %s', (line, expected) => {
    expect(changelogHasVersion(`# Changelog\n\n${line}\n`, '0.1.0')).toBe(expected);
  });
});

describe('rollChangelog', () => {
  const base = '# Changelog\n\n## Unreleased\n\n- Add accounts export\n\n## 0.1.0 — 2026-10-29\n\n- First\n';

  it('moves the Unreleased content under a dated version heading', () => {
    expect(rollChangelog(base, '0.1.1', '2026-12-09')).toBe(
      '# Changelog\n\n## Unreleased\n\n## 0.1.1 — 2026-12-09\n\n- Add accounts export\n\n## 0.1.0 — 2026-10-29\n\n- First\n'
    );
  });

  it('works when Unreleased is the last section', () => {
    expect(rollChangelog('## Unreleased\n\n- Fix region_code filter\n', '0.0.2', '2026-12-09')).toBe(
      '## Unreleased\n\n## 0.0.2 — 2026-12-09\n\n- Fix region_code filter\n'
    );
  });

  it('rejects an empty Unreleased section', () => {
    expect(() => rollChangelog('## Unreleased\n\n  \n## 0.1.0\n', '0.1.1', '2026-12-09')).toThrow(
      /no content under "## Unreleased"/
    );
  });

  it.each([
    ['# Changelog\n', 0],
    ['## Unreleased\n- a\n## Unreleased\n- b\n', 2],
  ])('rejects %j (%i Unreleased headings)', (text, count) => {
    expect(() => rollChangelog(text, '0.1.1', '2026-12-09')).toThrow(`(found ${count})`);
  });

  it('rejects a version that already has a heading', () => {
    expect(() => rollChangelog(base, '0.1.0', '2026-12-09')).toThrow(/already has a "## 0\.1\.0" heading/);
  });

  it('rejects a malformed date or version', () => {
    expect(() => rollChangelog(base, '0.1.1', '9 Dec 2026')).toThrow(/not YYYY-MM-DD/);
    expect(() => rollChangelog(base, '0.1.1-rc.1', '2026-12-09')).toThrow(/not a stable X\.Y\.Z/);
  });
});

describe('checkPublishable', () => {
  const TREE = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
  const good: PublishableInput = {
    version: '0.1.0',
    tag: { type: 'tag', tree: TREE },
    headTree: TREE,
    pkgVersion: '0.1.0',
    lockVersion: '0.1.0',
    lockRootVersion: '0.1.0',
    changelog: '## Unreleased\n\n## 0.1.0 — 2026-10-29\n\n- First\n',
    publishedVersions: [],
  };

  it('passes a consistent, unpublished, annotated release', () => {
    expect(checkPublishable(good)).toEqual([]);
  });

  // Files that agree with `version`, so only the version check itself fails.
  const consistent = (version: string): Partial<PublishableInput> => ({
    version,
    pkgVersion: version,
    lockVersion: version,
    lockRootVersion: version,
    changelog: `## ${version}\n`,
  });

  it.each<[string, Partial<PublishableInput>, RegExp]>([
    ['prerelease', consistent('0.1.0-rc.1'), /prerelease part/],
    ['malformed version', consistent('latest'), /"latest" is not a stable X\.Y\.Z/],
    ['missing tag', { tag: { type: null, tree: null } }, /tag v0\.1\.0 does not exist/],
    ['lightweight tag', { tag: { type: 'commit', tree: TREE } }, /not an annotated tag .* commit/],
    [
      'tree mismatch',
      { headTree: 'ffffffffffffffffffffffffffffffffffffffff' },
      /tree of v0\.1\.0 \(a1b2c3d\) differs .*\(fffffff\)/,
    ],
    ['package.json', { pkgVersion: '0.0.9' }, /package\.json version is 0\.0\.9, expected 0\.1\.0/],
    ['lockfile', { lockVersion: '0.0.9' }, /package-lock\.json version is 0\.0\.9/],
    ['lockfile root', { lockRootVersion: undefined }, /packages\[""\]\.version is missing/],
    ['changelog', { changelog: '## Unreleased\n' }, /CHANGELOG\.md has no "## 0\.1\.0" heading/],
    ['already published', { publishedVersions: ['0.0.1', '0.1.0'] }, /already published/],
  ])('reports %s', (_name, override, message) => {
    const failures = checkPublishable({ ...good, ...override });
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatch(message);
  });

  it('reports every failure at once', () => {
    const failures = checkPublishable({
      ...good,
      tag: { type: 'commit', tree: 'b'.repeat(40) },
      lockVersion: '0.0.9',
      publishedVersions: ['0.1.0'],
    });
    expect(failures).toHaveLength(4);
  });
});
