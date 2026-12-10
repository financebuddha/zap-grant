import { describe, expect, it } from 'vitest';

import {
  changelogHasVersion,
  decideRelease,
  nextVersion,
  rollChangelog,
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

  const consistentReady = (version: string): ReleaseInput => ({ ...ready, ...consistent(version) });

  it('releases an unpublished, consistent version with no tag yet', () => {
    expect(decideRelease(ready)).toEqual({
      release: true,
      version: '0.1.1',
      failures: [],
      warnings: [],
      reason: '0.1.1 is not published yet',
    });
  });

  it('accepts a tag that already points to this commit (a re-run)', () => {
    expect(decideRelease({ ...ready, tagCommit: HEAD }).release).toBe(true);
  });

  it('reports nothing to release for a published version, whatever else is wrong', () => {
    const d = decideRelease({
      ...ready,
      publishedVersions: ['0.1.1', '0.2.0'],
      lockVersion: '0.0.1',
      tagCommit: OTHER,
    });
    expect(d).toEqual({
      release: false,
      version: '0.1.1',
      failures: [],
      warnings: [],
      reason: '0.1.1 is already published; nothing to release',
    });
  });

  it('warns, naming the missing tag, when a published version has no tag', () => {
    const d = decideRelease({ ...ready, publishedVersions: ['0.1.1'], tagCommit: null });
    expect(d.release).toBe(false);
    expect(d.failures).toEqual([]);
    expect(d.warnings).toHaveLength(1);
    expect(d.warnings[0]).toMatch(/^0\.1\.1 is published but has no tag v0\.1\.1; re-run the failed jobs/);
  });

  it('gives no warning for a published version whose tag is on this commit', () => {
    expect(decideRelease({ ...ready, publishedVersions: ['0.1.1'], tagCommit: HEAD }).warnings).toEqual([]);
  });

  it.each<[string, string[], string]>([
    ['a lower patch than published', ['0.1.0', '0.1.2'], '0.1.2'],
    ['a lower minor than published', ['0.2.0'], '0.2.0'],
    ['a lower major than published', ['1.0.0', '0.1.0'], '1.0.0'],
    ['below the highest, not the latest-listed', ['0.3.0', '0.1.0'], '0.3.0'],
  ])('refuses %s, naming the highest published version', (_name, published, highest) => {
    const d = decideRelease({ ...ready, publishedVersions: published });
    expect(d.release).toBe(false);
    expect(d.failures).toEqual([
      `version 0.1.1 is not greater than the highest published version ${highest}; ` +
        'npm "latest" and the GitHub Release marked Latest must not move backwards',
    ]);
  });

  it('compares numerically, not as text', () => {
    expect(decideRelease({ ...consistentReady('0.10.0'), publishedVersions: ['0.9.0'] }).release).toBe(true);
    expect(decideRelease({ ...consistentReady('0.9.1'), publishedVersions: ['0.10.0'] }).release).toBe(false);
  });

  it('ignores prereleases and malformed entries when finding the highest published version', () => {
    const d = decideRelease({ ...ready, publishedVersions: ['0.1.0', '0.2.0-rc.1', '9.9.9-beta', 'junk'] });
    expect(d.release).toBe(true);
  });

  it('releases the first version when nothing is published', () => {
    expect(decideRelease({ ...ready, publishedVersions: [] }).release).toBe(true);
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
