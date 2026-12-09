# Open-source readiness: requirements

## Introduction

`zap-grant`'s Postgres authorization core is meant to be released as open source. The GitHub repository is already
public, but a pre-release review (8 Dec 2026, against `main-code` at `50a6815`) found four problems that must be fixed
before the package is announced or published to npm:

1. The source, docs, specs, tests, prebuilt source maps, PR descriptions and Git history carry details of the first
   consuming application: its database, schema, table and column names, and UI routes.
2. The license is internal-use-only and `package.json` is `"private": true`.
3. The public default branch (`main`) contains only a README, which points to an unpublished package and describes
   adapters the library no longer ships.
4. The bundled Express example imports a removed adapter and fails at startup.

A review of PR #18 (`dev` → `staging`, 8 Dec 2026) found a fifth: the release path can publish a tag that never
reached `staging`, and the release commit leaves the updated `package-lock.json` behind (Requirement 6).

The consumers are external developers who will find the repo, read the README, install the package and run the
example. Internal maintainers are secondary consumers: they need a check that stops internal names from leaking
again.

**Decisions (8 Dec 2026, maintainer):** the repository stays public during the cleanup; history is replaced by a
single squashed commit on `main`; the owner is Zap Private Limited and the license follows fintech open-source
practice; examples use a synthetic sales/CRM domain (`accounts`, `region_code`, `account_assignments`).

**This spec is public.** It names no internal identifier. The list of terms to scrub (the *denylist*) lives outside the
repository; see Requirement 1.

## Requirements

### Requirement 1: No consumer-specific details in the published tree

**User story:** As the maintainer, I want the repository and package to contain only synthetic examples so that
publishing the library reveals nothing about the systems that use it.

**Acceptance criteria**
1. WHEN the denylist scan runs over every tracked file on the branch to be published THEN it SHALL report zero
   matches. The denylist covers the first consumer's product name, database names, schema names, table and column
   names, database role names, UI routes and environment-variable names.
2. The denylist SHALL NOT be committed to the repository. The scan script SHALL read it from a path or CI secret
   given at run time, and SHALL fail (non-zero exit, message naming the missing input) IF no denylist is supplied.
3. WHEN examples in `README.md`, `docs/`, TSDoc `@example` blocks and tests need a domain THEN they SHALL use the
   synthetic sales/CRM domain (`accounts`, `region_code`, `account_assignments`) consistently.
4. WHEN `npm pack` builds the tarball THEN the denylist scan over the unpacked tarball (including `.map` and `.d.ts`
   files) SHALL report zero matches.
5. Any committed build output (the `main-code-dist` branch) SHALL be rebuilt from the cleaned source, and the scan
   over it SHALL report zero matches.
6. WHEN the cleanup changes example names THEN `npm run typecheck`, `npm test` (both Postgres configurations),
   lint and format checks SHALL still pass.
7. Internal-only specs and docs that cannot be made generic (consumer rollout plans, consumer migration notes)
   SHALL be removed from the published tree rather than rewritten.

### Requirement 2: Public history, branches and PRs are clean

**User story:** As the maintainer, I want no earlier commit, branch, tag or PR on GitHub to expose what Requirement 1
removes, so that the cleanup cannot be bypassed by browsing history.

**Acceptance criteria**
1. WHEN the denylist scan runs over every commit reachable from any branch or tag of the public repository THEN it
   SHALL report zero matches.
2. WHEN the denylist scan runs over the titles, bodies and review comments of every PR and issue on the public
   repository THEN it SHALL report zero matches.
3. Branches that exist only as backups or references (`backup/*`, `*-ref`, `revert-*`, `docs-backup-*`) SHALL be
   deleted from the public repository.
