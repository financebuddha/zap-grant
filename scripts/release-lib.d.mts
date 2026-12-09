/** Types for `release-lib.mjs` (specs/open-source-readiness, Requirement 6). */

/** `patch`, `minor`, `major`, or an explicit stable `X.Y.Z` version. */
export type Bump = 'patch' | 'minor' | 'major' | (string & {});

/**
 * The version after `current`.
 *
 * @throws Error if `current` is not a stable `X.Y.Z`, the bump is malformed or a
 *   prerelease, or an explicit version is not greater than `current`.
 * @example nextVersion('0.1.0', 'minor') // '0.2.0'
 */
export function nextVersion(current: string, bump: Bump): string;

/**
 * True when the changelog has a `## V` or `## V — <date>` heading.
 *
 * @example changelogHasVersion('## 0.1.0 — 2026-10-29', '0.1.0') // true
 */
export function changelogHasVersion(text: string, version: string): boolean;

/**
 * Moves the content under `## Unreleased` into a new `## V — date` section.
 *
 * @throws Error if there is not exactly one `## Unreleased` heading, it has no
 *   content, `V` already has a heading, or `version` / `date` is malformed.
 * @example rollChangelog('## Unreleased\n\n- Fix\n', '0.1.1', '2026-12-09')
 */
export function rollChangelog(text: string, version: string, date: string): string;

export interface ReleaseInput {
  /** `package.json` version, the version to release. */
  pkgVersion: string | undefined;
  lockVersion: string | undefined;
  lockRootVersion: string | undefined;
  changelog: string;
  /** Versions already on the registry; empty when the package is not published. */
  publishedVersions: readonly string[];
  /** Commit the tag `v<pkgVersion>` points to, or null when there is no such tag. */
  tagCommit: string | null;
  /** The checked-out commit. */
  headCommit: string;
}

export interface ReleaseDecision {
  /** True only when the version is unpublished and every check passed. */
  release: boolean;
  version: string;
  /** One message per failed check; empty when released or already published. */
  failures: string[];
  /**
   * Problems that do not block the decision. Today only one: the version is
   * already published but has no `vV` tag (a release job that failed after the
   * publish).
   */
  warnings: string[];
  reason: string;
}

/**
 * Whether the checked-out `main` commit should be released. An already-published
 * version is "nothing to release" (`release: false`, no failures), checked
 * before anything else. Otherwise a version that is not greater than the
 * highest stable published version is refused (prereleases on the registry are
 * ignored), as is any file that disagrees with `package.json`.
 *
 * @example decideRelease({ pkgVersion: '0.1.1', ..., publishedVersions: ['0.1.0'] }).release // true
 */
export function decideRelease(input: ReleaseInput): ReleaseDecision;
