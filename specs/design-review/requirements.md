# Design Review P0 Fixes — Requirements

## Introduction

`docs/Design Review.md` (24 Nov 2026, HEAD `ef7f442`) lists eight P0 findings: production-safety and correctness problems in the identity-aware pool, masked views, `scopeWhere`, RLS rollout, the whole-org access model, the identity GUC guard, and role-cycle integrity. The library has never been published, so these can be fixed before they become part of a 1.0 contract. The consumers are application developers who install `zap-grant`, wire it to a Postgres pool, and rely on it to fail closed. Each requirement below corresponds to one P0 item, numbered the same (Requirement N = P0-N).

## Requirements

### Requirement 1: Identity-aware pool preserves caller transactions

**User story:** As a consumer, I want queries made through `createIdentityAwarePool` to respect my own transactions so that adopting it does not silently break locks, temp tables or multi-statement atomicity.

**Acceptance criteria**
1. WHEN an identity is bound and the caller obtains a client via `pool.connect()` THEN the library SHALL return a client whose identity is bound for the life of that client's transaction, rather than a plain client.
2. WHEN two or more `pool.query()` calls are made inside one `withCallerIdentity` scope THEN the library SHALL document, and the test suite SHALL assert, that each runs in its own transaction on its own client.
3. IF the caller needs multi-statement atomicity THEN the library SHALL provide a documented API that runs a callback on a single transaction-bound client with identity set (the existing `withRowPolicyIdentity`, or a pool-level equivalent).
4. WHEN a query is issued through the wrapped pool with identity bound and a transaction is already open on that async context THEN the library SHALL either run the query in that transaction or throw a `ConfigError`; it SHALL NOT open a second, independent transaction silently.
5. The README SHALL NOT claim "no call-site changes" for code that depends on multi-statement transactions.

### Requirement 2: No identity leakage on failed commit or rollback

**User story:** As a consumer, I want a connection whose COMMIT or ROLLBACK failed to be discarded so that one caller's identity can never reach another caller through the pool.

**Acceptance criteria**
1. WHEN `ROLLBACK` throws inside `runWithIdentity` THEN the library SHALL call `client.release(err)` so the pool destroys the connection, and SHALL rethrow the original error.
2. WHEN `COMMIT` throws inside `runWithIdentity` THEN the library SHALL release the client with an error argument.
3. WHEN `ROLLBACK` throws inside `withRowPolicyIdentity` THEN the library SHALL release the client with an error argument.
4. WHEN the transaction completes normally THEN the library SHALL release the client without an error argument.
5. The BEGIN / set identity / COMMIT / ROLLBACK / release sequence SHALL live in one shared internal helper used by both entry points, covered by unit tests using a fake client that fails on ROLLBACK and on COMMIT.

### Requirement 3: Column masking requirements are explicit and verifiable

**User story:** As a consumer, I want to know exactly what database privileges make column masking effective so that the base table cannot be queried to bypass it.

**Acceptance criteria**
1. The generated masked-view SQL header comment and the column-policy TSDoc SHALL state that the app role must hold no `SELECT` on the base table and must read through the view.
2. WHEN the masked view is generated THEN the library SHALL emit `security_barrier = true` alongside `security_invoker = true` as defence in depth, unless the caller opts out via a documented option.
3. A Postgres integration test SHALL prove that, as a non-owner role, a user-supplied function in a `WHERE` clause on the view receives only masked values for masked columns.
4. A Postgres integration test SHALL prove that, when the app role has been granted `SELECT` on the base table, direct reads return unmasked values, and the test SHALL be labelled as demonstrating the documented requirement, not a library defect.

### Requirement 4: `scopeWhere` fails loudly on bad input

**User story:** As a consumer, I want `scopeWhere` to reject malformed declarations so that a typo or an incomplete declaration cannot silently remove row filtering.

