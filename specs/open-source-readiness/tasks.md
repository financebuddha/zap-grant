# Open-source readiness: tasks

Each task leaves `npm run typecheck`, `npm test` and `npm run test:mapped` green. Tasks 1–10 are commits on
`chore/open-source-readiness`. Task 11 changes GitHub irreversibly and runs only after this branch is approved and
merged, with the maintainer confirming each step.

- [x] 1. Denylist scanner
  - [x] 1.1 Add `scripts/scan-denylist.mjs` with the `tree`, `dir <path>`, `history` and `github` modes. Denylist
        source order is `--denylist`, then `$ZG_DENYLIST_FILE`, then `$ZG_DENYLIST`. Exit codes 0/1/2. Hits are
        reported as `path:line  pattern #N` and never print the matched text.
  - [x] 1.2 Unit tests in `test/scripts/scan-denylist.test.ts`, run against a temp Git repo and a temp denylist:
        a clean tree exits 0, a hit exits 1 without printing the term, a missing denylist exits 2 with the
        message, matching is case-insensitive, `#` comment lines are ignored, and `dir` mode scans `.map` files.
  - [x] 1.3 Draft the denylist at `../zap-grant-denylist.txt` (outside the repo) for the maintainer to review, then
        record the first `scan tree` hit count in `specs/open-source-readiness/progress.md`. Counts only, no terms.
  - _Requirements: 1.1, 1.2, 1.4, 2.1, 2.2_

- [x] 2. Scrub library source
  - [x] 2.1 Rewrite the TSDoc `@example` blocks in `src/engine/user-row-policies/*.ts`,
        `src/engine/module-field-catalog/admin.ts`, `src/adapters/backends/pg-user-row-policies.ts` and any other
        `src/` hit to use the synthetic domain (`crm`, `accounts`, `region_code`, `account_assignments`, `tax_id`).
  - [x] 2.2 `scan tree` reports zero hits under `src/`. `npm run docs` runs with no new warnings.
  - _Requirements: 1.1, 1.3, 1.6_

- [x] 3. Scrub tests
  - [x] 3.1 Rename fixture tables, columns, values and test names in `test/user-row-policies/`, then run both
        test configurations.
  - [x] 3.2 Do the same in `test/row-policies/`, `test/column-policies/`, `test/module-field-catalog/` and
        `test/adapters/pg.text-ids.test.ts`.
  - [x] 3.3 `scan tree` reports zero hits under `test/`. The test count is unchanged from before task 3.
  - _Requirements: 1.1, 1.3, 1.6_

- [x] 4. Scrub docs and specs
  - [x] 4.1 Move `README.md` and `docs/Row & Column Security Integration.md` examples to the synthetic domain.
  - [x] 4.2 Delete `specs/admin-ui-gaps/consumer-migration.md`, the "After the library" section of
        `specs/user-row-policies/tasks.md`, and `docs/Reference Branches.md`. Fix links that pointed to them.
  - [x] 4.3 Rewrite or delete every remaining hit in `specs/`, `docs/`, `CONTRIBUTING.md`, `CHANGELOG.md` and
        `package.json`. Note each deleted paragraph in `progress.md` by path only.
  - [x] 4.4 `scan tree` reports zero hits. `npm run build`, `npm pack`, unpack, then `scan dir` reports zero
        hits, `.map` and `.d.ts` files included.
        _Note: the example's mechanical renames (7.2) were pulled forward into this task so the whole-tree scan
        could reach zero; 7.2 keeps the README, description and seed-data review._
  - _Requirements: 1.1, 1.3, 1.4, 1.5, 1.7_

