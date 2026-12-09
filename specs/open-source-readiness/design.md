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
| `denylist` | push to `dev` or `staging`, and PRs from this repo (secrets aren't available to fork PRs) | `scan tree`, then `npm pack` + `scan dir` on the unpacked tarball |
| `install-smoke` | every PR and push | R4.3 |
| `example-smoke` | every PR and push | R5.2 |
| `verify`, `publish`, `release` (`publish.yml`) | manual run on `staging` only | R6.1–R6.5 |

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

## Release path (R6), added 9 Dec 2026

A review of PR #18 found that a `v*.*.*` tag on any commit starts `publish.yml`, and that `release.mjs` tags
whatever branch is checked out and leaves `package-lock.json` out of the release commit. A tag push runs the
workflow file stored in the tagged commit, so a guard written into that file can be removed by whoever creates the
tag. The design therefore moves the gate out of the tagged code: publishing runs only by a manual run on `staging`,
and the tag becomes a record that the run checks.

Rejected alternatives:

- **Keep the tag trigger and add an "ancestor of `staging`" check.** The tagger can delete the check from the
  tagged commit, and ancestry depends on the merge method of every promotion PR.
- **Keep the tag trigger with environment approval on `v*` tags.** The approver would have to inspect each tagged
  commit's workflow by hand.
- **Move `v0.1.0` onto `staging`.** It needs a destructive push, and comparing trees (below) makes it unnecessary.

### Flow

1. `npm run release:prepare -- <bump>` opens `release/vX.Y.Z` from `origin/dev`. It is reviewed and merged into
   `dev`, then `dev` is merged into `staging` by pull request.
2. A maintainer creates the annotated tag on the `staging` commit:
   `git tag -a vX.Y.Z -m vX.Y.Z <sha> && git push origin vX.Y.Z`. Nothing runs on the push.
3. A maintainer starts **Publish** on `staging` with `version = X.Y.Z`. The `verify` job runs every check with no
   publish credential. A second maintainer then approves the `npm-publish` environment, and the `publish` job
   publishes the tarball that `verify` built.
4. The `release` job creates the GitHub Release from the tag, with the version's CHANGELOG section as its notes.

### `publish.yml` (R6.1–R6.5)

```yaml
on:
  workflow_dispatch:
    inputs:
      version: { description: 'Version to publish, e.g. 0.1.0', required: true, type: string }
permissions: {}
concurrency: { group: publish, cancel-in-progress: false }
jobs:
  verify:            # no environment, no npm credential; permissions: contents: read
  publish:           # needs: verify; environment: npm-publish; permissions: id-token: write
  release:           # needs: publish; permissions: contents: write
```

**`verify`**, in order:

1. A shell step fails unless `github.ref == 'refs/heads/staging'`. It runs before checkout, so a run from any other
   ref stops before installing anything (R6.2).
2. Checkout with `fetch-depth: 0` and tags; `setup-node` from `.nvmrc`. Both actions are pinned to commit SHAs.
3. `node scripts/publish-checks.mjs --version "$VERSION"`, before `npm ci`: it needs no dependencies (R6.4).
4. `npm ci`, lint, format check, typecheck, build, `npm run test:coverage` (which enforces the coverage thresholds)
   and `npm run test:mapped` against a Postgres service,
   the existing SPDX and `private` guard, then `npm pack` and `scan dir` over the unpacked tarball (R6.5). The scan
   reads the `ZG_DENYLIST` repository secret.
5. Upload the tarball as an artifact.

**`publish`** downloads that artifact and runs `npm publish <tarball> --provenance --access public`. It runs no
`npm ci` and no repository scripts, so no third-party code runs while the credential is present. Approval happens
after `verify` has passed, so the approver sees the results first. The registry is fixed to npmjs.org, because
provenance needs it; the `NPM_REGISTRY_URL` variable and the GitHub Packages note are removed.

**`release`** runs `gh release create vX.Y.Z --verify-tag --notes-file <section>`, after `publish` succeeds.

**Credential.** The first publish uses a granular npm token stored only in the `npm-publish` environment (R6.3).
npm needs the package to exist before trusted publishing can be configured; after `0.1.0` is published, the
maintainer switches to trusted publishing (bound to `publish.yml` and `npm-publish`) and revokes the token. That
switch is a settings change outside this spec's tasks.

### Checks (functional core)

`scripts/release-lib.mjs` holds pure functions with no I/O. The scripts are thin shells around them.

```ts
type Bump = 'patch' | 'minor' | 'major' | string;            // or an explicit x.y.z
nextVersion(current: string, bump: Bump): string              // throws on a malformed version or bump
rollChangelog(text: string, version: string, date: string): string
                                                              // throws if "## Unreleased" is empty
changelogHasVersion(text: string, version: string): boolean   // matches "## V" or "## V — date"
checkPublishable(input: {
  version: string;
  tag: { type: 'tag' | 'commit' | null; tree: string | null };   // from git cat-file / rev-parse
  headTree: string;
  pkgVersion: string; lockVersion: string; lockRootVersion: string;
  changelog: string;
  publishedVersions: string[];
}): string[]                                                  // one message per failed check; [] = publishable
```

`scripts/publish-checks.mjs` reads Git, the three files and `npm view zap-grant versions --json` (an `E404`
means no versions), calls `checkPublishable`, prints every failure and exits `1`, or `0` when it is empty.

### `release.mjs` (R6.6–R6.9)

Modes: no argument or `--local` (unchanged), and `prepare <bump>`. `--publish` now exits `2` with a message
pointing to this flow, and the `release` npm script is replaced by `release:prepare`.

`prepare`:

1. Checks, all before any change (R6.7): the working tree is clean; `git fetch origin dev` succeeds and the local
   `dev` equals `origin/dev`; `CHANGELOG.md` has content under `## Unreleased`; `release/vX.Y.Z` exists neither
   locally nor on `origin` (`git ls-remote`). `X.Y.Z` comes from `nextVersion`.
2. `git switch -c release/vX.Y.Z origin/dev`; `npm version X.Y.Z --no-git-tag-version` (updates both lockfile
   fields); write `rollChangelog(...)`; check that `package.json` and both lockfile versions equal `X.Y.Z`.
3. `git add package.json package-lock.json CHANGELOG.md`, `git commit -s -m "release: vX.Y.Z"`,
   `git push -u origin release/vX.Y.Z`, and print the `gh pr create --base dev` command.
4. If a step in 2 or 3 fails, it restores the three files, switches back (with `--detach` when it started on a
   detached HEAD) and deletes the new local branch, then exits `1` naming the step. If the switch or the delete
   also fails, it says which, instead of reporting a full restore. A failure after the push leaves the remote branch
   and says so.

`prepare` and `publish-checks.mjs` call npm through a shell on Windows, where npm is a `.cmd` file.

It never runs `git tag`, never pushes `dev`, `staging` or `main`, and never publishes. It does not run the quality
gates; CI runs them on the release PR.

### `check-release-settings.mjs` (R6.10)

`scripts/release-settings-lib.mjs` exports a pure `evaluateSettings(snapshot)` that returns
`{ check, ok, detail }[]`. `scripts/check-release-settings.mjs` builds the snapshot with `gh api` and prints one
line per check:

| Check | Read from |
| --- | --- |
| Tag ruleset on `refs/tags/v*` with `update`, `deletion` and `creation` rules, enforcement `active` | `GET /repos/{r}/rulesets?includes_parents=true`, then each ruleset with `includes_parents=true` |
| Actions cannot approve pull requests | `GET /repos/{r}/actions/permissions/workflow` |
| `dev`/`staging` ruleset: `require_last_push_approval`, `required_review_thread_resolution`, `require_code_owner_review` | the ruleset covering `refs/heads/dev` and `refs/heads/staging` |
| `CODEOWNERS` assigns `.github/`, `scripts/`, `package.json`, `package-lock.json` to the two maintainers | `GET /repos/{r}/contents/.github/CODEOWNERS?ref=dev` |
| `npm-publish`: custom branch policy `staging` only, required reviewers, `prevent_self_review`, `can_admins_bypass` false | `GET /repos/{r}/environments/npm-publish` and its deployment-branch policies |
| No repository secret whose name contains `NPM` | `GET /repos/{r}/actions/secrets` (names only) |

A `403` or `404` from an endpoint is a failed check whose detail says what could not be read. List endpoints are
read with `--paginate`, so no ruleset or secret past the first page is missed. The script prints the repository,
the CODEOWNERS ref and the `gh` account it read with before the results, and never changes a setting (R6.12).

### `CODEOWNERS`

`.github/CODEOWNERS` assigns `/.github/`, `/scripts/`, `/package.json` and `/package-lock.json` to
`@aniket-zap @sudhanshu-zap` (maintainer decision, 9 Dec 2026). The same two accounts are the required reviewers of
the `npm-publish` environment. With self-review prevented, every publish needs both: one starts the run and the
other approves it.

```
/.github/            @aniket-zap @sudhanshu-zap
/scripts/            @aniket-zap @sudhanshu-zap
/package.json        @aniket-zap @sudhanshu-zap
/package-lock.json   @aniket-zap @sudhanshu-zap
```

`check-release-settings.mjs` checks that each of the four paths names exactly these two owners, and that the
environment's required reviewers are exactly these two.

### Settings the maintainer applies (R6.10, R6.12)

Each with its own go-ahead, after the code is merged to `dev`: Actions may not approve pull requests; the
`dev-staging-protection` ruleset turns on last-push approval, thread resolution and code-owner review; a new tag
ruleset on `refs/tags/v*` blocks update and deletion and restricts creation, with only the maintainers in its bypass
list; the `npm-publish` environment as above, with "Allow administrators to bypass" turned off
(`can_admins_bypass: false`; GitHub turns it on by default, which would let any admin approve their own publish). A ruleset's bypass list takes roles, teams and apps, not
individual accounts. The repository has four admins, so a bypass for the "Repository admin" role lets all four create
`v*` tags. Limiting it to the two maintainers needs either a team holding only them or fewer admins; that is a
maintainer decision taken when the settings are applied. `check-release-settings.mjs` must then pass.

### Docs (R6.11)

The "Releasing" sections of `README.md` and `CONTRIBUTING.md` describe the flow above and the commands
`release:dry-run`, `release:local` and `release:prepare`. The tag-push wording, `npm run release` and the GitHub
Packages note are removed. `CHANGELOG.md` gets no entry: the package's contents and API do not change.

### Effect on `v0.1.0`

`v0.1.0` stays an annotated tag on `4fadb89` and is never moved. It will not be published: this change merges into
`dev` and then reaches `staging` through PR #18, so the `staging` tree differs from the tree of `4fadb89` (among
other files, the packed `package.json` changes), and the tree check refuses `0.1.0`. That refusal is the check
working as intended.

