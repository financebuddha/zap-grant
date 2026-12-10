# Open-source readiness: progress

Counts only. This file never names a denylisted term; run the scanner locally with the private denylist to see them.

## Denylist

- 2026-12-08: draft denylist written outside the repo (`../zap-grant-denylist.txt`, 19 patterns) for maintainer
  review. Not yet reviewed.

## Scan results

| Date | Scan | Scope | Result |
| --- | --- | --- | --- |
| 2026-12-08 | `scan tree` (task 1.3, first run) | tracked files at `50a6815` + task 1 | 750 hits in 75 files |
| 2026-12-08 | `scan tree` after task 2 | `src/` | 0 hits under `src/` |
| 2026-12-08 | `scan tree` after task 3 | `test/` | 0 hits under `test/`; 1061 tests before and after, both configurations green |
| 2026-12-08 | `scan tree` after task 4 | whole tree | 0 hits |
| 2026-12-08 | `scan dir` on the unpacked `npm pack` tarball (task 4.4) | 29 files, 8 `.map`, 5 `.d.ts` | 0 hits |

## Removed rather than rewritten (task 4.2, 4.3)

Paths only.

- `specs/admin-ui-gaps/consumer-migration.md` (file deleted; links now point to `migrations/0003_admin_ui_gaps.sql`)
- `docs/Reference Branches.md` (file deleted)
- `specs/user-row-policies/tasks.md`: the "After the library" section (deleted)

Rewritten in place (consumer references replaced with generic wording): `specs/admin-ui-gaps/design.md`,
`specs/admin-ui-gaps/requirements.md`, `specs/admin-ui-gaps/progress.md`, `specs/admin-ui-gaps/tasks.md`,
`specs/user-row-policies/requirements.md`, `specs/user-row-policies/tasks.md`,
`docs/Row & Column Security Integration.md`, `test/adapters/pg.text-ids.test.ts` (one comment).

The `main-code-dist` branch (R1.5) is not rebuilt: task 11.6 deletes every branch other than `main`, so no committed
build output remains.

## README (task 6)

- The documented install, `npm install github:financebuddha/zap-grant#v0.1.0`, needs a `v0.1.0` tag. No tag exists
  today, and task 11.6 deletes every tag, so the maintainer creates `v0.1.0` on the squashed `main` after task 11.
- Extracting the quickstart (`test/readme/quickstart.ts`) found two README errors, now fixed: the `accessMap` literal
  did not type as `AccessMap`, and `scopeWhere` was called with a `Scope | null`.

## Example (task 7)

- 2026-12-08: `examples/basic-app` installed from the `npm pack` tarball in a scratch copy: example typecheck passes,
  seed runs twice in a row, `scripts/smoke.mjs` passes (Alice 200 with 2 in-scope rows; Frank and Alice-in-Banana
  403), and the playground runs. Against the previous `server.ts`, the smoke script fails with
  `ERR_PACKAGE_PATH_NOT_EXPORTED`, as intended.
- Also fixed while there: the error handler used `instanceof` on error types that are interfaces (it could not
  compile), and reseeding failed because the seed's `DROP TABLE` list missed `role_parents` and
  `module_field_catalog`.

## Phase status (2026-12-08)

| Task | Status |
| --- | --- |
| 1. Denylist scanner | Done. Draft denylist awaits maintainer review. |
| 2. Scrub library source | Done |
| 3. Scrub tests | Done |
| 4. Scrub docs and specs | Done |
| 5. License and package metadata | Done except 5.5: owner's approval must be recorded in the PR description before merge |
| 6. README matches what ships | Done |
| 7. Example uses public entry points only | Done |
| 8. CI jobs | Done: `ZG_DENYLIST` secret added; all four jobs green on PR #17 (run 48008848244) |
| 9. Changelog and progress | Done |
| 10. Final branch check | Done (results below) |
| 11. GitHub cleanup | 11.1–11.6 done; 11.7 waits for GitHub Support (see below) |

## Final branch check (task 10, 2026-12-08)

Fresh `git clone --branch chore/open-source-readiness` at `a9fde4b`, Node 26 locally (CI uses `.nvmrc`, Node 20),
Postgres 16 in Docker.