- [!] 5. License and package metadata
  - [x] 5.1 Replace `LICENSE.md` with the unmodified Apache-2.0 text in `LICENSE`, and add `NOTICE` (Copyright
        2026 Zap Private Limited).
  - [x] 5.2 In `package.json`, set `"license": "Apache-2.0"`, remove `"private"`, and add `author`, `repository`,
        `homepage` and `bugs`. Add `LICENSE` and `NOTICE` to `files`. Then `npm pack --dry-run` lists both files
        and no tests, specs or fixtures.
  - [x] 5.3 Add `SECURITY.md` (private advisories, supported versions). In `CONTRIBUTING.md`, remove the
        internal-only wording and add DCO sign-off.
  - [x] 5.4 Change the `publish.yml` guard so it fails on `"private": true` or a license that isn't a valid SPDX
        identifier, and update its header comment.
  - [!] 5.5 Record the owner's approval (name, role, date) in the PR description. **Merge is blocked until it is
        there.**
        _Blocked (2026-12-08): no PR is open yet and the owner's approval is not recorded. The maintainer adds it
        to the PR description when the PR is opened._
  - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 6. README matches what ships
  - [x] 6.1 Rewrite `README.md` so it covers only the Postgres adapter, the functions-only API, row and column
        policies, and migrations. Remove every MongoDB, in-memory, Express/Apollo adapter and CLI reference.
  - [x] 6.2 Change the install section to `npm install github:financebuddha/zap-grant#v0.1.0`, with a note that
        npm publication is pending. Check that the quickstart compiles by extracting it into a typechecked file
        under `test/readme/`.
  - _Requirements: 4.2, 4.4_

- [x] 7. Example uses public entry points only
  - [x] 7.1 In `examples/basic-app/src/server.ts`, replace the Express adapter import with a local middleware
        that calls `enforce` directly, maps `ForbiddenError` to 403, and stores the scope in `res.locals`.
  - [x] 7.2 Move the example's tables, seed data (`seed.ts`, `config.ts`, `playground.ts`) and README to the
        synthetic domain. Update the example's `description`, which still mentions "Express middleware".
  - [x] 7.3 Add `examples/basic-app/scripts/smoke.mjs`. It starts the server, waits up to 30 s for `/health`,
        expects 200 with only in-scope rows for a permitted user and 403 for a denied one, and prints the server
        log on failure. Run it locally against the packed tarball.
  - _Requirements: 5.1, 5.3_

- [x] 8. CI jobs
  - [x] 8.1 Add a `denylist` job to `ci.yml`, running on push to `main` and on PRs from this repo. It runs
        `scan tree`, then `npm pack`, unpack and `scan dir`.
  - [x] 8.2 Add an `install-smoke` job. It installs the packed tarball into an empty project, then installs
        `git+file://$GITHUB_WORKSPACE#$GITHUB_SHA` into another, and in each runs an ESM `import` and a CJS
        `require` of `zap-grant` and `zap-grant/adapters/backends/pg`.
  - [x] 8.3 Add an `example-smoke` job with a Postgres service. It installs the packed tarball into the example,
        runs the seed, then runs `smoke.mjs`.
  - [x] 8.4 Maintainer step: add the repository secret `ZG_DENYLIST` with the reviewed denylist contents. All
        four jobs must be green on the PR.
        _Done 2026-12-08: `ZG_DENYLIST` secret added; `test`, `denylist`, `install-smoke` and `example-smoke` all
        pass on PR #17 (run 48008848244)._
  - _Requirements: 1.1, 1.4, 4.3, 5.2_

- [x] 9. Changelog and progress
  - [x] 9.1 Add `CHANGELOG.md` entries for the Apache-2.0 license, the public package metadata, the example fix and
        the README install path.
  - [x] 9.2 Update `docs/PROGRESS.md` and `specs/open-source-readiness/progress.md` with the phase status.
  - _Requirements: 3.1, 4.4, 5.1_

- [x] 10. Final branch check
  - [x] 10.1 From a fresh clone of the branch, run `npm ci`, lint, format check, typecheck, build, both test
        configurations, `npm pack --dry-run`, `scan tree`, and `scan dir` on the tarball. All must pass, and the
        results go in `progress.md`.
  - _Requirements: 1.1, 1.4, 1.6, 4.3_