4. WHEN the cleanup is done THEN the public repository SHALL have exactly three branches, `main`, `staging` and
   `dev`, and one tag, `v0.1.0`. Their history SHALL be two commits: one root commit (no parents) holding only
   `README.md`, `LICENSE`, `NOTICE` and `SECURITY.md`, which `main` and `staging` point to; and one commit on top of
   it holding the cleaned library tree, which `dev` and `v0.1.0` point to. Every other branch and tag SHALL be
   deleted. *(Changed 8 Dec 2026 by the maintainer; it previously required `main` to be a single commit with the
   whole library.)*
5. GitHub keeps PR head refs (`refs/pull/N/head`) and their commits after a force-push. The release SHALL wait until
   a GitHub Support request to purge those refs and cached views is confirmed done, and the scan in 2.1 SHALL be
   repeated over `refs/pull/*` afterwards.
6. Nothing in this requirement SHALL be done without the maintainer's explicit go-ahead, because force-pushes,
   branch deletions and repository visibility changes cannot be undone.

### Requirement 3: Public license and publishable package

**User story:** As an external developer, I want a standard open-source license and an installable package so that
I can legally use the library.

**Acceptance criteria**
1. `LICENSE` SHALL contain the full, unmodified text of the license the owner (Zap Private Limited) approves, with a
   copyright line naming Zap Private Limited, and `package.json` `"license"` SHALL be its SPDX identifier.
2. `package.json` SHALL NOT contain `"private": true`, and SHALL set `repository`, `homepage` and `bugs`.
3. IF the owner's approval has not been recorded (name and date, in the PR description) THEN the license change
   SHALL NOT be merged.
4. `README.md`, `CONTRIBUTING.md` and other docs SHALL NOT describe the project as proprietary or internal-only.

### Requirement 4: The README and branches lead to the reviewed library

**User story:** As an external developer, I want the README to tell me where the code is and how to install it so
that I can find, clone and install the library.

**Branch model (maintainer decision, 8 Dec 2026):** `main` (the default branch) and `staging` hold only the README,
license, notice and security policy. The library source lives on `dev`, and reaches `staging` through pull requests
from `dev`. This replaces the earlier criterion that the default branch hold the library source.

**Acceptance criteria**
1. `main` and `staging` SHALL contain `README.md`, `LICENSE`, `NOTICE` and `SECURITY.md`, so that GitHub detects the
   license on the default branch, and the README SHALL say that the source is on `dev`. `dev` SHALL contain the
   reviewed Postgres library source. Changes reach `staging` only through pull requests from `dev`.
2. `README.md` SHALL describe only what the package ships: the Postgres adapter and functions-only API. It SHALL NOT
   mention MongoDB, in-memory adapters, framework adapters or a CLI.
3. WHEN CI runs on `dev`, on `staging` or on a pull request THEN a job SHALL, from a clean checkout, run `npm ci`, `npm run build`,
   `npm pack`, install the tarball into an empty project, and import the package via ESM and CommonJS.
4. IF the package is not yet on npm THEN the README install section SHALL give the install path that job tests
   (for example installing from the Git URL or a release tarball), and SHALL NOT tell readers to `npm install
   zap-grant` until it is published.

### Requirement 5: The example runs against the packed package

**User story:** As an external developer, I want the bundled example to start and work so that I can see the
library in use.

**Acceptance criteria**
1. `examples/basic-app` SHALL import only public entry points (`zap-grant` and documented `exports` subpaths). It
   SHALL call `enforce` directly instead of importing the removed Express adapter.
2. WHEN CI runs THEN a job SHALL install the `npm pack` tarball into the example, start it against a Postgres
   service, and make at least one allowed and one denied request, failing on a non-2xx/non-403 status or a startup
   error such as `ERR_PACKAGE_PATH_NOT_EXPORTED`.
3. The example SHALL follow Requirement 1 (synthetic names only).

### Requirement 6: The release path cannot skip `staging`

