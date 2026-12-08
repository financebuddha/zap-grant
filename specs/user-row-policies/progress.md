# User Row Policies — Implementation Progress

Tracks `specs/user-row-policies/tasks.md`. Mirrors the other features' `progress.md` format.

## Status legend
- [ ] Not started
- [~] In progress
- [x] Done (typecheck + `npm test` + `npm run test:mapped` passing for the slice)

## Current step
**All 10 tasks complete (initial pass).** Exported from `zap-grant` (generators, admin functions, `userRowWhere`,
types) and `zap-grant/adapters/backends/pg` (`createPgUserRowPolicyRepository`), documented in README §13, the
integration guide (UC10) and `CHANGELOG.md`.

## Slices

1. **[x] Types, validation, defaults** — `policy-types.ts`, `validation.ts`, `normalize.ts`.
2. **[x] Base SQL** — `sql-base.ts` (policy table + CHECKs + audit) and `sql-functions.ts` (`zg_user_row_check`,
   `zg_user_row_filter` for all six support shapes).
3. **[x] Per-table SQL** — `sql-table.ts` (`RESTRICTIVE`, standalone base policy, writes filtered by default).
4. **[x] Decision → WHERE** — `decision.ts`.
5. **[x] Real-DB fixtures** — `test/user-row-policies/fixtures*.ts`.
6. **[x] Repository** — `pg-user-row-policies.ts`, `pg-user-row-introspection.ts`, `pg-user-row-mapping.ts`,
   `admin.ts`, `where.ts`.
7. **[x] Enforcement tests** — `enforcement.test.ts` (as the non-owner app role).
8. **[x] Support shapes, both mappings** — `shapes.test.ts`.
9. **[x] Equivalence + performance** — `equivalence.test.ts` (336 generated `userRowWhere` ≡ RLS cases),
   `performance.test.ts` (`zg_user_row_filter` called exactly once per statement over 1 006 rows, every shape).
10. **[x] Public API, docs, changelog** — exports, `public-api.test.ts`, README §13, UC10, CHANGELOG.

## Decisions and corrections made during implementation

- **Writes are filtered by default (`includeWrites: true`).** The approved design defaulted to reads-only. Task 7
  proved that with a `SELECT`-only restrictive policy Postgres filters `UPDATE` / `DELETE` only when they read columns:
  a user who could see no rows deleted all of them with a bare `DELETE`. The default was flipped (approved by the
  user); `includeWrites: false` remains as an explicit, documented opt-in. Requirement 7 and 13.4 were rewritten.
- **`resolveDecision` / `userRowWhere` need a pool.** Binding the user id and rolling back on a caller's client could
  end the caller's own transaction; given a client they throw `ConfigError`. CRUD accepts a pool or a client.
- **Requirement 2.9 / 2.10 added at design time:** compared columns must be text-like, `uuid`, integer, `numeric` or
  `boolean` (one stable text form for both sides), and no support/junction table may itself be protected (no
  recursive evaluation).
- **`standalone: false` drops an earlier base policy,** so switching modes can never leave an allow-all policy behind.
- **Bypass via an inactive assignment** is only excluded when the core mapping names the `active` column (as with the
  role-based row policies); covered under `npm run test:mapped`.
