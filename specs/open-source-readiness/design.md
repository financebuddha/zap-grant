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

## Testing

| Check | Proves |
| --- | --- |
| Unit tests for the scanner (`test/scripts/scan-denylist.test.ts`), using a temp Git repo and a temp denylist | Exit codes 0, 1 and 2; matching is case-insensitive; matched text is never printed; `#` comments are ignored |
| Existing suites, both configurations | The renames changed no behaviour |
| `install-smoke`, `example-smoke` | R4.3, R5.2 |
| `scan tree`, `scan dir`, `scan history`, `scan github` (manual, in the runbook) | R1.1, R1.4, R2.1, R2.2 |

## Compatibility

No exported API changes, and the library's behaviour is unchanged. The package moves from `UNLICENSED`/private to
Apache-2.0/public, which is a distribution change rather than a semver change, so the version stays `0.1.0`. The
history rewrite breaks existing clones and PR links to commits, so the runbook tells the team.