*(Added 9 Dec 2026 after the review of PR #18. The branch model in Requirement 4 is unchanged.)*

**User story:** As the maintainer, I want every npm publish to ship only code that was reviewed on `staging` and
approved by a second maintainer, so that no tag, branch or local script can publish unreviewed code.

**Acceptance criteria**
1. WHEN any tag is pushed THEN no workflow SHALL publish. The publish workflow SHALL start only by a manual run
   (`workflow_dispatch`) with a `version` input.
2. WHEN the publish workflow is started from any ref other than `staging` THEN it SHALL fail before it installs
   dependencies or can read a publish credential.
3. The publish job SHALL run in a GitHub environment named `npm-publish` that allows deployments only from
   `staging` and requires approval by a maintainer other than the one who started the run. The npm credential SHALL
   exist only in that environment.
4. WHEN the publish workflow runs with input version V THEN it SHALL refuse to publish, with a message naming the
   failed check, IF any of these holds:
   - the tag `vV` does not exist or is not an annotated tag;
   - the tree of `vV` differs from the tree of the checked-out `staging` commit;
   - `package.json` `version`, `package-lock.json` `version` or `package-lock.json` `packages[""].version` is not V;
   - `CHANGELOG.md` has no `## V` heading;
   - V is already published on the configured registry;
   - V has a prerelease part (for example `-rc.1`).
5. WHEN the publish workflow runs THEN, before publishing, it SHALL run lint, format check, typecheck, build, both
   test configurations, `npm pack --dry-run` and the denylist scan over the unpacked tarball, and it SHALL publish
   with npm provenance.
6. WHEN `node scripts/release.mjs prepare <patch|minor|major|x.y.z>` runs THEN it SHALL create the branch
   `release/vX.Y.Z` from `origin/dev`, update `package.json`, both versions in `package-lock.json` and
   `CHANGELOG.md`, commit exactly those three files with a DCO sign-off, and push only that branch. It SHALL NOT
   commit to or push `dev`, `staging` or `main`, create a tag, or publish.
7. IF the working tree is not clean, the local `dev` differs from `origin/dev`, `CHANGELOG.md` has nothing under
   `## Unreleased`, or `release/vX.Y.Z` already exists locally or on `origin` THEN `prepare` SHALL exit non-zero
   without changing any file or ref, and the message SHALL name the cause.
8. WHEN `prepare` finishes THEN `git status --porcelain` SHALL be empty.
9. The dry-run and `--local` modes of `scripts/release.mjs` SHALL keep their current behaviour and SHALL NOT change
   any Git ref.
10. WHEN `node scripts/check-release-settings.mjs` runs with a GitHub token that can read the repository settings
    THEN it SHALL report pass or fail for each of the following and exit non-zero if any fails:
    - a tag ruleset on `refs/tags/v*` blocks update and deletion and restricts creation;
    - GitHub Actions cannot approve pull requests;
    - the `dev` and `staging` rulesets require approval of the last push and resolution of review threads, and
      require code-owner review;
    - `CODEOWNERS` assigns `.github/`, `scripts/`, `package.json` and `package-lock.json` to maintainers;
    - the `npm-publish` environment exists, allows only `staging`, has required reviewers and prevents self-review;
    - no repository-level secret holds an npm credential.
11. `README.md` and `CONTRIBUTING.md` SHALL describe this release flow, and SHALL NOT tell readers that a tag push
    or `npm run release` publishes the package.
12. Repository settings changes for this requirement SHALL NOT be made without the maintainer's explicit go-ahead
    for each change, as in Requirement 2.6.

## Out of scope

- Getting the owner's sign-off; this spec proposes the license and applies it once approved.
- Running the first npm publish and announcing the release. Requirement 6 makes the publish path safe; it does not
  publish, and publishing still waits for the purge in Requirement 2.5.
- Release candidates, release sets, soak periods and promotion to `main`; these belong to `specs/release-sets`.
- New library features or API changes beyond what the example fix needs.
- Changes to the consuming application's own repositories.
