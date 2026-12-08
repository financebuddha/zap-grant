# Design Review P0 Fixes — Design

Traces to `requirements.md` (R1–R8). Each section names the requirement it satisfies.

> **Status (2026-12-08):** `tasks.md` implemented only R4, plus the later R9 and R10 additions. The other sections
> are design proposals that were not built as written: for example, there is no `src/shared/identifiers.ts` (each
> module keeps its own identifier pattern) and no role-parent guard generator.

## Overview

Eight independent fixes, no new runtime dependencies, no change to the "pure core / injected adapters" layering. Most are local edits to one module; two add a small public API (`verifyRowPolicySetup`, org-wide grants) and one adds database objects (role-parent guard trigger).

Alternatives rejected:

- **R1:** making the pool wrapper reuse one long-lived client per `withCallerIdentity` scope. Rejected: it holds a connection for the whole request (even across `await`s on unrelated I/O), and risks pool exhaustion. Opt-in `withCallerTransaction` gives the same atomicity only where the caller asks for it.
- **R3:** relying on `security_barrier` alone. Rejected: the review showed the leak scenario does not exist today; the real requirement is revoking base-table access, so the design verifies that (R5) and keeps `security_barrier` as hardening.
- **R6:** making `grants.department_id` nullable. Rejected: it is part of the primary key. A separate `org_grants` table keeps `grants` untouched and the migration additive.
- **R8:** enforcing acyclicity only in application code (today). Rejected: raw SQL and other writers bypass it.

Orthogonal finding: the TSDoc on `generateRowPolicyTableSql` (`row-policies/sql.ts:~253`) says Postgres exempts a table's owner "regardless of `FORCE`". That is incorrect: `FORCE ROW LEVEL SECURITY` does subject the owner to policies (superusers and `BYPASSRLS` roles stay exempt). R5's verifier models this correctly and the TSDoc/README wording is corrected in the same task. The library still emits `ENABLE`; changing that is out of scope.

## Public API

New or changed exports from `src/index.ts` (types exported alongside):

```ts
// R1 — pool-level single-transaction scope
export function withCallerTransaction<T>(
  pool: Pool, // the RAW pool; identity-aware wrapper routes to the bound client
  identity: RowPolicyIdentity,
  fn: () => Promise<T>,
  opts?: { session?: RowPolicySessionConfig }
): Promise<T>;

// R3
interface ColumnMaskViewSqlOptions { securityBarrier?: boolean /* default true */ }

// R5
export function verifyRowPolicySetup(
  db: PgExecutor,
  opts: VerifyRowPolicySetupOptions
): Promise<RowPolicySetupReport>;
export interface VerifyRowPolicySetupOptions {
  tables: { schema?: string; table: string }[];
  maskedViews?: { view: { schema?: string; name: string }; baseTable: { schema?: string; name: string } }[];
  policySchema?: string; // default 'public'
  policyTable?: string; // default 'row_policies'
  policyName?: string; // default 'zg_row_access'
}
export interface RowPolicySetupReport {
  ok: boolean; // true iff findings is empty
  role: string; // current_user
  findings: SetupFinding[];
}
export interface SetupFinding {
  code: 'ROLE_BYPASSES_RLS' | 'ROLE_OWNS_TABLE' | 'RLS_NOT_ENABLED' | 'POLICY_MISSING'
      | 'NO_POLICY_ROWS' | 'BASE_TABLE_READABLE';
  target: string; // schema-qualified name
  message: string;
}

// R6
export interface SetOrgGrantsInput { roleId: string; moduleId: string; actions: string[] }
// AdminRepository.setOrgGrants(input) and admin.setOrgGrants(repo, input)

// R8
export const MAX_ROLE_INHERITANCE_DEPTH = 50;
export function generateRoleParentGuardSql(opts?: { schema?: string; table?: string }): { sql: string };
export interface RoleInheritanceDepthError extends Error { name: 'RoleInheritanceDepthError'; childRoleId: string; parentRoleId: string; maxDepth: number }
// createRoleInheritanceDepthError / isRoleInheritanceDepthError, same factory+guard style as existing errors
```

`SchemaMapping` gains `orgGrants: { table; roleId; moduleId; actions }` (default `org_grants`, merged like other tables).

Internal (not exported): `runInIdentityTransaction` (R2), `shared/identifiers.ts` `assertIdentifier`/`IDENTIFIER_PATTERN` (R4), `UUID_GUC_PATTERN` (R7).

## Architecture

### R1 + R2 — identity transactions (`src/engine/row-policies/`)

