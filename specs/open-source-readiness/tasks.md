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

- [ ] 12. README-only `main` and `staging`, code on `dev`
  - [x] 12.1 Update `requirements.md` (R2.4, R4.1, R4.3), `design.md` (branch model, CI summary) and this file.
  - [x] 12.2 Add a "Branches" section to `README.md`; run CI on pushes to `dev` and `staging` instead of `main`.
  - [ ] 12.3 Build, locally, a signed-off root commit `R` (`README.md`, `LICENSE`, `NOTICE`, `SECURITY.md`) and a
        signed-off commit `C` on top of it with the reviewed tree plus 12.1–12.2. A fresh clone of `C` passes lint,
        format check, typecheck, build, both test configurations, `scan tree` and `scan history`.
  - [ ] 12.4 Disable `publish.yml` so moving the tag cannot publish.
  - [ ] 12.5 Force-push `R` to `main`, push `R` as `staging` and `C` as `dev`, and move `v0.1.0` to `C`.
  - [ ] 12.6 Open a pull request from `dev` to `staging`; all CI jobs green.
  - _Requirements: 2.4, 4.1, 4.3_