## Release operations (after merge, each step confirmed by the maintainer)

- [!] 11. GitHub cleanup
  - [x] 11.1 Make a `git clone --mirror` backup outside the repo and keep it private.
  - [x] 11.2 Create one orphan commit from the merged tree (signed off) on `oss-main`. A fresh clone of only that
        branch must pass `scan tree` and `scan history`.
  - [x] 11.3 Force-push `oss-main` to `main` and confirm `main` is the default branch.
  - [x] 11.4 Close the open PRs #4, #5 and #7 with a note.
  - [x] 11.5 Run `scan github`, edit or delete each PR body and comment that has a hit, and repeat until clean.
  - [x] 11.6 Delete every other branch and tag on `origin`.
  - [!] 11.7 File the GitHub Support request to purge `refs/pull/*` for PRs #1–#17 and the cached commit views.
        After they confirm, run `scan history` on a fresh `--mirror` clone, which includes `refs/pull/*`.
        _Status (2026-12-08): 11.1–11.6 done with the maintainer confirming each step; `v0.1.0` tagged. 11.7: the
        Support request is drafted outside the repo and waits for the maintainer to file it; GitHub's answer and the
        re-scan are still to come. Details in `progress.md`._
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6_

## Branch model change (maintainer decision, 8 Dec 2026)

`main` and `staging` hold only the README and license files; the code lives on `dev` and reaches `staging` by pull
request. Each step changes GitHub and is confirmed by the maintainer first.

- [!] 12. README-only `main` and `staging`, code on `dev`
  - [x] 12.1 Update `requirements.md` (R2.4, R4.1, R4.3), `design.md` (branch model, CI summary) and this file.
  - [x] 12.2 Add a "Branches" section to `README.md`; run CI on pushes to `dev` and `staging` instead of `main`.
  - [x] 12.3 Build, locally, a signed-off root commit `R` (`README.md`, `LICENSE`, `NOTICE`, `SECURITY.md`) and a
        signed-off commit `C` on top of it with the reviewed tree plus 12.1–12.2. A fresh clone of `C` passes lint,
        format check, typecheck, build, both test configurations, `scan tree` and `scan history`.
  - [!] 12.4 Disable `publish.yml` so moving the tag cannot publish.
        _Status (2026-12-09): the Actions API reports the workflow as `deleted` (absent from `main`), not
        disabled, and a tag push still runs it. Superseded by task 13, which removes the tag trigger._
  - [x] 12.5 Force-push `R` to `main`, push `R` as `staging` and `C` as `dev`, and move `v0.1.0` to `C`.
  - [x] 12.6 Open a pull request from `dev` to `staging`; all CI jobs green.
        _Done 2026-12-08: PR #18 open with all four jobs green. Review on 2026-12-08 requested changes to the
        release path (Requirement 6, task 13)._
  - _Requirements: 2.4, 4.1, 4.3_

## Release path (Requirement 6, added 9 Dec 2026)

Tasks 13.1–13.8 are commits on `fix/release-path`, branched from `dev`. Each leaves `npm run typecheck`,
`npm test` and `npm run test:mapped` green.