New `identity-tx.ts` (~60 lines) holds the only copy of the lifecycle:

```ts
async function runInIdentityTransaction<T>(pool, identity, session, work: (client) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  let destroy: Error | undefined;
  try {
    await client.query('BEGIN');
    await setRowPolicyIdentity(client, identity, { session });
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (rollbackErr) { destroy = asError(rollbackErr); }
    throw err;
  } finally {
    client.release(destroy); // COMMIT failure also lands in catch, then ROLLBACK is attempted
  }
}
```

A COMMIT failure falls into the `catch`; we attempt `ROLLBACK` and, if the connection is unusable, release with the error. Where `ROLLBACK` itself succeeds after a failed `COMMIT`, Postgres has already ended the transaction, so the client is clean and returned normally. R2.2 says COMMIT failure releases "with an error argument"; to stay safe and match the requirement, a failed COMMIT always sets `destroy` too (the connection state after a failed COMMIT is not worth trusting). `withRowPolicyIdentity` and `runWithIdentity` both become thin callers. `withRowPolicyIdentity` keeps its signature.

`async-pool.ts` additions (AsyncLocalStorage store changes from `RowPolicyIdentity` to `{ identity, txClient?: PoolClient }`):

- `withCallerIdentity` unchanged: identity only. Each `pool.query()` still runs in its own tx (documented, R1.2). README text is corrected (R1.5).
- `withCallerTransaction(pool, identity, fn)`: calls `runInIdentityTransaction`, stores the client in the store, runs `fn`. A wrapped-pool `.query()` inside it executes on `txClient` (R1.4), so ordinary app code runs atomically.
- Nested `withCallerIdentity` / `withCallerTransaction` inside an existing scope: same identity is a no-op join, a different identity throws `ConfigError('rowPolicy.identity.nested')`. Prevents silently mixing identities.
- `pool.connect()` under a bound identity (R1.1): the proxy returns a thin client proxy. After the caller's first `BEGIN`/`START TRANSACTION` statement completes, the proxy runs `setRowPolicyIdentity` on that same client; later statements pass through untouched. A query issued on that client outside an explicit transaction is wrapped in BEGIN/set/COMMIT the same way `pool.query` is. Transaction state is tracked by matching only statements that begin with `BEGIN`/`START TRANSACTION`/`COMMIT`/`ROLLBACK`/`END` (case-insensitive); anything else (savepoints, `SET TRANSACTION`) passes through. If the proxy cannot determine state it throws `ConfigError` rather than guess, to keep fail-closed.

Alternative considered for `connect()`: throw `ConfigError` when identity is bound. Cheaper and safer but breaks libraries (ORMs) that always call `connect()`. Decision to keep the proxy is revisitable at review; the tests in the contract section lock whichever is chosen.

### R3 — masked view (`column-policies/sql.ts`)

`generateColumnMaskViewSql` emits `WITH (security_invoker = true, security_barrier = true)` by default; `securityBarrier: false` omits the second option. Header comment gains the "app role must have no `SELECT` on the base table" requirement. Planner note: barrier prevents pushing user predicates below the view, so queries that filter on indexed base columns can get slower; the option and a TSDoc note cover that trade-off.

### R4 — `scope.ts`

`src/shared/identifiers.ts` exports `IDENTIFIER_PATTERN` and `assertIdentifier(value, label)` (same regex as today). `scopeWhere` validates `alias`, `decl.org`, `decl.department` (when present) and `paramOffset` (`Number.isInteger && >= 1`), throws `ConfigError` with field names `scopeWhere.alias`, `scopeWhere.decl.org`, etc. A declaration with `department` but no `org` throws; `{}` still returns `TRUE`. Identifiers are also double-quoted (`quoteIdent`) in the emitted SQL as defence in depth, which keeps behaviour for valid names while making the output safe if validation is ever relaxed. The four existing copies of `assertIdentifier` in generators are NOT consolidated here (out of scope); a follow-up can point them at the shared module.

### R5 — verifier (`row-policies/verify.ts`)

Read-only, injected `PgExecutor`, a fixed set of catalog queries (identifiers passed as parameters or validated and quoted):

