# zap-grant — Design Review

**Date:** 24 Nov 2026
**Scope:** Branch `main-code`, HEAD `ef7f442` (working tree). Core engine, adapters, policy subsystems, migrations, specs, docs, changelog and branch history.

> **Note (2026-12-08):** this review predates the open-source release, whose history was squashed into one commit.
> Branch and commit references (`main-code`, `ef7f442`, line numbers) describe the code at review time and no longer
> resolve in this repository.

**Purpose:** A design review framed around the real-world journey from shipping to usage, with recommendations for what an industry-standard RBAC library should look like. This is analysis, not an implementation spec.

---

## 1. Where the repo actually is

`zap-grant` is an **in-process, Postgres-backed, "plain SQL you can paste into psql" authorization library** for multi-tenant SaaS apps. The model is lean:

- `assignments(user, role, org, department)` is the single binding fact; `grants(role, department, module, actions[])`; `roles.is_admin + assignment.department_id IS NULL` = whole-org admin.
- `check()` is one query, `enforce()` gates endpoints from an `accessMap`, `scopeWhere()` returns row-filter SQL the app must apply itself.
- Layered on top (all marked *experimental*): role inheritance, Postgres RLS, column masking, a module-field catalog, and audit-metadata triggers.

The important lifecycle finding: **this is pre-usage, not post-ship.** `package.json` is still `"private": true` / `"UNLICENSED"`; `CHANGELOG.md:10` says "the package has never been published"; all real work is on `main-code` while `main`/`staging` sit at the initial commit; the changelog's removal rationale says multi-backend support was cut "without a second real consumer to justify it" — i.e. exactly **one** internal consumer. Specs reference files that don't exist, the README says RLS is *read-only SELECT* (`README.md:321`) while the generator now emits `FOR ALL ... USING/WITH CHECK` (`src/engine/row-policies/sql.ts:293-296`), and the integration doc says `FORCE ROW LEVEL SECURITY` (`docs/Row & Column Security Integration.md:220`) while the code deliberately emits `ENABLE`. That's the good news: **you still get to fix the design before it hardens into a 1.0 contract.**

> **Superseded (2026-12-08):** the package is now Apache-2.0 licensed and no longer `"private"`; see
> `specs/open-source-readiness/`.

---

## 2. What is genuinely excellent

- **Functional core / imperative shell**: `check`/`explain`/`enforce` import adapters via `import type` only; zero runtime deps in core; dependencies injected; no singletons, no `console`, no `process.env`.
- **Fail-closed everywhere**: no rows → deny; unmapped endpoint → deny; empty `departmentIds` → no rows.
- **Security-critical SQL is one round-trip**, all values parameterized, all identifiers validated (`/^[a-zA-Z_][a-zA-Z0-9_]*$/`) and double-quoted.
- **Generators never execute DDL** — they return `{ sql }` for review. Idempotent `DROP IF EXISTS` / `CREATE OR REPLACE`.
- **Real Postgres enforcement tests** with a `NOBYPASSRLS` non-owner role, and an unusually candid post-mortem of the discarded `INSTEAD OF` write-trigger design (silent data loss via masked `NEW` rows, broken `RETURNING`, ignored defaults). That discipline is the best thing in this repo.

---

## 3. What will hurt when this ships to real usage

### P0 — production-safety / correctness

