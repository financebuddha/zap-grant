import { describe, expect, it } from 'vitest';

import {
  changelogHasVersion,
  checkPublishable,
  decideRelease,
  nextVersion,
  rollChangelog,
  type PublishableInput,
  type ReleaseInput,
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

describe('decideRelease', () => {
  const HEAD = 'c0ffee0000000000000000000000000000000001';
  const OTHER = 'decaf00000000000000000000000000000000002';
  const ready: ReleaseInput = {
    pkgVersion: '0.1.1',
    lockVersion: '0.1.1',
    lockRootVersion: '0.1.1',
    changelog: '## Unreleased\n\n## 0.1.1 — 2026-12-09\n\n- Add region_code filter\n',
    publishedVersions: ['0.0.9'],
    tagCommit: null,
    headCommit: HEAD,
  };

  // Files that agree with `version`, so only the version check itself can fail.
  const consistent = (version: string): Partial<ReleaseInput> => ({
    pkgVersion: version,
    lockVersion: version,
    lockRootVersion: version,
    changelog: `## ${version}\n`,
  });

  it('releases an unpublished, consistent version with no tag yet', () => {
    expect(decideRelease(ready)).toEqual({
      release: true,
      version: '0.1.1',
      failures: [],
      reason: '0.1.1 is not published yet',
    });
  });

  it('accepts a tag that already points to this commit (a re-run)', () => {
    expect(decideRelease({ ...ready, tagCommit: HEAD }).release).toBe(true);
  });

  it('reports nothing to release for a published version, whatever else is wrong', () => {
    const d = decideRelease({
      ...ready,
      publishedVersions: ['0.1.1'],
      lockVersion: '0.0.1',
      tagCommit: OTHER,
    });
    expect(d).toEqual({
      release: false,
      version: '0.1.1',
      failures: [],
      reason: '0.1.1 is already published; nothing to release',
    });
  });

  it.each<[string, Partial<ReleaseInput>, RegExp]>([
    ['prerelease', consistent('0.2.0-rc.1'), /0\.2\.0-rc\.1 has a prerelease part/],
    ['malformed version', consistent('next'), /package\.json version "next" is not a stable X\.Y\.Z/],
    ['lockfile version', { lockVersion: '0.1.0' }, /package-lock\.json version is 0\.1\.0, expected 0\.1\.1/],
    ['lockfile root', { lockRootVersion: undefined }, /packages\[""\]\.version is missing/],
    ['changelog', { changelog: '## Unreleased\n' }, /no "## 0\.1\.1" heading/],
    [
      'tag on another commit',
      { tagCommit: OTHER },
      /tag v0\.1\.1 already points to decaf00, not to this commit \(c0ffee0\)/,
    ],
  ])('refuses %s', (_name, override, message) => {
    const d = decideRelease({ ...ready, ...override });
    expect(d.release).toBe(false);
    expect(d.failures).toHaveLength(1);
    expect(d.failures[0]).toMatch(message);
    expect(d.reason).toBe('1 check(s) failed');
  });

  it('reports every failure at once', () => {
    const d = decideRelease({ ...ready, lockVersion: '0.1.0', changelog: '', tagCommit: OTHER });
    expect(d.release).toBe(false);
    expect(d.failures).toHaveLength(3);
  });

  it('treats a missing package.json version as malformed', () => {
    const d = decideRelease({ ...ready, pkgVersion: undefined });
    expect(d.release).toBe(false);
    expect(d.failures[0]).toMatch(/package\.json version "" is not a stable/);
  });
});
