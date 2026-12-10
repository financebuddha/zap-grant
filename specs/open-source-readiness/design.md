# Open-source readiness: design

## Overview

The work happens in two places:

1. **On a branch (reviewable, reversible).** Scrub the tree using a denylist kept outside the repo, switch the
   license, fix the README and example, and add CI jobs that keep it clean. This lands as ordinary commits on
   `chore/open-source-readiness`, which is reviewed like any PR (Requirements 1, 3, 4, 5).
2. **On GitHub (irreversible, run once after approval).** Replace `main` with a single parentless commit of the
   reviewed tree. Then delete every other branch and tag, close open PRs, scrub PR text, and ask GitHub Support to
   purge PR refs (Requirement 2).

Rejected alternatives:

- **Rewrite history with `git filter-repo`.** This keeps per-commit history but needs every commit message and diff
  scanned and rewritten, and PR refs still keep the originals. The maintainer chose one squashed commit.
- **Publish from a fresh repository.** This is cleaner for PR refs, but loses the repo URL and stars. Not chosen
  (decision 2).
- **Commit the denylist encrypted or hashed.** A hashed list can't match substrings, and an encrypted one still
  shows that a list exists and how long it is. The list stays out of Git entirely (R1.2).

## Denylist and scanner (R1.1, R1.2, R1.4, R1.5, R2.1, R2.2)

**The denylist.** It is a plain-text file with one case-insensitive pattern per line (`#` comments allowed). It
covers the consumer's product name, database names, schema names, table and column names, DB role names, UI routes
and env-var names. The canonical copy lives outside the repo and is shared with maintainers privately. CI reads it
from the repository secret `ZG_DENYLIST`, which holds the file's contents.

**`scripts/scan-denylist.mjs`** is a dev-only script and is not published. It has no runtime dependencies.

```
node scripts/scan-denylist.mjs <mode> [--denylist <path>]
  modes:  tree            every file in `git ls-files`
          dir <path>      every file under <path> (used on an unpacked tarball, including .map/.d.ts)
          history         `git log -p --all` plus commit messages, over every ref
          github          PR/issue titles, bodies, review and issue comments via `gh api` (paginated)
  denylist source, first found wins: --denylist <path>, $ZG_DENYLIST_FILE, $ZG_DENYLIST (contents)
```

- It exits with code `2` and the message `no denylist supplied (use --denylist, ZG_DENYLIST_FILE or ZG_DENYLIST)`
  when none is given. It exits with `1` when anything matches, and `0` when the scan is clean.
- **It never prints the matched text.** CI logs on a public repo are public, so echoing a hit would leak it. A hit
  is reported as `path:line  pattern #N`, where N is the line number in the denylist. Run locally to see the term.
- `package-lock.json` is scanned too. A hit there means a dependency name, which is worth knowing about.

## Synthetic domain (R1.3, R1.6)

Every example and test uses one sales/CRM domain:

| Concept in examples | Synthetic name |
| --- | --- |
| Schema of the consuming app | `crm` |
| Business table that policies protect | `accounts` |
| Restricted column / constraint key | `region_code` (TS field key `regionCode`) |
| Per-user support table | `account_assignments(user_id, region_code)` |
| Group junction example | `user_teams` + `team_regions` |
| Constraint values | `'EMEA'`, `'APAC'`, `'NA'` |
| Masked sensitive column | `ssn` → `tax_id` |
| Module key in field-catalog examples | `accounts` |

The renames apply to `README.md`, `docs/`, TSDoc `@example` blocks in `src/` (which also feed `.d.ts` and source
maps) and `test/`. Test fixtures create these tables in a throwaway Postgres schema, so renaming them changes no
library behaviour. Both `npm test` and `npm run test:mapped` must stay green. No exported name, signature or default
changes, so this is not an API change.

## Removed rather than rewritten (R1.7)

| Path | Why |
| --- | --- |
| `specs/admin-ui-gaps/consumer-migration.md` | Rollout notes for one consumer |
| "After the library" section of `specs/user-row-policies/tasks.md` | Consumer rollout plan |
| `docs/Reference Branches.md` | Describes local checkpoint branches that the squash removes |
| Any other spec or doc whose scan hits can only be fixed by deleting the paragraph | Decided per file during the scrub |