- [x] 13. Release path cannot skip `staging`
  - _Note (9 Dec 2026): the manual run on `staging` built in 13.2 and 13.4 could not start (review of PR #19:
    `workflow_dispatch` needs the workflow on the default branch). Task 15 replaces it with the merge-into-`main`
    flow; the rest of task 13 stands._
  - [x] 13.1 Add `scripts/release-lib.mjs` with the pure functions `nextVersion`, `rollChangelog`,
        `changelogHasVersion` and `checkPublishable`, and `test/scripts/release-lib.test.ts` covering each bump
        kind, malformed input, an empty Unreleased section, both changelog heading forms, and one case per
        `checkPublishable` failure.
        _Done 2026-12-09: plus `scripts/release-lib.d.mts`, so the typed test can import the `.mjs` under `strict`.
        37 new tests; 1100 tests pass in both configurations._
  - [x] 13.2 Add `scripts/publish-checks.mjs`, which reads Git, `package.json`, `package-lock.json`,
        `CHANGELOG.md` and the registry's versions (`ZG_PUBLISHED_VERSIONS` overrides the lookup in tests), and
        `test/scripts/publish-checks.test.ts` using a temp repo with an annotated tag, a lightweight tag, a tree
        mismatch and a lockfile mismatch.
        _Done 2026-12-09: 12 tests; 1112 tests pass in both configurations. Run against this repository, it
        refuses `0.1.0` on the tree check only, and reads npm's 404 for `zap-grant` as "not published"._
  - [x] 13.3 Rewrite `scripts/release.mjs`: add `prepare <bump>` as designed, keep the dry-run and `--local` modes,
        make `--publish` exit 2 with a pointer to the new flow. In `package.json`, replace the `release` script with
        `release:prepare`. Add `test/scripts/release-prepare.test.ts` (temp repo with a bare `origin`): success,
        dirty tree, stale `dev`, empty Unreleased, existing branch (local and remote), and `--publish`.
        _Done 2026-12-09: 12 tests, including the undo when the push fails and the exit-2 usage cases; 1124
        tests pass in both configurations. The dry-run and `--local` paths keep the same gates; they are not
        re-run in tests because they run the whole suite. `README.md` and `CONTRIBUTING.md` still name
        `npm run release` until 13.7._
  - [x] 13.4 Rewrite `.github/workflows/publish.yml` as the `verify`, `publish` and `release` jobs, with
        `workflow_dispatch` only and actions pinned to commit SHAs. Add `yaml` as a dev dependency and
        `test/workflows/publish-workflow.test.ts` for the trigger, the ref check before checkout, the environment
        on `publish` only, no `npm ci` in `publish`, and SHA pins.
        _Done 2026-12-09: actions pinned to the v4 releases `ci.yml` uses; inputs reach `run` steps only
        through `env`. 12 structure tests; 1136 tests pass in both configurations. `actionlint` was not run
        (not installed here); the first real run is the end-to-end check._
  - [x] 13.5 Add `scripts/release-settings-lib.mjs` (`evaluateSettings`) and `scripts/check-release-settings.mjs`,
        with `test/scripts/release-settings-lib.test.ts`: one passing snapshot and one fixture per failing check,
        including a `403` read.
        _Done 2026-12-09: plus `release-settings-lib.d.mts`, and `--snapshot` / `--write-snapshot` options. 18
        tests; 1154 tests pass in both configurations. A live read-only run before any settings change: 1 pass
        (no npm repository secret), 5 fail (tag ruleset, Actions approval, ruleset options, no CODEOWNERS, no
        environment), as expected before task 14._
  - [x] 13.6 Add `.github/CODEOWNERS` assigning `/.github/`, `/scripts/`, `/package.json` and
        `/package-lock.json` to `@aniket-zap @sudhanshu-zap`. Run `check-release-settings.mjs` against a local
        snapshot to confirm the CODEOWNERS check passes.
        _Done 2026-12-09: a snapshot of the live settings with this file in place passes the CODEOWNERS check
        (2 pass, 4 fail; the rest are task 14). GitHub's own CODEOWNERS syntax check
        (`GET /repos/{r}/codeowners/errors`) can run only once the file is pushed (task 14.1)._
  - [x] 13.7 Rewrite the "Releasing" sections of `README.md` and `CONTRIBUTING.md` for the new flow; remove the
        tag-push wording, `npm run release` and the GitHub Packages note. The README doc-import test stays green.
        _Done 2026-12-09: README doc tests green. The README was identical on all three branches; `staging`
        gets this version through PR #18, but `main` keeps the old "Releasing" text until a separate README-only
        pull request to `main` (task 14.5)._
  - [x] 13.8 From a fresh clone of the branch: `npm ci`, lint, format check, typecheck, build, both test
        configurations, `npm pack --dry-run` (same 30 files; no new script is packed) and `scan tree`. Record the
        results in `progress.md` and the phase in `docs/PROGRESS.md`.
        _Done 2026-12-09: all pass; details in `progress.md`._
  - [x] 13.9 Fix the eight findings of the code review of PR #19: check `can_admins_bypass` in the environment
        check; undo correctly from a detached HEAD; read parent rulesets with `includes_parents=true`; paginate
        list reads; call npm through a shell on Windows; run `test:coverage` in `verify`; exit 2 on non-JSON
        `npm view` output; print the repository, ref and account that `check-release-settings.mjs` read. Each
        with a test where it can be tested.
        _Done 2026-12-09: 9 new tests, including a fake `gh` and a fake `npm` on `PATH`; reverting the
        detached-HEAD, parent-ruleset or admin-bypass fix makes its test fail. 1163 tests pass in both
        configurations and under coverage. The Windows npm path has no test (no Windows runner)._
  - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11_