1. **The identity-aware pool silently breaks application transactions.** `createIdentityAwarePool` is marketed as "no call-site changes" (`README.md:349-362`), but `runWithIdentity` opens its own `BEGIN` and `COMMIT` around *every single query* (`src/engine/row-policies/async-pool.ts:45-53`). With identity bound, two `.query()` calls get two clients and two transactions — locks, temp tables, multi-statement atomicity all vanish.
2. **Possible identity leak on commit/rollback failure (plausible, not demonstrated).** `client.release()` is called with no error argument (`src/engine/row-policies/async-pool.ts:67`), and the comment justifying it (:58-63) is muddled — node-postgres only destroys the connection when `release(err)` receives an error. A failed ROLLBACK *could* return a client to the pool with another user's transaction-local GUCs still set. In practice a failed ROLLBACK usually means a broken connection the pool drops anyway, so this is narrow; but passing the error to `release(err)` is a cheap, correct fix. The identical pattern exists in `withRowPolicyIdentity` (`src/engine/row-policies/session.ts:70-92`), so fix both (ideally via one shared helper — see P1).
3. **Column masking has a base-table bypass (by design, under-documented).** Masking exists only as a view-level `CASE` in the select list (`src/engine/column-policies/sql.ts:312-316`), so any direct query on the base table sees all PII unless the app role is denied `SELECT` on it. This is the *same* privilege contradiction that killed the write-trigger design — still unresolved on the read path. *Correction to an earlier draft:* the claim that `security_invoker` without `security_barrier` leaks unmasked values via predicate pushdown is overstated. The view has no WHERE of its own, and the planner inlines the `CASE` expression into any outer filter, so a leaky function receives the already-masked value. `security_barrier` is defence in depth, not a demonstrated fix. Action: document the base-table `REVOKE` requirement and verify it (see `doctor`), and consider `security_barrier` as hardening.
4. **`scopeWhere` is a fail-open integration boundary.** `alias`, `decl.org`, `decl.department` are raw-interpolated with no runtime validation (`src/engine/scope.ts:30,42,46`), a declaration with only `department` returns `TRUE` (silently disables *all* filtering, :23-25), and a wrong `paramOffset` silently mis-binds params. Combined with the "no automatic query filtering" philosophy, one forgotten `scopeWhere()` leaks rows. The `assertAllTablesScoped` helper helps, but coverage is a test-time convention, not a runtime guarantee.
5. **RLS is inert if misconfigured and dangerously default-deny if applied early.** `ENABLE` (not `FORCE`) + invoker functions mean the app *must* use a dedicated non-owner `NOBYPASSRLS` role or every policy is silently bypassed. "Seed policies before apply" is documented but, as the source admits, "structurally cannot" be enforced (`src/engine/row-policies/sql.ts:243-250`). For a library whose value proposition is security, *documenting* the critical setup step is weaker than *verifying* it.
6. **Whole-org access is conflated with `isAdmin`.** Grants require a non-null department (`migrations/0000_init.sql:17`), departments and roles are global (no `org_id`), and the only whole-org capability is the all-or-nothing admin bypass. "Read-only auditor across all departments" — the Blueprint's own parked example (`docs/RBAC Blueprint.md:265`) — is unrepresentable. For real multi-tenant SaaS this is the single biggest *expressive* gap.
7. **GUC "UUID guard" is not one.** `'^[0-9a-f-]{36}$'` accepts 36 hyphens, which then throws on `::uuid` instead of failing closed as documented.
8. **Cycle integrity is application-level only.** `role_parents` forbids self-edges but not transitive cycles; raw SQL can create one, contained only by `depth < 50`, which also silently denies legitimate chains longer than 50.

### P1 — API, packaging, coherence

- **`matchesCheckRow` is not exported** from `src/index.ts`, so the advertised pluggable-adapter story has no way to share the allow predicate; the security-critical closure SQL lives in the pg adapter with no cross-backend equivalence test.
- **Error convention contradicts itself**: "export only functions" with `createXError`/`isXError` guessing from `err.name` (`src/shared/errors.ts`) vs `CLAUDE.md:112` still demanding "typed error classes exported" and `instanceof`. Pick one.
- **Audit DDL hardcodes `public.`** while policy generators accept a `schema` option — a silent mismatch for custom-schema consumers.
- **Docs/scripts drift**: dangling spec references, stale playground scripts, the removed `examples/basic-app` still present. For an unpublished library this is cheap to fix now and expensive later. Specifically:
  - `CHANGELOG.md` and code comments cite `specs/role-inheritance`, `specs/audit-metadata`, `specs/module-field-catalog-persistence` and others that are not in the tree; for `rbac` and `row-level-policies` only `integration.md`/`progress.md` exist.
  - `CLAUDE.md` requires `docs/PROGRESS.md` and tests in `__tests__/` mirroring source paths; the repo has neither (tests live in `test/`, progress in `specs/*/progress.md`).
- **Duplicated identity-transaction lifecycle**: `withRowPolicyIdentity` (`session.ts:70-92`) and `runWithIdentity` (`async-pool.ts:38-69`) each hand-roll BEGIN / set identity / COMMIT / ROLLBACK / release. Fixing P0-1/P0-2 should extract one shared helper or the two will drift.
- **Error guards are name-based**: every `isXError` checks only `err.name` (`src/shared/errors.ts`), so any thrown error with a matching name passes the guard. Low risk, but part of settling the error convention.

### P1 — row-policy semantics (new)

- **No tenancy check on the row itself.** `zg_row_visible` (`src/engine/row-policies/sql.ts:~150-220`) only matches policy rows against the caller's assignments; a policy with `{}` constraints makes *every* row of the table visible to that role. Tenant isolation exists only if someone adds an org constraint. That is more permissive than "default deny" implies; document it or require an org column/constraint.
- **Constraint matching is type-fragile.** `(row_data -> col) IN (jsonb_array_elements(allowed))` compares jsonb values, so a policy of `["1"]` never matches an integer column. It fails closed (silently), which will read as a bug to users; validate or coerce at policy-creation time.

### Review corrections