1. `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user` → `ROLE_BYPASSES_RLS` for every target if true.
2. Per table: `pg_class` (`relrowsecurity`, `relforcerowsecurity`, `pg_has_role(current_user, relowner, 'USAGE')`) → `RLS_NOT_ENABLED` if off; `ROLE_OWNS_TABLE` if the role owns it and `relforcerowsecurity` is false.
3. `pg_policies` for `policyName` → `POLICY_MISSING`.
4. `SELECT count(*) FROM <policyTable> WHERE table_name = $1` → `NO_POLICY_ROWS` when RLS is enabled and the count is 0.
5. Per masked view: `has_table_privilege(current_user, base, 'SELECT')` → `BASE_TABLE_READABLE`.

Findings carry `target` (schema-qualified) and a message naming the role; nothing secret is read or returned. Note the semantics: it checks the role *the executor is connected as*, so consumers must pass the application's runtime pool, not an admin connection (documented in TSDoc).

### R6 — org-wide grants (`pg.ts`, `pg-admin.ts`, `pg-schema.ts`, `check.ts`, `explain.ts`)

Data: new table `org_grants(role_id, module_id, actions text[], PK(role_id, module_id))` via a new Drizzle migration `0003`, audit columns hand-appended as in `0002`. Mapping gains `orgGrants`.

Query: `buildRoleClosureCte` is parameterised on a seed kind. Existing `frontier` is unchanged (department seeds). A second recursive CTE `org_frontier` seeds from assignments with `department_id IS NULL` and expands parents with the same "stop when the role has its own grant" rule, using `org_grants` for the stop test (R6.7). Check query: add `OR EXISTS (SELECT 1 FROM org_granted og WHERE og.origin_role_id = a.role_id AND a.department_id IS NULL)`; explain query: a second `LEFT JOIN` producing `actions` for null-department assignments. The admin branch (`is_admin AND department_id IS NULL`) is untouched, and `isAdmin` is still not inherited (R6.2).

Engine: `check`/`explain` compute `wholeOrg = rows.some(r => r.departmentId === null)`, valid because only admin or org-grant rows can have a null department; `explain`'s `matching` filter and `matchesCheckRow` use the same predicate with the org grant passed as `grant`. `CheckRow`/`ExplainRow` shapes are unchanged, so existing adapters and mocks keep compiling (R6.5).

Admin: `setOrgGrants` on `AdminRepository`/`admin`, validating role/module references like `setGrants`.

Risk: this is the largest change and the only one touching the hot query. Existing check/explain/inheritance tests must pass unmodified before new org-grant tests are added (task ordering below).

### R7 — GUC guard

`sql-defaults.ts` exports `UUID_GUC_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`; the four generators interpolate it (via the existing literal quoter) in place of `'^[0-9a-f-]{36}$'`. Migration `0003` re-creates `zg_current_caller_id()` with the canonical pattern (`CREATE OR REPLACE`); `0002` is not edited. Consumers who already applied generated SQL must re-apply it; this goes in the changelog.

### R8 — role-parent guard

`generateRoleParentGuardSql({ schema, table })` (in `src/engine/role-parent-guard.ts`) emits a `zg_role_parents_guard()` function and a `BEFORE INSERT OR UPDATE OF child_role_id, parent_role_id` row trigger. The function:

1. Takes `pg_advisory_xact_lock(hashtext(TG_TABLE_NAME))` — same key `withRoleParentsWriteLock` already uses (`hashtext(mapping.roleParents.table)`), so app and raw-SQL writers serialize together.
2. Raises `check_violation` with `CONSTRAINT = 'role_parents_no_cycle'` if `NEW.child_role_id` is an ancestor of `NEW.parent_role_id` (recursive CTE).
3. Computes `up = longest chain above the parent`, `down = longest chain below the child` (recursive CTEs over an already-acyclic graph, so they terminate), and raises `check_violation` with `CONSTRAINT = 'role_parents_max_depth'` if `up + 1 + down > MAX_ROLE_INHERITANCE_DEPTH`.

Migration `0003` contains the generator's default output (a unit test asserts byte equality, so the two cannot drift) and first runs a validation `DO` block that aborts if existing data already has a cycle or an over-limit chain, naming the rows. `pg.ts` interpolates `MAX_ROLE_INHERITANCE_DEPTH` into `f.depth < …`; a test asserts the migration's number equals the constant. Because writes now reject over-limit chains, the read-side `depth < 50` can no longer silently drop a valid chain.

`addRoleParent` keeps its app-level ancestor check (clean error, no round trip waste) and additionally maps a Postgres error whose `constraint` is `role_parents_no_cycle` → `CyclicRoleInheritanceError`, `role_parents_max_depth` → `RoleInheritanceDepthError`. The original error is kept as `cause` on the typed errors.

## Configuration