**Acceptance criteria**
1. WHEN `alias`, `decl.org` or `decl.department` is not a valid SQL identifier (`/^[a-zA-Z_][a-zA-Z0-9_]*$/`) THEN the library SHALL throw a `ConfigError` naming the offending field.
2. WHEN `decl` has `department` but no `org` THEN the library SHALL throw a `ConfigError` instead of returning `TRUE`.
3. WHEN `decl` is `{}` THEN the library SHALL return `TRUE` with no params, and this SHALL be the only declaration shape that does so.
4. WHEN `paramOffset` is not a positive integer THEN the library SHALL throw a `ConfigError`.
5. WHEN `scope.wholeOrg` is false and `scope.departmentIds` is empty THEN the returned condition SHALL match no rows (covered by a test against real Postgres).
6. Unit tests SHALL cover each rejection above and the existing accepted shapes, and the existing `scopeWhere` behaviour for valid declarations SHALL be unchanged.
7. WHEN `decl.nullDepartmentIsShared` is set to anything but a boolean THEN the library SHALL throw a `ConfigError` (`scopeWhere.decl.nullDepartmentIsShared`) instead of reading it by truthiness. (PR #4 review)

### Requirement 5: RLS setup is verifiable, not only documented

**User story:** As a consumer, I want the library to tell me when my RLS setup would be inert or would lock everyone out so that I find out before production traffic does.

**Acceptance criteria**
1. The library SHALL export a `verifyRowPolicySetup(db, opts)` function that returns a structured report and performs no writes.
2. WHEN the connected role is a superuser, has `BYPASSRLS`, or owns a target table THEN the report SHALL flag that table as "policies not enforced for this role".
3. WHEN a target table has RLS enabled and zero matching rows in the row-policy table THEN the report SHALL flag it as "default-deny: all callers see no rows".
4. WHEN a target table has no generated policy or RLS is not enabled THEN the report SHALL flag it as "not protected".
5. WHEN a masked view's base table is readable by the connected role THEN the report SHALL flag it (supports Requirement 3).
6. The function SHALL NOT execute DDL, and its flags SHALL name the schema-qualified table and the role, with no secrets.
7. The TSDoc on `generateRowPolicyTableSql` and the README rollout section SHALL point to `verifyRowPolicySetup` as the supported way to check the ordering and role-separation steps.
8. A Postgres integration test SHALL cover each flag, using an owner role, a `BYPASSRLS` role, and a plain non-owner role.

### Requirement 6: Whole-org access is expressible without admin

**User story:** As a consumer, I want to grant a role access across all departments of an org without making it an admin so that I can model read-only auditors and similar roles.

**Acceptance criteria**
1. WHEN an assignment has `department_id IS NULL` and its role is not `isAdmin` and the role has an org-wide grant for the module THEN `check` SHALL allow the listed actions in every department of that org.
2. WHEN a role is `isAdmin` and assigned with `department_id IS NULL` THEN `check` SHALL behave exactly as it does today.
3. WHEN a non-admin role has an org-wide grant for a module and the requested action is not listed THEN `check` SHALL deny.
4. WHEN a non-admin org-wide assignment resolves THEN the returned `Scope` SHALL report `wholeOrg: true` only for modules where the org-wide grant allows the action, and `explain` SHALL return the same allowed result; on deny it SHALL use the existing `ExplainReason` values (no new reason is added).
5. WHEN existing data and API callers use only department-scoped grants and admin roles THEN results SHALL be identical to the current behaviour, verified by the existing check/explain/contract tests passing unchanged.
6. The schema change SHALL ship as a new migration; `0000_init` through `0002` SHALL NOT be edited.
7. Role inheritance SHALL follow the same override rule for org-wide grants as for department grants, with tests for a child overriding a parent's org-wide grant.

### Requirement 7: GUC identity guard fails closed

**User story:** As a consumer, I want a malformed identity setting to deny access cleanly so that a bad value never raises a cast error inside a policy.

**Acceptance criteria**
1. WHEN the user or org GUC value is not a canonical UUID (`8-4-4-4-12` hex) THEN `zg_current_caller_id`, `zg_row_visible`, `zg_column_visible` and the policy functions SHALL treat the identity as absent and return no access, without raising an error.
2. WHEN the GUC value is 36 hyphens, 36 non-hex characters, or a UUID with the wrong group lengths THEN each of those functions SHALL return no access.
3. WHEN the GUC value is a valid UUID in upper or lower case THEN the functions SHALL behave as today.
4. The same pattern SHALL be used in every generated function (shared constant), and the 0002 migration's equivalent SHALL be corrected by a new migration, not an edit to 0002.
5. Postgres tests SHALL cover each malformed value in 7.2 against every affected function.

### Requirement 8: Role inheritance cycles are prevented and depth is explicit

**User story:** As a consumer, I want cycles in role inheritance to be impossible, including through raw SQL, and legitimate deep chains to behave predictably.

**Acceptance criteria**
1. WHEN a row is inserted or updated in `role_parents` so that it would create a cycle of any length THEN the database SHALL reject it with a clear error, independently of `addRoleParent`.
2. WHEN `addRoleParent` is called for a cycle THEN the library SHALL keep throwing `CyclicRoleInheritanceError`, mapping the database rejection if it is the one that fires.
3. IF a role chain is deeper than the supported depth THEN the library SHALL document the limit as a named constant and SHALL reject, at write time, any edge that would make a chain exceed it.
4. WHEN existing acyclic data within the limit is checked THEN results SHALL be unchanged.
5. The check query SHALL NOT silently deny based on a hard-coded depth that is not documented or enforced on write.
6. A Postgres test SHALL create cycles of length 2 and 3 and an over-limit chain through raw SQL and assert rejection.

### Requirement 9: Policy SQL and assignment filters fail closed (PR #4 library review)

**User story:** As a consumer, I want row and user row policies, and the bulk assignment mutations, to fail closed on unusual but legal schemas and inputs so that a column name, a typo or an id's letter case can never widen access.

**Acceptance criteria**
1. WHEN a protected table has a column named like the table THEN the row policy and the user row policy SHALL evaluate the whole row (`to_jsonb(<table>.*)`), and a user SHALL see and write only rows whose real target column is allowed.
2. WHEN a row policy constrains a column the row does not have THEN `zg_row_visible` SHALL treat the constraint as violated, so no row is visible or writable through that policy.
3. WHEN a row policy allows JSON `null` for a column THEN a row whose value in that column is SQL `NULL` SHALL still match (unchanged behaviour).
4. WHEN a user row policy is created or updated with a support user column (no junction) or a junction user column whose type cannot hold a user id THEN the library SHALL throw a `ConfigError` naming that field; accepted types are `uuid`, `text`, `varchar`, their arrays and `jsonb`.
5. WHEN a support or junction user column stores the user id in a different letter case THEN `zg_user_row_filter` SHALL still match it, for scalar, Postgres-array and `jsonb`-array user columns.
6. WHEN `setUserAssignmentsActive` or `copyAssignments` is given an org id that differs from the stored uuid only in letter case THEN it SHALL match the same assignments as `check()` does; a `text` org column SHALL still match exactly.
7. Each criterion above SHALL have a regression test against real Postgres, run as a non-owner `NOBYPASSRLS` role where RLS is involved, that fails on the code before the fix.

### Requirement 10: Malformed policy and mapping configuration is rejected

**User story:** As a consumer whose configuration may come from JSON or environment variables, I want a value of the wrong type to be rejected so that it can never be stored or used in a form that widens access.

**Acceptance criteria**
1. WHEN a row policy constraint's allowed values include anything but a string, a finite number, a boolean or `null` (e.g. `undefined`, `NaN`, `Infinity`, an object, a nested array) THEN the library SHALL throw a `ConfigError` naming the column, instead of storing it as `null`.
2. WHEN a schema mapping names a column with a value that is not a string (e.g. `true` from JSON) THEN `resolveSchemaMapping` SHALL throw a `ConfigError` naming the field, instead of accepting it as a column called `"true"`.
3. Each criterion SHALL have a regression test that fails on the code before the fix.

## Out of scope

- P1 items from the design review: exporting `matchesCheckRow`, the error-convention decision, audit DDL `public.` hardcoding, docs and spec drift cleanup, README/RLS wording fixes, the empty-constraint row-policy semantics, and constraint type-fragility.
- Governance and "industry standard" work: decision logs, simulation, batch checks, caching, benchmarks, ReBAC/ABAC, explicit deny, a central PDP.
- Per-org roles and departments.
- Publishing, versioning or 1.0 packaging decisions.
- Any change to write-path RLS policy shape or the audit-metadata triggers.