| Check | Result |
| --- | --- |
| `npm ci` | pass |
| `npm run lint` | pass |
| `npm run format:check` | pass |
| `npm run typecheck` | pass |
| `npm run build` | pass |
| `npm run test:coverage` | pass: 1062 tests; coverage 96.74 % statements, 91.02 % branches, 98.79 % functions, 96.74 % lines |
| `npm run test:mapped` | pass: 1062 tests |
| `npm pack --dry-run` | pass: 30 files, `LICENSE` and `NOTICE` included, no tests, specs or fixtures |
| `scan tree` | 0 hits |
| `scan dir` on the unpacked tarball | 0 hits |

Not covered here: `scan history` and `scan github` (task 11), and a real CI run of the new jobs (task 8.4).

## History baseline (read-only, 2026-12-08)

`scan history` over every local ref (local branches and remote-tracking refs, before any cleanup): 820 hits in 74
commits, 0 in ref names. Task 11.2's orphan commit leaves all of them behind; GitHub's `refs/pull/*` keep them until
the Support purge in 11.7.

## Repo-wide review follow-up (2026-12-08)

Fixed on the same branch after a repo-wide review for similar issues: a README import from the wrong entry point and
a wrong `@example` path (now guarded by `test/readme/doc-imports.test.ts`); shipped TSDoc and published migration
comments that named removed adapters or missing paths; broken `playground` scripts; dead GraphQL/Apollo test config;
a root lockfile still listing 206 removed packages; stale type chunks packed from earlier builds; Node 20 now
required; identity-provider examples made provider-neutral; and specs that cite files not in the repository are
annotated rather than rewritten.

## GitHub cleanup (task 11, 2026-12-08)

Each step was confirmed by the maintainer before it ran.

- 11.1: mirror backup of GitHub (20 branches, 19 `refs/pull/*` refs) and a bundle of the local repository (56 refs),
  both outside the repository and private.
- 11.2: one signed-off parentless commit of the merged tree; a fresh single-branch clone passed `scan tree` and
  `scan history`.
- 11.3: force-pushed to `main` (a bypass of the "default-protection" ruleset, which is unchanged); CI green on `main`.
- 11.4: PRs #4, #5 and #7 closed with a note.
- 11.5: `scan github` found 4 hits in the bodies of PRs #13, #14 and #16; the bodies were edited and their earlier
  revisions deleted from the edit history by the maintainer. `scan github` and the edit-history check are clean.
- 11.6: the 19 other branches deleted from GitHub after being fetched into the local repository under
  `refs/backup/origin-20261208/`; the list is kept outside the repository. No tags existed.
- `v0.1.0` tagged. Pushing it started `publish.yml`, which was cancelled during the build step; nothing was
  published.
- 11.7: Support request drafted outside the repository; a mirror clone still shows 16 `refs/pull/*` refs and 90
  commits until GitHub purges them.
- Then the maintainer changed the branch model (task 12).

## Read-only check before Requirement 6 (2026-12-09)

Fresh clone of `origin/dev` at `4fadb89` and a fresh `--mirror` clone of GitHub, both outside the repository.

| Check | Result |
| --- | --- |
| `scan tree` with no denylist | exit 2, message names the missing input |
| `npm ci`, lint, format check, typecheck, build | pass |
| `npm test` / `npm run test:mapped` | 74 files, 1063 tests, both pass |
| `scan dir` on `dist/` | 0 hits |
| `npm pack` tarball (30 files) + `scan dir` | 0 hits |
| Mirror: refs | branches `dev`, `main`, `staging`; tag `v0.1.0`; 18 `refs/pull/*`; 92 commits |
| `scan history`, branches and tag only (2 commits) | 0 hits |
| `scan history`, whole mirror | 564 hits, all in commits reachable only from `refs/pull/*` (waits for 11.7) |
| `scan github` | 0 hits |

The Actions API reports `publish.yml` as `deleted` (absent from `main`), not disabled, and the `v0.1.0` push started
a Publish run that was cancelled. Requirement 6 replaces the tag trigger.

## Task 13: release path (2026-12-09)

Fresh `--no-local` clone of `fix/release-path` at `bdf0887` (8 commits on top of `dev` at `4fadb89`), outside the
repository.