**First published version: `0.1.1` (maintainer decision, 9 Dec 2026).** It goes through this flow end to end:
`npm run release:prepare -- 0.1.1` rolls the content under `## Unreleased` into `## 0.1.1`, the release PR is merged
into `dev` and then `staging`, `v0.1.1` is tagged on the `staging` commit, and Publish runs on `staging`. It still
waits for the purge (R2.5) and for the settings in task 14.3. The README's Git install command
(`github:financebuddha/zap-grant#v0.1.0`) keeps working until it is changed to the npm install.

**Order of settings.** If a run names an environment that does not exist, GitHub creates it with no protection.
The `npm-publish` environment, with its branch rule, reviewers and admin bypass turned off, must therefore exist
before any npm credential is stored. Until then the only brake is that no npm credential exists.

The Branch model section above says `publish.yml` was disabled with `gh workflow disable`. The Actions API reports
it as `deleted`, because the file is absent from `main`, and a tag push still ran it. R6 replaces the tag trigger,
so no tag can start it after this change merges.

## Testing

| Check | Proves |
| --- | --- |
| Unit tests for the scanner (`test/scripts/scan-denylist.test.ts`), using a temp Git repo and a temp denylist | Exit codes 0, 1 and 2; matching is case-insensitive; matched text is never printed; `#` comments are ignored |
| Existing suites, both configurations | The renames changed no behaviour |
| `install-smoke`, `example-smoke` | R4.3, R5.2 |
| `scan tree`, `scan dir`, `scan history`, `scan github` (manual, in the runbook) | R1.1, R1.4, R2.1, R2.2 |
| `test/scripts/release-lib.test.ts` | `nextVersion`, `rollChangelog`, `changelogHasVersion` and each failure of `checkPublishable` (R6.4) |
| `test/scripts/release-prepare.test.ts`: copies the release scripts into a temp repo with a bare `origin` | success commits exactly three files with a sign-off and leaves a clean tree, `dev` unchanged and no tags; a dirty tree, a stale `dev`, an empty Unreleased section and an existing branch each fail with no change; `--publish` exits 2 (R6.6–R6.9) |
| `test/scripts/publish-checks.test.ts`: temp repo with annotated and lightweight tags | the CLI's exit codes and messages for a good tag, a lightweight tag, a tree mismatch and a lockfile mismatch, with the registry lookup stubbed by `ZG_PUBLISHED_VERSIONS` (R6.4) |
| `test/scripts/release-settings-lib.test.ts` | `evaluateSettings` on a passing snapshot and on one fixture per failing check (R6.10) |
| `test/workflows/publish-workflow.test.ts`: parses `publish.yml` with the `yaml` dev dependency | the only trigger is `workflow_dispatch`; `verify` checks the ref before checkout; only `publish` names `npm-publish` and it has no `npm ci` or `run` of repository scripts; actions are SHA-pinned (R6.1–R6.3) |
| `check-release-settings.mjs` (manual, after the settings change) | R6.10 |

## Compatibility

No exported API changes, and the library's behaviour is unchanged. The package moves from `UNLICENSED`/private to
Apache-2.0/public, which is a distribution change rather than a semver change, so the version stays `0.1.0`. The
history rewrite breaks existing clones and PR links to commits, so the runbook tells the team.