Specs for library features stay. They are good context for contributors.

## License and package metadata (R3)

**Apache License 2.0.** This is the standard for fintech open source. FINOS, the Linux Foundation's financial-services
open-source foundation, uses it as its default license, and most bank- and payments-originated projects use it. It
beats MIT for a fintech owner because it grants an explicit patent license with patent-retaliation termination
(§3), does not grant trademark rights (§6), and has a defined `NOTICE` mechanism for attribution.

- `LICENSE`: the unmodified Apache-2.0 text. The old `LICENSE.md` is deleted.
- `NOTICE`: `zap-grant` / `Copyright 2026 Zap Private Limited` / `This product includes software developed at Zap
  Private Limited.`
- `package.json`: `"license": "Apache-2.0"`, remove `"private": true`, add `repository`, `homepage`, `bugs` and
  `author: "Zap Private Limited"`. Add `LICENSE` and `NOTICE` to `files` (npm includes `LICENSE` automatically, but
  not `NOTICE`).
- No per-file license headers. Apache-2.0 doesn't require them, and the `LICENSE` plus `NOTICE` pair is enough.
- `SECURITY.md`: a private vulnerability-reporting route (GitHub private advisories) and a supported-versions table.
  Security software from a fintech owner is expected to have one.
- `CONTRIBUTING.md`: remove the internal-only wording and require DCO sign-off (`git commit -s`). That gives
  provenance without a CLA. The owner can swap in a CLA later.
- `publish.yml`: keep the guard step, but change it to fail on a `private` flag or a non-SPDX license, so it still
  blocks an accidental regression.
- **Gate:** the PR description records the owner's approval (name, role, date). The license change is not merged without it (R3.3).

## README and install path (R4)

`README.md` is rewritten around what ships: the Postgres adapter, the functions-only API, row and column policies,
and migrations. MongoDB, in-memory, Express/Apollo adapters and the CLI are not mentioned anywhere.

Until the package is on npm, the documented install is from Git:

```
npm install github:financebuddha/zap-grant#v0.1.0
```

This works because `prepare` builds `dist` on a Git install. The README says plainly that npm publication is pending.

CI gets a new `install-smoke` job. Starting from a clean checkout and an empty temp project, it:
1. runs `npm ci && npm run build && npm pack`;
2. runs `npm install <tarball>`, then a `.mjs` that `import`s and a `.cjs` that `require`s `zap-grant` and
   `zap-grant/adapters/backends/pg`, checking that a few known exports are functions;
3. in a second empty project, runs `npm install git+file://$GITHUB_WORKSPACE#$GITHUB_SHA`, which exercises the
   documented Git install and its `prepare` build, and runs the same import checks.

## Example (R5)

`examples/basic-app/src/server.ts` drops `zap-grant/adapters/frameworks/express`. A middleware of about 15 lines in
the example calls `enforce(accessMap, publicFields, repository)` directly, maps `ForbiddenError` to 403, and stores
the returned `Scope` on `res.locals`. Routes use `scopeWhere` as they do now. The example's tables and seed data move
to the synthetic domain.

A new `example-smoke` CI job runs against a Postgres service:
1. `npm pack` at the repo root, then `npm install ../../zap-grant-*.tgz` in the example. This replaces `file:../..`
   for the test, so the example runs against exactly what would be published.
2. Run migrations and the seed, then start the server in the background and wait for `/health` (30 s timeout).
3. Make one request as a seeded user with access (expect 200 with only rows in their scope) and one as a user
   without access (expect 403). Any other status, a startup error, or a timeout fails the job, and the server log is
   printed.

The script lives in `examples/basic-app/scripts/smoke.mjs` so it can also be run locally.

## CI summary