| Check | Result |
| --- | --- |
| `npm ci`, lint, format check, typecheck, build | pass |
| `npm test` / `npm run test:mapped` | 79 files, 1154 tests, both pass (91 new tests in 5 files) |
| `npm pack --dry-run` file list | 30 files, identical to `dev`; no script, test, spec or workflow is packed |
| `scan tree`, `scan history` (branch only), `scan dir` on the unpacked tarball | 0 hits each |
| `node scripts/publish-checks.mjs --version 0.1.0` on the branch | refuses on the tree check only (the branch is past `v0.1.0`); npm reports `zap-grant` as not published |
| `node scripts/check-release-settings.mjs`, live and read-only, before task 14 | 1 pass (no npm repository secret), 5 fail (tag ruleset, Actions approval, ruleset options, CODEOWNERS not yet on GitHub, no `npm-publish` environment) |

Not run: `actionlint` (not installed; the Docker run was not allowed) and the GitHub Actions CI jobs (the branch is
not pushed until task 14.1).

## Task 15: merge-into-`main` release flow (2026-12-09)

Fresh `--no-local` clone of `fix/release-path` at `b89eb76`, outside the repository.

| Check | Result |
| --- | --- |
| `npm ci`, lint, format check, typecheck, build | pass |
| `npm run test:coverage` (thresholds) / `npm run test:mapped` | 81 files, 1184 tests, both pass |
| `npm pack --dry-run` file list | 30 files |
| `scan tree`, `scan history` (branch only), `scan dir` on the unpacked tarball | 0 hits each |
| CI on PR #19 at `b89eb76` | `test`, `denylist`, `install-smoke`, `example-smoke` and the new `branch-source` pass |
| `node scripts/publish-checks.mjs` on this repository | refuses `0.1.0`: `v0.1.0` points to `4fadb89` (why `0.1.1` goes first) |
| `node scripts/check-release-settings.mjs`, live and read-only, before task 14.3 | 1 pass (no npm repository secret), 7 fail |

Not run: `actionlint`, and a real Publish run (it starts only on a push to `main`).

## Task 16: hardening after the second review (2026-12-09)

Fresh `--no-local` clone of `fix/release-path` at `a7282c7`, outside the repository. Tasks 16.2–16.5 were written by
a parallel session on the same branch; they were reviewed against the spec, run, and spot-checked by breaking a
safeguard (each break below fails a test) before being committed.

| Check | Result |
| --- | --- |
| `npm ci`, lint, format check, typecheck, build | pass |
| `npm run test:coverage` (thresholds) / `npm run test:mapped` | 81 files, 1233 tests, both pass |
| `npm pack --dry-run` file list | 30 files |
| `scan tree`, `scan history` (branch only), `scan dir` on the unpacked tarball | 0 hits each |
| Removing `queue: max` / the integrity comparison / case-insensitive markers | 1 / 1 / 12 tests fail |

Not run: `actionlint`, and a real Publish run (it starts only on a push to `main`).

## Task 14.2: PR #18 review threads (2026-12-10)

PR #19, carrying tasks 13–16, merged into `dev` as `a5c7ddb` on 2026-12-10. Both review threads on PR #18 still
apply to the old tag-based flow, so each got a reply reworded for the merge-into-`main` flow:

- `publish.yml` thread: no tag trigger; a release starts on a push to `main`, which receives only `staging` through
  `branch-source`.
- `scripts/release.mjs` thread: `release:prepare` commits the manifest, lockfile and changelog together, and
  `decideRelease` refuses a lockfile mismatch before `npm ci`.

Both replies passed `scan dir` with the private denylist (0 hits) before posting. Comments:
[`r4866906069`](https://github.com/financebuddha/zap-grant/pull/18#discussion_r4866906069),
[`r4866906063`](https://github.com/financebuddha/zap-grant/pull/18#discussion_r4866906063). Neither thread is
resolved; that is the reviewer's call.

**Correction (2026-12-10):** the `release.mjs` reply (`r4866906063`) was visible from 03:05 UTC, but the
`publish.yml` reply (`r4866906069`) was left in an unsubmitted draft review, so only its author could see it. The
reviewer approved PR #18 at 03:31 UTC without it. The draft was submitted as a comment at 05:36 UTC, which made
the reply visible. The reviewer's later P3 comment on `scripts/release.mjs` is answered in PR #20 (task 16.7):
[`r4867949398`](https://github.com/financebuddha/zap-grant/pull/18#discussion_r4867949398).
