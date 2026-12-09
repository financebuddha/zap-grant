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

/**
 * Every reason the given state must not be published, one message per failed
 * check. An empty array means it is publishable.
 */
export function checkPublishable(input) {
  const { version, tag, headTree, pkgVersion, lockVersion, lockRootVersion, changelog, publishedVersions } =
    input;
  const failures = [];
  const tagName = `v${version}`;

  if (PRERELEASE.test(String(version))) {
    failures.push(`version ${version} has a prerelease part; prereleases are not published yet`);
  } else if (!STABLE.test(String(version))) {
    failures.push(`version "${version}" is not a stable X.Y.Z version`);
  }

  if (tag.type === null) {
    failures.push(`tag ${tagName} does not exist`);
  } else if (tag.type !== 'tag') {
    failures.push(
      `tag ${tagName} is not an annotated tag (it points straight at a ${tag.type}); use git tag -a`
    );
  }
  if (tag.type !== null && tag.tree !== headTree) {
    failures.push(
      `tree of ${tagName} (${short(tag.tree)}) differs from the checked-out staging commit's tree (${short(headTree)})`
    );
  }

  for (const [label, value] of [
    ['package.json version', pkgVersion],
    ['package-lock.json version', lockVersion],
    ['package-lock.json packages[""].version', lockRootVersion],
  ]) {
    if (value !== version) failures.push(`${label} is ${value ?? 'missing'}, expected ${version}`);
  }

  if (!changelogHasVersion(changelog, version)) {
    failures.push(`CHANGELOG.md has no "## ${version}" heading`);
  }

  if (publishedVersions.includes(version)) {
    failures.push(`version ${version} is already published on the registry`);
  }

  return failures;
}

/**
 * Whether the checked-out `main` commit should be released (Requirement 6.4, 6.5).
 *
 * An already-published version means nothing to release: `release` is false
 * with no failures. Otherwise every failed check adds a message, and
 * `release` is true only when there are none.
 */
export function decideRelease(input) {
  const { pkgVersion, lockVersion, lockRootVersion, changelog, publishedVersions, tagCommit, headCommit } =
    input;
  const version = String(pkgVersion ?? '');
  if (publishedVersions.includes(version)) {
    return {
      release: false,
      version,
      failures: [],
      reason: `${version} is already published; nothing to release`,
    };
  }
  const failures = [];
  if (PRERELEASE.test(version)) {
    failures.push(`version ${version} has a prerelease part; prereleases are not published yet`);
  } else if (!STABLE.test(version)) {
    failures.push(`package.json version "${version}" is not a stable X.Y.Z version`);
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
    ? { release: true, version, failures, reason: `${version} is not published yet` }
    : { release: false, version, failures, reason: `${failures.length} check(s) failed` };
}