| Job | Runs on | Proves |
| --- | --- | --- |
| `test` (existing) | every PR and push | lint, format, typecheck, build, both test configurations, `npm pack --dry-run` |
| `denylist` | push to `dev`, `staging` or `main`, and PRs from this repo (secrets aren't available to fork PRs) | `scan tree`, then `npm pack` + `scan dir` on the unpacked tarball |
| `install-smoke` | every PR and push | R4.3 |
| `example-smoke` | every PR and push | R5.2 |
| `verify`, `publish`, `release` (`publish.yml`) | push to `main` only | R6.1–R6.7 |
| `branch-source` (`branch-source.yml`) | every PR, including base changes | R6.15 |

## GitHub cleanup runbook (R2), run once after this branch is approved

Every step below needs the maintainer's explicit go-ahead at the time it runs (R2.6).

1. **Freeze.** Tell the team that `main` will be replaced. Back up locally with `git clone --mirror` into a
   directory outside the repo, and keep it private.
2. **Squash.** `git checkout --orphan oss-main <reviewed commit>`, then `git commit` with one message, *Initial
   open-source release of zap-grant*, signed off. Run `scan tree` and `scan history` on a fresh clone containing only
   that branch. Both must be clean.
3. **Replace main.** Run `git push --force origin oss-main:main` and confirm that `main` is the default branch.
4. **Close open PRs** #4, #5 and #7 with a short note.
5. **Scrub PR text.** Run `scan github`. For each hit, edit the body with `gh pr edit --body-file`, or edit or
   delete the comment through `gh api`. Run it again until clean.
6. **Delete every other branch and tag** on `origin`. Delete local branches only after the mirror backup is
   confirmed.
7. **GitHub Support.** Ask them to purge `refs/pull/*` for PRs #1 to #17 (#17 is the open-source-readiness PR itself, whose diff shows removed lines) and the cached commit views. Do not
   announce or publish until they confirm, then run `scan history` against a fresh `--mirror` clone, which includes
   `refs/pull/*` (R2.5).

Effect on others: existing clones and forks keep the old history. Anyone with a local clone must re-clone. Commits on
the squashed `main` will show the maintainer's Git identity.

## Branch model (R2.4, R4.1), changed by the maintainer on 8 Dec 2026

*Superseded on 9 Dec 2026 by the `dev` → `staging` → `main` model in "Release path (R6)" below; kept as the
record of the cleanup.*

After steps 1–6 above had run (with `main` holding the whole library as one commit), the maintainer chose a
different layout: `main` and `staging` hold only the README and the license files, and the code lives on `dev`.

```
R  "Initial commit: README and license"       README.md, LICENSE, NOTICE, SECURITY.md      <- main, staging
|
C  "Initial open-source release of zap-grant"  the reviewed library tree                    <- dev, v0.1.0
```

- `R` is a new root commit. `C` has `R` as its parent and the reviewed tree, plus the spec and CI changes this
  decision needs. Because `dev` and `staging` share `R`, a pull request from `dev` to `staging` shows the library as
  one reviewable change. Both commits are signed off.
- `README.md` is identical on all three branches and has a "Branches" section saying the source is on `dev`. Its
  links into `docs/` and `specs/` only resolve on `dev`; that is accepted.
- `LICENSE`, `NOTICE` and `SECURITY.md` sit on `main` so GitHub detects the Apache-2.0 license on the default branch.
- `ci.yml` runs on pushes to `dev` and `staging` instead of `main`; `main` has no workflows. The `denylist` job keeps
  running on same-repo pull requests.
- `v0.1.0` moves from the old single commit to `C`. A tag push starts `publish.yml`, so the publish workflow is
  disabled (`gh workflow disable`) before the tag moves and stays disabled until the GitHub Support purge is
  confirmed and the maintainer decides to publish.
- Replacing `main` is another force-push past the "default-protection" ruleset, which the maintainer's account may
  bypass. The ruleset is not changed.
- Rejected: keeping the library on `main` with `dev → staging → main` flowing full code (recommended to the
  maintainer as better for visitors and license detection, not chosen); making `dev` the default branch (not
  chosen).

## Release path (R6), added 9 Dec 2026, changed the same day

The review of PR #18 found that a `v*.*.*` tag on any commit started `publish.yml`, and that `release.mjs` tagged
whatever branch was checked out and left `package-lock.json` out of the release commit. A tag push runs the workflow
file stored in the tagged commit, so any guard in that file can be removed by whoever creates the tag.

The review of PR #19 then found that the first fix, a manual `workflow_dispatch` run on `staging`, could never start:
GitHub runs a manual workflow only if it exists on the default branch, and `main` held only four files. The
maintainer chose this flow instead:

1. `staging` is only for pull requests and approval.
2. A release starts only when `staging` is merged into `main`, and the approval button appears only when that merge
   brings an unpublished version.
3. Only `main`'s code is published.

Rejected alternatives:

- **Keep the tag trigger and add an "ancestor of `staging`" check.** The tagger can delete the check from the
  tagged commit.
- **A manual run on `staging`.** It cannot start: `main`, the default branch, has no copy of the workflow.
- **`publish.yml` alone on `main` as an entry point, run against `staging`.** It works, but publishes `staging`'s
  code; the maintainer wants releases to come from `main`.
- **A manual run on `main`.** The button would always be visible; the maintainer wants a release to follow a merge.

### Branches (R4)

```
feature PRs ──squash──▶ dev ──PR, merge commit──▶ staging ──PR, merge commit──▶ main ──push──▶ Publish
```

- `dev` receives work, including `release/vX.Y.Z` PRs from `release:prepare`. Squash merges are fine here.
- `staging` receives pull requests only from `dev`, and exists for review and approval. Nothing is published from it.
- `main`, the default branch, receives pull requests only from `staging`. Every push to `main` runs Publish.
- Promotion PRs (`dev` → `staging`, `staging` → `main`) use **merge commits only**. A squash or rebase would give
  the target branch a commit its source never contains, and the next promotion PR would replay old changes.
- Until the first `staging` → `main` merge, `main` holds only `README.md`, `LICENSE`, `NOTICE` and `SECURITY.md`.
  That merge waits for the GitHub Support purge (R6.16).

### Flow

1. `npm run release:prepare -- <bump>` opens `release/vX.Y.Z` from `origin/dev` (unchanged).
2. The release PR merges into `dev`; a PR from `dev` to `staging` is reviewed and approved there.
3. A PR from `staging` to `main` is merged. The push to `main` starts **Publish**.
4. `verify` decides whether `main` holds an unreleased version. If `package.json`'s version is already on npm, the
   run ends green with "nothing to release": no publish job, no approval request.
5. Otherwise `verify` runs every gate and uploads the tarball. The `publish` job waits in the `npm-publish`
   environment, where **"Review deployments → Approve and deploy"** appears for the other maintainer. After
   approval it publishes that tarball.
6. The `release` job creates the annotated tag `vX.Y.Z` on the published `main` commit and the GitHub Release.

### `publish.yml` (R6.1–R6.7)

```yaml
on:
  push:
    branches: [main]
permissions: {}
concurrency: { group: publish, cancel-in-progress: false, queue: max }   # R6.17
jobs:
  verify:   # contents: read; no credential; outputs release (true/false), version and name
  publish:  # needs verify; if release == 'true'; environment npm-publish; id-token: write
  release:  # needs verify, publish; contents: write
```

**`verify`**, in order:

1. A shell step fails unless `github.ref == 'refs/heads/main'` (R6.2). The trigger already limits this; the step
   keeps a copied or edited workflow from running elsewhere without failing loudly.
2. Checkout of `github.sha` with `fetch-depth: 0` and tags; `setup-node` from `.nvmrc`. Actions pinned to SHAs.
3. `node scripts/publish-checks.mjs`, before `npm ci`. It writes `release` and `version` to `$GITHUB_OUTPUT`.
   Already published: `release=false`, "nothing to release", exit 0 (R6.4). A failed check: exit 1, naming it
   (R6.5). Otherwise `release=true`.
4. Only when `release == 'true'`: `npm ci`, lint, format check, typecheck, build, `npm run test:coverage`,
   `npm run test:mapped` (Postgres service), the SPDX and `private` guard, `npm pack --dry-run`, then `npm pack`,
   `scan dir` on the unpacked tarball, and upload the tarball (R6.6).

**`publish`** runs only when `release == 'true'`. It downloads the tarball and runs
`npm publish <tarball> --provenance --access public`. No checkout, no `npm ci`, no repository scripts. The
environment allows only `main`; with self-review prevented, the maintainer who merged cannot approve (R6.3).

**`release`** checks out `github.sha`. If `vX.Y.Z` does not exist it creates it as an annotated tag on that commit
(`git tag -a`, identity `github-actions[bot]`) and pushes it; if it already points there it keeps it. Then
`gh release create vX.Y.Z --verify-tag --latest` with the version's CHANGELOG section (R6.7). A tag pushed with
`GITHUB_TOKEN` starts no workflow. If this job fails after a publish, re-run the failed job in the same run: a new
run would see the version on npm and end with "nothing to release".

**Credential.** The first publish uses a granular npm token stored only in the `npm-publish` environment. After
`0.1.1` is published, the maintainer switches to npm trusted publishing (bound to `publish.yml` and `npm-publish`)
and revokes the token, outside this spec's tasks.

### Checks (functional core)

`scripts/release-lib.mjs` keeps `nextVersion`, `rollChangelog` and `changelogHasVersion`. `checkPublishable` is
replaced by `decideRelease`; these scripts are not part of the package's API.

```ts
decideRelease(input: {
  pkgVersion: string; lockVersion?: string; lockRootVersion?: string;
  changelog: string;
  publishedVersions: string[];
  tagCommit: string | null;   // commit `vV` points to, or null
  headCommit: string;
}): { release: boolean; version: string; failures: string[]; reason: string }
```

- `pkgVersion` already published → `release: false`, no failures, reason "already published".
- Otherwise each failed check adds a message: malformed or prerelease version; either lockfile version differs; no
  `## V` heading; `vV` exists on a commit other than `headCommit`. `release` is true only with no failures.

`scripts/publish-checks.mjs` reads `package.json`, the lockfile, `CHANGELOG.md`, `git rev-parse` of the tag and
`HEAD`, and `npm view <name> versions --json` (E404 = none; other errors and non-JSON output exit 2). It prints the
decision, writes `$GITHUB_OUTPUT` when set, and exits 0, 1 or 2. `ZG_PUBLISHED_VERSIONS` overrides the registry
lookup in tests.

### `release.mjs` (R6.8–R6.11)

Unchanged from the first design: `prepare <bump>` checks everything first, creates `release/vX.Y.Z` from
`origin/dev`, commits `package.json`, `package-lock.json` and `CHANGELOG.md` with a sign-off, pushes only that branch,
and undoes itself on failure (including from a detached HEAD). `--publish` exits 2. npm runs through a shell on
Windows.

### `ci.yml` and `branch-source.yml` (R4.3, R6.15)

- Runs on pushes to `dev`, `staging` and `main`, and on every pull request. The `denylist` job also runs on `main`.
- **`branch-source`** is its own workflow, `.github/workflows/branch-source.yml`, on pull requests including the
  `edited` event: retargeting a pull request to another base must re-run it, or an earlier green result would
  stand. (`ci.yml` stays on the default events so an edit to a title does not re-run the test suite.) It fails when
  the base is `staging` and the head is not `dev` of this repository, or the base is `main` and the head is not
  `staging` of this repository; a fork's branch named `dev` or `staging` does not count. It passes otherwise.

### `check-release-settings.mjs` (R6.12)

| Check | Read from |
| --- | --- |
| Tag ruleset on `refs/tags/v*` with `update` and `deletion` rules, active | rulesets, `includes_parents=true`, paginated |
| Actions cannot approve pull requests | `GET /repos/{r}/actions/permissions/workflow` |
| Rulesets covering `dev`, `staging` and `main`: last-push approval, thread resolution, code-owner review | rulesets; `~DEFAULT_BRANCH` resolved from `GET /repos/{r}` |
| `staging` and `main` allow only merge commits, and require `branch-source`; `main` also requires `test`, `denylist`, `install-smoke`, `example-smoke` | the same rulesets |
| `CODEOWNERS` assigns the release paths to the two maintainers | `contents/.github/CODEOWNERS?ref=dev` |
| `npm-publish`: branch policy `main` only, the two maintainers as reviewers, `prevent_self_review`, `can_admins_bypass` false | the environment and its branch policies |
| No repository secret whose name contains `NPM` | secret names, paginated |

A failed read fails its check and says what could not be read. The script prints the repository, ref and `gh`
account first, and never changes a setting (R6.14).

### `CODEOWNERS`

Unchanged: `/.github/`, `/scripts/`, `/package.json` and `/package-lock.json` belong to `@aniket-zap
@sudhanshu-zap`, who are also the environment's required reviewers. With self-review prevented, the maintainer who
merges into `main` cannot approve that release, so every publish needs both.

### Settings the maintainer applies (R6.12, R6.14)

Each with its own go-ahead, in this order, after PR #19 merges:

1. Actions may not approve pull requests.
2. `dev-staging-protection` and `default-protection` (`main`): last-push approval, thread resolution, code-owner
   review. `staging` and `main`: merge commits only, and `branch-source` required. `main`: the four CI checks
   required as well.
3. The `npm-publish` environment: `main` only, the two maintainers as required reviewers, self-review prevented,
   administrator bypass off. It must exist before any npm token is stored: a run that names a missing environment
   makes GitHub create it with no protection.
4. A tag ruleset on `refs/tags/v*` blocking update and deletion. Creation stays open: the `release` job creates tags
   with `GITHUB_TOKEN`, and a stray tag starts nothing and blocks a release only by pointing at another commit.
5. The npm token, in the environment only.

`check-release-settings.mjs` must then pass.

### Hardening after the second review (R6.17–6.21)

| Criterion | Change |
| --- | --- |
| R6.17: no waiting run is cancelled | `concurrency.queue: max`. By default a group holds one running and one pending run, and a new run cancels the pending one ("At most one job or workflow run can be `pending`", GitHub docs). With `max`, up to 100 runs wait in first-in, first-out order. `queue: max` cannot be combined with `cancel-in-progress: true`; ours stays `false`. Each run still decides from its own commit's `package.json`, so a run for an older merge that is now behind a published version ends with "nothing to release". |
| R6.18: the tarball outlives a late approval | `upload-artifact` `retention-days: 30` (default 90, maximum 90). |
| R6.19: a re-run completes a partial release | `publish-checks` also writes `name`. The publish step, still without a checkout or repository code, computes the tarball's `sha512` integrity with Node's `crypto` and reads `npm view <name>@<V> dist.integrity`. Empty: publish. Equal: already published by an earlier attempt, so the step succeeds and `release` runs. Different: fail, naming both. `decideRelease` returns a `warnings` list; "V is published but has no tag `vV`" is one, printed as a `::warning::` and telling the maintainer to re-run the failed jobs of the run that published V. |
| R6.20: versions never move backwards | `decideRelease` compares V with the highest stable published version (prereleases ignored) and fails unless V is greater. "Already published" is checked first, so a re-run of the same version is still "nothing to release". |
| R6.21: no skip markers into `main` | `branch-source.yml` gets `TITLE` and `BODY` from the pull request through `env`. For a base of `main` it fails when either matches `[skip ci]`, `[ci skip]`, `[no ci]`, `[skip actions]`, `[actions skip]` or `skip-checks: true` (also without the space), ignoring case, and reports a wrong source and a marker together. GitHub skips `push` workflows for those markers in the commit message, and the merge commit's message carries the pull request title (and, with some repository settings, its body). The check already re-runs on `edited`, so a title change re-runs it. |

**Operating notes**, for README "Releasing":

- Approve or reject a waiting release promptly. Later pushes to `main` wait behind it (R6.17), and its tarball is kept
  for 30 days (R6.18).
- Rejecting the approval fails the run. The next push to `main` asks again for the same version; to abandon a
  version, bump to a new one.
- A `vX.Y.Z` tag that someone creates by hand on another commit blocks that release with a named refusal. Delete
  needs an admin, because the tag ruleset blocks deletion.

**Known unknowns**, each failing safe and confirmed by the first real run:

- npm's documentation does not say explicitly that `--provenance` works when publishing a `.tgz` file. If it does not,
  the publish step fails and nothing is published.
- GitHub's documentation, in the pages read, does not state how long a job can wait for approval.
- `actionlint` has not been run, and the `queue` key is only validated when the workflow runs on `main`.

### Docs (R6.13)

README "Branches" and "Releasing", and CONTRIBUTING "Releasing", describe the flow above: no manual tagging, no
run button, a merge into `main` and an approval. `CHANGELOG.md` gets no entry; the package's contents and API do not
change.

### First release and `v0.1.0`

`v0.1.0` stays an unpublished annotated tag on `4fadb89`. **The first published version is `0.1.1`** (maintainer
decision). `npm run release:prepare -- 0.1.1` must run, and its PR reach `main`, in the first `staging` → `main`
merge: if `main` first arrived at version `0.1.0`, the run would find `v0.1.0` on another commit and fail. Nothing
would be published, but the run would be red.

The Branch model section above says `publish.yml` was disabled with `gh workflow disable`; the Actions API reports it
as `deleted` (absent from `main`), and a tag push still ran it. R6 removes the tag trigger.

## Testing

| Check | Proves |
| --- | --- |
| Unit tests for the scanner (`test/scripts/scan-denylist.test.ts`), using a temp Git repo and a temp denylist | Exit codes 0, 1 and 2; matching is case-insensitive; matched text is never printed; `#` comments are ignored |
| Existing suites, both configurations | The renames changed no behaviour |
| `install-smoke`, `example-smoke` | R4.3, R5.2 |
| `scan tree`, `scan dir`, `scan history`, `scan github` (manual, in the runbook) | R1.1, R1.4, R2.1, R2.2 |
| `test/scripts/release-lib.test.ts` | `nextVersion`, `rollChangelog`, `changelogHasVersion`, and `decideRelease`: already published → no release; each failed check; a tag on `HEAD` accepted, on another commit refused; a version not above the highest published refused; a warning for a published version without a tag (R6.4, R6.5, R6.19, R6.20) |
| `test/scripts/release-prepare.test.ts`: copies the release scripts into a temp repo with a bare `origin` | success commits exactly three files with a sign-off and leaves a clean tree, `dev` unchanged and no tags; a dirty tree, a stale `dev`, an empty Unreleased section and an existing branch each fail with no change; `--publish` exits 2 (R6.8–R6.11) |
| `test/scripts/publish-checks.test.ts`: temp repo, registry stubbed by `ZG_PUBLISHED_VERSIONS` or a fake `npm` | "nothing to release" with `release=false` in `$GITHUB_OUTPUT`; `release=true` and `version`; refusals for a lockfile mismatch, a tag on another commit and a version below the highest published; the missing-tag warning, also as a `::warning::`; the `name` output; exit 2 for registry errors and non-JSON output (R6.4, R6.5, R6.19, R6.20) |
| `test/scripts/release-settings-lib.test.ts`, `test/scripts/check-release-settings.test.ts` (fake `gh`) | each check passing and failing, including `~DEFAULT_BRANCH`, merge methods, required checks, the `main`-only environment and failed reads (R6.12) |
| `test/workflows/publish-workflow.test.ts`, `test/workflows/ci-workflow.test.ts` (also R6.17–6.19, R6.21: `queue: max`, retention, the publish step's integrity script run with `bash` against a fake `npm`, skip markers) | `publish.yml`: the only trigger is a push to `main`; the ref check comes first; `publish` and `release` depend on `release == 'true'`; only `publish` names `npm-publish` and runs no repository code (only `npm view` and `npm publish`); `release` creates an annotated tag; SHA pins; no expressions inside `run`. `ci.yml`: runs on `main`; `branch-source` rules for each base and head, including a fork (R6.1–R6.7, R6.15) |
| `check-release-settings.mjs` (manual, after the settings change) | R6.10 |

## Compatibility

No exported API changes, and the library's behaviour is unchanged. The package moves from `UNLICENSED`/private to
Apache-2.0/public, which is a distribution change rather than a semver change, so the version stays `0.1.0`. The
history rewrite breaks existing clones and PR links to commits, so the runbook tells the team.