No new top-level config. Option additions: `securityBarrier` (R3), `VerifyRowPolicySetupOptions` (R5), `orgGrants` in `SchemaMapping` (R6), `schema`/`table` for the guard generator (R8). No secrets are involved; the verifier and generators neither log nor return connection details. Validation errors are `ConfigError` with the field name.

## Error model

| Error | When | Carries | Retryable |
| --- | --- | --- | --- |
| `ConfigError` (existing) | Bad `scopeWhere` input, nested identity scopes, unsupported client state | `field` | No |
| `CyclicRoleInheritanceError` (existing) | App check or DB `role_parents_no_cycle` | `childRoleId`, `parentRoleId`, `cause` when from DB | No |
| `RoleInheritanceDepthError` (new) | DB `role_parents_max_depth` | `childRoleId`, `parentRoleId`, `maxDepth`, `cause` | No |

`verifyRowPolicySetup` does not throw for findings; it returns them. It throws only for driver errors (propagated unchanged).

## Lifecycle

- `withCallerTransaction` checks out one client for the duration of `fn` and releases it in `finally`; a failed COMMIT/ROLLBACK destroys it (R2). No timers.
- The `connect()` proxy client is the pool's real client wrapped; release/destroy passes straight through.
- Verifier and generators hold no state.

## Packaging

No new dependencies. New exports go through `src/index.ts`; the pure `verify`/`guard`/`identity-tx` modules stay under ~300 lines each. `migrations/0003_*.sql` is already covered by `files`; `npm pack --dry-run` is checked after the migration lands. Node and Postgres support unchanged (`security_invoker` already requires PG ≥ 15).

## Testing

| Requirement | Unit (no DB) | Postgres integration |
| --- | --- | --- |
| R1 | Fake pool: connect proxy sets identity after `BEGIN`; nested identity throws; `withCallerTransaction` routes queries to one client | Two `pool.query` calls = two transactions; `withCallerTransaction` rolls back both statements on error; ORM-style `connect()` + `BEGIN` sees identity |
| R2 | Fake client failing on ROLLBACK and on COMMIT asserts `release(err)`; success asserts `release(undefined)`; both entry points | — |
| R3 | SQL snapshot for default/opt-out; header text | Leaky-function-on-view sees only masked values; base-table `SELECT` grant shows unmasked (labelled as documented requirement) |
| R4 | Each rejection and accepted shape | `departmentIds: []` returns no rows against a real table |
| R5 | Report assembly from stubbed catalog rows | Owner, `BYPASSRLS`, plain non-owner (and owner with `FORCE`) roles; zero policy rows; readable base table |
| R6 | `check`/`explain`/`matchesCheckRow` with org-grant rows | Auditor role (non-admin, null dept) read allowed/write denied across departments; inheritance override; all existing suites unchanged |
| R7 | Pattern constant matches generated SQL | Each malformed value (36 hyphens, wrong groups, non-hex) against every function returns no access, no error |
| R8 | Guard SQL equals migration text; error mapping from DB errors | Raw-SQL cycles of length 2/3, over-limit chain, concurrent inserts; acyclic data unchanged |

A contract test (imports built entry point) asserts the new exports exist: `withCallerTransaction`, `verifyRowPolicySetup`, `MAX_ROLE_INHERITANCE_DEPTH`, `generateRoleParentGuardSql`, `isRoleInheritanceDepthError`.

## Compatibility

Pre-1.0 and unpublished, so none of this is a published-API break, but each behaviour change gets a `CHANGELOG.md` entry:

- `scopeWhere` now throws where it previously returned `TRUE` (department-only declarations) or interpolated unvalidated text: **breaking** at the next major.
- `generateColumnMaskViewSql` output changes by default (`security_barrier`): consumers must re-apply the view.
- Generated functions use the canonical UUID pattern: consumers must re-apply generated SQL; migration `0003` covers `zg_current_caller_id`.
- `role_parents` writes can now be rejected by the database; `0003` aborts if existing data violates the guard.
- `AdminRepository` gains `setOrgGrants`: custom implementers must add it (breaking for them).
- `check`/`explain` results for existing data are unchanged (R6.5, R8.4), enforced by running the existing suites unmodified.

## Open questions for review

1. R1: keep the `connect()` proxy (design above) or throw `ConfigError` when `connect()` is called under a bound identity?
2. R6: ship org-wide grants in this spec, or split it into its own spec (it is the only change to the hot query and data model)?
3. R8: depth limit stays 50 edges (matches today's read-side behaviour); say if you want a different number.
