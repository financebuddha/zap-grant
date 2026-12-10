/**
 * Pure release logic (specs/open-source-readiness, Requirement 6).
 *
 * No I/O, no process access: every function takes plain values and returns
 * plain values or throws an Error naming the problem. `release.mjs` and
 * `publish-checks.mjs` are the shells that read Git, files and the registry
 * and pass the results in. Types live in `release-lib.d.mts`.
 */

const STABLE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const PRERELEASE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-[0-9A-Za-z.-]+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const UNRELEASED = '## Unreleased';

function parseStable(version, label) {
  const m = STABLE.exec(String(version));
  if (!m) throw new Error(`${label} "${version}" is not a stable X.Y.Z version`);
  return m.slice(1, 4).map(Number);
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

/**
 * The version after `current` for a bump of `patch`, `minor`, `major`, or an
 * explicit `X.Y.Z` that must be greater than `current`.
 */
export function nextVersion(current, bump) {
  const [major, minor, patch] = parseStable(current, 'current version');
  if (bump === 'patch') return `${major}.${minor}.${patch + 1}`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  if (bump === 'major') return `${major + 1}.0.0`;
  if (PRERELEASE.test(String(bump))) {
    throw new Error(`bump "${bump}" is a prerelease; prereleases are not supported yet`);
  }
  if (!STABLE.test(String(bump))) {
    throw new Error(`bump "${bump}" is not patch, minor, major or an X.Y.Z version`);
  }
  if (compare(parseStable(bump, 'bump'), [major, minor, patch]) <= 0) {
    throw new Error(`bump ${bump} is not greater than the current version ${current}`);
  }
  return bump;
}

function isHeading(line) {
  return /^## /.test(line);
}

/** True when the changelog has a `## V` or `## V — <date>` heading. */
export function changelogHasVersion(text, version) {
  return String(text)
    .split('\n')
    .map((line) => line.trimEnd())
    .some((line) => line === `## ${version}` || line.startsWith(`## ${version} `));
}

/**
 * Moves the content under `## Unreleased` into a new `## V — date` section,
 * leaving an empty `## Unreleased` heading above it.
 */
export function rollChangelog(text, version, date) {
  parseStable(version, 'version');
  if (!DATE.test(String(date))) throw new Error(`date "${date}" is not YYYY-MM-DD`);
  const lines = String(text).split('\n');
  const starts = lines.flatMap((line, i) => (line.trimEnd() === UNRELEASED ? [i] : []));
  if (starts.length !== 1) {
    throw new Error(`CHANGELOG.md must have exactly one "${UNRELEASED}" heading (found ${starts.length})`);
  }
  if (changelogHasVersion(text, version)) {
    throw new Error(`CHANGELOG.md already has a "## ${version}" heading`);
  }
  const start = starts[0];
  let end = start + 1;
  while (end < lines.length && !isHeading(lines[end])) end++;
  if (!lines.slice(start + 1, end).some((line) => line.trim() !== '')) {
    throw new Error(`CHANGELOG.md has no content under "${UNRELEASED}"; nothing to release`);
  }
  const rolled = [...lines.slice(0, start + 1), '', `## ${version} — ${date}`, ...lines.slice(start + 1)];
  return rolled.join('\n');
}

function short(sha) {
  return sha ? String(sha).slice(0, 7) : 'none';
}

/** The highest stable `X.Y.Z` in `versions`, or null; prereleases and malformed entries are ignored. */
function highestStable(versions) {
  let best = null;
  for (const v of versions) {
    if (!STABLE.test(String(v))) continue;
    const parsed = parseStable(v, 'published version');
    if (best === null || compare(parsed, best.parsed) > 0) best = { version: String(v), parsed };
  }
  return best;
}

/**
 * Whether the checked-out `main` commit should be released (Requirement 6.4,
 * 6.5, 6.19, 6.20).
 *
 * An already-published version means nothing to release: `release` is false
 * with no failures, and a warning when it has no `vV` tag. Otherwise every
 * failed check adds a message, and `release` is true only when there are none.
 */
export function decideRelease(input) {
  const { pkgVersion, lockVersion, lockRootVersion, changelog, publishedVersions, tagCommit, headCommit } =
    input;
  const version = String(pkgVersion ?? '');
  if (publishedVersions.includes(version)) {
    const warnings =
      tagCommit === null
        ? [
            `${version} is published but has no tag v${version}; re-run the failed jobs of the publish run ` +
              `that published ${version} to create the tag and the GitHub Release`,
          ]
        : [];
    return {
      release: false,
      version,
      failures: [],
      warnings,
      reason: `${version} is already published; nothing to release`,
    };
  }
  const failures = [];
  if (PRERELEASE.test(version)) {
    failures.push(`version ${version} has a prerelease part; prereleases are not published yet`);
  } else if (!STABLE.test(version)) {
    failures.push(`package.json version "${version}" is not a stable X.Y.Z version`);
  } else {
    const highest = highestStable(publishedVersions);
    if (highest !== null && compare(parseStable(version, 'version'), highest.parsed) <= 0) {
      failures.push(
        `version ${version} is not greater than the highest published version ${highest.version}; ` +
          `npm "latest" and the GitHub Release marked Latest must not move backwards`
      );
    }
  }
  for (const [label, value] of [
    ['package-lock.json version', lockVersion],
    ['package-lock.json packages[""].version', lockRootVersion],
  ]) {
    if (value !== version) failures.push(`${label} is ${value ?? 'missing'}, expected ${version}`);
  }
  if (!changelogHasVersion(changelog, version)) {
    failures.push(`CHANGELOG.md has no "## ${version}" heading`);
  }
  if (tagCommit !== null && tagCommit !== headCommit) {
    failures.push(
      `tag v${version} already points to ${short(tagCommit)}, not to this commit (${short(headCommit)})`
    );
  }
  return failures.length === 0
    ? { release: true, version, failures, warnings: [], reason: `${version} is not published yet` }
    : { release: false, version, failures, warnings: [], reason: `${failures.length} check(s) failed` };
}