- "No indexes beyond PKs" (earlier draft) was wrong: the `assignments` unique constraint leads with `user_id` (covers the main check lookup), `role_parents` PK covers lookup by child, and `row_policies` has a `(table_name, role_id)` index. The real performance concern is per-row evaluation cost in `zg_row_visible`, not missing indexes.

These are all fixable. The question is what "industry standard" should mean for this library's size.

---

## 4. How an industry-standard RBAC library should be designed

The key strategic choice: **don't try to be Zanzibar.** A central PDP with a consistency model, tuple store, and gRPC API is a *service*, not a library. But you can adopt its *concepts* while keeping the "one query, in-process, pasteable SQL" identity that makes this repo distinctive. Frame it across the shipping lifecycle:

**At design time — the model.**

- Separate the primitives cleanly: **identity** (users/groups) · **roles** (named permission bundles) · **permissions** (verb × resource-type) · **resources and resource hierarchies** · **relationships** (ReBAC: "viewer of folder ⇒ viewer of file") · **conditions** (ABAC: time, IP, resource attributes). Today the model has roles and actions but conflates resource, scope, and relationship into one department column.
- Use a **normalized, tuple-like fact model** — `(subject, relation, object, condition)` — with derived closures computed by one canonical rule set. Add explicit scopes (`org`, `department`, `resource`, `global`) as *data*, not as an overloaded `isAdmin` bit. Add **explicit deny and precedence/combining rules**; default-deny is necessary but not sufficient for real policy.
- Make **compliance/governance** first-class because that's what "industry standard" means in practice: decision logs ("who was allowed what, when, and why"), policy versioning, what-if simulation, delegation, temporary grants/expiry, break-glass. Your audit metadata only records *writes*, not *decisions*.

**At ship time — honesty and safety.**

- Freeze a stable core, publish a real 1.0 with semver and a deprecation policy; move experimental generators to subpath exports with explicit maturity labels rather than dumping three security models into the root export.
- **Enforce the rollout steps mechanically**: ship a `doctor`/`verify` command that checks the app role is non-owner/`NOBYPASSRLS`, counts matching policies, and does a **dry-run "who would lose access" preview** before enabling RLS or pointing queries at the masked view. That converts your documented "structurally cannot prevent" into a workflow.
- One canonical threat-model document; fix `security_barrier`, the pool transaction semantics, and the identifier validation before calling anything stable.

**At usage time — performance and operability.**

- Keep the single-query check, but add `checkMany`/batch APIs, an optional cache with explicit invalidation on admin writes, and published benchmarks/scale targets. Core lookups are already served by the unique/PK indexes, but there is no documented performance envelope; `zg_row_visible` does `to_jsonb(whole row)` + policy scan + assignments `EXISTS` per row and is `STABLE` (never cached) — load-test it.
- Observability hooks: deny-rate and latency metrics, structured decision logs through the existing injected `Logger` (no `console`).
- A shared adapter conformance suite that tests **semantic equivalence** (inheritance, override, admin, scope), not just method presence; export `matchesCheckRow` so alternative adapters can't drift.

**At scale — optional centralization.**

- Offer the *same core rules* behind a sidecar/gRPC PDP for teams that need cross-language enforcement, centralized decision logs, and Zanzibar-like `check`-at-revision consistency — but as an optional deployment, not a rewrite of the library.

---

## 5. Recommended priority order

1. **Before any publish:** fix the identity pool transaction model + `release(err)` (in both `async-pool.ts` and `session.ts`, via a shared helper); harden `scopeWhere` (identifier validation, reject department-only declarations, safe param binding); document the base-table masking `REVOKE` requirement (and consider `security_barrier` as hardening); decide the empty-constraint row-policy semantics; align docs with code; settle the error convention.
2. **Model decisions before 1.0:** decide explicitly whether to add org-scoped/global-scope grants and DB-enforced cycle constraints; move `role_id`-mandatory policies and "no per-org roles" from "revisit later" to a conscious documented decision.
3. **To reach "industry standard":** decision logs + simulation/verify tooling, batch checks + caching, a stable 1.0 API with maturity subpaths, benchmarks, and a real threat-model section.
4. **Longer term:** optional centralized PDP and ReBAC/ABAC primitives, with Zanzibar-compatible vocabulary so users can graduate without a rewrite.

---

## Closing note

The core instinct of this repo — small, pure, SQL-first, fail-closed, honest specs — is the right one. The gap to "industry standard" is not more features; it's **closing the gap between the guarantees the docs imply and the guarantees the code can actually enforce**, then adding governance, verification, and operational ergonomics around the same small core.

Suggested next step: convert §3 P0 items into `specs/design-review/` requirements/design/tasks following the workflow in `CLAUDE.md`, then work them one at a time.
