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