## Merge-into-`main` release flow (Requirement 6 as changed on 9 Dec 2026)

Tasks 15.1–15.7 are commits on `fix/release-path` (PR #19). Each leaves `npm run typecheck`, `npm test` and
`npm run test:mapped` green.

- [x] 15. A merge into `main` starts the release; a second maintainer approves it
  - [x] 15.1 Add `decideRelease` to `scripts/release-lib.mjs` (and its types): already published → no release;
        failures for a malformed or prerelease version, either lockfile version, a missing changelog heading and a
        `vV` tag on another commit; a tag on `HEAD` accepted. Unit tests for each case. `checkPublishable` stays
        until 15.2.
        _Done 2026-12-09: 11 new tests; 1174 tests pass in both configurations._
  - [x] 15.2 Rewrite `scripts/publish-checks.mjs` around `decideRelease`: version from `package.json`, no
        `--version` option, tag and `HEAD` commits from Git, `release` and `version` written to `$GITHUB_OUTPUT`
        when set, exit 0 / 1 / 2. Remove `checkPublishable` and its tests. Update
        `test/scripts/publish-checks.test.ts`: nothing to release, release, lockfile mismatch, tag on another
        commit, tag on `HEAD`, the output file, and the fake-`npm` cases.
        _Done 2026-12-09: 12 tests in the rewritten file; 1158 tests pass in both configurations (the removed
        `checkPublishable` and tag-based tests account for the drop). Run on this repository it refuses `0.1.0`
        because `v0.1.0` points to `4fadb89`, as the design expects. `publish.yml` still passes `--version` until
        15.3; it runs on no event before then._
  - [x] 15.3 Rewrite `.github/workflows/publish.yml`: `push` to `main` only; the `main` ref check first;
        `publish-checks` before `npm ci`; the remaining `verify` steps, `publish` and `release` only when
        `release == 'true'`; `release` creates the annotated tag on `github.sha` (or keeps one already there) and
        the GitHub Release. Update `test/workflows/publish-workflow.test.ts`.
        _Done 2026-12-09: 19 workflow tests, three of which run the release job's tag script with `bash` against a
        temp repo and a bare `origin`. A re-run keeps an existing tag and an existing GitHub Release. 1165 tests
        pass in both configurations. `actionlint` not run._
  - [x] 15.4 In `.github/workflows/ci.yml`, run on pushes to `main` too (including `denylist`) and add the
        `branch-source` job. Add `test/workflows/ci-workflow.test.ts`, which runs the job's script with `bash` for
        each base and head: `dev` → `staging` and `staging` → `main` pass, any other head into them fails, a fork's
        `dev` or `staging` fails, other bases and pushes pass.
        _Done 2026-12-09: `branch-source` became its own workflow, `.github/workflows/branch-source.yml`, which
        also runs on `edited`, so retargeting a pull request re-runs it (design updated). 14 tests in
        `ci-workflow.test.ts`, running the job's script with `bash`._
  - [x] 15.5 Update the settings check: read the default branch (`GET /repos/{r}`) to resolve `~DEFAULT_BRANCH`;
        rulesets on `dev`, `staging` and `main` with the three pull-request options; merge commits only and
        `branch-source` required on `staging` and `main`, plus the four CI checks on `main`; environment branch
        `main`; tag ruleset with `update` and `deletion`. Update both settings test files.
        _Done 2026-12-09: 8 checks (repository read added; rulesets that apply to a branch are combined, as
        GitHub enforces them together; allowed merge methods are the repository's narrowed by each ruleset).
        Breaking the `~DEFAULT_BRANCH` or merge-method logic fails 22 and 20 tests. 1184 tests pass in both
        configurations. Live, before task 14.3: 1 pass, 7 fail, each naming what is missing per branch._
  - [x] 15.6 Rewrite README "Branches" and "Releasing" and CONTRIBUTING "Releasing" for the merge-into-`main`
        flow. README doc tests stay green.
        _Done 2026-12-09: CONTRIBUTING "Branches" updated too. README doc tests green._
  - [x] 15.7 From a fresh clone: every gate, both test configurations, coverage, `npm pack --dry-run` (30 files),
        `scan tree`, `scan history`. Record results in `progress.md` and the phase in `docs/PROGRESS.md`.
        _Done 2026-12-09: all pass; details in `progress.md`. Pushed to PR #19; CI green._
  - _Requirements: 4.1, 4.3, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.12, 6.13, 6.15_

## Hardening after the second review of PR #19 (R6.17–6.21)

Tasks 16.1–16.6 are commits on `fix/release-path`. Each leaves `npm run typecheck`, `npm test` and
`npm run test:mapped` green.

- [x] 16. No dropped, stuck or backwards releases
  - [x] 16.1 In `scripts/release-lib.mjs` (and its types), make `decideRelease` refuse a version not greater than the
        highest stable published version (prereleases ignored; "already published" still checked first), and return
        `warnings`, with one for a published version that has no `vV` tag. Unit tests for both.
        _Done 2026-12-09: 9 new tests (45 in `release-lib.test.ts`), including numeric rather than text comparison
        and a highest version that is not the last one listed._
  - [x] 16.2 In `scripts/publish-checks.mjs`, print each warning (`::warning::` in Actions) and also write `name` to
        `$GITHUB_OUTPUT`. Update `test/scripts/publish-checks.test.ts`: the warning, the `name` output, and a version
        below the highest published.
        _Done 2026-12-09 (written by a parallel session, reviewed and run here): warnings printed, `name` output; 4 new tests._
  - [x] 16.3 In `.github/workflows/publish.yml`: `queue: max` in `concurrency`; `retention-days: 30`; a `name`
        output from `verify`; the publish step compares the tarball's `sha512` integrity with
        `npm view <name>@<V> dist.integrity` before publishing (publish when empty, succeed when equal, fail when
        different). Update `test/workflows/publish-workflow.test.ts`, including runs of the publish step with `bash`
        against a fake `npm` for all three cases.
        _Done 2026-12-09 (parallel session, reviewed here): the publish step needs exactly one tarball and fails closed on any registry error other than E404. 10 new tests, 6 running the step with `bash` against a fake `npm`. Removing `queue: max` or the integrity comparison fails a test._
  - [x] 16.4 In `.github/workflows/branch-source.yml`, pass the pull request title and body through `env` and fail a
        pull request into `main` whose title or body has a skip marker, ignoring case. Update
        `test/workflows/ci-workflow.test.ts` for each marker, in title and body, upper and lower case, and for a pull
        request into `staging`, which has no such rule.
        _Done 2026-12-09 (parallel session, reviewed here): also catches `skip-checks:true` without a space and reports a wrong source and a marker together; 28 new tests. Making the match case-sensitive fails 12 of them._
  - [x] 16.5 Add the operating notes (prompt approval, rejected approvals, hand-made tags) to README "Releasing".
        README doc tests stay green.
        _Done 2026-12-09 (parallel session, reviewed here): four notes, including keeping skip markers out of PRs into `main`. README doc tests green._
  - [x] 16.6 From a fresh clone: every gate, both test configurations, coverage, `npm pack --dry-run` (30 files),
        `scan tree`, `scan history`. Record results in `progress.md` and the phase in `docs/PROGRESS.md`.
        _Done 2026-12-09: all pass at `a7282c7`; details in `progress.md`._
  - [x] 16.7 Make `scripts/release.mjs`'s header, `--publish` error and `prepare` success message describe the
        merge-into-`main` flow instead of tagging and running Publish on `staging` (review of PR #18, P3). Tests
        assert the new wording and the absence of the old.
        _Done 2026-12-10: 2 assertions added to the success test, 1 new test for `--publish`._
  - _Requirements: 6.17, 6.18, 6.19, 6.20, 6.21, 6.13_

## Release path operations (each step confirmed by the maintainer)

- [ ] 14. GitHub changes for Requirement 6
  - [x] 14.1 Scan the PR description, then open a PR from `fix/release-path` to `dev` with `@sudhanshu-zap` as
        reviewer. All CI jobs green.
        _Done 2026-12-09: PR #19. Review on 2026-12-09 requested the change that became task 15._
  - [x] 14.2 After tasks 15 and 16, push them to PR #19, update its description, reply on the P2 thread, and ask for
        review again. After it merges,
        scan and post a reply on each of the two review threads on PR #18, reworded for the merge-into-`main` flow.
        _Done 2026-12-10: tasks 15 and 16 were pushed to PR #19, its description updated, the P2 thread answered and
        review requested again; it merged at `a5c7ddb`. Each of the two PR #18 threads now has a reply reworded for
        the merge-into-`main` flow, scanned clean before posting. Correction: the `publish.yml` reply sat in an
        unsubmitted draft review until 05:36 UTC on 2026-12-10; see `progress.md`._
  - [ ] 14.3 Settings, one go-ahead each, in this order: Actions may not approve pull requests;
        `dev-staging-protection` and `default-protection` require last-push approval, thread resolution and
        code-owner review; `staging` and `main` allow merge commits only (`dev-staging-protection` covers `dev`
        too: either split it or accept merge commits on `dev`) and require `branch-source`, and `main`
        also requires `test`, `denylist`, `install-smoke` and `example-smoke`; the `npm-publish` environment with
        `main` as the only branch, `@aniket-zap` and `@sudhanshu-zap` as required reviewers, self-review prevented
        and administrator bypass off; the tag ruleset on `refs/tags/v*` blocking update and deletion; confirm no
        org-level npm secret; then, last, the npm token in the environment only.
  - [ ] 14.4 Run `check-release-settings.mjs`; every check passes. Record the output in `progress.md`.
  - [ ] 14.5 After PR #18 merges and the purge (R2.5, R6.16) is confirmed: run `release:prepare -- 0.1.1`, merge
        its PR into `dev`, then `dev` into `staging`, then open the first `staging` → `main` PR. `0.1.1` must be in
        that first merge, or the run fails on the existing `v0.1.0` tag.
  - [ ] 14.6 The merge into `main` starts Publish. The other maintainer approves; the run publishes `0.1.1`, tags
        `v0.1.1` and creates the GitHub Release. Then move the npm credential to trusted publishing. `v0.1.0` stays
        an unpublished tag (maintainer decision, 9 Dec 2026).
  - _Requirements: 6.12, 6.14, 6.16_
